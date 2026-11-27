import { generateKeyPairSync } from "node:crypto"
import { readFileSync, writeFileSync } from "node:fs"

const manifestPath = new URL("../static/manifest.json", import.meta.url)
const manifest = JSON.parse(readFileSync(manifestPath, "utf8"))

if (manifest.key) {
  console.error("static/manifest.json already has a key. Delete it first if you really want a new extension ID.")
  process.exit(1)
}

const { publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 })
const key = publicKey.export({ type: "spki", format: "der" }).toString("base64")

writeFileSync(manifestPath, JSON.stringify({ ...manifest, key }, null, 2) + "\n")
console.log("Wrote the public key to static/manifest.json. The private key was discarded.")
