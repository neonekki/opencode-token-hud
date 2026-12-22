// The buttons' pure parts. init.ts owns every host call; this file decides.
import { tokens } from './format.ts'

/** Start fresh waits this long for its second click. */
export const FRESH_ARM_MS = 5_000
/** A busy state ends by itself after this, so no step label outlives its work. */
export const BUSY_TIMEOUT_MS = 120_000
/** How long an outcome note replaces "All clear." */
export const NOTE_MS = 8_000
/** The band's note line while the dashboard opens. */
export const DASHBOARD_OPENING = 'Opening the dashboard.'
/** The note after it failed, shown for NOTE_MS. */
export const DASHBOARD_FAILED = 'Could not open the dashboard.'

export type Busy = 'clean' | 'fresh-capture' | 'fresh-clear' | 'dashboard' | null

/** The band's own UI state: what a button is doing, the last outcome, the Start fresh arm. Plain JSON. */
export type UiState = {
  busy: Busy
  /** When `busy` was set (ms); the timeout counts from here. */
  busySince: number | null
  note: string | null
  /** The note shows until this time (ms). */
  noteUntil: number
  /** First Start fresh click (ms); null when disarmed. */
  freshArmedAt: number | null
}

export function initialUi(): UiState {
  return { busy: null, busySince: null, note: null, noteUntil: 0, freshArmedAt: null }
}

export function isArmed(ui: UiState, now: number): boolean {
  return ui.freshArmedAt !== null && now - ui.freshArmedAt < FRESH_ARM_MS
}

/** The busy state as it stands at `now`: a stale one has timed out. */
export function busyNow(ui: UiState, now: number): Busy {
  if (ui.busy === null || ui.busySince === null) return null
  return now - ui.busySince < BUSY_TIMEOUT_MS ? ui.busy : null
}

/** The "Full dashboard" link is ignored while anything else is busy (a second click included). */
export function canOpenDashboard(ui: UiState, now: number): boolean {
  return busyNow(ui, now) === null
}

/** What the dashboard link's own status line says: while it opens, and after it failed; null otherwise. */
export function dashboardStatus(busy: string | null, note: string | null): string | null {
  if (busy === 'dashboard') return DASHBOARD_OPENING
  return note === DASHBOARD_FAILED ? DASHBOARD_FAILED : null
}

export function withBusy(ui: UiState, busy: Busy, now: number): UiState {
  return { ...ui, busy, busySince: busy === null ? null : now, freshArmedAt: null }
}

export function withNote(ui: UiState, note: string, now: number): UiState {
  return { ...ui, note, noteUntil: now + NOTE_MS }
}

export function noteNow(ui: UiState, now: number): string | null {
  return ui.note !== null && now < ui.noteUntil ? ui.note : null
}

export type WarmOutcome =
  | { ok: true; lapsed: boolean; contextTokens: number; cacheRead?: number; lifetimeS?: number }
  | { ok: false; reason: string }

/** One line for the Keep warm outcome; a lapsed cache names what the warm-up cost. */
export function warmToast(o: WarmOutcome): string {
  if (!o.ok) return `Keep warm did not run: ${o.reason}.`
  if (o.lapsed) return `The cache had already dropped, so the warm-up re-read ${tokens(o.contextTokens)} tokens at full price.`
  // The receipt: what the warm-up read from the cache, and that the clock restarted.
  const read = o.cacheRead && o.cacheRead > 0 ? `: re-read ${tokens(o.cacheRead)} tokens from the cache` : ''
  const clock = o.lifetimeS ? ` The clock is back to ${Math.round(o.lifetimeS / 60)}m.` : ''
  return `Cache kept warm${read}.${clock}`
}
