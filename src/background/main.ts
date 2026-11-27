import { BackgroundRequestSchema, HOST_NAME, parseHostResponse, type HostRequest, type HostResponse } from "../shared/protocol"
import { nativeDisconnectError } from "./native-error"

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  const parsed = BackgroundRequestSchema.safeParse(message)
  if (!parsed.success) return false
  void relayToHost(parsed.data.request).then(sendResponse)
  return true
})

function relayToHost(request: HostRequest): Promise<HostResponse> {
  return new Promise((resolve) => {
    const port = chrome.runtime.connectNative(HOST_NAME)
    port.onMessage.addListener((message) => {
      resolve(parseHostResponse(message))
      port.disconnect()
    })
    port.onDisconnect.addListener(() => {
      resolve({ ok: false, error: nativeDisconnectError(chrome.runtime.lastError?.message) })
    })
    port.postMessage(request)
  })
}
