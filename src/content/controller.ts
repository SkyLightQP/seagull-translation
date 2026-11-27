import { DEFAULT_SETTINGS, type HostRequest, type HostResponse, type PageStatus, type PopupCommand, type Settings } from "../shared/protocol"
import { startSession, type Session } from "./session"

export type ContentControllerDeps = {
  document: Document
  loadSettings: () => Promise<Settings>
  send: (request: HostRequest) => Promise<HostResponse>
  broadcast: (status: PageStatus) => void
}

type ControllerState = { kind: "idle" } | { kind: "starting" } | { kind: "running"; session: Session } | { kind: "orphaned" }

export type ContentController = {
  handlePopupCommand(command: PopupCommand): PageStatus
  restartWith(settings: Settings): void
  stop(): void
}

const INACTIVE_STATUS: PageStatus = {
  active: false,
  total: 0,
  translated: 0,
  skipped: 0,
  failed: 0,
  inFlight: 0,
  detectedSourceLang: null,
  targetLang: DEFAULT_SETTINGS.targetLang,
  view: "translated",
  fatalError: null,
  vocab: [],
}

const CONTEXT_INVALIDATED = /Extension context invalidated/

export function createContentController(deps: ContentControllerDeps): ContentController {
  let state: ControllerState = { kind: "idle" }

  function handlePopupCommand(command: PopupCommand): PageStatus {
    const session = state.kind === "running" ? state.session : null
    switch (command.type) {
      case "start":
        if (state.kind === "idle") void start()
        break
      case "get-status":
        break
      case "set-view":
        session?.setView(command.view)
        break
      case "retry-failed":
        session?.retryFailed()
        break
      case "reveal-term":
        session?.revealTerm(command.term)
        break
      default: {
        const unhandled: never = command
        return unhandled
      }
    }
    return session?.status() ?? INACTIVE_STATUS
  }

  async function start(): Promise<void> {
    state = { kind: "starting" }
    const settings = await deps.loadSettings().catch(() => DEFAULT_SETTINGS)
    if (state.kind !== "starting") return
    runWith(settings)
  }

  function runWith(settings: Settings): void {
    const session = startSession({ document: deps.document, settings, send, onStatus: broadcast })
    state = { kind: "running", session }
    broadcast(session.status())
  }

  async function send(request: HostRequest): Promise<HostResponse> {
    try {
      return await deps.send(request)
    } catch (error) {
      orphanWhenContextInvalidated(error)
      throw error
    }
  }

  function broadcast(status: PageStatus): void {
    try {
      deps.broadcast(status)
    } catch (error) {
      orphanWhenContextInvalidated(error)
    }
  }

  function orphanWhenContextInvalidated(error: unknown): void {
    if (!(error instanceof Error) || !CONTEXT_INVALIDATED.test(error.message)) return
    if (state.kind === "running") state.session.abandon()
    state = { kind: "orphaned" }
  }

  function restartWith(settings: Settings): void {
    if (state.kind !== "running") return
    state.session.stop()
    runWith(settings)
  }

  function stop(): void {
    if (state.kind === "orphaned") return
    if (state.kind === "running") state.session.stop()
    state = { kind: "idle" }
  }

  return { handlePopupCommand, restartWith, stop }
}
