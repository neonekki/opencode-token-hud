// The Token Optimizer band above the composer, with Ponytail's row under it.
//
// The only file that touches the host. Every decision lives in the pure modules beside it;
// everything the desktop cannot see comes from the server part (../src) over RPC.
import plugin from '@opencode/plugin'
import ui from '@opencode/ui'
import type { Reply, Snapshot as Facts } from '../src/rpc.ts'
import { BUSY_TIMEOUT_MS, DASHBOARD_FAILED, busyNow, canOpenDashboard, initialUi, isArmed, noteNow, warmToast, withBusy, withNote, type Busy, type UiState } from './actions.ts'
import { drawClawd, cardFill, drawArrow, drawBelow, drawWords, rule, tonesFor, type Handlers } from './band.ts'
import { DARK, LIGHT, clawdAlt, clawdSvg } from './clawd.ts'
import { canKeepWarm, initialClock, view as clockView, type ClockState } from './clock.ts'
import type { Limit, Mood, Pose, Snapshot } from './contracts.ts'
import type { FormatOptions } from './format.ts'
import { moodOf, type ActionId } from './ladder.ts'
import type { MarkId } from './marks.ts'
import { frame, type Shape } from './motion.ts'
import { drawPonytail, type Level } from './ponytail.ts'
import { initialPose, reducePose, type PoseEvent, type PoseState } from './pose.ts'
import { timeOptions } from './switches.ts'

const RPC = 'token-hud'
const FPS = 24
/** Calm poses move slowly, and hold still while the window is in the background: a band at rest should cost nearly nothing. */
const CALM: readonly Pose[] = ['idle', 'cold', 'sleep']
const CALM_FPS = 12
const REFRESH_MS = 15_000
/** The old pose stays under the new one this long. */
const FADE_MS = 300
/** Not drawn for this long: another screen is showing, so nothing moves. */
const UNSEEN_MS = 1500
/** The session column is at most 720 points wide; a phone-sized window has about half. */
const WIDE_CELLS = 100
const NARROW_CELLS = 50

/** What the band holds for one session, or for a folder's new-session draft. */
type Band = {
  sessionId: string | undefined
  directory: string
  facts: Facts | null
  /** The server part did not answer. */
  offline: boolean
  goLimits: { fiveHour: Limit; week: Limit } | null
  askedAt: number
  asking: boolean
  ui: UiState
  warming: boolean
  pose: PoseState
  mood: Mood
  /** The pose before the current one, while it fades out. */
  under: { pose: Pose; mood: Mood; since: number; until: number } | null
  sheetOpen: boolean
  openMark: MarkId | null
  ponytailOpen: boolean
  /** What the tick last saw, so it redraws only on a change. */
  shown: string
}

export default plugin.defineWindow(ctx => {
  const Server = ctx.GetService('Server')
  const Sessions = ctx.GetService('Sessions')
  const Models = ctx.GetService('Models')
  const Layout = ctx.GetService('Layout')
  const Composer = ctx.GetService('Composer')
  const System = ctx.GetService('System')
  const Toast = ctx.GetService('Toast')
  const I18n = ctx.GetService('I18n')
  const App = ctx.GetService('App')

  const changed = ctx.CreateSignal()
  const moved = ctx.CreateSignal()
  const bands = new Map<string, Band>()
  /** A subagent's session by id, with the session that started it. */
  const parents = new Map<string, string>()
  let current = ''
  let drawnAt = 0
  let visible = true
  let focused = true
  let alive = true

  function bandFor(sessionId: string | undefined, directory: string): Band {
    const key = sessionId ?? `draft:${directory}`
    let b = bands.get(key)
    if (!b) {
      if (bands.size > 100) bands.delete(bands.keys().next().value!)
      const now = System.Now()
      b = {
        sessionId, directory, facts: null, offline: false, goLimits: null, askedAt: 0, asking: false, ui: initialUi(), warming: false,
        pose: reducePose(initialPose(now), { type: 'session-start' }, now), mood: 'calm', under: null,
        sheetOpen: false, openMark: null, ponytailOpen: false, shown: '',
      }
      bands.set(key, b)
    }
    return b
  }

  // ---- figures ----

  async function call<T>(b: Band, method: string, input: Record<string, unknown> = {}, timeout = 30): Promise<T | null> {
    const res = await Server.RpcAsync(RPC, method, b.sessionId ? { sessionID: b.sessionId, ...input } : input, { directory: b.directory, timeout })
    return res.ok ? ((res.json?.output ?? res.json) as T) : null
  }

  async function refresh(b: Band): Promise<void> {
    if (b.asking) return
    b.asking = true
    b.askedAt = System.Now()
    try {
      const facts = await call<Facts>(b, 'snapshot')
      b.offline = facts === null
      if (facts) b.facts = facts
      // Still starting, most likely: ask again in three seconds.
      else b.askedAt -= REFRESH_MS - 3000
      const s = b.sessionId ? Sessions.Get(b.sessionId) : null
      if ((s?.usageProviderId ?? s?.providerId) === 'opencode-go') {
        const res = await Server.RequestAsync('GET', '/api/experimental/usage/limits', undefined, { directory: b.directory })
        const go = res.ok ? (res.json?.data ?? res.json)?.go : null
        const limit = (w: { percent: number; resetsAt: number }): Limit => ({ percentUsed: w.percent, resetsAt: new Date(w.resetsAt).toISOString() })
        b.goLimits = go ? { fiveHour: limit(go.rolling), week: limit(go.weekly) } : null
      }
    } finally {
      b.asking = false
      changed.Fire()
    }
  }

  const refreshSoon = (b: Band) => task.spawn(() => refresh(b))

  /** A turn waiting for an answer is still a turn. */
  const isWorking = (b: Band): boolean => {
    const s = b.sessionId ? Sessions.Get(b.sessionId) : null
    return Boolean(s && (s.busy || s.status === 'waiting-permission' || s.status === 'waiting-question'))
  }

  function clockOf(b: Band): ClockState {
    const c = b.facts?.session?.cache
    const working = isWorking(b)
    if (!c) return { ...initialClock(), working }
    return { anchor: c.reported ? c.anchor : null, lifetime: c.lifetime, contextTokens: c.contextTokens, working, warming: b.warming || c.warming, lapsed: c.lapsed }
  }

  /** A limit whose window has renewed since says nothing any more. */
  const live = (l: Limit | undefined, now: number): Limit | null => (l && !(l.resetsAt && Date.parse(l.resetsAt) <= now) ? l : null)

  function snapshotOf(b: Band, now: number): Snapshot {
    const s = b.sessionId ? Sessions.Get(b.sessionId) : null
    const f = b.facts
    const clock = clockOf(b)
    const u = s?.usage
    const used = u ? u.input + u.output + u.reasoning + u.cacheRead + u.cacheWrite : 0
    const provider = s?.usageProviderId ?? s?.providerId
    const model = s?.usageModelId ?? s?.modelId
    const window = provider && model ? Models.Get(provider, model).contextLimit || null : null
    const cache = clockView(clock, now, f?.session?.cache.usual ?? 300)
    const reported = f?.session?.cache.reported ?? true
    const limits = b.goLimits ?? f?.session?.limits
    return {
      now,
      working: clock.working,
      quality: f?.engine.quality ?? null,
      contextPercent: used > 0 && window ? Math.min(100, (used / window) * 100) : f?.engine.quality?.fillPct ?? null,
      contextTokens: used || null,
      contextWindow: window,
      fiveHour: live(limits?.fiveHour, now),
      week: live(limits?.week, now),
      cache: { ...cache, ...(reported ? {} : { state: 'unknown' as const, secondsLeft: null }), readShare: f?.session?.cache.readShare ?? null, reported },
      branch: f?.branch ?? null,
      savings: f?.engine.savings ?? null,
      savingsHeadline: f?.engine.savingsHeadline ?? null,
      savingsLoading: f === null && !b.offline,
      busy: busyNow(b.ui, now) ?? (clock.warming ? 'warming' : null),
      note: noteNow(b.ui, now),
      handoffPending: f?.handoff ?? false,
      freshArmed: isArmed(b.ui, now),
      startedAtMs: s?.created ?? f?.session?.createdAt ?? null,
      toolCallsSeen: f?.session?.toolCalls ?? 0,
      compactionsSeen: f?.session?.compactions ?? 0,
      checkpointEpoch: f?.engine.checkpointEpoch ?? null,
      earlierCheckpoint: f?.engine.earlierCheckpoint ?? null,
    }
  }

  // ---- Clawd ----

  function feed(b: Band, event: PoseEvent): void {
    const now = System.Now()
    const before = b.pose
    b.pose = reducePose(before, event, now)
    if (b.pose.pose === before.pose) return
    b.under = { pose: before.pose, mood: b.mood, since: before.since, until: now + FADE_MS }
    moved.Fire()
  }

  const known = (sessionId: unknown): Band | undefined => (typeof sessionId === 'string' ? bands.get(sessionId) : undefined)

  const on = (type: string, run: (b: Band, data: any) => void) =>
    Server.OnEvent(type).Connect(event => {
      const b = event.type === type ? known(event.data?.sessionID) : undefined
      if (b) run(b, event.data)
    })

  on('session.execution.started', b => {
    feed(b, { type: 'turn-start' })
    feed(b, { type: 'working-changed', working: true })
    changed.Fire()
  })
  for (const [type, reason] of [['succeeded', 'answer'], ['failed', 'error'], ['interrupted', 'aborted']] as const) {
    on(`session.execution.${type}`, b => {
      feed(b, { type: 'turn-complete', reason })
      feed(b, { type: 'working-changed', working: false })
      refreshSoon(b)
      // Token Optimizer writes its score a moment after the turn.
      task.delay(3, () => refresh(b))
    })
    // A subagent's session ends the same way.
    Server.OnEvent(`session.execution.${type}`).Connect(event => {
      const child = event.data?.sessionID
      const b = known(parents.get(child))
      if (!b) return
      parents.delete(child)
      feed(b, { type: 'agent-done', agentId: child })
    })
  }
  Server.OnEvent('session.created').Connect(event => {
    const { sessionID, parentID } = event.data ?? {}
    const b = known(parentID)
    if (!b) return
    parents.set(sessionID, parentID)
    feed(b, { type: 'agent-spawn', agentId: sessionID, background: true })
  })
  on('session.reasoning.started', b => feed(b, { type: 'thinking' }))
  on('session.text.started', b => feed(b, { type: 'text' }))
  on('session.tool.input.started', (b, data) => feed(b, { type: 'tool-call', tool: String(data.name ?? '') }))
  on('session.tool.success', b => feed(b, { type: 'tool-done' }))
  on('session.tool.failed', b => feed(b, { type: 'tool-done' }))
  on('session.compaction.started', b => feed(b, { type: 'compact-start' }))
  for (const type of ['ended', 'failed']) {
    on(`session.compaction.${type}`, b => {
      feed(b, { type: 'compact-end' })
      refreshSoon(b)
    })
  }

  /** What the app knows for sure wins over missed events: a band opened mid-turn, a prompt answered elsewhere. */
  function syncPose(b: Band, now: number): void {
    const s = b.sessionId ? Sessions.Get(b.sessionId) : null
    const working = isWorking(b)
    if (working !== b.pose.working) feed(b, { type: 'working-changed', working })
    const asking = s?.status === 'waiting-permission' || s?.status === 'waiting-question'
    const asked = b.pose.permissions > 0
    if (asking !== asked) feed(b, { type: asking ? 'permission-open' : 'permission-closed' })
    const snap = snapshotOf(b, now)
    const cold = snap.cache.state === 'cold'
    if (cold !== b.pose.cold) feed(b, { type: 'cache-cold-changed', cold })
    feed(b, { type: 'tick', now })
    b.mood = moodOf(snap)
  }

  // ---- the clock: once a second, and it redraws only what changed ----

  function tick(b: Band): void {
    const now = System.Now()
    if (b.ui.busy !== null && busyNow(b.ui, now) === null) finish(b, `${b.ui.busy === 'clean' ? 'Clean up' : b.ui.busy === 'dashboard' ? 'Opening the dashboard' : 'Start fresh'} timed out.`)
    syncPose(b, now)
    if (now - b.askedAt > REFRESH_MS) refreshSoon(b)
    const { cache } = snapshotOf(b, now)
    const left = cache.secondsLeft === null ? Math.floor(now / 60_000) : cache.state === 'warning' ? cache.secondsLeft : `m${Math.ceil(cache.secondsLeft / 60)}`
    const shown = [cache.state, left, busyNow(b.ui, now), noteNow(b.ui, now), isArmed(b.ui, now)].join('|')
    if (shown === b.shown) return
    b.shown = shown
    changed.Fire()
  }

  const showing = () => alive && visible && System.Now() - drawnAt < UNSEEN_MS

  task.spawn(async () => {
    while (alive) {
      await task.wait(1)
      const b = bands.get(current)
      if (!b || !visible) continue
      try {
        tick(b)
      } catch (error) {
        console.warn('token-hud tick', String(error))
      }
      // Asks for one draw, which tells whether the band is still on screen.
      if (!showing()) moved.Fire()
    }
  })
  task.spawn(async () => {
    while (alive) {
      const b = bands.get(current)
      const still = App.ReducedMotion() || b?.facts?.switches.animate === false || b?.facts?.switches.enabled === false
      const calm = b !== undefined && b.under === null && CALM.includes(b.pose.pose)
      if (b && showing() && (b.under || !(still || (calm && !focused)))) {
        await task.wait(1 / (calm ? CALM_FPS : FPS))
        moved.Fire()
      } else await task.wait(0.25)
    }
  })
  App.VisibilityChanged.Connect(v => {
    visible = v
  })
  ctx.FocusChanged.Connect(f => {
    focused = f
  })
  Sessions.Changed.Connect(s => {
    const b = bands.get(s.id)
    if (b && b === bands.get(current)) syncPose(b, System.Now())
  })
  ctx.Disposing.Connect(() => {
    alive = false
  })

  // ---- buttons ----

  const setUi = (b: Band, next: UiState) => {
    b.ui = next
    changed.Fire()
  }
  /** Ends the busy state with an outcome, as a note and a toast: a warning can cover the note. */
  function finish(b: Band, line: string | null, toast = true): void {
    const now = System.Now()
    const done = withBusy(b.ui, null, now)
    setUi(b, line ? withNote(done, line, now) : done)
    if (line && toast) Toast.Info(line)
  }

  async function press(b: Band, busy: Exclude<Busy, null>, method: string): Promise<Reply | null> {
    const since = System.Now()
    setUi(b, withBusy(b.ui, busy, since))
    const reply = await call<Reply>(b, method, {}, BUSY_TIMEOUT_MS / 1000)
    // Timed out meanwhile: the person was told.
    return b.ui.busySince === since ? reply ?? { ok: false, message: "The HUD's server part did not answer." } : null
  }

  async function clean(b: Band): Promise<void> {
    const reply = await press(b, 'clean', 'clean')
    if (reply) finish(b, reply.message ?? null, !reply.ok)
    await refresh(b)
  }

  async function warm(b: Band): Promise<void> {
    const clock = clockOf(b)
    if (clock.warming) return
    if (!canKeepWarm(clock, System.Now())) return finish(b, clock.working ? 'Keep warm waits until the turn finishes.' : 'The cache is too close to dropping to keep it warm.')
    b.warming = true
    changed.Fire()
    try {
      const reply = await call<Reply>(b, 'warm', {}, BUSY_TIMEOUT_MS / 1000)
      finish(b, reply?.warm ? warmToast({ ok: true, ...reply.warm }) : reply?.message ?? warmToast({ ok: false, reason: 'the server part did not answer' }))
    } finally {
      b.warming = false
      await refresh(b)
    }
  }

  async function fresh(b: Band): Promise<void> {
    const now = System.Now()
    if (!isArmed(b.ui, now)) return setUi(b, { ...b.ui, freshArmedAt: now })
    const reply = await press(b, 'fresh-capture', 'fresh')
    if (!reply) return
    finish(b, reply.ok ? null : reply.message ?? null)
    if (!reply.ok) return
    const draft = bandFor(undefined, b.directory)
    draft.askedAt = 0
    Layout.OpenDraft({ directory: b.directory })
    refreshSoon(draft)
  }

  async function dashboard(b: Band): Promise<void> {
    if (!canOpenDashboard(b.ui, System.Now())) return
    if (!Server.IsLocal()) return finish(b, 'The dashboard opens on the computer the server runs on.')
    const reply = await press(b, 'dashboard', 'dashboard')
    if (reply) finish(b, reply.ok ? null : DASHBOARD_FAILED, false)
  }

  function act(b: Band, id: ActionId): void {
    if (!b.sessionId || busyNow(b.ui, System.Now()) !== null) return
    if (id !== 'fresh') b.ui = { ...b.ui, freshArmedAt: null }
    task.spawn(() => (id === 'fresh' ? fresh(b) : id === 'warm' ? warm(b) : clean(b)))
  }

  const handlers = (b: Band): Handlers => ({
    act: id => act(b, id),
    dashboard: () => void task.spawn(() => dashboard(b)),
    details: () => {
      b.sheetOpen = !b.sheetOpen
      b.openMark = null
      if (b.sheetOpen) refreshSoon(b)
      changed.Fire()
    },
    explain: id => {
      b.openMark = b.openMark === id ? null : id
      changed.Fire()
    },
  })

  // ---- drawing ----

  function shapesOf(pose: Pose, mood: Mood, since: number, dark: boolean, animate: boolean, now: number, alpha: number): Shape[] {
    return frame(clawdSvg(pose, mood, { animate, palette: dark ? DARK : LIGHT, fadeIn: false }), animate ? (now - since) / 1000 : 0, alpha)
  }

  function clawd(b: Band, dark: boolean, animate: boolean, roomy: boolean) {
    const now = System.Now()
    if (b.under && now >= b.under.until) b.under = null
    const k = b.under ? 1 - (b.under.until - now) / FADE_MS : 1
    const under = b.under ? shapesOf(b.under.pose, b.under.mood, b.under.since, dark, animate, now, Math.min(1, 2 - 2 * k)) : []
    return drawClawd([...under, ...shapesOf(b.pose.pose, b.mood, b.pose.since, dark, animate, now, Math.min(1, 2 * k))], clawdAlt(b.pose.pose), roomy)
  }

  function words(b: Band, dark: boolean, columns: number, draw: typeof drawWords | typeof drawBelow) {
    const now = System.Now()
    const f = b.facts
    const timeOpts: FormatOptions = { ...timeOptions(f?.switches.timeFormat), utcOffset: System.UtcOffset, time: ms => I18n.Date(ms, 'time') }
    return draw({
      snap: snapshotOf(b, now),
      tones: tonesFor(dark ? DARK : LIGHT, dark),
      sheetOpen: b.sheetOpen,
      openMark: b.openMark,
      hoverCards: f?.switches.cards ?? true,
      showSavings: f?.switches.savings ?? true,
      savingsReason: b.offline ? "The HUD's server part is not running. Restart OpenCode." : f?.engine.savingsReason ?? null,
      savingsComputedAt: null,
      savingsRefreshFailed: false,
      canWarm: canKeepWarm(clockOf(b), now),
      columns,
    }, handlers(b), timeOpts)
  }

  function ponytail(b: Band) {
    const s = b.sessionId ? Sessions.Get(b.sessionId) : null
    const p = b.facts?.ponytail
    const u = s?.usage
    // There is no way to submit for the person, so these type the command and leave Enter to them.
    const type = (command: string) => () => {
      Composer.SetText(command)
      Composer.Focus()
    }
    return drawPonytail({
      level: p?.level ?? null,
      installed: p?.installed ?? true,
      hasBoard: p?.hasBoard ?? false,
      open: b.ponytailOpen,
      cost: s?.cost ?? null,
      lastCost: b.facts?.session?.lastTurnCost ?? null,
      turns: b.facts?.session?.turns ?? null,
      tokens: u ? u.input + u.output + u.reasoning + u.cacheRead + u.cacheWrite : null,
      output: u ? u.output + u.reasoning : null,
      startedAt: s?.created ?? null,
      now: System.Now(),
    }, {
      level: (level: Level) => void task.spawn(async () => {
        const reply = await call<Reply>(b, 'level', { level })
        if (!reply?.ok) Toast.Info('The Ponytail level could not be saved.')
        await refresh(b)
      }),
      toggle: () => {
        b.ponytailOpen = !b.ponytailOpen
        changed.Fire()
      },
      review: type('/ponytail-review '),
      audit: type('/ponytail-audit '),
      board: () => void task.spawn(async () => {
        const reply = Server.IsLocal() ? await call<Reply>(b, 'board') : null
        if (!reply?.ok) Toast.Info('The Ponytail board could not be opened.')
      }),
      copy: markdown => {
        System.CopyText(markdown)
        Toast.Success('Copied as Markdown')
      },
    })
  }

  ctx.AddSlot({
    id: 'band',
    at: 'composer.before',
    render: (view, props) => {
      const directory = props.directory ?? Composer.Directory()
      const b = bandFor(props.sessionId, directory)
      const key = props.sessionId ?? `draft:${directory}`
      current = key
      drawnAt = System.Now()
      if (b.askedAt === 0) task.defer(() => refresh(b))
      const f = b.facts
      if (f?.switches.enabled === false) return null

      const narrow = Layout.Narrow()
      const animate = !view.reducedMotion && f?.switches.animate !== false
      const version = [changed.Version(), props.sessionId ? Sessions.Get(props.sessionId)?.version : 0, view.dark, narrow].join('|')
      const columns = narrow ? NARROW_CELLS : WIDE_CELLS
      return ui.box({ key: 'token-hud', w: 'full', pb: 8 }, [
        ui.col({ key: 'card', w: 'full', gap: 10, px: narrow ? 10 : 14, py: 10, radius: 12, fill: cardFill(view.dark) }, [
          ui.row({ key: 'band', w: 'full', align: 'center', gap: narrow ? 8 : 12, minW: 0 }, [
            view.Memo(`clawd-${key}`, `${moved.Version()}|${b.mood}|${view.dark}|${narrow}|${animate}`, () => clawd(b, view.dark, animate, !narrow)),
            drawArrow(b.sheetOpen, handlers(b).details),
            view.Memo(`words-${key}`, version, () => words(b, view.dark, columns, drawWords)),
          ]),
          b.sheetOpen || b.openMark ? view.Memo(`below-${key}`, version, () => words(b, view.dark, columns, drawBelow) ?? ui.box({})) : null,
          f?.switches.ponytail === false ? null : view.Memo(`ponytail-${key}`, version, () => ui.col({ key: 'ponytail', w: 'full', gap: 8 }, [rule('ponytail-rule'), ponytail(b)])),
        ]),
      ])
    },
  })
})