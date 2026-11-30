// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest"
import { applyTranslation, collectBlockElements, isShowingExpected, serializeBlock, setBlockView } from "../../src/content/blocks"

function html(markup: string): Element {
  document.body.innerHTML = markup
  const element = document.body.firstElementChild
  if (!element) throw new Error("markup has no element")
  return element
}

function serialized(markup: string) {
  const block = serializeBlock(html(markup))
  if (!block) throw new Error("block was not serialized")
  return block
}

const EMAIL_ARTICLE = `<div><span><a href="#title"><span><strong>Labs, streaming free (Sponsor)</strong></span></a><br><br><span>Labs stream live. <a href="#watch"><span>Watch free</span></a>.</span></span></div>`

beforeEach(() => {
  document.body.innerHTML = ""
})

describe("serializeBlock", () => {
  it("링크와 코드를 표식으로 직렬화한다", () => {
    const p = html(`<p>Read the <a href="/docs">docs</a> or run <code>npm i</code>.</p>`)
    expect(serializeBlock(p)?.marked).toBe("Read the <0>docs</0> or run <1/>.")
  })

  it("사람이 읽는 원문에는 표식 대신 코드 내용이 들어간다", () => {
    const p = html(`<p>Read the <a href="/docs">docs</a> or run <code>npm i</code>.</p>`)
    expect(serializeBlock(p)?.original).toBe("Read the docs or run npm i.")
  })

  it("중첩 인라인은 안쪽 요소도 표식으로 남긴다", () => {
    expect(serialized(`<p>x <a href="#">y <b>z</b></a></p>`).marked).toBe("x <0>y <1>z</1></0>")
  })

  it("텍스트 없이 하나만 감싸는 인라인 요소는 표식 하나로 합친다", () => {
    expect(serialized(`<p>x <a href="#"> <span><b>y</b></span> </a></p>`).marked).toBe("x <0>y</0>")
  })

  it("인라인 요소 안의 줄바꿈과 링크도 표식으로 남긴다", () => {
    const block = serialized(EMAIL_ARTICLE)
    expect(block.marked).toBe("<0><1>Labs, streaming free (Sponsor)</1><2/><3/><4>Labs stream live. <5>Watch free</5>.</4></0>")
  })

  it("공백은 하나로 줄이고 앞뒤 공백은 지운다", () => {
    expect(serialized(`<p>\n    Hello   <b>big</b>\n   world\n  </p>`).marked).toBe("Hello <0>big</0> world")
  })

  it("텍스트 앞뒤에만 있는 보존 요소는 표식에서 뺀다", () => {
    expect(serialized(`<p><img src="a.png"> Caption <br></p>`).marked).toBe("Caption")
  })

  it("블록 안의 다른 블록은 자리만 표식으로 남긴다", () => {
    expect(serialized(`<div>Intro <p>Nested paragraph</p> outro</div>`).marked).toBe("Intro <0/> outro")
  })

  it("부등호와 앰퍼샌드는 그대로 왕복한다", () => {
    const block = serialized(`<p>a < b && c > d</p>`)
    expect(block.marked).toBe("a < b && c > d")
    expect(applyTranslation(block, "a < b && c > d").ok).toBe(true)
    expect(block.element.textContent).toBe("a < b && c > d")
  })

  it("원문에 표식과 같은 글자가 있으면 직렬화하지 않는다", () => {
    expect(serializeBlock(html(`<p>use &lt;0&gt; here</p>`))).toBeNull()
  })
})

describe("applyTranslation", () => {
  it("번역을 적용해도 원래 링크 요소와 리스너가 그대로 남는다", () => {
    const p = html(`<p>Read the <a href="/docs">docs</a> now.</p>`)
    const link = p.querySelector("a")
    if (!link) throw new Error("no link")
    let clicked = 0
    link.addEventListener("click", () => clicked++)
    const block = serializeBlock(p)
    if (!block) throw new Error("no block")
    expect(applyTranslation(block, "지금 <0>문서</0>를 읽으세요.").ok).toBe(true)
    expect(p.querySelector("a")).toBe(link)
    expect(p.textContent).toBe("지금 문서를 읽으세요.")
    expect(link.textContent).toBe("문서")
    link.click()
    expect(clicked).toBe(1)
  })

  it("코드 요소는 번역 뒤에도 같은 노드와 내용이다", () => {
    const p = html(`<p>Read the <a href="/docs">docs</a> or run <code>npm i</code>.</p>`)
    const code = p.querySelector("code")
    const block = serializeBlock(p)
    if (!block) throw new Error("no block")
    expect(applyTranslation(block, "<0>문서</0>를 읽거나 <1/>을 실행하세요.").ok).toBe(true)
    expect(p.querySelector("code")).toBe(code)
    expect(code?.textContent).toBe("npm i")
    expect(p.textContent).toBe("문서를 읽거나 npm i을 실행하세요.")
  })

  it("인라인 요소 안의 제목 링크와 본문 링크에 각자 번역이 들어간다", () => {
    const div = html(EMAIL_ARTICLE)
    const [titleLink, bodyLink] = div.querySelectorAll("a")
    const block = serializeBlock(div)
    if (!block || !titleLink || !bodyLink) throw new Error("no block")
    expect(applyTranslation(block, "<0><1>실습, 무료 스트리밍 (스폰서)</1><2/><3/><4>실습이 생중계됩니다. <5>무료로 시청하세요</5>.</4></0>").ok).toBe(true)
    expect(titleLink.textContent).toBe("실습, 무료 스트리밍 (스폰서)")
    expect(bodyLink.textContent).toBe("무료로 시청하세요")
    expect(div.querySelectorAll("br")).toHaveLength(2)
    expect(div.textContent).toBe("실습, 무료 스트리밍 (스폰서)실습이 생중계됩니다. 무료로 시청하세요.")
  })

  it("요소 사이에 텍스트 노드가 없으면 새 텍스트 노드만 더한다", () => {
    const p = html(`<p><b>A</b><i>B</i></p>`)
    const childElements = [...p.children]
    const block = serializeBlock(p)
    if (!block) throw new Error("no block")
    expect(applyTranslation(block, "<0>가</0>와 <1>나</1>").ok).toBe(true)
    expect([...p.children]).toEqual(childElements)
    expect(p.textContent).toBe("가와 나")
  })

  it("표식 순서가 바뀌면 marker-mismatch이고 원문이 유지된다", () => {
    const p = html(`<p><b>A</b> and <i>B</i></p>`)
    const block = serializeBlock(p)
    if (!block) throw new Error("no block")
    expect(applyTranslation(block, "<1>B</1>와 <0>A</0>")).toEqual({ ok: false, error: { kind: "marker-mismatch" } })
    expect(p.textContent).toBe("A and B")
  })

  it("표식이 빠지면 marker-mismatch", () => {
    const block = serialized(`<p>Run <code>x</code> now</p>`)
    expect(applyTranslation(block, "지금 실행")).toEqual({ ok: false, error: { kind: "marker-mismatch" } })
  })

  it("같은 번역을 두 번 적용해도 텍스트 노드를 더 만들지 않는다", () => {
    const p = html(`<p>Read the <a href="/docs">docs</a></p>`)
    const block = serializeBlock(p)
    if (!block) throw new Error("no block")
    applyTranslation(block, "<0>문서</0>를 읽으세요")
    const nodeCount = p.childNodes.length
    applyTranslation(block, "<0>문서</0>를 읽으세요")
    expect(p.childNodes.length).toBe(nodeCount)
    expect(p.textContent).toBe("문서를 읽으세요")
  })

  it("번역문이 담긴 텍스트 노드를 문서 순서로 돌려준다", () => {
    const block = serialized(`<p>Read the <a href="/docs">docs</a> now.</p>`)
    const result = applyTranslation(block, "지금 <0>문서</0>를 읽으세요.")
    expect(result.ok && result.translatedText.map((text) => text.data).join("")).toBe("지금 문서를 읽으세요.")
  })
})

describe("setBlockView와 isShowingExpected", () => {
  it("원문 보기와 번역 보기를 오갈 수 있다", () => {
    const p = html(`<p>Read the <a href="/docs">docs</a> now.</p>`)
    const block = serializeBlock(p)
    if (!block) throw new Error("no block")
    applyTranslation(block, "지금 <0>문서</0>를 읽으세요.")
    setBlockView(block, "original")
    expect(p.textContent).toBe("Read the docs now.")
    setBlockView(block, "translated")
    expect(p.textContent).toBe("지금 문서를 읽으세요.")
  })

  it("사이트가 텍스트를 원문으로 되돌리면 기대와 다르다고 알린다", () => {
    const p = html(`<p>Hello world</p>`)
    const block = serializeBlock(p)
    if (!block) throw new Error("no block")
    applyTranslation(block, "안녕 세상")
    expect(isShowingExpected(block)).toBe(true)
    const text = p.firstChild
    if (!(text instanceof Text)) throw new Error("no text")
    text.data = "Hello world"
    expect(isShowingExpected(block)).toBe(false)
  })

  it("원문 보기 중에는 원문이 보이면 기대대로다", () => {
    const block = serialized(`<p>Hello world</p>`)
    applyTranslation(block, "안녕 세상")
    setBlockView(block, "original")
    expect(isShowingExpected(block)).toBe(true)
  })
})

describe("collectBlockElements", () => {
  it("텍스트를 직접 가진 가장 가까운 블록을 문서 순서로 모은다", () => {
    document.body.innerHTML = `<main><h1>Title</h1><div>Intro <p>Para <a href="#">link</a></p> outro</div><ul><li>One</li><li>Two</li></ul></main>`
    expect(collectBlockElements(document.body).map((element) => element.tagName)).toEqual(["H1", "DIV", "P", "LI", "LI"])
  })

  it("pre, script, notranslate, contenteditable, 숫자만 있는 블록은 수집하지 않는다", () => {
    document.body.innerHTML = [
      `<pre>const x = 1</pre>`,
      `<script>var y = 2</script>`,
      `<p class="notranslate">Keep me</p>`,
      `<p translate="no">Keep me too</p>`,
      `<div contenteditable="true"><p>Editable</p></div>`,
      `<p>12,345 / 67</p>`,
      `<p hidden>Hidden text</p>`,
      `<div style="display:none"><p>Invisible</p></div>`,
      `<p><code>only code</code></p>`,
      `<button>Click</button>`,
      `<p id="kept">Translate me</p>`,
    ].join("")
    expect(collectBlockElements(document.body).map((element) => element.id)).toEqual(["kept"])
  })
})
