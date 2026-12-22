# Token HUD for OpenCode

The [Token Optimizer](https://github.com/alexgreensh/token-optimizer) desktop status bar, ported from Claude Code to OpenCode Desktop. It works with any model provider and adds a [Ponytail](https://github.com/DietrichGebert/ponytail) row.

![The bar in dark mode](docs/dark.png)
![The bar in light mode, details open](docs/light.png)

## Install

Needs OpenCode Desktop (GUI plugin contract 1.22 or newer).

```sh
opencode plugin add token-optimizer-opencode
opencode plugin add github:neonekki/opencode-token-hud
opencode plugin add @dietrichgebert/ponytail
```

Restart OpenCode, then approve **Token HUD** in Settings > Extensions > Plugins.

The first plugin is Token Optimizer's own engine; it measures quality and savings and makes the checkpoints. Ponytail is optional. Without either one the bar still runs and says what is missing.

Coming from the old version of this repo? Remove its `token-hud` folder from your OpenCode plugins first.

## What it shows

- **Clawd** acts out the session: reading, typing, lifting for subagents, waving when you are asked something, asleep when idle.
- **The headline** names the one thing that matters most, with at most one button. When all is calm it shows your savings.
- **Five marks**: quality grade, context fill, cache countdown, 5-hour limit, weekly limit. Press one for its explanation.
- **▾** unfolds the branch, session time, tool calls, compactions, last checkpoint and savings.
- **Clean up** compacts the session.
- **Start fresh** asks for a second press, saves a checkpoint, opens a new session and hands the checkpoint to your first message.
- **Keep warm** repeats the last request with a one-word reply so the provider's cache does not drop. It costs a little usage.
- **Dashboard ↗** builds Token Optimizer's dashboard and opens it.
- **Ponytail**: level, cost, last turn and time. **Details** has the four levels and the full figures. Review and Audit type the command for you; press Enter to send it.

## Providers

| Mark | Where it comes from |
|---|---|
| Quality, context | Token Optimizer's engine and OpenCode's own token counts, for every provider |
| Cache | The lifetime the request asked for, else what this session's history shows. A provider that reports no cached tokens shows `--` |
| 5-hour and weekly limits | Headers on Claude and ChatGPT plan replies, and OpenCode Go's usage. Other providers have no such limits, so the marks are hidden |

The HUD makes no requests of its own except Keep warm.

## Settings

Set these as plugin options in `opencode.json`:

```json
{ "plugins": [{ "package": "github:neonekki/opencode-token-hud", "options": { "timeFormat": "24h" } }] }
```

| Option | Default | |
|---|---|---|
| `enabled` | `true` | Show the bar |
| `animate` | `true` | Let Clawd move. Your system's reduced-motion setting is always respected |
| `cards` | `true` | Explanations when a mark is pressed |
| `savings` | `true` | Savings figures |
| `ponytail` | `true` | The Ponytail row |
| `timeFormat` | your locale | `"12h"` or `"24h"` |
| `autoKeepWarm` | `0` | Keep the cache warm by itself, at most this many times in a row. Each one costs usage |
| `dataDir` | Token Optimizer's | Set it only if you set it for the engine |

The original's `TOKEN_OPTIMIZER_STATUS_BAR`, `_ANIMATE`, `_CARDS`, `_SAVINGS` and `_TIME_FORMAT` environment variables work too.

## Differences from the original

- Keep warm works with every provider that reports caching, not only Claude.
- `autoKeepWarm`, the Ponytail row and the OpenCode Go limits are new.
- The engine does not record what drags quality down, so the quality explanation leaves it out.
- In dark mode the card uses your OpenCode theme's colour.

## Development

`npm install`, then `npm run typecheck` and `npm test`. There is no build step. `src/` runs in the OpenCode server and `gui/` in the desktop app.

## License

Token Optimizer is by Alex Greenshpun, under the PolyForm Noncommercial License 1.0.0 with a small-business permission. This port is derived from it and carries the same terms: see [LICENSE](LICENSE) and [LICENSE-SMALL-BUSINESS.md](LICENSE-SMALL-BUSINESS.md). It is not affiliated with Anthropic or Token Optimizer.