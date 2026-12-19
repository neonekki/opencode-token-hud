# Token HUD for OpenCode Desktop

<img src="plugin/clawd/idle.svg" width="72" align="right" alt="Clawd">

A small status band above the OpenCode Desktop composer. It is a port of the Token Optimizer desktop band for Claude, built as an OpenCode GUI plugin.

**Page:** https://neonekki.github.io/opencode-token-hud/

## What it shows

| Mark | Source | Real data? |
|---|---|---|
| Headline: tokens kept out of context | Claude's Token Optimizer `measure.py status-bar` (30-day savings), else the OpenCode engine's `savings_events` | Yes, if either is installed |
| Headline: warnings | Same sentence ladder as the Claude band: limit reached or 90%+, quality below B, cache cold or about to drop, compactions, then savings, then "All clear." | Yes |
| Quality grade | OpenCode engine `quality_cache.resource_health` | Yes, needs the engine |
| Context fill % | engine `quality_cache.fill_pct` | Yes, needs the engine |
| Cache (minutes left, or cold) | OpenCode session idle time; lifetime from Token Optimizer (1h or 5m), else 5m | Estimated |
| 5 hours and week limits | Claude's usage endpoint, using the Claude Code login in `~/.claude/.credentials.json` | Yes, needs Claude Code signed in. Hidden when unavailable |
| Clawd | Still frame per state: idle, typing (busy), done, worried, panic (limit 90%+), cold, asleep (30 min idle) | Yes, no SMIL animation |
| Ponytail row (level dot, cost, last turn, time, Review, Audit, Board, Details) | Level from OpenCode's `~/.config/opencode/.ponytail-active` (Claude's flag as fallback). Click the level or Details for the detail mode: off/lite/full/ultra buttons write that flag, plus cost, tokens and time columns and Copy | Yes |
| Review, Audit | type `/ponytail-review` or `/ponytail-audit` into the composer (press Enter; plugins cannot submit) | Yes |
| Board | opens `~/.config/ponytail/band/board.html` if it exists | Only if Claude Code's Ponytail band built one |
| Dashboard button | runs Claude Token Optimizer's `measure.py dashboard --user` | Only if it is installed |

Anything missing shows `--` or is hidden. Set `TOKEN_HUD_NO_LIMITS=1` to stop the limits request (the only network call; it sends your Claude token to api.anthropic.com, nowhere else).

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

`gen-clawd.mjs` regenerates `plugin/clawd/*.svg` from the Token Optimizer desktop source (still frame, no animation).

## Known limits

- Not verified against every OpenCode Desktop version; the layout was written against the contract 1.22 API reference.
- The cache window is a fixed 5 minutes, not measured.
- Clawd is a set of still frames; the idle and typing bob uses the host's `loop` prop and is unverified.
- Ponytail's reuse %, tests and per-task ledger need Claude Code tool hooks and are not ported.

MIT licensed. Clawd and the band design come from Token Optimizer by Alex Greenshpun; this is an independent port.
