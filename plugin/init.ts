import plugin from "@opencode/plugin"
import ui from "@opencode/ui"

const CACHE_TTL_MS = 5 * 60 * 1000
const REFRESH_MS = 5000
const QUALITY_FLOOR = 70
const HELPER = "~/.config/opencode/plugins/token-hud-gui/snapshot.py"
const RUN = "import os,sys,runpy;runpy.run_path(os.path.expanduser(sys.argv[1]),run_name='__main__')"

type Snap = {
  ponytail: string
  engine: boolean
  quality: number | null
  grade: string | null
  fill: number | null
  compactions: number | null
  toolCalls: number | null
  savedTokens: number | null
}
type Srv = { cost: number; created: number; updated: number; live: boolean; billed: number }

const tokens = (n: number) =>
  n >= 1e9 ? (n / 1e9).toFixed(1) + "B" : n >= 1e6 ? (n / 1e6).toFixed(1) + "M" : n >= 1e3 ? (n / 1e3).toFixed(1) + "K" : String(Math.round(n))

const span = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000))
  return s < 60 ? s + "s" : s < 3600 ? Math.floor(s / 60) + "m" : Math.floor(s / 3600) + "h " + Math.floor((s % 3600) / 60) + "m"
}

export default plugin.defineWindow((ctx) => {
  const Server = ctx.GetService("Server")
  const Process = ctx.GetService("Process")
  const changed = ctx.CreateSignal()

  const snaps: Record<string, Snap | null> = {}
  const srvs: Record<string, Srv | null> = {}
  const fetchedAt: Record<string, number> = {}
  const inflight: Record<string, boolean> = {}
  const open: Record<string, boolean> = {}
  let lastSession = ""
  let python = ctx.options.python as string | undefined

  async function runHelper(sid: string): Promise<Snap | null> {
    for (const exe of python ? [python] : ["python", "python3", "py"]) {
      const out = await Process.RunAsync({ program: exe, args: ["-c", RUN, HELPER, sid], timeout: 10 })
      if (out.ok) {
        python = exe
        try {
          return JSON.parse(out.stdout.trim().split("\n").pop() ?? "")
        } catch {
          return null
        }
      }
    }
    return null
  }

  async function refresh(sid: string) {
    if (inflight[sid]) return
    inflight[sid] = true
    fetchedAt[sid] = Date.now()
    try {
      const [res, snap] = await Promise.all([Server.RequestAsync("GET", "/api/session/" + sid), runHelper(sid)])
      if (snap) snaps[sid] = snap
      if (res.ok) {
        const s = res.json?.data ?? res.json
        const t = s?.tokens ?? {}
        srvs[sid] = {
          cost: Number(s?.cost ?? 0),
          created: Number(s?.time?.created ?? 0),
          updated: Number(s?.time?.idle ?? s?.time?.updated ?? 0),
          live: Number(s?.time?.busy ?? 0) > Number(s?.time?.idle ?? 0),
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
      await task.wait(30)
      changed.Fire()
    }
  })

  const mark = (ring: number, color: string, value: string, word: string, badge?: string | null) =>
    ui.row({ gap: 5, align: "center" }, [
      badge
        ? ui.badge({ text: badge, variant: badge === "F" || badge === "D" ? "danger" : badge === "C" ? "warning" : badge === "--" ? "neutral" : "success" })
        : ui.progressCircle({ percentage: ring, size: 16, strokeWidth: 3, progress: color, appearance: "indicator" }),
      ui.text(value, { weight: "semibold", size: 12 }),
      ui.text(word, { size: 12, color: "text-weak" }),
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
      const snap = snaps[sid]
      const srv = srvs[sid]

      const idle = srv ? Date.now() - srv.updated : 0
      const cache = !srv || !srv.billed ? null : srv.live ? "live" : idle >= CACHE_TTL_MS ? "cold" : "warm"
      const left = cache === "warm" ? CACHE_TTL_MS - idle : 0

      let headline = "Reading session..."
      let tone = "text-weak"
      if (snap) {
        if (snap.quality !== null && snap.quality < QUALITY_FLOOR) {
          headline = "Quality slipped to " + snap.grade + "."
          tone = "status-danger"
        } else if (cache === "cold") {
          headline = "Cache is cold. Next message re-reads the whole context at full price."
          tone = "status-info"
        } else if (snap.savedTokens) {
          headline = tokens(snap.savedTokens) + " tokens kept out of context"
          tone = "status-success"
        } else {
          headline = snap.engine ? "All clear." : "Token Optimizer engine not found, showing session data only."
          tone = snap.engine ? "status-success" : "text-weak"
        }
      }

      const fill = snap?.fill ?? null
      const marks = [
        mark(0, "", snap?.grade ?? "--", "quality", snap?.grade ?? "--"),
        mark(fill ?? 0, fill !== null && fill >= 80 ? "status-danger" : fill !== null && fill >= 60 ? "status-warning" : "status-success",
          fill === null ? "--" : Math.round(fill) + "%", "context"),
        mark(cache === "warm" ? (left / CACHE_TTL_MS) * 100 : cache === "live" ? 100 : 0,
          cache === "cold" ? "status-danger" : "status-success",
          cache === "warm" ? Math.ceil(left / 60000) + "m" : cache ?? "--", "cache"),
        mark(0, "text-weak", "--", "5-hour"),
        mark(0, "text-weak", "--", "week"),
      ]

      const pony = snap?.ponytail ?? "off"
      const footer = ui.row({ gap: 12, align: "center" }, [
        ui.row({ gap: 5, align: "center" }, [
          ui.box({ w: 8, h: 8, radius: 4, fill: pony === "off" ? "text-weaker" : pony === "full" ? "status-success" : "status-warning" }),
          ui.text(pony === "off" ? "ponytail off" : pony, { size: 12, color: "text-weak" }),
        ]),
        ui.text(srv ? "$" + srv.cost.toFixed(2) : "$--", { size: 12, color: "text-weak" }),
        ui.text(srv ? span(Date.now() - srv.created) : "--", { size: 12, color: "text-weak" }),
      ])

      const details = open[sid]
        ? ui.text(
            "Tool calls " + (snap?.toolCalls ?? "--") + "  ·  Compactions " + (snap?.compactions ?? "--") +
              "  ·  Quality score " + (snap?.quality == null ? "--" : Math.round(snap.quality)),
            { size: 12, color: "text-weak" },
          )
        : null

      return ui.frame({ direction: "row", w: "full", px: 12, py: 8, gap: 12, align: "center", fill: "surface-1" }, [
        ui.image({ src: "clawd.svg", w: 36, h: 28, fit: "contain", label: "Clawd" }),
        ui.col({ grow: 1, gap: 6 }, [
          ui.row({ gap: 6, align: "center" }, [ui.icon("circle-check", { size: 14, color: tone }), ui.text(headline, { weight: "semibold", size: 13 })]),
          ui.row({ gap: 16, align: "center", wrap: true }, marks),
          ...(details ? [details] : []),
          footer,
        ]),
        ui.button({
          text: "Details",
          variant: "ghost",
          size: "small",
          pressed: !!open[sid],
          onPress: () => {
            open[sid] = !open[sid]
            changed.Fire()
          },
        }),
      ])
    },
  })
})
