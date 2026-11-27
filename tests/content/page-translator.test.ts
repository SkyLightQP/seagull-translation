import { describe, expect, it, vi } from "vitest"
import { createPageTranslator, type TranslationOutcome, type TranslatorLimits } from "../../src/content/page-translator"
import { asLangCode, type HostRequest, type HostResponse, type TranslateError } from "../../src/shared/protocol"

type Responder = (request: HostRequest) => HostResponse | Promise<HostResponse>

function translatedResponse(request: HostRequest): HostResponse {
  return {
    ok: true,
    items: request.items.map((item) => ({ id: item.id, sourceLang: asLangCode("en"), translation: `번역:${item.text}`, terms: [] })),
  }
}

function failure(error: TranslateError): HostResponse {
  return { ok: false, error }
}

function setup(respond: Responder, limits?: TranslatorLimits) {
  const requests: HostRequest[] = []
  const outcomes = new Map<string, TranslationOutcome>()
  const settledCount = vi.fn()
  const onFatal = vi.fn()
  let responder = respond
  const send = vi.fn(async (request: HostRequest) => {
    requests.push(request)
    return responder(request)
  })
  const translator = createPageTranslator({
    send,
    targetLang: asLangCode("ko"),
    sourceLang: "auto",
    pageLangHint: "en",
    onSettled: (text, outcome) => {
      settledCount(text)
      outcomes.set(text, outcome)
    },
    onFatal,
    limits,
  })
  const sentTexts = () => requests.flatMap((request) => request.items.map((item) => item.text))
  return { translator, send, requests, outcomes, settledCount, onFatal, sentTexts, respondWith: (next: Responder) => (responder = next) }
}

function heldResponses() {
  const pending: { request: HostRequest; release: () => void }[] = []
  let active = 0
  let maxActive = 0
  const respond: Responder = (request) =>
    new Promise((resolve) => {
      active++
      maxActive = Math.max(maxActive, active)
      pending.push({
        request,
        release: () => {
          active--
          resolve(translatedResponse(request))
        },
      })
    })
  return { respond, pending, maxActive: () => maxActive }
}

describe("createPageTranslator", () => {
  it("같은 텍스트를 여러 번 요청해도 한 번만 보낸다", async () => {
    const { translator, outcomes, sentTexts } = setup(translatedResponse)
    translator.request("Hello", "background")
    translator.request("Hello", "visible")
    translator.request("Hello", "background")
    await vi.waitFor(() => expect(outcomes.get("Hello")).toMatchObject({ kind: "translated" }))
    expect(sentTexts().filter((text) => text === "Hello")).toHaveLength(1)
  })

  it("한 번 번역한 텍스트는 다시 보내지 않고 캐시로 응답한다", async () => {
    const { translator, send, outcomes, settledCount } = setup(translatedResponse)
    translator.request("Hello", "visible")
    await vi.waitFor(() => expect(outcomes.get("Hello")).toMatchObject({ kind: "translated" }))
    const sendCalls = send.mock.calls.length
    translator.request("Hello", "visible")
    expect(settledCount).toHaveBeenCalledTimes(2)
    expect(send.mock.calls.length).toBe(sendCalls)
    expect(translator.cached("Hello")?.translation).toBe("번역:Hello")
  })

  it("보이는 블록을 배경 블록보다 먼저 보낸다", async () => {
    const held = heldResponses()
    const { translator, requests } = setup(held.respond, { maxConcurrent: 1, maxItems: { visible: 2, background: 2 }, maxChars: 4000 })
    translator.request("bg-1", "background")
    translator.request("bg-2", "background")
    translator.request("bg-3", "background")
    await vi.waitFor(() => expect(requests).toHaveLength(1))
    translator.request("visible-1", "visible")
    held.pending[0]?.release()
    await vi.waitFor(() => expect(requests).toHaveLength(2))
    expect(requests[1]?.items[0]?.text).toBe("visible-1")
  })

  it("배경 대기열에 있던 텍스트가 보이게 되면 우선 대기열로 올린다", async () => {
    const held = heldResponses()
    const { translator, requests } = setup(held.respond, { maxConcurrent: 1, maxItems: { visible: 1, background: 1 }, maxChars: 4000 })
    translator.request("bg-1", "background")
    translator.request("bg-2", "background")
    translator.request("bg-3", "background")
    await vi.waitFor(() => expect(requests).toHaveLength(1))
    translator.request("bg-3", "visible")
    held.pending[0]?.release()
    await vi.waitFor(() => expect(requests).toHaveLength(2))
    expect(requests[1]?.items.map((item) => item.text)).toEqual(["bg-3"])
  })

  it("보이는 대기열에서 꺼낸 묶음은 8개까지만 담고 배경 블록을 섞지 않는다", async () => {
    const { translator, requests } = setup(translatedResponse)
    for (let index = 0; index < 10; index++) translator.request(`visible-${index}`, "visible")
    for (let index = 0; index < 5; index++) translator.request(`background-${index}`, "background")
    await vi.waitFor(() => expect(requests).toHaveLength(3))
    const batchKinds = requests.map((request) => request.items.map((item) => item.text.split("-")[0]))
    expect(batchKinds).toEqual([Array(8).fill("visible"), Array(2).fill("visible"), Array(5).fill("background")])
  })

  it("묶음은 20개 또는 4,000자를 넘지 않는다", async () => {
    const { translator, requests } = setup(translatedResponse)
    for (let index = 0; index < 25; index++) translator.request(`text-${index}`, "background")
    await vi.waitFor(() => expect(requests).toHaveLength(2))
    expect(requests[0]?.items).toHaveLength(20)
    expect(requests[1]?.items).toHaveLength(5)

    const long = setup(translatedResponse)
    for (const letter of ["a", "b", "c"]) long.translator.request(letter.repeat(1500), "background")
    await vi.waitFor(() => expect(long.requests).toHaveLength(2))
    expect(long.requests.map((request) => request.items.length)).toEqual([2, 1])
  })

  it("4,000자를 넘는 텍스트 하나는 혼자 한 묶음으로 보낸다", async () => {
    const { translator, requests, outcomes } = setup(translatedResponse)
    translator.request("short", "background")
    translator.request("a".repeat(5000), "background")
    await vi.waitFor(() => expect(outcomes.get("a".repeat(5000))).toMatchObject({ kind: "translated" }))
    expect(requests.map((request) => request.items.length)).toEqual([1, 1])
  })

  it("동시에 3개 넘게 보내지 않는다", async () => {
    const held = heldResponses()
    const { translator, requests, outcomes } = setup(held.respond, { maxConcurrent: 3, maxItems: { visible: 1, background: 1 }, maxChars: 4000 })
    for (let index = 0; index < 5; index++) translator.request(`text-${index}`, "background")
    await vi.waitFor(() => expect(requests).toHaveLength(3))
    expect(translator.inFlightCount()).toBe(3)
    while (outcomes.size < 5) {
      held.pending.shift()?.release()
      await new Promise((resolve) => setTimeout(resolve, 0))
    }
    expect(held.maxActive()).toBe(3)
    expect(requests).toHaveLength(5)
  })

  it("한 묶음이 실패해도 다른 묶음의 성공은 유지된다", async () => {
    const { translator, outcomes, sentTexts } = setup(
      (request) => (request.items.some((item) => item.text === "broken") ? failure({ kind: "bad-output", detail: "x" }) : translatedResponse(request)),
      { maxConcurrent: 3, maxItems: { visible: 1, background: 1 }, maxChars: 4000 },
    )
    translator.request("broken", "background")
    translator.request("fine", "background")
    await vi.waitFor(() => expect(outcomes.get("broken")).toMatchObject({ kind: "failed", error: { kind: "bad-output" } }))
    expect(outcomes.get("fine")).toMatchObject({ kind: "translated", result: { translation: "번역:fine" } })
    expect(sentTexts().filter((text) => text === "broken")).toHaveLength(2)
  })

  it("응답에 빠진 항목만 bad-output으로 실패한다", async () => {
    const { translator, outcomes } = setup((request) => {
      const response = translatedResponse(request)
      return response.ok ? { ok: true, items: response.items.filter((item) => request.items[item.id]?.text !== "dropped") } : response
    })
    translator.request("kept", "background")
    translator.request("dropped", "background")
    await vi.waitFor(() => expect(outcomes.get("dropped")).toMatchObject({ kind: "failed", error: { kind: "bad-output" } }))
    expect(outcomes.get("kept")).toMatchObject({ kind: "translated" })
  })

  it("timeout은 한 번 재시도하고 두 번째 실패에서 failed", async () => {
    const { translator, outcomes, sentTexts } = setup(() => failure({ kind: "timeout" }))
    translator.request("slow", "visible")
    await vi.waitFor(() => expect(outcomes.get("slow")).toEqual({ kind: "failed", error: { kind: "timeout" } }))
    expect(sentTexts()).toEqual(["slow", "slow"])
  })

  it("cli-auth면 onFatal을 부르고 더 보내지 않는다", async () => {
    const { translator, send, onFatal } = setup(() => failure({ kind: "cli-auth" }), { maxConcurrent: 1, maxItems: { visible: 1, background: 1 }, maxChars: 4000 })
    translator.request("first", "visible")
    translator.request("second", "background")
    await vi.waitFor(() => expect(onFatal).toHaveBeenCalledWith({ kind: "cli-auth" }))
    translator.request("third", "visible")
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(send).toHaveBeenCalledTimes(1)
    expect(onFatal).toHaveBeenCalledTimes(1)
  })

  it("retryFailed는 실패한 텍스트만 다시 보낸다", async () => {
    const { translator, outcomes, sentTexts, respondWith } = setup(
      (request) => (request.items.some((item) => item.text === "flaky") ? failure({ kind: "timeout" }) : translatedResponse(request)),
      { maxConcurrent: 3, maxItems: { visible: 1, background: 1 }, maxChars: 4000 },
    )
    translator.request("flaky", "background")
    translator.request("steady", "background")
    await vi.waitFor(() => expect(outcomes.get("flaky")).toMatchObject({ kind: "failed" }))
    await vi.waitFor(() => expect(outcomes.get("steady")).toMatchObject({ kind: "translated" }))
    respondWith(translatedResponse)
    translator.retryFailed()
    await vi.waitFor(() => expect(outcomes.get("flaky")).toMatchObject({ kind: "translated" }))
    expect(sentTexts().filter((text) => text === "flaky")).toHaveLength(3)
    expect(sentTexts().filter((text) => text === "steady")).toHaveLength(1)
  })

  it("reject한 결과는 캐시에서 빼고 한 번 더 보낸다", async () => {
    const { translator, outcomes, sentTexts } = setup(translatedResponse)
    translator.request("Hello", "visible")
    await vi.waitFor(() => expect(outcomes.get("Hello")).toMatchObject({ kind: "translated" }))
    translator.reject("Hello", { kind: "marker-mismatch" })
    expect(translator.cached("Hello")).toBeUndefined()
    await vi.waitFor(() => expect(sentTexts()).toEqual(["Hello", "Hello"]))
  })

  it("다시 보낸 결과도 reject되면 failed로 알리고 retryFailed가 또 보낸다", async () => {
    const { translator, outcomes, sentTexts } = setup(translatedResponse)
    translator.request("Hello", "visible")
    await vi.waitFor(() => expect(translator.cached("Hello")).toBeDefined())
    translator.reject("Hello", { kind: "marker-mismatch" })
    await vi.waitFor(() => expect(translator.cached("Hello")).toBeDefined())
    translator.reject("Hello", { kind: "marker-mismatch" })
    expect(outcomes.get("Hello")).toEqual({ kind: "failed", error: { kind: "marker-mismatch" } })
    translator.retryFailed()
    await vi.waitFor(() => expect(sentTexts()).toHaveLength(3))
  })

  it("표식 순서 때문에 reject한 텍스트만 다시 보낼 때 markerOrderRetry를 붙인다", async () => {
    const { translator, requests } = setup(translatedResponse)
    translator.request("Hello", "visible")
    translator.request("World", "visible")
    await vi.waitFor(() => expect(translator.cached("World")).toBeDefined())
    translator.reject("Hello", { kind: "marker-mismatch" })
    await vi.waitFor(() => expect(requests).toHaveLength(2))
    expect(requests[0]?.items.some((item) => item.markerOrderRetry)).toBe(false)
    expect(requests[1]?.items).toEqual([{ id: 0, text: "Hello", markerOrderRetry: true }])
  })

  it("stop 뒤에는 보내지 않고 진행 중이던 결과도 알리지 않는다", async () => {
    const held = heldResponses()
    const { translator, requests, settledCount } = setup(held.respond, { maxConcurrent: 1, maxItems: { visible: 1, background: 1 }, maxChars: 4000 })
    translator.request("one", "visible")
    translator.request("two", "visible")
    await vi.waitFor(() => expect(requests).toHaveLength(1))
    translator.stop()
    held.pending[0]?.release()
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(requests).toHaveLength(1)
    expect(settledCount).not.toHaveBeenCalled()
  })
})
