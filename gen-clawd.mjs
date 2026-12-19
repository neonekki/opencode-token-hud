// Regenerates plugin/clawd.svg from the Token Optimizer desktop source. Usage: node gen-clawd.mjs <path to clawd.ts>
import { writeFileSync } from "node:fs"
import { pathToFileURL } from "node:url"
const m = await import(pathToFileURL(process.argv[2]).href)
writeFileSync(new URL("./plugin/clawd.svg", import.meta.url), m.clawdSvg("idle", "calm", { animate: false, palette: m.LIGHT, fadeIn: false }))
