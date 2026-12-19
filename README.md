# Token HUD for OpenCode Desktop

<img src="plugin/clawd.svg" width="72" align="right" alt="Clawd">

A small status band above the OpenCode Desktop composer. It is a port of the Token Optimizer desktop band for Claude, built as an OpenCode GUI plugin.

**Page:** https://neonekki.github.io/opencode-token-hud/

## What it shows

| Mark | Source | Real data? |
|---|---|---|
| Headline (tokens kept out of context, quality or cache warning) | Token Optimizer engine DB + session | Yes, needs the engine |
| Quality grade (S/A/B/C/D/F) | engine `quality_cache.resource_health` | Yes, needs the engine |
| Context fill % | engine `quality_cache.fill_pct` | Yes, needs the engine |
| Cache (minutes left of a 5 minute window, or cold) | OpenCode session API (idle time, tokens) | Yes, estimated from a fixed 5 minute TTL |
| 5-hour and week limits | OpenCode does not expose them | Always `--` |
| Ponytail mode dot | first line of `~/.claude/.ponytail-active` | Yes, `off` if the file is absent |
| Cost and session time | OpenCode session API | Yes |
| Details button: tool calls, compactions, score | engine DB | Yes, needs the engine |

Without the [Token Optimizer OpenCode engine](https://www.npmjs.com/package/token-optimizer-opencode), quality, context and savings show `--`; cache, cost and time still work.

## Install

Requires OpenCode Desktop (plugin contract 1.22) and Python 3 on your PATH.

Windows (PowerShell):

```powershell
irm https://raw.githubusercontent.com/neonekki/opencode-token-hud/main/install.ps1 | iex
```

macOS / Linux:

```sh
curl -fsSL https://raw.githubusercontent.com/neonekki/opencode-token-hud/main/install.sh | sh
```

Or copy the `plugin/` folder to `~/.config/opencode/plugins/token-hud-gui/`.

Then open **Settings > Extensions > Plugins**, approve **Token HUD**, click **Reload**, and open a session. The band appears above the composer. A changed plugin file asks for approval again.

If Python is not named `python`, `python3` or `py`, set the plugin option `python` to its path.

## How it works

`plugin/init.ts` registers a `composer.before` slot. Every 5 seconds (and on session events) it asks the OpenCode server for the session and runs `plugin/snapshot.py`, which reads the engine's SQLite files read-only and prints one JSON object. Nothing is written and nothing leaves your machine. The plugin needs the `process` capability only to run that script.

`gen-clawd.mjs` regenerates `clawd.svg` from the Token Optimizer desktop source (still frame, no animation).

## Known limits

- Not verified against every OpenCode Desktop version; the layout was written against the contract 1.22 API reference.
- The cache window is a fixed 5 minutes, not measured.
- Clawd is a still image.

MIT licensed. Clawd and the band design come from Token Optimizer by Alex Greenshpun; this is an independent port.
