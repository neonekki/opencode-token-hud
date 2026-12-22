// Token Optimizer's own stores, through its own code: quality, checkpoints, savings, dashboard.
import { existsSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import type { EngineFacts } from './rpc.ts'

type Options = Readonly<Record<string, unknown>>

/** One of the engine package's modules. It exports only its entry, so its siblings are named by URL. */
const load = (path: string): Promise<any> => import(new URL(path, import.meta.resolve('token-optimizer-opencode')).href)

/** The engine's folder: its default place, or where both plugins were told to look. */
async function dataDir(options: Options): Promise<string> {
  const { resolveDataDir } = await load('./util/env.js')
  return resolveDataDir({ dataDir: options.dataDir })
}

/** The session's own store file: this project's, else the newest, since every open folder's engine files its own copy. */
function storeOf(root: string, sessionID: string, own: string): { slug: string | undefined } | null {
  const sessions = join(root, 'sessions')
  const file = `${sessionID.replace(/[^a-zA-Z0-9_-]/g, '_')}.db`
  if (existsSync(join(sessions, file))) return { slug: undefined }
  if (!existsSync(sessions)) return null
  if (existsSync(join(sessions, own, file))) return { slug: own }
  const slug = readdirSync(sessions)
    .filter(name => existsSync(join(sessions, name, file)))
    .sort((a, b) => statSync(join(sessions, b, file)).mtimeMs - statSync(join(sessions, a, file)).mtimeMs)[0]
  return slug ? { slug } : null
}

function checkpointRow(store: any): any {
  return store.connect().query('SELECT * FROM checkpoints ORDER BY created_at DESC LIMIT 1').get()
}

/** The newest checkpoint another session of this project left behind. */
async function earlier(root: string, project: string, sessionID: string | undefined): Promise<EngineFacts['earlierCheckpoint']> {
  const [{ hashProjectDir }, { SessionStore }] = await Promise.all([load('./util/env.js'), load('./storage/session-store.js')])
  const slug = hashProjectDir(project)
  const dir = join(root, 'sessions', slug)
  if (!existsSync(dir)) return null
  const newest = readdirSync(dir)
    .filter(f => f.endsWith('.db') && f !== `${sessionID}.db`)
    .map(f => ({ f, at: statSync(join(dir, f)).mtimeMs }))
    .sort((a, b) => b.at - a.at)
    .slice(0, 5)
  let best: EngineFacts['earlierCheckpoint'] = null
  for (const { f } of newest) {
    const store = new SessionStore(root, f.slice(0, -3), slug)
    try {
      const row = checkpointRow(store)
      if (row && (best === null || row.created_at > best.epoch)) best = { epoch: row.created_at, about: null }
    } finally {
      store.close()
    }
  }
  return best
}

async function session(root: string, project: string, sessionID: string): Promise<Pick<EngineFacts, 'quality' | 'checkpointEpoch'>> {
  const { hashProjectDir } = await load('./util/env.js')
  const found = storeOf(root, sessionID, hashProjectDir(project))
  if (!found) return { quality: null, checkpointEpoch: null }
  const [{ SessionStore }, { scoreToGrade }] = await Promise.all([load('./storage/session-store.js'), load('./util/grade.js')])
  const store = new SessionStore(root, sessionID, found.slug)
  try {
    const checkpointEpoch = checkpointRow(store)?.created_at ?? null
    const row = store.getQualityCache()
    // The engine writes a perfect placeholder before it has scored anything; a real score carries data.
    if (!row?.data || row.resource_health === null) return { quality: null, checkpointEpoch }
    const data = JSON.parse(row.data)
    return {
      checkpointEpoch,
      quality: {
        score: row.resource_health,
        grade: scoreToGrade(row.resource_health),
        drag: null,
        toolCalls: row.tool_calls,
        compactions: row.compactions,
        recoveryStatus: data.score_version >= 2 ? data.recovery_status ?? null : null,
        checkpointEpoch,
        sessionStartEpoch: null,
        fillPct: row.fill_pct === null ? null : row.fill_pct * 100,
      },
    }
  } finally {
    store.close()
  }
}

type Savings = Pick<EngineFacts, 'savings' | 'savingsHeadline' | 'savingsReason'>

const dollars = (v: number) => '$' + Math.round(v).toLocaleString('en-US')
const count = (v: number) => (v >= 1e9 ? `${(v / 1e9).toFixed(1)}B` : v >= 1e6 ? `${(v / 1e6).toFixed(1)}M` : v >= 1e3 ? `${(v / 1e3).toFixed(1)}K` : String(v))

/** Upstream's savings_headline.py: one number, or none below $60 and a million tokens. */
export function headline(usd: number, tokens: number): NonNullable<EngineFacts['savingsHeadline']>['display'] {
  if (usd >= 60) {
    const kept = tokens > 0 ? ` · ${count(tokens)}` : ''
    return {
      kind: '30d',
      short: `Saved ${dollars(usd)} in the last 30 days${kept && `${kept} kept out`}`,
      long: `${dollars(usd)} saved in the last 30 days${kept && `${kept} tokens kept out of context`}`,
    }
  }
  if (tokens < 1_000_000) return null
  const text = `${count(tokens)} tokens kept out of context`
  return { kind: 'tokens', short: text, long: text }
}

let counted: { root: string; at: number; value: Savings } | null = null

async function savings(root: string): Promise<Savings> {
  if (counted?.root === root && Date.now() - counted.at < 60_000) return counted.value
  let value: Savings = { savings: null, savingsHeadline: null, savingsReason: null }
  // Opening a missing trends.db would create it; that is the engine's to do.
  if (existsSync(join(root, 'trends.db'))) {
    const { TrendsStore } = await load('./storage/trends.js')
    const trends = new TrendsStore(root)
    try {
      const kept = trends.getCompressionSavings(30)
      const usd = kept.totalCostSavedUsd + trends.getVerbositySavings(30) + trends.getEstimatedCounterfactualSavings(30).totalCostSavedUsd
      const tokens = Math.max(0, Math.round(kept.totalTokensSaved))
      if (tokens > 0 || usd > 0) value = { savings: { last30Tokens: tokens }, savingsHeadline: { usd30d: usd, usdWeek: null, tokens30d: tokens, display: headline(usd, tokens) }, savingsReason: null }
    } finally {
      trends.close()
    }
  }
  counted = { root, at: Date.now(), value }
  return value
}

export async function facts(options: Options, project: string, sessionID: string | undefined, installed: boolean): Promise<EngineFacts> {
  const none: EngineFacts = {
    installed, quality: null, checkpointEpoch: null, earlierCheckpoint: null, savings: null, savingsHeadline: null,
    savingsReason: installed ? null : 'Token Optimizer is not installed in OpenCode. Run: opencode plugin add token-optimizer-opencode',
  }
  try {
    const root = await dataDir(options)
    if (!existsSync(root)) return none
    const own = sessionID ? await session(root, project, sessionID) : { quality: null, checkpointEpoch: null }
    const saved = await savings(root)
    return {
      ...none,
      ...own,
      ...saved,
      savingsReason: saved.savings ? null : none.savingsReason,
      earlierCheckpoint: own.checkpointEpoch === null ? await earlier(root, project, sessionID) : null,
    }
  } catch (error) {
    console.warn('[token-hud] Token Optimizer data:', error)
    return { ...none, savingsReason: "Token Optimizer's data could not be read." }
  }
}

const textOf = (m: any): string => (m.type === 'user' ? m.text ?? '' : m.content.filter((c: any) => c.type === 'text').map((c: any) => c.text).join('\n'))

/** Saves a checkpoint of the session with the engine's own code and returns the hand-off text. */
export async function saveHandoff(options: Options, project: string, sessionID: string, messages: readonly any[]): Promise<string> {
  const [{ hashProjectDir }, { SessionStore }, { captureCheckpoint }, { buildLeanResumeContext }, { redact }] = await Promise.all(
    ['./util/env.js', './storage/session-store.js', './compaction/checkpoint.js', './continuity/resume-lean.js', './util/redact.js'].map(load),
  )
  const asked = messages.filter(m => m.type === 'user').map(textOf).filter(t => t.trim())
  const summary: string | undefined = messages.filter(m => m.type === 'compaction' && m.summary?.trim()).pop()?.summary
  if (asked.length === 0 && !summary) throw new Error('there is nothing to save yet')
  const root = await dataDir(options)
  const found = storeOf(root, sessionID, hashProjectDir(project))
  const store = new SessionStore(root, sessionID, found ? found.slug : hashProjectDir(project))
  try {
    const quality = store.getQualityCache()
    captureCheckpoint(store, sessionID, 'start-fresh', 'general', quality?.data ? quality.resource_health : null, quality?.data ? quality.fill_pct : null, asked)
    const quote = (label: string, text: string | undefined, max: number) => (text ? [`- ${label}: ${JSON.stringify(redact(text).replace(/\s+/g, ' ').trim().slice(0, max))}`] : [])
    // The engine keeps topics and files; the summary and the last reply say where the work stood.
    const reply = messages.filter(m => m.type === 'assistant').map(textOf).filter(t => t.trim()).pop()
    return [buildLeanResumeContext(checkpointRow(store), sessionID), ...quote('Summary of the earlier work', summary, 4000), ...quote('Last reply', reply, 1200)].join('\n')
  } finally {
    store.close()
  }
}

/** Writes the engine's dashboard page and returns its path. */
export async function dashboard(options: Options): Promise<string> {
  const { writeDashboard } = await load('./dashboard/generator.js')
  return writeDashboard({ dataDir: await dataDir(options), days: 30 })
}