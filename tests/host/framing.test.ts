import { describe, expect, it } from "vitest"
import { createMessageReader, encodeMessage } from "../../src/host/framing"

describe("framing", () => {
  it("길이 헤더는 UTF-8 바이트 수를 little endian 4바이트로 담는다", () => {
    const bytes = encodeMessage({ text: "한국어" })
    const json = Buffer.from(JSON.stringify({ text: "한국어" }), "utf8")
    expect(bytes.readUInt32LE(0)).toBe(json.length)
    expect(bytes.subarray(4)).toEqual(json)
  })

  it("인코딩한 메시지를 바이트 단위로 쪼개 넣어도 한 번만 복원한다", () => {
    const received: unknown[] = []
    const feed = createMessageReader((value) => received.push(value))
    const bytes = encodeMessage({ text: "한국어" })
    for (const byte of bytes) feed(Buffer.from([byte]))
    expect(received).toEqual([{ text: "한국어" }])
  })

  it("두 메시지가 한 청크로 와도 둘 다 복원한다", () => {
    const received: unknown[] = []
    const feed = createMessageReader((value) => received.push(value))
    feed(Buffer.concat([encodeMessage({ n: 1 }), encodeMessage({ n: 2 })]))
    expect(received).toEqual([{ n: 1 }, { n: 2 }])
  })
})
