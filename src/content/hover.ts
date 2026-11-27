import type { Term } from "../shared/protocol"

export type TermRange = { range: Range; term: Term }

export type HoverLayer = {
  trackBlock(element: Element, original: string, textNodes: Text[], termRanges: TermRange[]): void
  untrackBlock(element: Element): void
  setEnabled(enabled: boolean): void
  destroy(): void
}

type TrackedBlock = { original: string; textNodes: Text[]; termRanges: TermRange[] }
type Point = { x: number; y: number }
type Pointer = Point & { target: EventTarget | null }
type TooltipContent = { heading: string; body: string; detail: string }

const HIGHLIGHT_NAME = "seagull-term"
const POINTER_GAP = 14
const VIEWPORT_MARGIN = 8

const TOOLTIP_STYLE = `
  .tip {
    position: fixed;
    max-width: min(420px, calc(100vw - 24px));
    padding: 8px 10px;
    border-radius: 8px;
    background: #1f2328;
    color: #f6f8fa;
    font: 13px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif;
    box-shadow: 0 6px 20px rgb(0 0 0 / 0.25);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  .tip[hidden] { display: none; }
  .heading { font-weight: 600; }
  .heading:empty, .detail:empty { display: none; }
  .detail { margin-top: 4px; color: #c9d1d9; }
`

export function findTermRanges(textNodes: Text[], termTranslation: string): Range[] {
  const firstNode = textNodes[0]
  if (!termTranslation || !firstNode) return []
  const joined = textNodes.map((node) => node.data).join("")
  const ranges: Range[] = []
  for (let start = joined.indexOf(termTranslation); start !== -1; start = joined.indexOf(termTranslation, start + termTranslation.length)) {
    const range = firstNode.ownerDocument.createRange()
    range.setStart(...locate(textNodes, start, "start"))
    range.setEnd(...locate(textNodes, start + termTranslation.length, "end"))
    ranges.push(range)
  }
  return ranges
}

export function createHoverLayer(document: Document): HoverLayer {
  const tracked = new Map<Element, TrackedBlock>()
  const highlight = typeof Highlight === "function" && typeof CSS !== "undefined" && CSS.highlights ? new Highlight() : null
  const highlightStyle = document.createElement("style")
  highlightStyle.setAttribute("data-seagull-ui", "")
  highlightStyle.textContent = `::highlight(${HIGHLIGHT_NAME}) { text-decoration: underline dotted 1.5px; text-underline-offset: 3px; }`
  const tooltip = createTooltip(document)
  let enabled = true
  let latestPointer: Pointer | null = null

  if (highlight) {
    CSS.highlights.set(HIGHLIGHT_NAME, highlight)
    document.head?.append(highlightStyle)
  }

  const onMouseMove = (event: MouseEvent) => {
    const frameAlreadyRequested = latestPointer !== null
    latestPointer = { x: event.clientX, y: event.clientY, target: event.target }
    if (!frameAlreadyRequested) requestAnimationFrame(showTooltipForPointer)
  }
  const onScroll = () => tooltip.hide()
  document.addEventListener("mousemove", onMouseMove, { passive: true })
  document.addEventListener("scroll", onScroll, { passive: true, capture: true })

  function showTooltipForPointer(): void {
    const pointer = latestPointer
    latestPointer = null
    const block = enabled && pointer ? trackedBlockAt(pointer.target) : undefined
    if (!pointer || !block || !isOverText(block.textNodes, pointer)) return tooltip.hide()
    const termRange = block.termRanges.find(({ range }) => rangeContainsPoint(range, pointer))
    if (termRange) tooltip.show({ heading: termRange.term.term, body: termRange.term.translation, detail: termRange.term.meaning }, pointer)
    else tooltip.show({ heading: "", body: block.original, detail: "" }, pointer)
  }

  function trackedBlockAt(target: EventTarget | null): TrackedBlock | undefined {
    for (let element = target instanceof Element ? target : null; element; element = element.parentElement) {
      const block = tracked.get(element)
      if (block) return block
    }
    return undefined
  }

  function trackBlock(element: Element, original: string, textNodes: Text[], termRanges: TermRange[]): void {
    untrackBlock(element)
    tracked.set(element, { original, textNodes, termRanges })
    for (const { range } of termRanges) highlight?.add(range)
  }

  function untrackBlock(element: Element): void {
    for (const { range } of tracked.get(element)?.termRanges ?? []) highlight?.delete(range)
    tracked.delete(element)
  }

  function setEnabled(next: boolean): void {
    enabled = next
    tooltip.hide()
    if (!highlight) return
    if (next) CSS.highlights.set(HIGHLIGHT_NAME, highlight)
    else CSS.highlights.delete(HIGHLIGHT_NAME)
  }

  function destroy(): void {
    document.removeEventListener("mousemove", onMouseMove)
    document.removeEventListener("scroll", onScroll, { capture: true })
    if (highlight) CSS.highlights.delete(HIGHLIGHT_NAME)
    highlightStyle.remove()
    tooltip.remove()
    tracked.clear()
  }

  return { trackBlock, untrackBlock, setEnabled, destroy }
}

function locate(textNodes: Text[], offset: number, edge: "start" | "end"): [Text, number] {
  let consumed = 0
  for (const node of textNodes) {
    const nodeEnd = consumed + node.data.length
    const inside = edge === "start" ? offset < nodeEnd : offset <= nodeEnd && node.data.length > 0
    if (inside) return [node, offset - consumed]
    consumed = nodeEnd
  }
  throw new RangeError(`Offset ${offset} is outside the text nodes`)
}

export function isOverText(textNodes: Text[], point: Point): boolean {
  const first = textNodes[0]
  const last = textNodes.at(-1)
  if (!first || !last) return false
  const range = first.ownerDocument.createRange()
  range.setStart(first, 0)
  range.setEnd(last, last.data.length)
  return rangeContainsPoint(range, point)
}

function rangeContainsPoint(range: Range, point: Point): boolean {
  return [...range.getClientRects()].some((rect) => point.x >= rect.left && point.x <= rect.right && point.y >= rect.top && point.y <= rect.bottom)
}

function createTooltip(document: Document) {
  const host = document.createElement("div")
  host.setAttribute("data-seagull-ui", "")
  host.style.cssText = "all: initial; position: fixed; inset: 0 auto auto 0; z-index: 2147483647; pointer-events: none;"
  const style = document.createElement("style")
  style.textContent = TOOLTIP_STYLE
  const tip = document.createElement("div")
  tip.className = "tip"
  tip.hidden = true
  const heading = document.createElement("div")
  heading.className = "heading"
  const body = document.createElement("div")
  const detail = document.createElement("div")
  detail.className = "detail"
  tip.append(heading, body, detail)
  host.attachShadow({ mode: "closed" }).append(style, tip)
  document.documentElement.append(host)

  function show(content: TooltipContent, pointer: Pointer): void {
    heading.textContent = content.heading
    body.textContent = content.body
    detail.textContent = content.detail
    tip.hidden = false
    const viewportWidth = document.documentElement.clientWidth
    const viewportHeight = document.documentElement.clientHeight
    const { width, height } = tip.getBoundingClientRect()
    const left = Math.max(VIEWPORT_MARGIN, Math.min(pointer.x + POINTER_GAP, viewportWidth - width - VIEWPORT_MARGIN))
    const fitsBelow = pointer.y + POINTER_GAP + height <= viewportHeight - VIEWPORT_MARGIN
    const top = fitsBelow ? pointer.y + POINTER_GAP : Math.max(VIEWPORT_MARGIN, pointer.y - POINTER_GAP - height)
    tip.style.left = `${left}px`
    tip.style.top = `${top}px`
  }

  return {
    show,
    hide: () => {
      tip.hidden = true
    },
    remove: () => host.remove(),
  }
}
