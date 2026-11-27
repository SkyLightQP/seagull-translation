import { PopupCommandSchema, parseHostResponse, parseSettings, type BackgroundRequest, type StatusBroadcast } from "../shared/protocol"
import { createContentController } from "./controller"

const loadSettings = async () => parseSettings(await chrome.storage.sync.get(null))

const controller = createContentController({
  document,
  loadSettings,
  send: async (request) => parseHostResponse(await chrome.runtime.sendMessage({ type: "translate-batch", request } satisfies BackgroundRequest)),
  broadcast: (status) => {
    chrome.runtime.sendMessage({ type: "status", status } satisfies StatusBroadcast).catch(() => {})
  },
})

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  const command = PopupCommandSchema.safeParse(message)
  if (!command.success) return false
  void controller.handlePopupCommand(command.data).then(sendResponse)
  return true
})

chrome.storage.onChanged.addListener((_changes, areaName) => {
  if (areaName === "sync") void loadSettings().then(controller.restartWith)
})
