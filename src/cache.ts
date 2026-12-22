// What a session's own history says about its prompt cache, for any provider. Pure.

/** Lifetimes providers use, in seconds. */
const LADDER = [300, 600, 1800, 3600, 86_400]
/** A gap this long that still read the cache proves the usual five minutes. */
const PROOF_S = 240
/** A reply that read at least this share of the context before it found the cache alive. */
const HIT_SHARE = 0.5
/** Below this a provider may simply not cache. */
const MIN_CACHED_TOKENS = 4096

type Tokens = { input: number; output: number; reasoning: number; cache: { read: number; write: number } }

export type CacheFacts = {
  model: { providerID: string; id: string } | null
  /** When the last request went out (ms): that is when the provider last touched the cache. */
  lastRequestAt: number | null
  contextTokens: number | null
  /** Measured lifetime in seconds, or null. */
  lifetime: number | null
  usual: number
  reported: boolean
  lastTurnCost: number | null
  turns: number
  toolCalls: number
}

/** The lifetime a request body asks for, in seconds; 0 when it does not say. */
export function ttlOf(body: string): number {
  if (/"prompt_cache_retention"\s*:\s*"24h"/.test(body)) return 86_400
  if (/"(cache_control|cachePoint)"\s*:\s*\{/.test(body)) return /"ttl"\s*:\s*"1h"/.test(body) ? 3600 : 300
  return 0
}

/** Where nothing was measured: DeepSeek keeps its disk cache for hours, everyone else at least five minutes. */
export function usualLifetime(model: { providerID: string; id: string } | null): number {
  return model && /deepseek/i.test(`${model.providerID}/${model.id}`) ? 3600 : 300
}

const total = (t: Tokens): number => t.input + t.output + t.reasoning + t.cache.read + t.cache.write

/** `asked` gives the lifetime a model's requests ask for ("provider/model"), when one was seen. */
export function cacheFacts(messages: readonly any[], asked: (model: string) => number | null): CacheFacts {
  const steps = messages.filter(m => m.type === 'assistant' && m.tokens && total(m.tokens) > 0)
  const last = steps[steps.length - 1]
  const model = last?.model ?? null
  const usual = usualLifetime(model)
  const same = steps.filter(m => m.model.providerID === model?.providerID && m.model.id === model?.id)

  let longestHit = 0
  let shortestMiss = Infinity
  for (let i = 1; i < same.length; i++) {
    const before = total(same[i - 1].tokens)
    if (before < MIN_CACHED_TOKENS) continue
    const gap = (same[i].time.created - same[i - 1].time.created) / 1000
    if (same[i].tokens.cache.read >= HIT_SHARE * before) longestHit = Math.max(longestHit, gap)
    // A miss proves something only once the cache is known to work here.
    else if (longestHit > 0 && gap >= 60) shortestMiss = Math.min(shortestMiss, gap)
  }
  let lifetime = model ? asked(`${model.providerID}/${model.id}`) : null
  if (lifetime === null && longestHit >= PROOF_S) lifetime = LADDER.find(s => s >= longestHit) ?? LADDER[LADDER.length - 1]!
  // Dropped sooner than that once: count on no more than the last lifetime that held.
  if (lifetime !== null && shortestMiss < lifetime) lifetime = LADDER.filter(s => s <= shortestMiss).pop() ?? 300

  const reported = same.some(m => m.tokens.cache.read > 0 || m.tokens.cache.write > 0)
  const users = messages.map((m, i) => (m.type === 'user' ? i : -1)).filter(i => i >= 0)
  const lastTurn = messages.slice(users[users.length - 1] ?? 0).filter(m => m.type === 'assistant' && typeof m.cost === 'number')
  return {
    model,
    // No cache figures after two sizeable replies: this provider reports none, so there is no clock.
    lastRequestAt: last && (reported || same.filter(m => total(m.tokens) >= MIN_CACHED_TOKENS).length < 2) ? last.time.created : null,
    contextTokens: last ? total(last.tokens) : null,
    lifetime,
    usual,
    reported: reported || same.filter(m => total(m.tokens) >= MIN_CACHED_TOKENS).length < 2,
    lastTurnCost: lastTurn.length ? lastTurn.reduce((sum, m) => sum + m.cost, 0) : null,
    turns: users.length,
    toolCalls: messages.reduce((n, m) => n + (m.type === 'assistant' ? m.content.filter((c: { type: string }) => c.type === 'tool').length : 0), 0),
  }
}