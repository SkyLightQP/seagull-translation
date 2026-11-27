import { build } from "esbuild"
import { copyFileSync, cpSync, mkdirSync, rmSync } from "node:fs"
import { fileURLToPath } from "node:url"

const root = fileURLToPath(new URL("..", import.meta.url))
const extensionDir = `${root}dist/extension`
const hostDir = `${root}dist/host`

rmSync(extensionDir, { recursive: true, force: true })
mkdirSync(extensionDir, { recursive: true })
mkdirSync(hostDir, { recursive: true })

const extensionEntries = {
  background: "src/background/main.ts",
  content: "src/content/main.ts",
  popup: "src/popup/main.ts",
}

await build({
  absWorkingDir: root,
  entryPoints: extensionEntries,
  outdir: extensionDir,
  bundle: true,
  format: "iife",
  target: "chrome120",
  charset: "utf8",
  minify: true,
  logLevel: "warning",
})

await build({
  absWorkingDir: root,
  entryPoints: ["src/host/main.ts"],
  outfile: `${hostDir}/host.cjs`,
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node24",
  charset: "utf8",
  logLevel: "warning",
})

const staticCopies = [
  ["static/manifest.json", `${extensionDir}/manifest.json`],
  ["src/popup/popup.html", `${extensionDir}/popup.html`],
  ["src/popup/popup.css", `${extensionDir}/popup.css`],
  ["src/host/system-prompt.md", `${hostDir}/system-prompt.md`],
]

for (const [from, to] of staticCopies) copyFileSync(`${root}${from}`, to)

cpSync(`${root}static/icons`, `${extensionDir}/icons`, { recursive: true })

console.log("Built dist/extension and dist/host")
