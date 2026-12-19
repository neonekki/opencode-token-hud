import plugin from "@opencode/plugin"
import ui from "@opencode/ui"

const REFRESH_MS = 5000
const QUALITY_FLOOR = 70
const LIMIT_WARN = 90
const DONE_HOLD_MS = 6000
const SLEEP_AFTER_MS = 30 * 60 * 1000
const HELPER = "~/.config/opencode/plugins/token-hud-gui/snapshot.py"
const RUN = "import os,sys,runpy;runpy.run_path(os.path.expanduser(sys.argv[1]),run_name='__main__')"

type Limit = { pct: number; resetsAt: string | null }
type Snap = {
  ponytail: string
  engine: boolean
  quality: number | null
  grade: string | null
  fill: number | null
  compactions: number | null
  toolCalls: number | null
  savedTokens: number | null
  savingsText: string | null
  cacheLifetime: number | null
  limits: { fiveHour: Limit | null; week: Limit | null } | null
  dashboard: boolean
}
type Srv = { cost: number; created: number; updated: number; live: boolean; billed: number }
type Tone = "good" | "caution" | "bad" | "cold" | "none"

const COLOR: Record<Tone, string> = {
  good: "status-success",
  caution: "status-warning",
  bad: "status-danger",
  cold: "status-info",
  none: "text-weaker",
}

const tokens = (n: number) =>
  n >= 1e9 ? (n / 1e9).toFixed(1) + "B" : n >= 1e6 ? (n / 1e6).toFixed(1) + "M" : n >= 1e3 ? (n / 1e3).toFixed(1) + "K" : String(Math.round(n))

const span = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000))
  return s < 60 ? s + "s" : s < 3600 ? Math.floor(s / 60) + "m" : Math.floor(s / 3600) + "h " + Math.floor((s % 3600) / 60) + "m"
}

const clock = (s: number) => Math.floor(s / 60) + ":" + String(Math.floor(s % 60)).padStart(2, "0")

function renews(l: Limit | null, now: number) {
  const at = l?.resetsAt ? Date.parse(l.resetsAt) : NaN
  if (!Number.isFinite(at) || at <= now) return ""
  const m = Math.round((at - now) / 60000)
  const when = m < 60 ? m + "m" : m < 2880 ? Math.floor(m / 60) + "h " + (m % 60) + "m" : Math.floor(m / 1440) + "d " + Math.floor((m % 1440) / 60) + "h"
  return " Renews in " + when + "."
}

const limitTone = (p: number): Tone => (p >= LIMIT_WARN ? "bad" : p >= 75 ? "caution" : "good")
const fillTone = (p: number): Tone => (p >= 80 ? "bad" : p >= 60 ? "caution" : "good")
const qualityTone = (s: number): Tone => (s >= 80 ? "good" : s >= QUALITY_FLOOR ? "caution" : "bad")

export default plugin.defineWindow((ctx) => {
  const Server = ctx.GetService("Server")
  const Process = ctx.GetService("Process")
  const changed = ctx.CreateSignal()

  const snaps: Record<string, Snap | null> = {}
  const srvs: Record<string, Srv | null> = {}
  const fetchedAt: Record<string, number> = {}
  const inflight: Record<string, boolean> = {}
  const open: Record<string, boolean> = {}
  const wasLive: Record<string, boolean> = {}
  const doneAt: Record<string, number> = {}
  let lastSession = ""
  let python = ctx.options.python as string | undefined

  async function helper(arg: string) {
    for (const exe of python ? [python] : ["python", "python3", "py"]) {
      const out = await Process.RunAsync({ program: exe, args: ["-c", RUN, HELPER, arg], timeout: 30 })
      if (out.ok) {
        python = exe
        return out.stdout.trim().split("\n").pop() ?? ""
      }
    }
    return null
  }

  async function refresh(sid: string) {
    if (inflight[sid]) return
    inflight[sid] = true
    fetchedAt[sid] = Date.now()
    try {
      const [res, raw] = await Promise.all([Server.RequestAsync("GET", "/api/session/" + sid), helper(sid)])
      try {
        if (raw) snaps[sid] = JSON.parse(raw)
      } catch {}
      if (res.ok) {
        const s = res.json?.data ?? res.json
        const t = s?.tokens ?? {}
        const live = Number(s?.time?.busy ?? 0) > Number(s?.time?.idle ?? 0)
        if (wasLive[sid] && !live) doneAt[sid] = Date.now()
        wasLive[sid] = live
        srvs[sid] = {
          cost: Number(s?.cost ?? 0),
          created: Number(s?.time?.created ?? 0),
          updated: Number(s?.time?.idle ?? s?.time?.updated ?? 0),
          live,
          billed: Number(t.input ?? 0) + Number(t.cache?.read ?? 0) + Number(t.cache?.write ?? 0),
        }
      }
    } finally {
      inflight[sid] = false
      changed.Fire()
    }
  }

  function ensure(sid: string) {
    if (Date.now() - (fetchedAt[sid] ?? 0) >= REFRESH_MS) void refresh(sid)
  }

  Server.OnEvent("session.", { allServers: true }).Connect(() => lastSession && ensure(lastSession))

  let alive = true
  ctx.Disposing.Connect(() => (alive = false))
  task.spawn(async () => {
    while (alive) {
      await task.wait(15)
      changed.Fire()
    }
  })

  const mark = (id: string, tone: Tone, value: string, word: string, ring: number, badge?: string) =>
    ui.row({ key: id, gap: 5, align: "center" }, [
      badge
        ? ui.badge({ text: badge, variant: tone === "good" ? "success" : tone === "caution" ? "warning" : tone === "bad" ? "danger" : "neutral" })
        : ui.progressCircle({ percentage: ring, size: 18, strokeWidth: 3, appearance: "indicator", progress: COLOR[tone], track: "surface-4" }),
      ui.text(value, { weight: "semibold", size: 13 }),
      ui.text(word, { size: 13 }),
    ])

  ctx.AddSlot({
    id: "hud",
    at: "composer.before",
    render: (view, props) => {
      const sid = props.sessionId
      if (!sid) return null
      lastSession = sid
      ensure(sid)
      void changed.Version()
      const now = Date.now()
      const snap = snaps[sid]
      const srv = srvs[sid]
      const five = snap?.limits?.fiveHour ?? null
      const week = snap?.limits?.week ?? null

      // Cache: the lifetime is measured by Token Optimizer when it can, else 5 minutes.
      const life = snap?.cacheLifetime ?? 300
      const idleS = srv ? (now - srv.updated) / 1000 : 0
      const cache = !srv || !srv.billed ? "none" : srv.live ? "live" : idleS >= life ? "cold" : idleS >= life - 120 ? "warning" : "warm"
      const left = Math.max(0, life - idleS)

      // The sentence ladder: the most urgent thing first, first match wins.
      let icon = "hud-check"
      let tone: Tone = "good"
      let headline = "Reading session..."
      const lim = (name: string, l: Limit) =>
        (l.pct >= 100 ? name + " limit reached." : name + " limit " + Math.round(l.pct) + "% used.") + renews(l, now)
      if (snap) {
        if (five && five.pct >= 100) [icon, tone, headline] = ["hud-clock", "bad", lim("5-hour", five)]
        else if (week && week.pct >= 100) [icon, tone, headline] = ["hud-clock", "bad", lim("Weekly", week)]
        else if (five && five.pct >= LIMIT_WARN) [icon, tone, headline] = ["hud-clock", "bad", lim("5-hour", five)]
        else if (week && week.pct >= LIMIT_WARN) [icon, tone, headline] = ["hud-clock", "bad", lim("Weekly", week)]
        else if (snap.quality !== null && snap.quality < QUALITY_FLOOR)
          [icon, tone, headline] = ["hud-warn", "bad", "Quality slipped to " + snap.grade + "."]
        else if (cache === "cold") {
          icon = "hud-cold"
          tone = "cold"
          headline = srv && srv.billed
            ? "Cache is cold. Next message re-reads " + tokens(srv.billed) + " tokens at full price. Cleaning up first makes later messages cheaper."
            : "Cache is cold. Next message re-reads the whole context at full price."
        } else if (cache === "warning") {
          icon = "hud-hourglass"
          tone = "caution"
          headline = "Cache drops in " + clock(left) + ". Then the next message re-reads the whole context."
        } else if (snap.savingsText || snap.savedTokens) {
          icon = "hud-database"
          headline = snap.savingsText ?? tokens(snap.savedTokens!) + " tokens kept out of context"
        } else if (snap.compactions) headline = "Compacts: " + snap.compactions + " (observing)"
        else headline = snap.engine ? "All clear." : "Token Optimizer engine not found, showing session data only."
      }

      // Clawd's pose follows the same state as the sentence.
      const hot = [five, week].some((l) => l && l.pct >= LIMIT_WARN)
      const pose = hot
        ? "panic"
        : srv?.live
          ? "type"
          : now - (doneAt[sid] ?? 0) < DONE_HOLD_MS
            ? "done"
            : snap?.quality != null && snap.quality < QUALITY_FLOOR
              ? "worried"
              : cache === "cold"
                ? "cold"
                : srv && now - srv.updated > SLEEP_AFTER_MS
                  ? "sleep"
                  : "idle"

      const fill = snap?.fill ?? null
      const q = snap?.quality ?? null
      const marks = [
        mark("quality", q === null ? "none" : qualityTone(q), q === null ? "--" : String(Math.round(q)), "quality", 0, snap?.grade ?? "--"),
        mark("context", fill === null ? "none" : fillTone(fill), fill === null ? "--" : Math.round(fill) + "%", "context", fill ?? 0),
        mark(
          "cache",
          cache === "cold" ? "cold" : cache === "warning" ? "caution" : cache === "none" ? "none" : "good",
          cache === "cold" ? "cold" : cache === "none" ? "--" : cache === "live" ? Math.round(life / 60) + "m" : Math.ceil(left / 60) + "m",
          "cache",
          cache === "live" ? 100 : cache === "cold" || cache === "none" ? 0 : (left / life) * 100,
        ),
        ...(five ? [mark("five", limitTone(five.pct), Math.round(five.pct) + "%", "5 hours", five.pct)] : []),
        ...(week ? [mark("week", limitTone(week.pct), Math.round(week.pct) + "%", "week", week.pct)] : []),
      ]

      const pony = snap?.ponytail ?? "off"
      const details = open[sid]
        ? [
            ui.text(
              [
                srv ? span(now - srv.created) : null,
                snap?.toolCalls != null ? snap.toolCalls + (snap.toolCalls === 1 ? " tool" : " tools") : null,
                snap?.compactions ? snap.compactions + "x compacted" : null,
                snap?.savingsText && headline !== snap.savingsText ? snap.savingsText : null,
              ].filter(Boolean).join("  ·  ") || "No details yet",
              { size: 12 },
            ),
          ]
        : []

      return ui.frame(
        { direction: "col", w: "full", fill: "surface-1", radius: 12, border: "border-weak" },
        [
          ui.row({ w: "full", px: 14, py: 10, gap: 12, align: "center" }, [
            ui.box({ w: 56, h: 44, loop: pose === "idle" ? "slide:2.6:0:-1" : pose === "type" ? "slide:0.25:0:1" : undefined }, [
              ui.image({ src: "clawd/" + pose + ".svg", w: 56, h: 44, fit: "contain", label: "Clawd: " + pose }),
            ]),
            ui.col({ grow: 1, shrink: true, gap: 8 }, [
              ui.row({ gap: 8, align: "center" }, [
                ui.icon(icon, { size: 18, color: icon === "hud-database" ? "icon-strong" : COLOR[tone] }),
                ui.text(headline, { size: 13, wrap: true, shrink: true }),
              ]),
              ui.row({ gap: 18, align: "center", wrap: true }, marks),
              ...details,
              ui.row({ gap: 8, align: "center" }, [
                ...(snap?.dashboard
                  ? [ui.button({ text: "Dashboard ↗", variant: "ghost", size: "small", onPress: () => void helper("--dashboard") })]
                  : []),
                ui.button({
                  text: open[sid] ? "▴" : "▾",
                  variant: "neutral",
                  size: "small",
                  label: "Details",
                  onPress: () => {
                    open[sid] = !open[sid]
                    changed.Fire()
                  },
                }),
              ]),
            ]),
          ]),
          ui.divider(),
          ui.row({ w: "full", px: 14, py: 7, gap: 14, align: "center" }, [
            ui.row({ gap: 6, align: "center" }, [
              ui.box({ w: 7, h: 7, radius: 4, fill: pony === "off" ? "text-weaker" : pony === "full" ? "status-info" : "status-warning" }),
              ui.text(pony === "off" ? "ponytail off" : pony, { size: 13 }),
            ]),
            ui.text(srv ? "$" + srv.cost.toFixed(2) : "$--", { size: 13 }),
            ui.text(srv ? span(now - srv.created) : "--", { size: 13, color: "text-weak" }),
          ]),
        ],
      )
    },
  })
})
