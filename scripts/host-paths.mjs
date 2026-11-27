import { join } from "node:path"

export const BROWSER_REGISTRY_ROOTS = [
  "HKCU\\Software\\Google\\Chrome\\NativeMessagingHosts",
  "HKCU\\Software\\Microsoft\\Edge\\NativeMessagingHosts",
  "HKCU\\Software\\Chromium\\NativeMessagingHosts",
]

export function hostFiles(root) {
  const hostDir = join(root, "dist", "host")
  return {
    hostScript: join(hostDir, "host.cjs"),
    launcher: join(hostDir, "seagull-host.cmd"),
    config: join(hostDir, "host-config.json"),
    manifest: join(hostDir, "manifest.json"),
  }
}
