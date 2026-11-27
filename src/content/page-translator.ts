import { isFatalError, type HostItemResult, type HostRequest, type HostResponse, type LangCode, type SourceLangSetting, type TranslateError } from "../shared/protocol"

export type Priority = "visible" | "background"

export type TranslationOutcome = { kind: "translated"; result: HostItemResult } | { kind: "failed"; error: TranslateError }

export type TranslatorLimits = { maxConcurrent: number; maxItems: number; maxChars: number }

export type PageTranslator = {
  request(text: string, priority: Priority): void
  reject(text: string, error: TranslateError): void
  cached(text: string): HostItemResult | undefined
  retryFailed(): void
  inFlightCount(): number
  stop(): void
}

export type PageTranslatorOptions = {
  send: (request: HostRequest) => Promise<HostResponse>
  targetLang: LangCode
  sourceLang: SourceLangSetting
  pageLangHint: string | null
  onSettled: (text: string, outcome: TranslationOutcome) => void
  onFatal: (error: TranslateError) => void
  limits?: TranslatorLimits
}

const DEFAULT_LIMITS: TranslatorLimits = { maxConcurrent: 3, maxItems: 20, maxChars: 4000 }
const MAX_ATTEMPTS = 2

export function createPageTranslator(options: PageTranslatorOptions): PageTranslator {
  const limits = options.limits ?? DEFAULT_LIMITS
  const cache = new Map<string, { result: HostItemResult; priority: Priority }>()
  const queues: Record<Priority, Set<string>> = { visible: new Set(), background: new Set() }
  const inFlight = new Map<string, Priority>()
  const failed = new Map<string, TranslateError>()
  const attempts = new Map<string, number>()
  const markerOrderRetries = new Set<string>()
  let runningBatches = 0
  let pumpScheduled = false
  let stopped = false

  function request(text: string, priority: Priority): void {
    if (stopped) return
    const cachedEntry = cache.get(text)
    if (cachedEntry) return options.onSettled(text, { kind: "translated", result: cachedEntry.result })
    const failure = failed.get(text)
    if (failure) return options.onSettled(text, { kind: "failed", error: failure })
    if (inFlight.has(text) || queues.visible.has(text)) return
    if (priority === "background" && queues.background.has(text)) return
    queues.background.delete(text)
    enqueue(text, priority)
  }

  function enqueue(text: string, priority: Priority): void {
    queues[priority].add(text)
    if (pumpScheduled) return
    pumpScheduled = true
    queueMicrotask(pump)
  }

  function pump(): void {
    pumpScheduled = false
    while (!stopped && runningBatches < limits.maxConcurrent) {
      const batch = takeBatch()
      if (batch.length === 0) return
      void sendBatch(batch)
    }
  }

  function takeBatch(): { text: string; priority: Priority }[] {
    const batch: { text: string; priority: Priority }[] = []
    let chars = 0
    for (const entry of queuedInPriorityOrder()) {
      const fits = batch.length < limits.maxItems && (batch.length === 0 || chars + entry.text.length <= limits.maxChars)
      if (!fits) break
      batch.push(entry)
      chars += entry.text.length
    }
    for (const { text, priority } of batch) queues[priority].delete(text)
    return batch
  }

  function* queuedInPriorityOrder(): Generator<{ text: string; priority: Priority }> {
    for (const text of queues.visible) yield { text, priority: "visible" }
    for (const text of queues.background) yield { text, priority: "background" }
  }

  async function sendBatch(batch: { text: string; priority: Priority }[]): Promise<void> {
    runningBatches++
    for (const { text, priority } of batch) inFlight.set(text, priority)
    const response = await options.send(requestFor(batch.map((entry) => entry.text))).catch(
      (error: unknown): HostResponse => ({ ok: false, error: { kind: "bad-output", detail: String(error) } }),
    )
    runningBatches--
    for (const { text } of batch) inFlight.delete(text)
    if (stopped) return
    settleBatch(batch, response)
    pump()
  }

  function requestFor(texts: string[]): HostRequest {
    return {
      type: "translate",
      targetLang: options.targetLang,
      sourceLang: options.sourceLang,
      pageLangHint: options.pageLangHint,
      items: texts.map((text, id) => (markerOrderRetries.has(text) ? { id, text, markerOrderRetry: true } : { id, text })),
    }
  }

  function settleBatch(batch: { text: string; priority: Priority }[], response: HostResponse): void {
    if (!response.ok && isFatalError(response.error)) return haltOnFatal(response.error)
    const resultById = new Map(response.ok ? response.items.map((item) => [item.id, item]) : [])
    const batchError: TranslateError = response.ok ? { kind: "bad-output", detail: "Item missing from the response" } : response.error
    batch.forEach(({ text, priority }, id) => {
      const result = resultById.get(id)
      if (result) settleSuccess(text, priority, result)
      else settleFailure(text, priority, batchError)
    })
  }

  function settleSuccess(text: string, priority: Priority, result: HostItemResult): void {
    cache.set(text, { result, priority })
    options.onSettled(text, { kind: "translated", result })
  }

  function reject(text: string, error: TranslateError): void {
    const rejected = cache.get(text)
    if (stopped || !rejected) return
    cache.delete(text)
    if (error.kind === "marker-mismatch") markerOrderRetries.add(text)
    settleFailure(text, rejected.priority, error)
  }

  function settleFailure(text: string, priority: Priority, error: TranslateError): void {
    const attempt = (attempts.get(text) ?? 0) + 1
    attempts.set(text, attempt)
    if (attempt < MAX_ATTEMPTS) return enqueue(text, priority)
    failed.set(text, error)
    options.onSettled(text, { kind: "failed", error })
  }

  function haltOnFatal(error: TranslateError): void {
    stop()
    options.onFatal(error)
  }

  function retryFailed(): void {
    if (stopped) return
    const texts = [...failed.keys()]
    failed.clear()
    for (const text of texts) {
      attempts.delete(text)
      enqueue(text, "background")
    }
  }

  function stop(): void {
    stopped = true
    queues.visible.clear()
    queues.background.clear()
  }

  return {
    request,
    reject,
    cached: (text) => cache.get(text)?.result,
    retryFailed,
    inFlightCount: () => inFlight.size,
    stop,
  }
}
