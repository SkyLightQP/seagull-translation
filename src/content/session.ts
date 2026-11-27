import { isMostlyTargetScript } from "../shared/languages"
import type { HostItemResult, HostRequest, HostResponse, LangCode, PageStatus, Settings, Term, TranslateError, View, VocabEntry } from "../shared/protocol"
import { applyTranslation, collectBlockElements, isShowingExpected, keepsMarkers, serializeBlock, setBlockView, type SerializedBlock } from "./blocks"
import { createHoverLayer, findTermRanges } from "./hover"
import { createPageTranslator, type Priority, type TranslationOutcome } from "./page-translator"

type BlockTranslation = { sourceLang: LangCode; markedTranslation: string; terms: Term[] }

type BlockState =
  | { kind: "pending" }
  | { kind: "translated"; result: BlockTranslation }
  | { kind: "skipped"; reason: "already-target-lang" }
  | { kind: "failed"; error: TranslateError }

type BlockRecord = { id: number; element: Element; block: SerializedBlock; state: BlockState; rewriteTimes: number[] }

export type Session = {
  status(): PageStatus
  setView(view: View): void
  retryFailed(): void
  revealTerm(term: string): void
  stop(): void
  abandon(): void
}

export type SessionOptions = {
  document: Document
  settings: Settings
  send: (request: HostRequest) => Promise<HostResponse>
  onStatus: (status: PageStatus) => void
}

const STATUS_INTERVAL_MS = 200
const REWRITE_WINDOW_MS = 1000
const MAX_REWRITES_IN_WINDOW = 3
const VISIBILITY_ATTRIBUTES = ["open", "hidden", "style", "class", "aria-hidden", "aria-expanded"]
const RESCAN_DELAY_MS = 200

export function startSession(options: SessionOptions): Session {
  const { document, settings } = options
  const records = new Map<Element, BlockRecord>()
  const waitingByText = new Map<string, Set<BlockRecord>>()
  const hover = createHoverLayer(document)
  let view: View = "translated"
  let fatalError: TranslateError | null = null
  let nextBlockId = 0
  let statusTimer: ReturnType<typeof setTimeout> | null = null
  const rescanRoots = new Set<Element>()
  let rescanTimer: ReturnType<typeof setTimeout> | null = null

  const translator = createPageTranslator({
    send: options.send,
    targetLang: settings.targetLang,
    sourceLang: settings.sourceLang,
    pageLangHint: document.documentElement.lang || null,
    onSettled: settleText,
    onFatal: (error) => {
      fatalError = error
      scheduleStatus()
    },
  })
  const nearViewport = typeof IntersectionObserver === "function" ? new IntersectionObserver(promoteVisibleBlocks, { rootMargin: "100% 0px" }) : null
  const pageChanges = new MutationObserver(followPageChanges)

  const root = document.body ?? document.documentElement
  for (const element of collectBlockElements(root)) register(element)
  pageChanges.observe(root, { childList: true, characterData: true, subtree: true, attributeFilter: VISIBILITY_ATTRIBUTES })
  scheduleStatus()

  function register(element: Element): void {
    if (records.has(element)) return
    const block = serializeBlock(element)
    if (!block) return
    const record: BlockRecord = { id: nextBlockId++, element, block, state: { kind: "pending" }, rewriteTimes: [] }
    records.set(element, record)
    if (isMostlyTargetScript(block.original, settings.targetLang)) {
      record.state = { kind: "skipped", reason: "already-target-lang" }
      return
    }
    awaitTranslation(record, isNearViewport(element) ? "visible" : "background")
  }

  function awaitTranslation(record: BlockRecord, priority: Priority): void {
    record.state = { kind: "pending" }
    const waiting = waitingByText.get(record.block.marked) ?? new Set<BlockRecord>()
    waitingByText.set(record.block.marked, waiting.add(record))
    nearViewport?.observe(record.element)
    translator.request(record.block.marked, priority)
  }

  function settleText(text: string, outcome: TranslationOutcome): void {
    const waiting = waitingByText.get(text)
    if (!waiting) return
    if (outcome.kind === "translated" && !keepsMarkers(text, outcome.result.translation)) return translator.reject(text, { kind: "marker-mismatch" })
    waitingByText.delete(text)
    for (const record of waiting) applyOutcome(record, outcome)
    scheduleStatus()
  }

  function applyOutcome(record: BlockRecord, outcome: TranslationOutcome): void {
    nearViewport?.unobserve(record.element)
    if (outcome.kind === "failed") return markFailed(record, outcome.error)
    if (isAlreadyInTargetLang(record.block, outcome.result)) {
      record.state = { kind: "skipped", reason: "already-target-lang" }
      return
    }
    const translation: BlockTranslation = { sourceLang: outcome.result.sourceLang, markedTranslation: outcome.result.translation, terms: outcome.result.terms }
    if (!showTranslation(record, translation)) return markFailed(record, { kind: "marker-mismatch" })
    record.state = { kind: "translated", result: translation }
    if (view === "original") showOriginal(record)
  }

  function showTranslation(record: BlockRecord, translation: BlockTranslation): boolean {
    const applied = applyTranslation(record.block, translation.markedTranslation)
    if (!applied.ok) return false
    const termRanges = translation.terms.flatMap((term) => findTermRanges(applied.translatedText, term.translation).map((range) => ({ range, term })))
    hover.trackBlock(record.element, record.block.original, applied.translatedText, termRanges)
    return true
  }

  function showOriginal(record: BlockRecord): void {
    setBlockView(record.block, "original")
    hover.untrackBlock(record.element)
  }

  function markFailed(record: BlockRecord, error: TranslateError): void {
    showOriginal(record)
    record.state = { kind: "failed", error }
  }

  function isAlreadyInTargetLang(block: SerializedBlock, result: HostItemResult): boolean {
    return result.sourceLang === settings.targetLang || result.translation.trim() === block.marked
  }

  function isNearViewport(element: Element): boolean {
    const viewportHeight = document.documentElement.clientHeight
    const rect = element.getBoundingClientRect()
    return rect.bottom >= -viewportHeight && rect.top <= viewportHeight * 2
  }

  function promoteVisibleBlocks(entries: IntersectionObserverEntry[]): void {
    for (const entry of entries) {
      const record = records.get(entry.target)
      if (entry.isIntersecting && record?.state.kind === "pending") translator.request(record.block.marked, "visible")
    }
  }

  function followPageChanges(mutations: MutationRecord[]): void {
    scheduleRescan(mutations.filter((mutation) => mutation.type === "attributes").map((mutation) => mutation.target))
    const contentChanges = mutations.filter((mutation) => mutation.type !== "attributes")
    if (contentChanges.length === 0) return
    if (contentChanges.some((mutation) => mutation.removedNodes.length > 0)) forgetDetachedBlocks()
    const changedRecords = new Set<BlockRecord>()
    for (const mutation of contentChanges) {
      const record = recordContaining(mutation.target)
      if (record) changedRecords.add(record)
      if (mutation.type === "childList" && mutation.target instanceof Element) {
        for (const element of collectBlockElements(mutation.target)) register(element)
      }
    }
    for (const record of changedRecords) restoreRewrittenBlock(record)
    scheduleStatus()
  }

  function scheduleRescan(targets: Node[]): void {
    for (const target of targets) if (target instanceof Element) rescanRoots.add(target)
    if (rescanRoots.size === 0 || rescanTimer !== null) return
    rescanTimer = setTimeout(rescanRevealedContent, RESCAN_DELAY_MS)
  }

  function rescanRevealedContent(): void {
    rescanTimer = null
    const roots = [...rescanRoots].filter((element) => element.isConnected)
    rescanRoots.clear()
    const knownBlocks = records.size
    for (const revealed of roots) for (const element of collectBlockElements(revealed)) register(element)
    if (records.size > knownBlocks) scheduleStatus()
  }

  function forgetDetachedBlocks(): void {
    for (const record of records.values()) {
      if (record.element.isConnected) continue
      records.delete(record.element)
      nearViewport?.unobserve(record.element)
      showOriginal(record)
      const waiting = waitingByText.get(record.block.marked)
      waiting?.delete(record)
      if (waiting?.size === 0) waitingByText.delete(record.block.marked)
    }
  }

  function recordContaining(node: Node): BlockRecord | undefined {
    for (let element = node instanceof Element ? node : node.parentElement; element; element = element.parentElement) {
      const record = records.get(element)
      if (record) return record
    }
    return undefined
  }

  function restoreRewrittenBlock(record: BlockRecord): void {
    if (record.state.kind !== "translated" || isShowingExpected(record.block)) return
    const now = Date.now()
    record.rewriteTimes = [...record.rewriteTimes.filter((time) => now - time < REWRITE_WINDOW_MS), now]
    if (record.rewriteTimes.length >= MAX_REWRITES_IN_WINDOW) return markFailed(record, { kind: "bad-output", detail: "The page keeps rewriting this block" })
    showOriginal(record)
    const fresh = serializeBlock(record.element)
    if (!fresh) {
      records.delete(record.element)
      return
    }
    record.block = fresh
    awaitTranslation(record, "visible")
  }

  function scheduleStatus(): void {
    if (statusTimer !== null) return
    statusTimer = setTimeout(() => {
      statusTimer = null
      options.onStatus(status())
    }, STATUS_INTERVAL_MS)
  }

  function status(): PageStatus {
    const all = [...records.values()].filter((record) => record.element.isConnected)
    const counts = { pending: 0, translated: 0, skipped: 0, failed: 0 }
    for (const record of all) counts[record.state.kind]++
    return {
      active: true,
      total: all.length,
      translated: counts.translated,
      skipped: counts.skipped,
      failed: counts.failed,
      inFlight: translator.inFlightCount(),
      detectedSourceLang: mostCommonSourceLang(all),
      targetLang: settings.targetLang,
      view,
      fatalError,
      vocab: vocabularyOf(all),
    }
  }

  function setView(next: View): void {
    view = next
    hover.setEnabled(next === "translated")
    for (const record of records.values()) {
      if (record.state.kind !== "translated") continue
      if (next === "original") showOriginal(record)
      else showTranslation(record, record.state.result)
    }
    scheduleStatus()
  }

  function retryFailed(): void {
    const failedRecords = [...records.values()].filter((record) => record.state.kind === "failed")
    translator.retryFailed()
    for (const record of failedRecords) {
      record.rewriteTimes = []
      awaitTranslation(record, "background")
    }
    scheduleStatus()
  }

  function revealTerm(term: string): void {
    const wanted = term.toLowerCase()
    const record = [...records.values()].find(
      (candidate) => candidate.state.kind === "translated" && candidate.element.isConnected && candidate.state.result.terms.some((entry) => entry.term.toLowerCase() === wanted),
    )
    if (!record) return
    record.element.scrollIntoView({ behavior: "smooth", block: "center" })
    record.element.animate([{ backgroundColor: "rgb(255 214 102 / 0.7)" }, { backgroundColor: "transparent" }], { duration: 1600, easing: "ease-out" })
  }

  function stop(): void {
    abandon()
    for (const record of records.values()) setBlockView(record.block, "original")
  }

  function abandon(): void {
    translator.stop()
    pageChanges.disconnect()
    nearViewport?.disconnect()
    if (statusTimer !== null) clearTimeout(statusTimer)
    if (rescanTimer !== null) clearTimeout(rescanTimer)
    hover.destroy()
  }

  return { status, setView, retryFailed, revealTerm, stop, abandon }
}

function mostCommonSourceLang(records: BlockRecord[]): LangCode | null {
  const tally = new Map<LangCode, number>()
  for (const record of records) {
    if (record.state.kind !== "translated") continue
    const lang = record.state.result.sourceLang
    tally.set(lang, (tally.get(lang) ?? 0) + 1)
  }
  let best: LangCode | null = null
  for (const [lang, count] of tally) if (best === null || count > (tally.get(best) ?? 0)) best = lang
  return best
}

function vocabularyOf(records: BlockRecord[]): VocabEntry[] {
  const entries = new Map<string, VocabEntry>()
  for (const record of records) {
    if (record.state.kind !== "translated") continue
    for (const term of record.state.result.terms) {
      const key = term.term.toLowerCase()
      const existing = entries.get(key)
      if (existing) entries.set(key, { ...existing, count: existing.count + 1 })
      else entries.set(key, { ...term, count: 1, firstBlockId: record.id })
    }
  }
  return [...entries.values()]
}
