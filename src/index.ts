// The HUD's server part: everything the desktop band cannot see or do itself. It measures the
// prompt cache, reads the provider's limits off its responses, reads Token Optimizer's stores
// and runs the buttons. The band calls it over RPC (see rpc.ts for the shapes).
import type { Context } from '@opencode/plugin/promise/plugin'
import { cacheFacts, ttlOf } from './cache.ts'
import * as engine from './engine.ts'
import { limitsFromFrame, limitsFromHeaders, type Limits } from './limits.ts'
import { open } from './open.ts'
import * as ponytail from './ponytail.ts'
import { hud, type Reply, type Snapshot } from './rpc.ts'

const HANDOFF_TTL_MS = 10 * 60_000
const COMPACT_TIMEOUT_MS = 110_000
const WARM_PROMPT = 'Reply with exactly: ok'
/** An automatic warm-up goes out this long before the cache would drop. */
const AUTO_WARM_LEAD_MS = 45_000
const MARGIN_MS = 15_000

type Track = {
  /** Cache lifetime (s) the last request asked its provider for, by model. */
  ttl: Map<string, number>
  /** The last turn request's instructions and tools: a warm-up must repeat them or it misses the cache. */
  prefix?: { system: unknown[]; tools: Record<string, unknown>; options: Record<string, unknown> }
  warmedAt: number
  warming: boolean
  /** A warm-up at this time found the cache gone. */
  lapsedAt: number
  /** Automatic warm-ups since the last real turn. */
  pings: number
}
type Handoff = { text: string; directory: string; from: string; createdAt: number }

// Shared by every folder's plugin instance: one server process runs them all.
const tracks = new Map<string, Track>()
const limits = new Map<string, Limits>()
let handoff: Handoff | null | undefined

function track(sessionID: string): Track {
  let t = tracks.get(sessionID)
  if (!t) {
    if (tracks.size > 200) tracks.delete(tracks.keys().next().value!)
    tracks.set(sessionID, (t = { ttl: new Map(), warmedAt: 0, warming: false, lapsedAt: 0, pings: 0 }))
  }
  return t
}

const off = (v: string | undefined) => /^(0|false|off|no)$/i.test((v ?? '').trim())
const reasonOf = (e: unknown) => (e instanceof Error && e.message ? e.message.split('\n')[0]! : 'it failed').replace(/\.$/, '')

export default {
  id: 'token-hud',

  async setup(ctx: Context) {
    const directory = ctx.location.directory
    const project = ctx.location.project.directory || ctx.location.project.canonical
    const stop = new AbortController()
    const registrations: { dispose: () => Promise<void> }[] = []
    const busy = new Set<string>()
    const env = (name: string) => process.env[`TOKEN_OPTIMIZER_STATUS_BAR${name}`]
    const option = (key: string, name: string) => ctx.options[key] !== false && !off(env(name))
    const switches = {
      enabled: option('enabled', ''),
      animate: option('animate', '_ANIMATE'),
      cards: option('cards', '_CARDS'),
      savings: option('savings', '_SAVINGS'),
      ponytail: ctx.options.ponytail !== false && !ponytail.hidden(),
      timeFormat: String(ctx.options.timeFormat ?? env('_TIME_FORMAT') ?? ''),
    }
    const maxPings = Math.max(0, Math.floor(Number(ctx.options.autoKeepWarm) || 0))

    const saveLimits = (providerID: string, found: Limits | null) => {
      if (!found) return
      const next = { ...limits.get(providerID), ...found }
      const changed = JSON.stringify(next) !== JSON.stringify(limits.get(providerID))
      limits.set(providerID, next)
      if (changed) void ctx.storage.set(`limits/${providerID}`, next).catch(() => {})
    }
    const limitsFor = async (providerID: string): Promise<Limits | null> => {
      if (!limits.has(providerID)) {
        const saved = (await ctx.storage.get(`limits/${providerID}`).catch(() => undefined)) as Limits | undefined
        if (!limits.has(providerID)) limits.set(providerID, saved ?? {})
      }
      return limits.get(providerID)!
    }

    // ---- watching requests: a hook never breaks the request it watches ----

    const hook = async (name: string, callback: (event: any) => unknown) => {
      try {
        registrations.push(
          await ctx.session.hook(name as 'context', async event => {
            try {
              await callback(event)
            } catch (error) {
              console.warn(`[token-hud] ${name}:`, error)
            }
          }),
        )
      } catch {
        // An older OpenCode without this hook: the band shows less.
      }
    }

    const assembling = new Map<string, any>()
    await hook('context', event => void assembling.set(event.sessionID, event))
    // Runs after every plugin's context hook, so this is what was really sent.
    await hook('model.request', event => {
      const sent = assembling.get(event.sessionID)
      if (event.kind !== 'primary' || !sent) return
      assembling.delete(event.sessionID)
      const t = track(event.sessionID)
      t.prefix = { system: [...sent.system], tools: { ...sent.tools }, options: { ...sent.options } }
      t.pings = 0
    })
    await hook('generate', event => {
      const t = tracks.get(event.sessionID)
      if (!t?.warming || !t.prefix) return
      event.system.splice(0, event.system.length, ...t.prefix.system)
      for (const name of Object.keys(event.tools)) if (!(name in t.prefix.tools)) delete event.tools[name]
      Object.assign(event.tools, t.prefix.tools)
      Object.assign(event.options, t.prefix.options)
    })
    await hook('http.request', async event => {
      const t = track(event.sessionID)
      const model = `${event.model.providerID}/${event.model.id}`
      if (event.kind !== 'primary' || t.ttl.has(model) || !event.request.body) return
      t.ttl.set(model, ttlOf(await event.request.clone().text()))
    })
    await hook('http.response', event => saveLimits(event.model.providerID, limitsFromHeaders(event.response.headers, Date.now())))
    await hook('experimental.ws.receive', event => saveLimits(event.model.providerID, limitsFromFrame(event.frame, Date.now())))

    // ---- figures ----

    const prices = new Map<string, { share: number | null; at: number }>()
    const readShare = async (providerID: string, id: string): Promise<number | null> => {
      const key = `${providerID}/${id}`
      const known = prices.get(key)
      if (known && Date.now() - known.at < 600_000) return known.share
      const list = await ctx.model.list().catch(() => null)
      const cost = list?.data.find(m => m.providerID === providerID && m.id === id)?.cost[0]
      const share = cost && cost.input > 0 && cost.cache.read > 0 ? cost.cache.read / cost.input : null
      prices.set(key, { share, at: Date.now() })
      return share
    }

    const clockFor = async (sessionID: string) => {
      const messages = (await ctx.session.context({ sessionID })) as readonly any[]
      const t = track(sessionID)
      const facts = cacheFacts(messages, model => t.ttl.get(model) || null)
      return { messages, facts, t }
    }

    const heldHandoff = async (): Promise<Handoff | null> => {
      if (handoff === undefined) handoff = ((await ctx.storage.get('handoff').catch(() => undefined)) as Handoff | undefined) ?? null
      if (handoff && Date.now() - handoff.createdAt > HANDOFF_TTL_MS) await dropHandoff()
      return handoff
    }
    const dropHandoff = async () => {
      handoff = null
      await ctx.storage.remove('handoff').catch(() => {})
    }
    /** Another, newer, top-level session in the same folder. */
    const fits = (h: Handoff, s: { id: string; parentID?: string; time: { created: number }; location: { directory: string } }) =>
      s.id !== h.from && !s.parentID && s.location.directory === h.directory && s.time.created >= h.createdAt

    await hook('experimental.step', async event => {
      if (!event.first) return
      const held = await heldHandoff()
      if (!held || !fits(held, await ctx.session.get({ sessionID: event.sessionID }))) return
      // Taken before it is attached, so two sessions never both get it.
      await dropHandoff()
      event.messages.push({ text: held.text, description: "Start fresh's hand-off" })
    })

    const pluginIds = async () => new Set((await ctx.plugin.list().catch(() => null))?.data.map(p => p.id as string | undefined))

    const snapshot = async (sessionID?: string): Promise<Snapshot> => {
      const [ids, vcs, held] = await Promise.all([pluginIds(), ctx.vcs.get().catch(() => null), heldHandoff()])
      const installed = ids.has('token-optimizer-opencode')
      const base = {
        switches,
        branch: vcs?.data?.branch?.current ?? null,
        engine: await engine.facts(ctx.options, project, sessionID, installed),
        ponytail: ponytail.state(ids.has('ponytail')),
      }
      if (!sessionID) return { ...base, session: null, handoff: held?.directory === directory }
      const [info, { messages, facts, t }] = await Promise.all([ctx.session.get({ sessionID }), clockFor(sessionID)])
      const model = facts.model ?? info.model
      const compactions = messages.filter(m => m.type === 'compaction' && m.status === 'completed').length
      const asked = facts.lastRequestAt
      return {
        ...base,
        handoff: held !== null && fits(held, info),
        session: {
          createdAt: info.time.created,
          limits: model ? await limitsFor(model.providerID) : null,
          cache: {
            anchor: asked === null ? null : Math.max(asked, t.warmedAt),
            lifetime: facts.lifetime,
            usual: facts.usual,
            contextTokens: facts.contextTokens,
            reported: facts.reported,
            readShare: model ? await readShare(model.providerID, model.id) : null,
            warming: t.warming,
            lapsed: asked !== null && t.lapsedAt > asked,
          },
          lastTurnCost: facts.lastTurnCost,
          turns: compactions > 0 ? null : facts.turns,
          toolCalls: facts.toolCalls,
          compactions,
        },
      }
    }

    // ---- buttons ----

    const isWorking = async (sessionID: string) => {
      const { time } = await ctx.session.get({ sessionID })
      return (time.busy ?? 0) > (time.idle ?? 0)
    }
    /** One button at a time per session. */
    const exclusive = async (sessionID: string, run: () => Promise<Reply>): Promise<Reply> => {
      if (busy.has(sessionID)) return { ok: false, message: 'Still finishing the last step.' }
      busy.add(sessionID)
      try {
        return await run()
      } finally {
        busy.delete(sessionID)
      }
    }

    const clean = (sessionID: string) => exclusive(sessionID, async () => {
      if (await isWorking(sessionID)) return { ok: false, message: 'Clean up waits until the turn finishes.' }
      const done = new AbortController()
      const timer = setTimeout(() => done.abort(), COMPACT_TIMEOUT_MS)
      const outcome = (async (): Promise<Reply> => {
        const events = ctx.event.subscribe({ types: ['session.compaction.ended', 'session.compaction.failed'], signal: AbortSignal.any([done.signal, stop.signal]) })
        for await (const event of events) {
          if (event.data.sessionID !== sessionID) continue
          if (event.type === 'session.compaction.ended') return { ok: true, message: 'Cleaned up.' }
          return { ok: false, message: `Clean up skipped: ${String(event.data.error?.message ?? 'it failed').split('\n')[0]!.replace(/\.$/, '')}.` }
        }
        return { ok: false, message: 'Clean up timed out.' }
      })().catch((): Reply => ({ ok: false, message: 'Clean up timed out.' }))
      try {
        await ctx.session.compact({ sessionID })
        return await outcome
      } catch (error) {
        return { ok: false, message: `Clean up skipped: ${reasonOf(error)}.` }
      } finally {
        clearTimeout(timer)
        done.abort()
      }
    })

    const warm = (sessionID: string) => exclusive(sessionID, async () => {
      const refuse = (reason: string): Reply => ({ ok: false, message: `Keep warm did not run: ${reason}.` })
      if (await isWorking(sessionID)) return { ok: false, message: 'Keep warm waits until the turn finishes.' }
      const { facts, t } = await clockFor(sessionID)
      if (facts.lastRequestAt === null || facts.lifetime === null) return refuse('the cache lifetime is not measured yet')
      const anchor = Math.max(facts.lastRequestAt, t.warmedAt)
      if (t.lapsedAt > facts.lastRequestAt || Date.now() > anchor + facts.lifetime * 1000 - MARGIN_MS) return { ok: false, message: 'The cache is too close to dropping to keep it warm.' }
      if (!t.prefix) return refuse('OpenCode restarted since the last reply, so the request cannot be repeated exactly')
      const at = Date.now()
      t.warming = true
      try {
        const reply = (await ctx.session.generate({ sessionID, prompt: WARM_PROMPT })) as { tokens?: { cache: { read: number } } }
        const read = reply.tokens?.cache.read ?? 0
        const context = facts.contextTokens ?? 0
        const lapsed = context > 0 ? read < context / 2 : read < 1024
        if (lapsed) t.lapsedAt = Date.now()
        else t.warmedAt = at
        return { ok: true, warm: { lapsed, contextTokens: context, cacheRead: read, lifetimeS: facts.lifetime } }
      } catch (error) {
        return refuse(reasonOf(error))
      } finally {
        t.warming = false
      }
    })

    const fresh = (sessionID: string) => exclusive(sessionID, async () => {
      if (await isWorking(sessionID)) return { ok: false, message: 'Start fresh waits until the turn finishes.' }
      try {
        const messages = (await ctx.session.context({ sessionID })) as readonly any[]
        const text = await engine.saveHandoff(ctx.options, project, sessionID, messages)
        handoff = { text, directory, from: sessionID, createdAt: Date.now() }
        await ctx.storage.set('handoff', handoff)
        return { ok: true, message: 'Saved. The next session here starts with a hand-off.' }
      } catch (error) {
        handoff = null
        return { ok: false, message: `Start fresh stopped: ${reasonOf(error)}. Nothing was changed.` }
      }
    })

    const dashboard = async (): Promise<Reply> => {
      try {
        const path = await engine.dashboard(ctx.options)
        return { ok: await open(path), message: path }
      } catch (error) {
        return { ok: false, message: reasonOf(error) }
      }
    }

    registrations.push(
      await ctx.rpc.register(hud, {
        snapshot: async input => snapshot((input as { sessionID?: string }).sessionID) as Promise<any>,
        clean: async input => clean((input as { sessionID: string }).sessionID),
        warm: async input => warm((input as { sessionID: string }).sessionID),
        fresh: async input => fresh((input as { sessionID: string }).sessionID),
        dashboard: async () => dashboard(),
        level: async input => ({ ok: ponytail.setLevel((input as { level: string }).level) }),
        board: async () => ({ ok: await open(ponytail.boardPath()) }),
      }),
    )

    // ---- automatic Keep warm: opt-in, and it stops the moment one does not pay off ----

    const seen = new Set<string>()
    if (maxPings > 0) {
      void (async () => {
        for await (const event of ctx.event.subscribe({ types: ['session.step.ended'], signal: stop.signal })) {
          if (event.location?.directory === undefined || event.location.directory === directory) seen.add(event.data.sessionID)
        }
      })().catch(() => {})
      const timer = setInterval(() => {
        for (const sessionID of seen) {
          void (async () => {
            const { facts, t } = await clockFor(sessionID)
            if (facts.lastRequestAt === null || facts.lifetime === null || t.lapsedAt > facts.lastRequestAt || t.pings >= maxPings) return void seen.delete(sessionID)
            const left = Math.max(facts.lastRequestAt, t.warmedAt) + facts.lifetime * 1000 - Date.now()
            if (left > AUTO_WARM_LEAD_MS + MARGIN_MS || left < MARGIN_MS) return
            const reply = await warm(sessionID)
            // Refused because a turn or a button is running: the next check decides again.
            if (reply.warm) t.pings += 1
          })().catch(() => seen.delete(sessionID))
        }
      }, 10_000)
      timer.unref?.()
      stop.signal.addEventListener('abort', () => clearInterval(timer))
    }

    return async () => {
      stop.abort()
      for (const r of registrations.reverse()) await r.dispose().catch(() => {})
    }
  },
}