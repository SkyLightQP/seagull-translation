import type { TranslateError } from "../shared/protocol"

const HOST_UNAVAILABLE_PATTERN = /not found|not registered|forbidden/i

export function nativeDisconnectError(message: string | undefined): TranslateError {
  if (message && HOST_UNAVAILABLE_PATTERN.test(message)) return { kind: "host-missing" }
  return { kind: "bad-output", detail: message ?? "Native host disconnected without a reply" }
}
