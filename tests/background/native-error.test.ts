import { describe, expect, it } from "vitest"
import { nativeDisconnectError } from "../../src/background/native-error"

describe("nativeDisconnectError", () => {
  it("호스트를 찾지 못하면 host-missing", () => {
    expect(nativeDisconnectError("Specified native messaging host not found.")).toEqual({ kind: "host-missing" })
  })

  it("확장 ID가 허용 목록에 없으면 host-missing", () => {
    expect(nativeDisconnectError("Access to the specified native messaging host is forbidden.")).toEqual({ kind: "host-missing" })
  })

  it("그 밖의 끊김은 bad-output", () => {
    expect(nativeDisconnectError("Native host has exited.")).toMatchObject({ kind: "bad-output" })
  })

  it("메시지가 없어도 bad-output", () => {
    expect(nativeDisconnectError(undefined)).toMatchObject({ kind: "bad-output" })
  })
})
