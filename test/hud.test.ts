import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cacheFacts, ttlOf } from '../src/cache.ts'
import { limitsFromFrame, limitsFromHeaders } from '../src/limits.ts'
import { LIGHT, clawdSvg } from '../gui/clawd.ts'
import { canKeepWarm, initialClock, view } from '../gui/clock.ts'
import { renewalPhrase } from '../gui/format.ts'
import { frame } from '../gui/motion.ts'
import { initialPose, reducePose } from '../gui/pose.ts'

const model = { providerID: 'acme', id: 'm1' }
const step = (s: number, input: number, read: number, write = 0) => ({ type: 'assistant', model, cost: 0.1, content: [], time: { created: s * 1000 }, tokens: { input, output: 0, reasoning: 0, cache: { read, write } } })
const none = () => null

test('the cache lifetime is measured from the session itself', () => {
  assert.equal(cacheFacts([step(0, 10_000, 0), step(60, 100, 10_000)], none).lifetime, null)
  assert.equal(cacheFacts([step(0, 10_000, 0), step(290, 100, 10_000)], none).lifetime, 300)
  assert.equal(cacheFacts([step(0, 10_000, 0), step(1500, 100, 10_000)], none).lifetime, 1800)
  // What the request asked for wins, until the provider drops the cache sooner.
  assert.equal(cacheFacts([step(0, 10_000, 0), step(60, 100, 10_000)], () => 3600).lifetime, 3600)
  assert.equal(cacheFacts([step(0, 10_000, 0), step(60, 100, 10_000), step(1000, 10_200, 0)], () => 3600).lifetime, 600)
})

test('a provider that reports no cache gets no clock', () => {
  const facts = cacheFacts([step(0, 10_000, 0), step(60, 10_100, 0)], none)
  assert.equal(facts.reported, false)
  assert.equal(facts.lastRequestAt, null)
  assert.equal(facts.contextTokens, 10_100)
  assert.equal(cacheFacts([], none).contextTokens, null)
})

test('request bodies say how long their cache lives', () => {
  assert.equal(ttlOf('{"cache_control":{"type":"ephemeral"}}'), 300)
  assert.equal(ttlOf('{"cache_control":{"type":"ephemeral","ttl":"1h"}}'), 3600)
  assert.equal(ttlOf('{"prompt_cache_retention":"24h"}'), 86_400)
  assert.equal(ttlOf('{"messages":[]}'), 0)
})

test('limits come from Claude and ChatGPT plan responses, and nowhere else', () => {
  const claude = limitsFromHeaders(new Headers({ 'anthropic-ratelimit-unified-5h-utilization': '0.42', 'anthropic-ratelimit-unified-5h-reset': '1800000000' }), 0)
  assert.deepEqual(claude, { fiveHour: { percentUsed: 42, resetsAt: '2027-01-15T08:00:00.000Z' } })
  const codex = limitsFromHeaders(new Headers({ 'x-codex-primary-used-percent': '7', 'x-codex-primary-window-minutes': '10080', 'x-codex-primary-reset-after-seconds': '60' }), 0)
  assert.deepEqual(codex, { week: { percentUsed: 7, resetsAt: '1970-01-01T00:01:00.000Z' } })
  const socket = limitsFromFrame(JSON.stringify({ type: 'codex.rate_limits', rate_limits: { primary: { used_percent: 12, window_minutes: 300, reset_at: 60 }, secondary: null } }), 0)
  assert.equal(socket?.fiveHour?.percentUsed, 12)
  assert.equal(limitsFromHeaders(new Headers({ 'x-ratelimit-remaining-requests': '9' }), 0), null)
  assert.equal(limitsFromFrame('not json codex.rate_limits', 0), null)
})

test('an unmeasured cache is never shown warm past five minutes, nor kept warm', () => {
  const state = { ...initialClock(), anchor: 0, contextTokens: 50_000 }
  assert.equal(view(state, 299_000, 3600).state, 'warning')
  assert.equal(view(state, 301_000, 3600).state, 'cold')
  assert.equal(canKeepWarm(state, 1000), false)
  assert.equal(canKeepWarm({ ...state, lifetime: 300 }, 1000), true)
  assert.equal(canKeepWarm({ ...state, lifetime: 300 }, 290_000), false)
})

test('renewal times use the local zone without Intl', () => {
  // 23:30 UTC on 22 Dec is 01:30 on the 23rd at UTC+2.
  const now = Date.UTC(2026, 11, 22, 20, 0)
  const phrase = renewalPhrase('2026-12-22T23:30:00.000Z', now, { utcOffset: () => 7200, hourCycle: 'h23' })
  assert.match(phrase ?? '', /tomorrow at 01:30/)
})

test('every pose draws clean shapes at every moment', () => {
  for (const pose of ['wake', 'idle', 'think', 'read', 'type', 'lift', 'ask', 'write', 'compact', 'done', 'stop', 'error', 'cold', 'sleep'] as const) {
    for (const mood of ['calm', 'worried', 'panic'] as const) {
      const svg = clawdSvg(pose, mood, { animate: true, palette: LIGHT, fadeIn: false })
      for (let t = 0; t < 10; t += 0.13) {
        const shapes = frame(svg, t)
        assert.ok(shapes.length > 5 && !/NaN|undefined|Infinity/.test(JSON.stringify(shapes)), `${pose} ${mood} at ${t}`)
      }
    }
  }
})

test('OpenCode tool names pick the right pose', () => {
  const at = (tool: string) => reducePose(reducePose(initialPose(0), { type: 'working-changed', working: true }, 0), { type: 'tool-call', tool }, 0)
  assert.equal(at('grep').rawSub, 'read')
  assert.equal(at('subagent').rawSub, 'lift')
  assert.equal(at('edit').rawSub, 'type')
})