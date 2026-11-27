import { DEFAULT_SETTINGS, type HostRequest, type HostResponse, type PageStatus, type PopupCommand, type Settings } from "../shared/protocol"
import { startSession, type Session } from "./session"

export type ContentControllerDeps = {
  document: Document
  loadSettings: () => Promise<Settings>
  send: (request: HostRequest) => Promise<HostResponse>
  broadcast: (status: PageStatus) => void
}

type ControllerState = { kind: "idle" } | { kind: "starting"; ready: Promise<Session | null> } | { kind: "running"; session: Session } | { kind: "orphaned" }

export type ContentController = {
  handlePopupCommand(command: PopupCommand): Promise<PageStatus>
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

  async function handlePopupCommand(command: PopupCommand): Promise<PageStatus> {
    const session = await sessionFor(command)
    switch (command.type) {
      case "start":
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

  function sessionFor(command: PopupCommand): Session | null | Promise<Session | null> {
    if (state.kind === "orphaned") return null
    if (state.kind === "starting") return state.ready
    if (state.kind === "idle") return command.type === "start" ? start() : null
    const wantsRestart = command.type === "start" || command.type === "retry-failed"
    if (!wantsRestart || state.session.status().fatalError === null) return state.session
    state.session.stop()
    return start()
  }

  function start(): Promise<Session | null> {
    const ready: Promise<Session | null> = deps
      .loadSettings()
      .catch(() => DEFAULT_SETTINGS)
      .then((settings) => (state.kind === "starting" && state.ready === ready ? runWith(settings) : null))
    state = { kind: "starting", ready }
    return ready
  }

  function runWith(settings: Settings): Session {
    const session = startSession({ document: deps.document, settings, send, onStatus: broadcast })
    state = { kind: "running", session }
    broadcast(session.status())
    return session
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
