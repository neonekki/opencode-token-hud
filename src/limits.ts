// Usage limits as providers report them on their own responses. No credentials are read. Pure.

export type Limit = { percentUsed: number; resetsAt: string | null }
export type Limits = { fiveHour?: Limit; week?: Limit }

/** Windows up to a day show as the five-hour mark, longer ones as the weekly one. */
const DAY_MINUTES = 1440

function limit(percent: unknown, resetSeconds: number | null): Limit | null {
  const p = Number(percent)
  if (percent === null || percent === undefined || percent === '' || !Number.isFinite(p)) return null
  return { percentUsed: Math.max(0, p), resetsAt: resetSeconds && Number.isFinite(resetSeconds) ? new Date(resetSeconds * 1000).toISOString() : null }
}

const orNull = (l: Limits): Limits | null => (l.fiveHour || l.week ? l : null)

/** Claude plans and ChatGPT plans both put their windows in response headers. */
export function limitsFromHeaders(headers: { get(name: string): string | null }, now: number): Limits | null {
  const out: Limits = {}
  for (const [name, key] of [['5h', 'fiveHour'], ['7d', 'week']] as const) {
    const used = headers.get(`anthropic-ratelimit-unified-${name}-utilization`)
    const l = used === null ? null : limit(Number(used) * 100, Number(headers.get(`anthropic-ratelimit-unified-${name}-reset`)))
    if (l) out[key] = l
  }
  for (const name of ['primary', 'secondary']) {
    const get = (field: string) => headers.get(`x-codex-${name}-${field}`)
    const after = get('reset-after-seconds')
    const minutes = Number(get('window-minutes')) || (name === 'primary' ? 300 : 10_080)
    const l = limit(get('used-percent'), Number(get('reset-at')) || (after === null ? null : now / 1000 + Number(after)))
    if (l) out[minutes <= DAY_MINUTES ? 'fiveHour' : 'week'] = l
  }
  return orNull(out)
}

/** ChatGPT plans over a WebSocket send them as a frame of their own. */
export function limitsFromFrame(frame: string, now: number): Limits | null {
  if (!frame.includes('codex.rate_limits')) return null
  try {
    const event = JSON.parse(frame)
    if (event.type !== 'codex.rate_limits') return null
    const out: Limits = {}
    for (const name of ['primary', 'secondary']) {
      const w = event.rate_limits?.[name]
      if (!w) continue
      const l = limit(w.used_percent, Number(w.reset_at) || (w.reset_after_seconds === undefined ? null : now / 1000 + Number(w.reset_after_seconds)))
      if (l) out[(Number(w.window_minutes) || (name === 'primary' ? 300 : 10_080)) <= DAY_MINUTES ? 'fiveHour' : 'week'] = l
    }
    return orNull(out)
  } catch {
    return null
  }
}