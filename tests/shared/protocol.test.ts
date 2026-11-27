import { describe, expect, it } from "vitest"
import { claudeOutputJsonSchema, isFatalError, parseHostRequest, parseHostResponse } from "../../src/shared/protocol"

describe("parseHostRequest", () => {
  it("올바른 요청을 파싱하고 언어 코드를 소문자로 정규화한다", () => {
    const parsed = parseHostRequest({ type: "translate", targetLang: "KO", sourceLang: "auto", pageLangHint: "en-US", items: [{ id: 0, text: "Hello" }] })
    expect(parsed.targetLang).toBe("ko")
  })

  it("items가 없으면 예외를 던진다", () => {
    expect(() => parseHostRequest({ type: "translate", targetLang: "ko", sourceLang: "auto", pageLangHint: null })).toThrow()
  })
})

describe("parseHostResponse", () => {
  it("형식이 틀리면 bad-output 실패 응답으로 바꾼다", () => {
    expect(parseHostResponse({ nope: 1 })).toMatchObject({ ok: false, error: { kind: "bad-output" } })
  })

  it("성공 응답의 언어 코드를 소문자로 정규화한다", () => {
    const parsed = parseHostResponse({ ok: true, items: [{ id: 3, sourceLang: "EN", translation: "안녕", terms: [] }] })
    expect(parsed).toEqual({ ok: true, items: [{ id: 3, sourceLang: "en", translation: "안녕", terms: [] }] })
  })
})

describe("claudeOutputJsonSchema", () => {
  it("CLI 검증기가 읽을 수 있는 draft-07 스키마를 만든다", () => {
    expect(claudeOutputJsonSchema()).toMatchObject({ $schema: "http://json-schema.org/draft-07/schema#", type: "object", required: ["items"] })
  })
})

describe("isFatalError", () => {
  it("재시도해도 소용없는 오류만 치명적이다", () => {
    expect(isFatalError({ kind: "cli-auth" })).toBe(true)
    expect(isFatalError({ kind: "host-missing" })).toBe(true)
    expect(isFatalError({ kind: "cli-missing" })).toBe(true)
    expect(isFatalError({ kind: "timeout" })).toBe(false)
    expect(isFatalError({ kind: "bad-output", detail: "x" })).toBe(false)
  })
})
