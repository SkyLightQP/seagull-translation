import { generateKeyPairSync } from "node:crypto"
import { describe, expect, it } from "vitest"
import { extensionIdFromKey } from "../../scripts/extension-id.mjs"

function newPublicKeyBase64(): string {
  const { publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 })
  return publicKey.export({ type: "spki", format: "der" }).toString("base64")
}

describe("extensionIdFromKey", () => {
  it("32자 a~p 문자열을 만들고 같은 키는 같은 ID를 낸다", () => {
    const sampleKey = newPublicKeyBase64()
    const id = extensionIdFromKey(sampleKey)
    expect(id).toMatch(/^[a-p]{32}$/)
    expect(extensionIdFromKey(sampleKey)).toBe(id)
  })

  it("다른 키는 다른 ID를 낸다", () => {
    expect(extensionIdFromKey(newPublicKeyBase64())).not.toBe(extensionIdFromKey(newPublicKeyBase64()))
  })
})
