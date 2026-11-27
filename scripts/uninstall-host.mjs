import { spawnSync } from "node:child_process"
import { rmSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { HOST_NAME } from "../src/shared/protocol.ts"
import { BROWSER_REGISTRY_ROOTS, hostFiles } from "./host-paths.mjs"

const root = fileURLToPath(new URL("..", import.meta.url))
const files = hostFiles(root)

for (const registryRoot of BROWSER_REGISTRY_ROOTS) {
  spawnSync("reg", ["delete", `${registryRoot}\\${HOST_NAME}`, "/f"], { stdio: "ignore" })
}

for (const generated of [files.launcher, files.config, files.manifest]) rmSync(generated, { force: true })

console.log(`Removed ${HOST_NAME} from ${BROWSER_REGISTRY_ROOTS.length} registry roots and deleted the generated host files.`)
