import { markerTokens, type View } from "../shared/protocol"

const WRAPPING_INLINE_TAGS = new Set(["a", "abbr", "b", "cite", "dfn", "em", "i", "mark", "q", "s", "small", "span", "strong", "sub", "sup", "time", "u"])
const PRESERVED_INLINE_TAGS = new Set(["code", "kbd", "samp", "var", "img", "svg", "br", "input", "button", "select", "math"])
const EXCLUDED_SELECTOR = [
  "script", "style", "noscript", "textarea", "pre", "code", "kbd", "samp", "var", "svg", "math", "button", "select",
  "[contenteditable]:not([contenteditable='false'])", "[translate='no']", ".notranslate", "[hidden]", "[data-seagull-ui]",
].join(", ")
const LETTER = /\p{L}/u
const NON_SPACE = /\S/
const MARKER = /<\/?\d+\/?>/

type Piece =
  | { kind: "text"; node: Text }
  | { kind: "wrap"; element: Element; content: Element; pieces: Piece[] }
  | { kind: "opaque"; element: Element }

type TextSlot = { nodes: Text[]; insert: (text: Text) => void }
type Marker = { token: string; plain: string }
type Rendering = { node: Text; original: string; translated: string }

export type SerializedBlock = {
  element: Element
  marked: string
  original: string
  slots: TextSlot[]
  markers: Marker[]
  originals: Map<Text, string>
  rendering: Rendering[]
  view: View
}

export type ApplyResult = { ok: true; translatedText: Text[] } | { ok: false; error: { kind: "marker-mismatch" } }

export function collectBlockElements(root: ParentNode & Node): Element[] {
  const rootElement = root instanceof Element ? root : root.parentElement
  if (rootElement?.closest(EXCLUDED_SELECTOR)) return []
  const verdicts = new Map<Element, boolean>()
  for (const text of textNodesWithLetters(root)) {
    const owner = owningBlock(text)
    if (owner && !verdicts.has(owner)) verdicts.set(owner, isTranslatable(owner))
  }
  return [...verdicts].filter(([, translatable]) => translatable).map(([element]) => element).sort(byDocumentOrder)
}

export function serializeBlock(element: Element): SerializedBlock | null {
  const pieces = trimOpaqueEdges(piecesOf(element))
  if (pieces.length === 0) return null
  const { slots, markers } = layoutOf(pieces)
  const slotTexts = slots.map((slot) => slot.nodes.map((node) => node.data).join(""))
  if (slotTexts.some((text) => MARKER.test(text))) return null
  return {
    element,
    marked: collapseSpaces(interleave(slotTexts, markers.map((marker) => marker.token))),
    original: collapseSpaces(interleave(slotTexts, markers.map((marker) => marker.plain))),
    slots,
    markers,
    originals: new Map(slots.flatMap((slot) => slot.nodes.map((node) => [node, node.data] as const))),
    rendering: [],
    view: "original",
  }
}

export function applyTranslation(block: SerializedBlock, markedTranslation: string): ApplyResult {
  if (!keepsMarkers(block.marked, markedTranslation)) return { ok: false, error: { kind: "marker-mismatch" } }
  const segments = markedTranslation.split(MARKER)
  block.slots.forEach((slot, index) => {
    if (segments[index] && slot.nodes.length === 0) addTextNode(block, slot)
  })
  block.rendering = block.slots.flatMap((slot, index) => renderSlot(block, slot, segments[index] ?? ""))
  setBlockView(block, "translated")
  return { ok: true, translatedText: block.rendering.map((rendering) => rendering.node) }
}

export function keepsMarkers(marked: string, markedTranslation: string): boolean {
  const expected = markerTokens(marked)
  const found = markerTokens(markedTranslation)
  return found.length === expected.length && found.every((token, index) => token === expected[index])
}

export function setBlockView(block: SerializedBlock, view: View): void {
  block.view = view
  for (const rendering of block.rendering) {
    const expected = view === "translated" ? rendering.translated : rendering.original
    if (rendering.node.data !== expected) rendering.node.data = expected
  }
}

export function isShowingExpected(block: SerializedBlock): boolean {
  return block.rendering.every((rendering) => {
    const expected = block.view === "translated" ? rendering.translated : rendering.original
    return block.element.contains(rendering.node) && rendering.node.data === expected
  })
}

function textNodesWithLetters(root: Node): Text[] {
  const ownerDocument = root.ownerDocument ?? document
  const walker = ownerDocument.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode: (node) => {
      if (node instanceof Element) return node.matches(EXCLUDED_SELECTOR) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP
      return node instanceof Text && LETTER.test(node.data) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP
    },
  })
  const texts: Text[] = []
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node instanceof Text) texts.push(node)
  }
  return texts
}

function owningBlock(text: Text): Element | null {
  let element = text.parentElement
  while (element && isWrappingInline(element) && element.parentElement) element = element.parentElement
  return element
}

function isTranslatable(element: Element): boolean {
  return !element.closest(EXCLUDED_SELECTOR) && element.checkVisibility({ visibilityProperty: true })
}

function isWrappingInline(element: Element): boolean {
  return WRAPPING_INLINE_TAGS.has(element.localName) && !element.matches(EXCLUDED_SELECTOR)
}

function byDocumentOrder(first: Element, second: Element): number {
  return first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1
}

function piecesOf(parent: Element): Piece[] {
  return [...parent.childNodes].flatMap((node): Piece[] => {
    if (node instanceof Text) return [{ kind: "text", node }]
    if (!(node instanceof Element)) return []
    const texts = isWrappingInline(node) ? wrappedTexts(node) : []
    if (!texts.some((text) => NON_SPACE.test(text.data))) return [{ kind: "opaque", element: node }]
    const content = innermostLoneWrapper(node)
    return [{ kind: "wrap", element: node, content, pieces: piecesOf(content) }]
  })
}

function innermostLoneWrapper(element: Element): Element {
  const meaningful = [...element.childNodes].filter((node) => node instanceof Element || (node instanceof Text && NON_SPACE.test(node.data)))
  const [only] = meaningful
  if (meaningful.length !== 1 || !(only instanceof Element) || !isWrappingInline(only)) return element
  return innermostLoneWrapper(only)
}

function wrappedTexts(element: Element): Text[] {
  return [...element.childNodes].flatMap((node) => {
    if (node instanceof Text) return [node]
    if (node instanceof Element && isWrappingInline(node)) return wrappedTexts(node)
    return []
  })
}

function trimOpaqueEdges(pieces: Piece[]): Piece[] {
  const hasContent = (piece: Piece) => piece.kind === "wrap" || (piece.kind === "text" && NON_SPACE.test(piece.node.data))
  const first = pieces.findIndex(hasContent)
  if (first === -1) return []
  return pieces.slice(first, pieces.findLastIndex(hasContent) + 1)
}

function layoutOf(pieces: Piece[]): { slots: TextSlot[]; markers: Marker[] } {
  const firstNode = pieces[0]?.kind === "text" ? pieces[0].node : pieces[0]?.element
  const slots: TextSlot[] = [{ nodes: [], insert: (text) => firstNode?.before(text) }]
  const markers: Marker[] = []
  let elementCount = 0
  const lay = (levelPieces: Piece[]) => {
    for (const piece of levelPieces) {
      if (piece.kind === "text") {
        slots.at(-1)?.nodes.push(piece.node)
        continue
      }
      const number = elementCount++
      const after = (text: Text) => piece.element.after(text)
      if (piece.kind === "wrap") {
        markers.push({ token: `<${number}>`, plain: "" })
        slots.push({ nodes: [], insert: (text) => piece.content.prepend(text) })
        lay(piece.pieces)
        markers.push({ token: `</${number}>`, plain: "" })
        slots.push({ nodes: [], insert: after })
        continue
      }
      markers.push({ token: `<${number}/>`, plain: PRESERVED_INLINE_TAGS.has(piece.element.localName) ? (piece.element.textContent ?? "") : " " })
      slots.push({ nodes: [], insert: after })
    }
  }
  lay(pieces)
  return { slots, markers }
}

function addTextNode(block: SerializedBlock, slot: TextSlot): void {
  const text = block.element.ownerDocument.createTextNode("")
  slot.insert(text)
  slot.nodes.push(text)
  block.originals.set(text, "")
}

function renderSlot(block: SerializedBlock, slot: TextSlot, translated: string): Rendering[] {
  const originalOf = (node: Text) => block.originals.get(node) ?? ""
  const receiver = slot.nodes.find((node) => NON_SPACE.test(originalOf(node))) ?? slot.nodes[0]
  return slot.nodes.map((node) => ({ node, original: originalOf(node), translated: node === receiver ? translated : "" }))
}

function interleave(texts: string[], separators: string[]): string {
  return texts.map((text, index) => text + (separators[index] ?? "")).join("")
}

function collapseSpaces(text: string): string {
  return text.replace(/\s+/g, " ").trim()
}
