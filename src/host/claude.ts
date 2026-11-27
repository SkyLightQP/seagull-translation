import { spawn } from "node:child_process"
import { mkdirSync } from "node:fs"
import * as z from "zod/mini"
import { ClaudeOutputSchema, claudeOutputJsonSchema, markerTokens, type HostItemResult, type HostRequest, type HostResponse } from "../shared/protocol"

export type HostConfig = {
  claudePath: string
  workDir: string
  systemPromptPath: string
  timeoutMs: number
}

type ClaudeRun = { stdout: string; stderr: string; exitCode: number | null }

const MODEL = "claude-sonnet-5-5"
const INSTRUCTION = "Translate every item in the JSON input above, following the system prompt. Answer only with the structured output."
const MARKER_ORDER_RETRY_INSTRUCTION = [
  "The items listed below have \"markerOrderRetry\": true. Each was translated before with its markers in a different order, and that translation was thrown away.",
  "In your translation of each of these items, the markers must appear in exactly the order listed here, from left to right.",
  "Rephrase the sentence if needed (split it, change the clause order or use another construction) so that this order holds, even if the result reads less naturally:",
].join(" ")
const AUTH_ERROR_PATTERN = /not logged in|please run \/login|invalid api key|oauth token|authentication[_ ]error/i

const ClaudeSuccessSchema = z.object({
  is_error: z.literal(false),
  structured_output: ClaudeOutputSchema,
})

export function claudeArgs(config: HostConfig, request: HostRequest): string[] {
  return [
    "-p",
    "--model", MODEL,
    "--output-format", "json",
    "--json-schema", JSON.stringify(claudeOutputJsonSchema()),
    "--tools", "",
    "--strict-mcp-config",
    "--setting-sources", "",
    "--no-session-persistence",
    "--system-prompt-file", config.systemPromptPath,
    instructionFor(request),
  ]
}

function instructionFor(request: HostRequest): string {
  const retries = request.items.filter((item) => item.markerOrderRetry)
  if (retries.length === 0) return INSTRUCTION
  const markerOrders = retries.map((item) => `- id ${item.id}: ${markerTokens(item.text).join(", ")}`)
  return [INSTRUCTION, "", MARKER_ORDER_RETRY_INSTRUCTION, ...markerOrders].join("\n")
}

export function claudeInput(request: HostRequest): string {
  return JSON.stringify({
    targetLang: request.targetLang,
    sourceLang: request.sourceLang,
    pageLangHint: request.pageLangHint,
    items: request.items,
  })
}

export function parseClaudeOutput(run: ClaudeRun, requestedIds: number[]): HostResponse {
  const success = ClaudeSuccessSchema.safeParse(parseJson(run.stdout))
  if (success.success && run.exitCode === 0) {
    return { ok: true, items: keepRequestedItems(success.data.structured_output.items, requestedIds) }
  }
  const failureText = `${run.stderr}\n${run.stdout}`
  if (AUTH_ERROR_PATTERN.test(failureText)) return { ok: false, error: { kind: "cli-auth" } }
  const reason = success.success ? `exit code ${run.exitCode}` : z.prettifyError(success.error)
  return { ok: false, error: { kind: "bad-output", detail: `${reason}\n${failureText.trim()}`.slice(0, 2000) } }
}

export function runClaude(request: HostRequest, config: HostConfig, abortSignal?: AbortSignal): Promise<HostResponse> {
  mkdirSync(config.workDir, { recursive: true })
  return new Promise((resolve) => {
    const child = spawn(config.claudePath, claudeArgs(config, request), { cwd: config.workDir, windowsHide: true })
    const stdout: string[] = []
    const stderr: string[] = []
    let timedOut = false
    const killChild = () => killProcessTree(child.pid)
    const timer = setTimeout(() => {
      timedOut = true
      killChild()
    }, config.timeoutMs)
    abortSignal?.addEventListener("abort", killChild, { once: true })

    child.stdout.setEncoding("utf8").on("data", (chunk: string) => stdout.push(chunk))
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => stderr.push(chunk))
    child.stdin.on("error", () => {})
    child.on("error", (error: NodeJS.ErrnoException) => {
      clearTimeout(timer)
      resolve(spawnFailure(error))
    })
    child.on("close", (exitCode) => {
      clearTimeout(timer)
      abortSignal?.removeEventListener("abort", killChild)
      if (timedOut) return resolve({ ok: false, error: { kind: "timeout" } })
      const run = { stdout: stdout.join(""), stderr: stderr.join(""), exitCode }
      resolve(parseClaudeOutput(run, request.items.map((item) => item.id)))
    })
    child.stdin.end(claudeInput(request))
  })
}

function killProcessTree(pid: number | undefined): void {
  if (pid === undefined) return
  spawn("taskkill", ["/PID", String(pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" }).on("error", () => {})
}

function keepRequestedItems(items: HostItemResult[], requestedIds: number[]): HostItemResult[] {
  const requested = new Set(requestedIds)
  const firstById = new Map<number, HostItemResult>()
  for (const item of items) {
    if (requested.has(item.id) && !firstById.has(item.id)) firstById.set(item.id, item)
  }
  return [...firstById.values()]
}

function spawnFailure(error: NodeJS.ErrnoException): HostResponse {
  if (error.code === "ENOENT") return { ok: false, error: { kind: "cli-missing" } }
  return { ok: false, error: { kind: "bad-output", detail: error.message } }
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}
