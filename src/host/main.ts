import { createHash } from "node:crypto"
import { appendFileSync, mkdirSync, readFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import * as z from "zod/mini"
import { parseHostRequest, type HostResponse } from "../shared/protocol"
import { runClaude, type HostConfig } from "./claude"
import { createMessageReader, encodeMessage } from "./framing"

const HostConfigFileSchema = z.object({ claudePath: z.string().check(z.minLength(1)) })

const logDir = join(process.env.LOCALAPPDATA ?? tmpdir(), "seagull-translator")
const browserGone = new AbortController()
let phase: "waiting" | "translating" | "replying" = "waiting"

process.stdin.on("data", createMessageReader((raw) => void answerOnce(raw)))
process.stdin.on("end", () => {
  if (phase === "waiting") process.exit(0)
  if (phase === "translating") browserGone.abort()
})

async function answerOnce(raw: unknown): Promise<void> {
  if (phase !== "waiting") return
  phase = "translating"
  const { response, texts } = await translate(raw)
  if (browserGone.signal.aborted) process.exit(0)
  phase = "replying"
  process.stdout.write(encodeMessage(response), () => {
    writeLogLine(texts, response)
    process.exit(0)
  })
}

async function translate(raw: unknown): Promise<{ response: HostResponse; texts: string[] }> {
  try {
    const request = parseHostRequest(raw)
    const texts = request.items.map((item) => item.text)
    return { response: await runClaude(request, readHostConfig(), browserGone.signal), texts }
  } catch (error) {
    return { response: { ok: false, error: { kind: "bad-output", detail: String(error) } }, texts: [] }
  }
}

function readHostConfig(): HostConfig {
  const file = HostConfigFileSchema.parse(JSON.parse(readFileSync(join(__dirname, "host-config.json"), "utf8")))
  return {
    claudePath: file.claudePath,
    workDir: join(tmpdir(), "seagull-translator"),
    systemPromptPath: join(__dirname, "system-prompt.md"),
    timeoutMs: 120_000,
  }
}

function writeLogLine(texts: string[], response: HostResponse): void {
  const hashes = texts.map((text) => createHash("sha1").update(text).digest("hex").slice(0, 8))
  const result = response.ok ? `ok:${response.items.length}` : response.error.kind
  mkdirSync(logDir, { recursive: true })
  appendFileSync(join(logDir, "host.log"), `${new Date().toISOString()} items=${texts.length} result=${result} hashes=${hashes.join(",")}\n`)
}
