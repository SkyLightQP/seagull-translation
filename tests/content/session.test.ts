// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest"
import { createContentController, type ContentController } from "../../src/content/controller"
import { startSession, type Session } from "../../src/content/session"
import { asLangCode, DEFAULT_SETTINGS, type HostRequest, type HostResponse, type Term } from "../../src/shared/protocol"

const translations: Record<string, { translation: string; terms?: Term[] }> = {
  "Hello world": { translation: "안녕 세상" },
  "Use the API.": { translation: "API를 쓰세요.", terms: [{ term: "API", translation: "API", meaning: "프로그램끼리 소통하는 규약" }] },
  "The api is fast.": { translation: "그 api는 빠릅니다.", terms: [{ term: "api", translation: "api", meaning: "다른 설명" }] },
  "Read the <0>docs</0>.": { translation: "<0>문서</0>를 읽으세요." },
}

function fakeSend() {
  return vi.fn(async (request: HostRequest): Promise<HostResponse> => ({
    ok: true,
    items: request.items.map((item) => ({
      id: item.id,
      sourceLang: asLangCode("en"),
      translation: translations[item.text]?.translation ?? `번역:${item.text}`,
      terms: translations[item.text]?.terms ?? [],
    })),
  }))
}

function page(markup: string): Document {
  document.body.innerHTML = markup
  return document
}

const sessions: Session[] = []
const controllers: ContentController[] = []

function controllerWith(send: ReturnType<typeof fakeSend>) {
  const controller = createContentController({ document, loadSettings: async () => DEFAULT_SETTINGS, send, broadcast: vi.fn() })
  controllers.push(controller)
  return controller
}

function start(markup: string, send = fakeSend()) {
  const onStatus = vi.fn()
  const session = startSession({ document: page(markup), settings: DEFAULT_SETTINGS, send, onStatus })
  sessions.push(session)
  return { session, send, onStatus }
}

afterEach(() => {
  for (const session of sessions.splice(0)) session.stop()
  for (const controller of controllers.splice(0)) controller.stop()
  document.body.innerHTML = ""
})

describe("createContentController", () => {
  it("start 전에 get-status를 받으면 비활성 상태를 돌려주고 send를 부르지 않는다", async () => {
    page(`<p>Hello world</p>`)
    const send = fakeSend()
    const controller = controllerWith(send)
    expect(await controller.handlePopupCommand({ type: "get-status" })).toMatchObject({ active: false })
    expect(send).not.toHaveBeenCalled()
  })

  it("start를 받으면 설정을 읽어 번역을 시작하고 두 번째 start는 무시한다", async () => {
    page(`<p>Hello world</p>`)
    const send = fakeSend()
    const controller = controllerWith(send)
    void controller.handlePopupCommand({ type: "start" })
    void controller.handlePopupCommand({ type: "start" })
    await vi.waitFor(async () => expect(await controller.handlePopupCommand({ type: "get-status" })).toMatchObject({ active: true, translated: 1 }))
    expect(send).toHaveBeenCalledTimes(1)
    expect(document.body.textContent).toBe("안녕 세상")
  })

  it("설정을 읽는 동안 받은 start에도 비활성 상태가 아니라 시작된 세션의 상태로 답한다", async () => {
    page(`<p>Hello world</p>`)
    const controller = controllerWith(fakeSend())
    const replies = await Promise.all([controller.handlePopupCommand({ type: "start" }), controller.handlePopupCommand({ type: "start" })])
    expect(replies).toEqual([expect.objectContaining({ active: true, total: 1 }), expect.objectContaining({ active: true, total: 1 })])
  })

  it.each(["start", "retry-failed"] as const)("치명적 오류로 멈춘 뒤 %s를 받으면 새로고침 없이 세션을 처음부터 다시 시작한다", async (type) => {
    page(`<p>Hello world</p>`)
    let hostInstalled = false
    const translate = fakeSend()
    const send = vi.fn(async (request: HostRequest): Promise<HostResponse> => (hostInstalled ? translate(request) : { ok: false, error: { kind: "host-missing" } }))
    const controller = controllerWith(send)
    await controller.handlePopupCommand({ type: "start" })
    await vi.waitFor(async () => expect((await controller.handlePopupCommand({ type: "get-status" })).fatalError).toEqual({ kind: "host-missing" }))
    hostInstalled = true
    expect(await controller.handlePopupCommand({ type })).toMatchObject({ active: true, fatalError: null })
    await vi.waitFor(async () => expect(await controller.handlePopupCommand({ type: "get-status" })).toMatchObject({ translated: 1, fatalError: null }))
  })

  it("확장을 다시 로드해 컨텍스트가 무효화되면 번역한 글은 두고 세션을 멈추며 새 블록이 생겨도 더 보내지 않는다", async () => {
    page(`<p>Hello world</p>`)
    let extensionAlive = true
    const translate = fakeSend()
    const send = vi.fn(async (request: HostRequest): Promise<HostResponse> => {
      if (!extensionAlive) throw new Error("Extension context invalidated.")
      return translate(request)
    })
    const broadcast = vi.fn(() => {
      if (!extensionAlive) throw new Error("Extension context invalidated.")
    })
    const controller = createContentController({ document, loadSettings: async () => DEFAULT_SETTINGS, send, broadcast })
    await controller.handlePopupCommand({ type: "start" })
    await vi.waitFor(() => expect(document.body.textContent).toBe("안녕 세상"))
    extensionAlive = false
    document.body.insertAdjacentHTML("beforeend", "<p>New paragraph</p>")
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2))
    await new Promise((resolve) => setTimeout(resolve, 300))
    document.body.insertAdjacentHTML("beforeend", "<p>Another paragraph</p>")
    await new Promise((resolve) => setTimeout(resolve, 300))
    expect(send).toHaveBeenCalledTimes(2)
    expect(await controller.handlePopupCommand({ type: "get-status" })).toMatchObject({ active: false })
    expect(document.body.firstElementChild?.textContent).toBe("안녕 세상")
    controller.stop()
  })
})

describe("startSession", () => {
  it("이미 한국어인 페이지는 send 없이 완료 상태가 된다", async () => {
    const { session, send } = start(`<p>이미 한국어로 쓴 문서입니다.</p><p>두 번째 문단입니다.</p>`)
    await vi.waitFor(() => expect(session.status()).toMatchObject({ total: 2, skipped: 2, inFlight: 0 }))
    expect(send).not.toHaveBeenCalled()
  })

  it("같은 문장이 두 블록에 있으면 한 번 보내고 둘 다 번역한다", async () => {
    const { session, send } = start(`<p>Hello world</p><div><p>Hello world</p></div>`)
    await vi.waitFor(() => expect(session.status()).toMatchObject({ total: 2, translated: 2 }))
    const sentTexts = send.mock.calls.flatMap(([request]) => request.items.map((item) => item.text))
    expect(sentTexts).toEqual(["Hello world"])
    expect([...document.querySelectorAll("p")].map((p) => p.textContent)).toEqual(["안녕 세상", "안녕 세상"])
  })

  it("모델이 원문을 그대로 돌려주면 skipped로 센다", async () => {
    const send = vi.fn(async (request: HostRequest): Promise<HostResponse> => ({
      ok: true,
      items: request.items.map((item) => ({ id: item.id, sourceLang: asLangCode("ko"), translation: item.text, terms: [] })),
    }))
    const { session } = start(`<p>Bonjour le monde</p>`, send)
    await vi.waitFor(() => expect(session.status()).toMatchObject({ total: 1, skipped: 1, translated: 0 }))
  })

  it("용어는 대소문자를 무시하고 합쳐 등장 횟수를 센다", async () => {
    const { session } = start(`<p>Use the API.</p><p>The api is fast.</p>`)
    await vi.waitFor(() => expect(session.status()).toMatchObject({ translated: 2 }))
    expect(session.status().vocab).toEqual([{ term: "API", translation: "API", meaning: "프로그램끼리 소통하는 규약", count: 2, firstBlockId: 0 }])
    expect(session.status().detectedSourceLang).toBe("en")
  })

  it("사이트가 텍스트를 원문으로 되돌리면 send 없이 다시 적용한다", async () => {
    const { session, send } = start(`<p>Hello world</p>`)
    await vi.waitFor(() => expect(session.status()).toMatchObject({ translated: 1 }))
    const paragraph = document.querySelector("p")
    const textNode = paragraph?.firstChild
    if (!(textNode instanceof Text)) throw new Error("no text node")
    textNode.data = "Hello world"
    await vi.waitFor(() => expect(paragraph?.textContent).toBe("안녕 세상"))
    expect(send).toHaveBeenCalledTimes(1)
  })

  it("번역 뒤 새로 추가된 블록도 번역한다", async () => {
    const { session } = start(`<p>Hello world</p>`)
    await vi.waitFor(() => expect(session.status()).toMatchObject({ translated: 1 }))
    const added = document.createElement("p")
    added.textContent = "Use the API."
    document.body.append(added)
    await vi.waitFor(() => expect(added.textContent).toBe("API를 쓰세요."))
    expect(session.status()).toMatchObject({ total: 2, translated: 2 })
  })

  it("hidden이 풀려 드러난 내용도 번역한다", async () => {
    const { session } = start(`<p>Hello world</p><div hidden><p>Use the API.</p></div>`)
    await vi.waitFor(() => expect(session.status()).toMatchObject({ total: 1, translated: 1 }))
    document.querySelector("div")?.removeAttribute("hidden")
    await vi.waitFor(() => expect(session.status()).toMatchObject({ total: 2, translated: 2 }))
  })

  it("class가 바뀌어 드러난 내용도 번역한다", async () => {
    const { session } = start(`<style>.collapsed { display: none; }</style><p>Hello world</p><div class="collapsed"><p>Use the API.</p></div>`)
    await vi.waitFor(() => expect(session.status()).toMatchObject({ total: 1, translated: 1 }))
    document.querySelector("div")?.classList.remove("collapsed")
    await vi.waitFor(() => expect(session.status()).toMatchObject({ total: 2, translated: 2 }))
  })

  it("원문 보기로 바꾸면 모든 블록이 원문이 되고 send를 부르지 않는다", async () => {
    const { session, send } = start(`<p>Hello world</p><p>Read the <a href="/docs">docs</a>.</p>`)
    await vi.waitFor(() => expect(session.status()).toMatchObject({ translated: 2 }))
    const sendCalls = send.mock.calls.length
    session.setView("original")
    expect(document.body.textContent).toBe("Hello worldRead the docs.")
    expect(session.status().view).toBe("original")
    session.setView("translated")
    expect(document.body.textContent).toBe("안녕 세상문서를 읽으세요.")
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(send.mock.calls.length).toBe(sendCalls)
  })

  it("표식이 어긋난 번역은 그 블록만 실패하고 원문을 유지한다", async () => {
    const send = vi.fn(async (request: HostRequest): Promise<HostResponse> => ({
      ok: true,
      items: request.items.map((item) => ({ id: item.id, sourceLang: asLangCode("en"), translation: item.text.includes("<0>") ? "표식 없음" : "안녕 세상", terms: [] })),
    }))
    const { session } = start(`<p>Read the <a href="/docs">docs</a>.</p><p>Hello world</p>`, send)
    await vi.waitFor(() => expect(session.status()).toMatchObject({ translated: 1, failed: 1 }))
    expect(document.querySelector("p")?.textContent).toBe("Read the docs.")
  })

  it("표식이 어긋난 번역은 캐시하지 않아서 재시도하면 다시 보내 복구한다", async () => {
    let keepsMarkers = false
    const send = vi.fn(async (request: HostRequest): Promise<HostResponse> => ({
      ok: true,
      items: request.items.map((item) => ({
        id: item.id,
        sourceLang: asLangCode("en"),
        translation: item.text.includes("<0>") ? (keepsMarkers ? "<0>문서</0>를 읽으세요." : "문서를 읽으세요.") : "안녕 세상",
        terms: [],
      })),
    }))
    const { session } = start(`<p>Read the <a href="/docs">docs</a>.</p><p>Hello world</p>`, send)
    await vi.waitFor(() => expect(session.status()).toMatchObject({ translated: 1, failed: 1 }))
    keepsMarkers = true
    session.retryFailed()
    await vi.waitFor(() => expect(session.status()).toMatchObject({ translated: 2, failed: 0 }))
    const markedSends = send.mock.calls.flatMap(([request]) => request.items.filter((item) => item.text.includes("<0>")))
    expect(markedSends).toHaveLength(3)
  })

  it("화면에서 빠진 블록은 상태의 전체 수와 실패 수에서 빠진다", async () => {
    const send = vi.fn(async (request: HostRequest): Promise<HostResponse> => ({
      ok: true,
      items: request.items.map((item) => ({ id: item.id, sourceLang: asLangCode("en"), translation: item.text.includes("<0>") ? "표식 없음" : "안녕 세상", terms: [] })),
    }))
    const { session } = start(`<p>Hello world</p><section><p>Read the <a href="/docs">docs</a>.</p></section>`, send)
    await vi.waitFor(() => expect(session.status()).toMatchObject({ total: 2, translated: 1, failed: 1 }))
    document.querySelector("section")?.remove()
    expect(session.status()).toMatchObject({ total: 1, translated: 1, failed: 0 })
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(session.status()).toMatchObject({ total: 1, translated: 1, failed: 0 })
  })

  it("단어장은 화면에 남은 번역 블록의 용어만 담는다", async () => {
    const { session } = start(`<p>Hello world</p><section><p>Use the API.</p></section>`)
    await vi.waitFor(() => expect(session.status().vocab).toHaveLength(1))
    document.querySelector("section")?.remove()
    expect(session.status().vocab).toEqual([])
  })

  it("빠졌다가 다시 붙은 블록은 원문 기준으로 다시 번역된다", async () => {
    const { session, send } = start(`<p>Hello world</p>`)
    await vi.waitFor(() => expect(session.status()).toMatchObject({ translated: 1 }))
    const paragraph = document.querySelector("p")
    if (!paragraph) throw new Error("no paragraph")
    paragraph.remove()
    await new Promise((resolve) => setTimeout(resolve, 10))
    document.body.append(paragraph)
    await vi.waitFor(() => expect(session.status()).toMatchObject({ total: 1, translated: 1, skipped: 0 }))
    expect(paragraph.textContent).toBe("안녕 세상")
    expect(send).toHaveBeenCalledTimes(1)
  })

  it("치명적 오류는 상태에 남고 번역을 멈춘다", async () => {
    const send = vi.fn(async (): Promise<HostResponse> => ({ ok: false, error: { kind: "host-missing" } }))
    const { session } = start(`<p>Hello world</p>`, send)
    await vi.waitFor(() => expect(session.status().fatalError).toEqual({ kind: "host-missing" }))
    expect(document.body.textContent).toBe("Hello world")
  })

  it("stop은 번역을 원문으로 되돌린다", async () => {
    const { session } = start(`<p>Hello world</p>`)
    await vi.waitFor(() => expect(session.status()).toMatchObject({ translated: 1 }))
    session.stop()
    expect(document.body.textContent).toBe("Hello world")
  })

  it("상태 변화는 onStatus로 묶어서 알린다", async () => {
    const { onStatus } = start(`<p>Hello world</p><p>Use the API.</p>`)
    await vi.waitFor(() => expect(onStatus).toHaveBeenLastCalledWith(expect.objectContaining({ translated: 2 })))
    expect(onStatus.mock.calls.length).toBeLessThanOrEqual(3)
  })
})
