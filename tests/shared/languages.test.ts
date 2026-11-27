import { describe, expect, it } from "vitest"
import { isMostlyTargetScript } from "../../src/shared/languages"
import { asLangCode } from "../../src/shared/protocol"

describe("isMostlyTargetScript", () => {
  it("한글이 절반을 넘으면 ko 대상에서 true", () => expect(isMostlyTargetScript("이미 한국어 문장 with API", asLangCode("ko"))).toBe(true))
  it("영어 문장은 ko 대상에서 false", () => expect(isMostlyTargetScript("Rate limits apply", asLangCode("ko"))).toBe(false))
  it("라틴 문자 목표 언어는 항상 false", () => expect(isMostlyTargetScript("Hello", asLangCode("en"))).toBe(false))
  it("가나가 섞인 일본어 문장은 ja 대상에서 true", () => expect(isMostlyTargetScript("これはテストです", asLangCode("ja"))).toBe(true))
  it("한자 문장은 zh-CN 대상에서 true", () => expect(isMostlyTargetScript("这是一个测试", asLangCode("zh-CN"))).toBe(true))
  it("글자가 없으면 false", () => expect(isMostlyTargetScript("123 + 456", asLangCode("ko"))).toBe(false))
})
