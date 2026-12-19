// Regenerates the still Clawd frames in plugin/ from the Token Optimizer desktop source.
// Usage: node gen-clawd.mjs <path to token-optimizer-desktop/src/clawd.ts>
import { mkdirSync, writeFileSync } from "node:fs"
import { pathToFileURL } from "node:url"
const m = await import(pathToFileURL(process.argv[2]).href)
const frames = {
  idle: ["idle", "calm"], worried: ["idle", "worried"], panic: ["idle", "panic"], type: ["type", "calm"],
  think: ["think", "calm"], done: ["done", "calm"], cold: ["cold", "worried"], sleep: ["sleep", "calm"],
  ask: ["ask", "calm"], error: ["error", "worried"], stop: ["stop", "worried"],
}
mkdirSync(new URL("./plugin/clawd/", import.meta.url), { recursive: true })
for (const [name, [pose, mood]] of Object.entries(frames))
  writeFileSync(new URL(`./plugin/clawd/${name}.svg`, import.meta.url), m.clawdSvg(pose, mood, { animate: false, palette: m.LIGHT, fadeIn: false }))
