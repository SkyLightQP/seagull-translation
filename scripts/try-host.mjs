import { spawn } from "node:child_process"
import { inspect } from "node:util"
import { fileURLToPath } from "node:url"
import { createMessageReader, encodeMessage } from "../src/host/framing.ts"
import { hostFiles } from "./host-paths.mjs"

const { launcher } = hostFiles(fileURLToPath(new URL("..", import.meta.url)))

const request = {
  type: "translate",
  targetLang: "ko",
  sourceLang: "auto",
  pageLangHint: "en",
  items: [
    { id: 0, text: "Read the <0>rate limit</0> guide before you call <1/> in a loop." },
    { id: 1, text: "Each endpoint returns a 429 status code when a < b && c > d." },
  ],
}

const startedAt = Date.now()
const host = spawn("cmd.exe", ["/d", "/s", "/c", `"${launcher}"`], { windowsVerbatimArguments: true, windowsHide: true })

host.stderr.pipe(process.stderr)
host.stdout.on(
  "data",
  createMessageReader((response) => {
    console.log(inspect(response, { depth: null, colors: false }))
    console.log(`took ${Date.now() - startedAt} ms`)
    host.stdin.end()
  }),
)
host.on("close", (code) => {
  if (code !== 0) console.error(`host exited with code ${code}`)
})

host.stdin.write(encodeMessage(request))
