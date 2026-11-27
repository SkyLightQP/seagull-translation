const HEADER_BYTES = 4

export function encodeMessage(value: unknown): Buffer {
  const body = Buffer.from(JSON.stringify(value), "utf8")
  const header = Buffer.alloc(HEADER_BYTES)
  header.writeUInt32LE(body.length, 0)
  return Buffer.concat([header, body])
}

export function createMessageReader(onMessage: (value: unknown) => void): (chunk: Buffer) => void {
  let pending = Buffer.alloc(0)
  return (chunk) => {
    pending = Buffer.concat([pending, chunk])
    while (pending.length >= HEADER_BYTES) {
      const messageEnd = HEADER_BYTES + pending.readUInt32LE(0)
      if (pending.length < messageEnd) return
      const body = pending.subarray(HEADER_BYTES, messageEnd)
      pending = pending.subarray(messageEnd)
      onMessage(JSON.parse(body.toString("utf8")))
    }
  }
}
