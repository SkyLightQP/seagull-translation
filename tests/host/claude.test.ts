import { describe, expect, it } from "vitest"
import { claudeArgs, claudeInput, parseClaudeOutput, type HostConfig } from "../../src/host/claude"
import { asLangCode, type HostRequest } from "../../src/shared/protocol"

const config: HostConfig = {
  claudePath: "C:\\claude.exe",
  workDir: "C:\\tmp\\seagull-translator",
  systemPromptPath: "C:\\host\\system-prompt.md",
  timeoutMs: 120_000,
}

const request: HostRequest = {
  type: "translate",
  targetLang: asLangCode("ko"),
  sourceLang: "auto",
  pageLangHint: "en",
  items: [{ id: 0, text: "Get started" }],
}

function successStdout(items: unknown[]): string {
  return JSON.stringify({ type: "result", is_error: false, result: "", structured_output: { items } })
}

describe("claudeArgs", () => {
  it("sonnet 5.5 모델과 도구 비활성 플래그를 넣고 --bare는 넣지 않는다", () => {
    const args = claudeArgs(config, request)
    expect(args).toEqual(expect.arrayContaining(["-p", "--model", "claude-sonnet-5-5", "--tools", "", "--strict-mcp-config", "--no-session-persistence"]))
    expect(args).not.toContain("--bare")
  })

  it("지시문 파일 경로와 JSON 스키마를 플래그 값으로 넘긴다", () => {
    const args = claudeArgs(config, request)
    expect(args[args.indexOf("--system-prompt-file") + 1]).toBe(config.systemPromptPath)
    expect(JSON.parse(args[args.indexOf("--json-schema") + 1] ?? "")).toMatchObject({ type: "object", required: ["items"] })
    expect(args[args.indexOf("--setting-sources") + 1]).toBe("")
  })
})

describe("claudeInput", () => {
  it("번역할 항목과 언어 정보를 stdin용 JSON으로 만든다", () => {
    expect(JSON.parse(claudeInput(request))).toEqual({ targetLang: "ko", sourceLang: "auto", pageLangHint: "en", items: [{ id: 0, text: "Get started" }] })
  })
})

describe("표식 순서 재시도", () => {
  const retryRequest: HostRequest = {
    ...request,
    items: [
      { id: 0, text: "Get started" },
      { id: 1, text: "The <0/> function returns a <1/> with a <2>body</2>", markerOrderRetry: true },
    ],
  }

  it("재시도 항목이 없으면 지시문에 표식 순서 목록을 넣지 않는다", () => {
    expect(claudeArgs(config, request).at(-1)).not.toMatch(/<\/?\d+\/?>/)
  })

  it("재시도 항목은 지시문에 id와 원문의 표식 순서를 그대로 적는다", () => {
    const instruction = claudeArgs(config, retryRequest).at(-1) ?? ""
    expect(instruction).toContain("1: <0/>, <1/>, <2>, </2>")
    expect(instruction).not.toContain("0: ")
  })

  it("stdin JSON에도 markerOrderRetry 표시를 그대로 넘긴다", () => {
    expect(JSON.parse(claudeInput(retryRequest)).items[1]).toEqual({ id: 1, text: "The <0/> function returns a <1/> with a <2>body</2>", markerOrderRetry: true })
  })
})

describe("parseClaudeOutput", () => {
  it("structured_output의 항목을 요청 id 기준으로 돌려준다", () => {
    const stdout = successStdout([{ id: 0, sourceLang: "en", translation: "시작하기", terms: [] }])
    expect(parseClaudeOutput({ stdout, stderr: "", exitCode: 0 }, [0])).toEqual({ ok: true, items: [{ id: 0, sourceLang: "en", translation: "시작하기", terms: [] }] })
  })

  it("요청에 없던 id는 버리고 빠진 id는 결과에서 제외한다", () => {
    const stdout = successStdout([
      { id: 1, sourceLang: "en", translation: "하나", terms: [] },
      { id: 7, sourceLang: "en", translation: "일곱", terms: [] },
    ])
    const response = parseClaudeOutput({ stdout, stderr: "", exitCode: 0 }, [0, 1])
    expect(response.ok && response.items.map((item) => item.id)).toEqual([1])
  })

  it("같은 id가 두 번 오면 하나만 남긴다", () => {
    const stdout = successStdout([
      { id: 0, sourceLang: "en", translation: "첫째", terms: [] },
      { id: 0, sourceLang: "en", translation: "둘째", terms: [] },
    ])
    const response = parseClaudeOutput({ stdout, stderr: "", exitCode: 0 }, [0])
    expect(response.ok && response.items).toHaveLength(1)
  })

  it("로그인 오류 메시지면 cli-auth로 바꾼다", () => {
    expect(parseClaudeOutput({ stdout: "", stderr: "Not logged in. Please run /login", exitCode: 1 }, [0])).toEqual({ ok: false, error: { kind: "cli-auth" } })
  })

  it("JSON 결과 안의 로그인 오류도 cli-auth로 바꾼다", () => {
    const stdout = JSON.stringify({ type: "result", is_error: true, result: "Not logged in · Please run /login" })
    expect(parseClaudeOutput({ stdout, stderr: "", exitCode: 1 }, [0])).toEqual({ ok: false, error: { kind: "cli-auth" } })
  })

  it("JSON이 아니면 bad-output", () => {
    expect(parseClaudeOutput({ stdout: "oops", stderr: "", exitCode: 0 }, [0])).toMatchObject({ ok: false, error: { kind: "bad-output" } })
  })

  it("structured_output이 스키마와 다르면 bad-output", () => {
    const stdout = successStdout([{ id: 0, translation: "언어 없음" }])
    expect(parseClaudeOutput({ stdout, stderr: "", exitCode: 0 }, [0])).toMatchObject({ ok: false, error: { kind: "bad-output" } })
  })

  it("종료 코드가 0이 아니면 bad-output", () => {
    const stdout = successStdout([{ id: 0, sourceLang: "en", translation: "시작하기", terms: [] }])
    expect(parseClaudeOutput({ stdout, stderr: "boom", exitCode: 1 }, [0])).toMatchObject({ ok: false, error: { kind: "bad-output" } })
  })
})
