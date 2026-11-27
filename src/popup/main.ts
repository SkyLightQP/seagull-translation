import { TARGET_LANGUAGES } from "../shared/languages"
import {
  DEFAULT_SETTINGS,
  PageStatusSchema,
  StatusBroadcastSchema,
  parseSettings,
  type PageStatus,
  type PopupCommand,
  type Settings,
  type TranslateError,
  type View,
  type VocabEntry,
} from "../shared/protocol"

type PopupView = { kind: "loading" } | { kind: "unsupported" } | { kind: "status"; status: PageStatus }
type Notice = { title: string; detail: string }

const FATAL_GUIDANCE: Partial<Record<TranslateError["kind"], Notice>> = {
  "host-missing": { title: "번역 호스트가 설치되지 않았어요", detail: "프로젝트 폴더에서 `pnpm install-host`를 실행한 뒤 재시도를 누르세요." },
  "cli-missing": { title: "Claude Code CLI를 찾을 수 없어요", detail: "Claude Code CLI를 설치한 뒤 재시도를 누르세요." },
  "cli-auth": { title: "Claude Code 로그인이 필요해요", detail: "터미널에서 `claude`로 로그인한 뒤 재시도를 누르세요." },
}
const STOPPED_NOTICE: Notice = { title: "번역을 계속할 수 없어요", detail: "문제를 해결한 뒤 재시도를 누르세요." }
const UNSUPPORTED_NOTICE: Notice = { title: "이 페이지는 번역할 수 없어요", detail: "새로고침 후 다시 시도하세요." }
const TAB_RETRY_DELAYS_MS = [0, 400]

const ui = {
  langPair: element("lang-pair", HTMLParagraphElement),
  settingsToggle: element("settings-toggle", HTMLButtonElement),
  settingsPanel: element("settings", HTMLElement),
  targetLang: element("target-lang", HTMLSelectElement),
  sourceLang: element("source-lang", HTMLSelectElement),
  notice: element("notice", HTMLElement),
  noticeTitle: element("notice-title", HTMLParagraphElement),
  noticeDetail: element("notice-detail", HTMLParagraphElement),
  noticeRetry: element("notice-retry", HTMLButtonElement),
  startPanel: element("start-panel", HTMLElement),
  startButton: element("start-button", HTMLButtonElement),
  progressPanel: element("progress-panel", HTMLElement),
  progressLabel: element("progress-label", HTMLSpanElement),
  progressCount: element("progress-count", HTMLSpanElement),
  progressBar: element("progress-bar", HTMLProgressElement),
  failedRow: element("failed-row", HTMLDivElement),
  failedCount: element("failed-count", HTMLSpanElement),
  retryButton: element("retry-button", HTMLButtonElement),
  showOriginal: element("show-original", HTMLButtonElement),
  showTranslated: element("show-translated", HTMLButtonElement),
  vocabPanel: element("vocab-panel", HTMLElement),
  vocabSearch: element("vocab-search", HTMLInputElement),
  vocabList: element("vocab-list", HTMLUListElement),
  vocabEmpty: element("vocab-empty", HTMLParagraphElement),
}

let settings: Settings = DEFAULT_SETTINGS
let currentView: PopupView = { kind: "loading" }
let shownTabId: number | undefined
let renderedVocabKey = ""

fillLanguageOptions()
wireControls()
void openPopup()

async function openPopup(): Promise<void> {
  settings = parseSettings(await chrome.storage.sync.get(null))
  showSettings()
  render({ kind: "loading" })
  await sendToActiveTab({ type: "start" })
}

async function sendToActiveTab(command: PopupCommand): Promise<void> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
  shownTabId = tab?.id
  if (tab?.id === undefined) return render({ kind: "unsupported" })
  const status = await askTab(tab.id, command)
  render(status ? { kind: "status", status } : { kind: "unsupported" })
}

async function askTab(tabId: number, command: PopupCommand): Promise<PageStatus | null> {
  for (const delay of TAB_RETRY_DELAYS_MS) {
    await new Promise((resolve) => setTimeout(resolve, delay))
    try {
      const parsed = PageStatusSchema.safeParse(await chrome.tabs.sendMessage(tabId, command))
      if (parsed.success) return parsed.data
    } catch {
      continue
    }
  }
  return null
}

function wireControls(): void {
  ui.settingsToggle.addEventListener("click", () => {
    ui.settingsPanel.hidden = !ui.settingsPanel.hidden
    ui.settingsToggle.setAttribute("aria-expanded", String(!ui.settingsPanel.hidden))
  })
  ui.targetLang.addEventListener("change", saveSettings)
  ui.sourceLang.addEventListener("change", saveSettings)
  ui.startButton.addEventListener("click", () => void sendToActiveTab({ type: "start" }))
  ui.retryButton.addEventListener("click", () => void sendToActiveTab({ type: "retry-failed" }))
  ui.noticeRetry.addEventListener("click", () => void sendToActiveTab({ type: "retry-failed" }))
  for (const [button, view] of [[ui.showOriginal, "original"], [ui.showTranslated, "translated"]] as const) {
    button.addEventListener("click", () => {
      if (button.getAttribute("aria-pressed") === "true") return
      void sendToActiveTab({ type: "set-view", view })
    })
  }
  ui.vocabSearch.addEventListener("input", () => render(currentView))
  ui.vocabList.addEventListener("click", (event) => {
    const item = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-term]") : null
    if (item?.dataset.term) void sendToActiveTab({ type: "reveal-term", term: item.dataset.term })
  })

  chrome.runtime.onMessage.addListener((message, sender) => {
    const broadcast = StatusBroadcastSchema.safeParse(message)
    if (broadcast.success && sender.tab?.id === shownTabId) render({ kind: "status", status: broadcast.data.status })
    return false
  })
  chrome.storage.onChanged.addListener((_changes, areaName) => {
    if (areaName !== "sync") return
    void chrome.storage.sync.get(null).then((stored) => {
      settings = parseSettings(stored)
      showSettings()
      render(currentView)
    })
  })
}

function render(view: PopupView): void {
  currentView = view
  const status = view.kind === "status" ? view.status : null
  const notice = view.kind === "unsupported" ? UNSUPPORTED_NOTICE : status?.fatalError ? (FATAL_GUIDANCE[status.fatalError.kind] ?? STOPPED_NOTICE) : null
  ui.notice.hidden = notice === null
  ui.noticeTitle.textContent = notice?.title ?? ""
  ui.noticeDetail.textContent = notice?.detail ?? ""
  ui.noticeRetry.hidden = !status?.fatalError
  ui.langPair.textContent = languagePairText(status)
  ui.startPanel.hidden = status?.active !== false
  ui.progressPanel.hidden = !status?.active
  ui.vocabPanel.hidden = !status?.active
  renderViewSwitch(status?.active ? status.view : null)
  if (!status?.active) return
  renderProgress(status)
  renderVocab(status.vocab)
}

function renderProgress(status: PageStatus): void {
  const done = status.translated + status.skipped
  const pending = status.total - done - status.failed
  ui.progressLabel.textContent = status.fatalError ? "중단됨" : pending > 0 ? "번역 중" : "완료"
  ui.progressCount.textContent = `${done} / ${status.total}`
  ui.progressBar.max = Math.max(status.total, 1)
  ui.progressBar.value = done
  ui.failedRow.hidden = status.failed === 0
  ui.failedCount.textContent = `실패 ${status.failed}`
}

function renderViewSwitch(view: View | null): void {
  ui.showOriginal.disabled = view === null
  ui.showTranslated.disabled = view === null
  ui.showOriginal.setAttribute("aria-pressed", String(view === "original"))
  ui.showTranslated.setAttribute("aria-pressed", String(view === "translated"))
}

function renderVocab(entries: VocabEntry[]): void {
  const query = ui.vocabSearch.value.trim().toLowerCase()
  const matches = query ? entries.filter((entry) => entry.term.toLowerCase().includes(query) || entry.translation.toLowerCase().includes(query)) : entries
  const vocabKey = JSON.stringify([entries.length, matches])
  if (vocabKey === renderedVocabKey) return
  renderedVocabKey = vocabKey
  ui.vocabList.replaceChildren(...matches.map(vocabItem))
  ui.vocabEmpty.hidden = matches.length > 0
  ui.vocabEmpty.textContent = entries.length === 0 ? "번역이 진행되면 이 페이지의 용어가 여기에 모여요." : "검색과 일치하는 단어가 없어요."
}

function vocabItem(entry: VocabEntry): HTMLLIElement {
  const term = textElement("span", "vocab-term", entry.term)
  if (entry.count > 1) term.append(textElement("span", "vocab-count", `×${entry.count}`))
  const head = document.createElement("span")
  head.className = "vocab-head"
  head.append(term, textElement("span", "vocab-translation", entry.translation))
  const button = document.createElement("button")
  button.type = "button"
  button.className = "vocab-item"
  button.dataset.term = entry.term
  button.append(head, textElement("span", "vocab-meaning", entry.meaning))
  const item = document.createElement("li")
  item.append(button)
  return item
}

function languagePairText(status: PageStatus | null): string {
  const autoDetect = settings.sourceLang === "auto"
  const source = status?.detectedSourceLang ?? (autoDetect ? "?" : settings.sourceLang)
  const target = status?.active ? status.targetLang : settings.targetLang
  return `${source} → ${target}${autoDetect ? " (자동 감지)" : ""}`
}

function fillLanguageOptions(): void {
  const languageOptions = () => TARGET_LANGUAGES.map(({ code, label }) => option(code, `${label} (${code})`))
  ui.targetLang.replaceChildren(...languageOptions())
  ui.sourceLang.replaceChildren(option("auto", "자동 감지"), ...languageOptions())
}

function showSettings(): void {
  ui.targetLang.value = settings.targetLang
  ui.sourceLang.value = settings.sourceLang
}

function saveSettings(): void {
  settings = parseSettings({ targetLang: ui.targetLang.value, sourceLang: ui.sourceLang.value })
  void chrome.storage.sync.set(settings)
}

function option(value: string, label: string): HTMLOptionElement {
  const created = document.createElement("option")
  created.value = value
  created.textContent = label
  return created
}

function textElement(tag: "span" | "div", className: string, text: string): HTMLElement {
  const created = document.createElement(tag)
  created.className = className
  created.textContent = text
  return created
}

function element<T extends HTMLElement>(id: string, type: { new (): T; prototype: T }): T {
  const found = document.getElementById(id)
  if (!(found instanceof type)) throw new Error(`Popup markup is missing #${id}`)
  return found
}
