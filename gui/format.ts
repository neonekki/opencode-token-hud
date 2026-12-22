// Pure formatting for the band: clocks, token counts, relative and local times,
// grades. No I/O. The desktop's plugin runtime has no Intl, so dates are built by hand.

/** `utcOffset` gives the local zone's seconds from UTC at a time; `time` writes a clock time the way the app does; hourCycle forces a 12- or 24-hour clock. */
export type FormatOptions = { utcOffset?: (ms: number) => number; time?: (ms: number) => string; hourCycle?: 'h12' | 'h23' }

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

const MINUTE = 60_000
const DAY_MIN = 24 * 60

/** The note after refreshes failed: "Last updated 3 days ago. Will try again later." Retries back off up to ten minutes, so it promises no exact time. */
export function savingsRetryNote(failed: boolean, computedAt: number | null, nowMs: number): string | null {
  if (!failed || computedAt === null) return null
  return `Last updated ${ago(computedAt * 1000, nowMs)}. Will try again later.`
}

/** Seconds as m:ss, clamped to 0:00..60:00 (the longest cache lifetime is an hour). */
export function clock(sec: number): string {
  const s = Math.min(3600, Math.max(0, Math.floor(Number.isFinite(sec) ? sec : 0)))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

/** Minutes left as 52m; a countdown that only needs to move once a minute. */
export function minutes(sec: number): string {
  const s = Math.min(3600, Math.max(0, Number.isFinite(sec) ? sec : 0))
  return `${Math.ceil(s / 60)}m`
}

/** Token counts as 940, 340k, 1.2M, 50M. */
export function tokens(n: number): string {
  if (!Number.isFinite(n) || n < 0) return '--'
  if (n < 1000) return String(Math.round(n))
  if (n < 999_500) return `${Math.round(n / 1000)}k`
  const scale = n < 999_500_000 ? { d: 1e6, u: 'M' } : { d: 1e9, u: 'B' }
  const v = n / scale.d
  const text = v < 9.95 ? v.toFixed(1).replace(/\.0$/, '') : String(Math.round(v))
  return text + scale.u
}

/** Time until `targetMs` from `nowMs`: "in 48 minutes", "in 2h 14m", "in 6 days". Past targets read as `ago`. */
export function relative(targetMs: number, nowMs: number): string {
  const diff = targetMs - nowMs
  if (diff < 0) return ago(targetMs, nowMs)
  const mins = Math.round(diff / MINUTE)
  if (mins < 1) return 'in under a minute'
  if (mins < 60) return mins === 1 ? 'in 1 minute' : `in ${mins} minutes`
  if (mins < DAY_MIN) {
    const m = mins % 60
    return m === 0 ? `in ${Math.floor(mins / 60)}h` : `in ${Math.floor(mins / 60)}h ${String(m).padStart(2, '0')}m`
  }
  const days = Math.floor(mins / DAY_MIN)
  if (days < 2) {
    const h = Math.floor((mins % DAY_MIN) / 60)
    return h === 0 ? 'in 1 day' : `in 1 day ${h}h`
  }
  return `in ${days} days`
}

/** Time since `thenMs`: "just now", "3 min ago", "2h 5m ago", "3 days ago". */
export function ago(thenMs: number, nowMs: number): string {
  const mins = Math.floor(Math.max(0, nowMs - thenMs) / MINUTE)
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins}m ago`
  if (mins < DAY_MIN) {
    const m = mins % 60
    return m === 0 ? `${Math.floor(mins / 60)}h ago` : `${Math.floor(mins / 60)}h ${m}m ago`
  }
  const days = Math.floor(mins / DAY_MIN)
  return days === 1 ? '1 day ago' : `${days} days ago`
}

/** A span in seconds: "48m", "1h 5m", "under 1m". */
export function duration(sec: number): string {
  const s = Math.max(0, Math.floor(sec))
  if (s < 60) return 'under 1m'
  const mins = Math.floor(s / 60)
  if (mins < 60) return `${mins}m`
  return `${Math.floor(mins / 60)}h ${mins % 60}m`
}

/** Whole dollars with thousands separators: "$1,234". */
export function dollars(v: number): string {
  return '$' + String(Math.round(v)).replace(/\B(?=(\d{3})+$)/g, ',')
}

function timeOf(ms: number, local: Date, opts: FormatOptions): string {
  if (!opts.hourCycle && opts.time) return opts.time(ms)
  const h = local.getUTCHours()
  const m = String(local.getUTCMinutes()).padStart(2, '0')
  return opts.hourCycle === 'h23' ? `${String(h).padStart(2, '0')}:${m}` : `${h % 12 || 12}:${m} ${h < 12 ? 'AM' : 'PM'}`
}

/** Local renewal time from an ISO reset: "today at 3:20 PM", "tomorrow at 9:00 AM", "Thursday, Oct 8 at 9:00 AM". Null when unparseable. */
export function renewal(iso: string | null, nowMs: number, opts: FormatOptions = {}): string | null {
  if (!iso) return null
  const at = Date.parse(iso)
  if (!Number.isFinite(at)) return null
  const shift = (ms: number) => ms + (opts.utcOffset?.(ms) ?? 0) * 1000
  const local = new Date(shift(at))
  const time = timeOf(at, local, opts)
  const diff = Math.floor(shift(at) / 86_400_000) - Math.floor(shift(nowMs) / 86_400_000)
  if (diff === 0) return `today at ${time}`
  if (diff === 1) return `tomorrow at ${time}`
  return `${WEEKDAYS[local.getUTCDay()]}, ${MONTHS[local.getUTCMonth()]} ${local.getUTCDate()} at ${time}`
}

/** Renewal for use after "Renews": "at 3:20 PM" today, otherwise as `renewal`. */
export function renewalPhrase(iso: string | null, nowMs: number, opts: FormatOptions = {}): string | null {
  const r = renewal(iso, nowMs, opts)
  return r && r.startsWith('today ') ? r.slice('today '.length) : r
}

/** Letter grade with the same boundaries as score_to_grade in measure.py. */
export function gradeOf(score: number): 'S' | 'A' | 'B' | 'C' | 'D' | 'F' {
  if (score >= 90) return 'S'
  if (score >= 80) return 'A'
  if (score >= 70) return 'B'
  if (score >= 55) return 'C'
  if (score >= 40) return 'D'
  return 'F'
}
