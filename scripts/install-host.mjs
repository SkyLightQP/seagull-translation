import { execFileSync } from "node:child_process"
import { existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { HOST_NAME } from "../src/shared/protocol.ts"
import { extensionIdFromKey } from "./extension-id.mjs"
import { BROWSER_REGISTRY_ROOTS, hostFiles } from "./host-paths.mjs"

const root = fileURLToPath(new URL("..", import.meta.url))
const files = hostFiles(root)

if (!existsSync(files.hostScript)) {
  console.error("dist/host/host.cjs is missing. Run `pnpm build` first.")
  process.exit(1)
}

const claudePath = findClaudeExe()
if (!claudePath) {
  console.error("Could not find claude.exe on PATH. Install Claude Code CLI (native installer) and log in, then run this again.")
  process.exit(1)
}

const nodePath = realpathSync(process.execPath)
const extensionKey = JSON.parse(readFileSync(join(root, "static", "manifest.json"), "utf8")).key
const extensionId = extensionIdFromKey(extensionKey)

writeFileSync(files.launcher, `@echo off\r\n"${nodePath}" "%~dp0host.cjs"\r\n`)
writeFileSync(files.config, JSON.stringify({ claudePath }, null, 2) + "\n")
writeFileSync(
  files.manifest,
  JSON.stringify(
    {
      name: HOST_NAME,
      description: "Seagull Translator native host that runs claude -p",
      path: files.launcher,
      type: "stdio",
      allowed_origins: [`chrome-extension://${extensionId}/`],
    },
    null,
    2,
  ) + "\n",
)

for (const registryRoot of BROWSER_REGISTRY_ROOTS) {
  execFileSync("reg", ["add", `${registryRoot}\\${HOST_NAME}`, "/ve", "/t", "REG_SZ", "/d", files.manifest, "/f"], { stdio: "ignore" })
}

console.log(`node:          ${nodePath}`)
console.log(`claude:        ${claudePath}`)
console.log(`extension ID:  ${extensionId}`)
console.log(`host manifest: ${files.manifest}`)
console.log(`registered for: ${BROWSER_REGISTRY_ROOTS.join(", ")}`)

function findClaudeExe() {
  try {
    const firstMatch = execFileSync("where", ["claude"], { encoding: "utf8" }).split(/\r?\n/)[0]?.trim() ?? ""
    return firstMatch.toLowerCase().endsWith(".exe") ? firstMatch : null
  } catch {
    return null
  }
}
