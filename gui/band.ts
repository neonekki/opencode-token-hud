import ui from '@opencode/ui'
import type { Palette } from './clawd.ts'
import type { Snapshot } from './contracts.ts'
import { savingsRetryNote, type FormatOptions } from './format.ts'
import { ICON_ALT, type IconName } from './icons.ts'
import { QUALITY_FLOOR, sentence, type ActionId, type Run } from './ladder.ts'
import { cards, marks, row, type Card, type Mark, type MarkTone } from './marks.ts'
import type { Shape } from './motion.ts'
import { headline, ROOMY_COLUMNS, type Headline } from './size.ts'

type Tones = { good: string; caution: string; bad: string; cold: string; track: string; card: string }

/** The design page's tone colours, light or dark as the app is. */
export function tonesFor(p: Palette, dark: boolean): Tones {
  return { good: dark ? '#2f9e55' : '#1d8c49', caution: '#c98a1b', bad: p.bad, cold: p.cold, track: dark ? '#4b4a46' : '#d9d6cd', card: '#ffffff' }
}

/** One icon size everywhere, so the headline's words start where the gauges' numbers do. */
const ICON_PX = 20
const TEXT = { size: 13, color: 'text-strong' } as const

const toneColor = (tone: MarkTone, t: Tones): string => (tone === 'none' ? t.track : t[tone])

/** A mark's ring or grade badge: the colour lives here, the text stays ink. */
function markPicture(mark: Mark, t: Tones) {
  const color = ui.hex(toneColor(mark.tone, t))
  const box = { w: ICON_PX, h: ICON_PX, viewBox: [20, 20], role: 'img' as const, label: mark.alt }
  if (mark.badge !== undefined) {
    return ui.canvas({ ...box, center: true, shapes: [{ kind: 'rect', rect: [1, 1, 18, 18], radius: 5, fill: color }] }, [
      ui.text(mark.badge, { size: 11.5, weight: 'bold', lineHeight: 20, textAlign: 'center', color: mark.tone === 'none' ? 'text-weak' : ui.hex(t.card) }),
    ])
  }
  const cold = mark.tone === 'cold'
  const p = Math.min(100, mark.ringPercent ?? 0)
  return ui.canvas({
    ...box,
    shapes: [
      { kind: 'circle', center: [10, 10], radius: 7, stroke: cold ? color : ui.hex(t.track), strokeWidth: 3.2, ...(cold ? { dash: [2.2, 2.2] } : {}) },
      ...(p >= 100
        ? [{ kind: 'circle' as const, center: [10, 10], radius: 7, stroke: color, strokeWidth: 3.2 }]
        : p > 0
          ? [{ kind: 'arc' as const, center: [10, 10], radius: 7, startAngle: -Math.PI / 2, endAngle: -Math.PI / 2 + (p / 100) * 2 * Math.PI, stroke: color, strokeWidth: 3.2, cap: 'round' as const }]
          : []),
    ],
  })
}

function runsOf(runs: Run[], t: Tones, props: Record<string, unknown> = {}) {
  return ui.rich(runs.map(r => ({ text: r.text, bold: Boolean(r.lose || r.strong), ...(r.lose ? { color: ui.hex(t.bad) } : {}) })), { ...TEXT, ...props })
}

function icon(name: IconName, color?: string) {
  return ui.icon(`hud-${name}`, { size: ICON_PX, color: color ? ui.hex(color) : 'text-strong', label: ICON_ALT[name] })
}

export type Model = {
  snap: Snapshot
  tones: Tones
  sheetOpen: boolean
  /** The mark whose explanation is showing. */
  openMark: Mark['id'] | null
  /** The marks' explanations; off, the marks are plain and do nothing. */
  hoverCards: boolean
  /** The savings headline and the row's full savings line; TOKEN_OPTIMIZER_STATUS_BAR_SAVINGS=0 hides it. */
  showSavings: boolean
  savingsReason: string | null
  savingsComputedAt: number | null
  savingsRefreshFailed: boolean
  /** Keep warm can run now (the one guard): only then does the row offer it. */
  canWarm: boolean
  /** The band's width in text cells. */
  columns: number
}

export type Handlers = { act: (id: ActionId) => void; dashboard: () => void; details: () => void; explain: (id: Mark['id']) => void }

/** Clawd's canvas; `shapes` hold the previous pose too while a new one fades in over it. */
export function drawClawd(shapes: Shape[], alt: string, roomy: boolean) {
  return ui.canvas({
    key: 'clawd',
    w: roomy ? 72 : 48,
    h: roomy ? 57 : 38,
    viewBox: [18, 14.2],
    role: 'img',
    label: alt,
    shapes: shapes.map(s => ({
      kind: 'path' as const,
      d: s.d,
      ...(s.fill ? { fill: ui.hex(s.fill) } : {}),
      ...(s.stroke ? { stroke: ui.hex(s.stroke), strokeWidth: s.width, cap: 'round' as const, join: 'round' as const } : {}),
      ...(s.dash ? { dash: s.dash, dashOffset: s.dashOffset } : {}),
    })),
  })
}

/** The five marks. Pressing one opens its explanation under them; no hover, so none can overlap. */
function markRow(m: Model, list: Mark[], on: Handlers) {
  return ui.row({ key: 'marks', wrap: true, align: 'center', gap: 4 }, list.map(mark => {
    const open = m.openMark === mark.id
    // Always labelled: without the word, nobody knows which number is which.
    const words = ui.rich([{ text: mark.value, bold: true }, ' ', { text: mark.label }], { ...TEXT, noWrap: true })
    const body = [markPicture(mark, m.tones), words]
    const box = { key: `mark-${mark.id}`, align: 'center', gap: 7, px: 6, py: 3, radius: 7, fill: open ? ('surface-selected' as const) : undefined } as const
    return m.hoverCards
      ? ui.row({ ...box, role: 'button', label: mark.alt, focusable: true, hover: 'surface-hover', press: 'surface-press', onPress: () => on.explain(mark.id) }, body)
      : ui.row(box, body)
  }))
}

/** The pressed mark's explanation, under the divider. */
function panel(card: Card, t: Tones, on: Handlers) {
  return ui.col({ key: `panel-${card.id}`, w: 'full', gap: 3, pt: 2 }, [
    ui.text(card.title, { ...TEXT, weight: 'semibold' }),
    runsOf(card.means, t, { wrap: true }),
    card.todo.length ? runsOf(card.todo, t, { wrap: true }) : null,
    card.actions.length
      ? ui.row({ gap: 8, pt: 5 }, card.actions.map(a => ui.button({ key: `card-${card.id}-${a.id}`, text: a.label, size: 'small', onPress: () => on.act(a.id) })))
      : null,
  ])
}

/** The unfolded row: the facts, what the headline had no room for, and the quality actions when it sags. */
function detailRow(m: Model, head: Headline, on: Handlers, timeOpts: FormatOptions) {
  const { snap, tones: t } = m
  const say = sentence(snap, timeOpts)
  const detail = row(snap)
  const display = m.showSavings ? snap.savingsHeadline?.display : null
  const long = display ? display.long || display.short : ''
  // Not twice: a wide headline already spells it out.
  const savingsLine = head.kind === 'savings' && head.runs[0]?.text === long ? '' : long
  const q = snap.quality
  const sagging = q !== null && (q.score < QUALITY_FLOOR || q.recoveryStatus === 'needs_attention')
  const rowActions = (sagging ? cards(snap, timeOpts).find(c => c.id === 'quality')?.actions ?? [] : [])
    .filter(a => a.id !== say.action?.id && !(a.id === 'clean' && say.action?.id === 'clean-first'))
  const retry = savingsRetryNote(m.savingsRefreshFailed, m.savingsComputedAt, snap.now)
  const reason = m.savingsReason ?? (snap.savingsLoading ? 'Still counting savings.' : detail.savings.reason)

  return ui.col({ key: 'row', w: 'full', gap: 8 }, [
    ui.row({ key: 'facts', w: 'full', wrap: true, align: 'center', gap: 16 }, [
      ...detail.facts.map((f, i) => ui.row({ key: `fact-${i}`, align: 'center', gap: 7 }, [icon(f.icon), runsOf(f.runs, t, { noWrap: true })])),
      ...rowActions.map(a => ui.button({ key: `row-${a.id}`, text: a.label, size: 'small', onPress: () => on.act(a.id) })),
      savingsLine ? ui.spacer() : null,
      savingsLine ? ui.row({ key: 'saved', align: 'center', gap: 7, shrink: true, minW: 0 }, [icon('saved', t.good), ui.rich(amounts(savingsLine), { ...TEXT, wrap: true, shrink: true })]) : null,
    ]),
    detail.savings.state !== 'ready'
      ? ui.row({ key: 'savings', align: 'center', gap: 7, w: 'full' }, [icon('saved'), ui.text(reason ?? '', { ...TEXT, wrap: true, shrink: true })])
      : retry ? ui.text(retry, TEXT) : null,
  ])
}

/** The savings line with its amounts in bold. */
const amounts = (line: string) => line.split(/(\$[\d,.]+|[\d.]+[KMB])/).filter(Boolean).map(text => ({ text, bold: /^\$?[\d,.]+[KMB]?$/.test(text) }))

/** The boxed arrow beside Clawd that unfolds the rest. */
export function drawArrow(open: boolean, onPress: () => void) {
  return ui.row({
    key: 'details', w: 28, h: 28, radius: 7, align: 'center', justify: 'center', shrink: false, fill: 'bg-base', border: 'border-base',
    role: 'button', label: open ? 'Hide details' : 'Show details', focusable: true, hover: 'surface-hover', press: 'surface-press', onPress,
  }, [ui.text(open ? '▴' : '▾', { size: 13, color: 'text-strong' })])
}

/** Claude's own tint when light, the app's card colour when dark, where the original follows the app too. */
export const cardFill = (dark: boolean) => (dark ? 'surface-1' : ui.hex('#edece5'))

/** One line across the card between its parts. */
export const rule = (key: string) => ui.box({ key, w: 'full', h: 1, fill: 'border-base' })

/**
 * Beside the arrow: the name and headline with the buttons at their end, then the marks on a line of their own,
 * since OpenCode's column is too narrow for five of them next to the buttons. Narrow, the buttons go under the marks.
 */
export function drawWords(m: Model, on: Handlers, timeOpts: FormatOptions) {
  const { snap, tones: t } = m
  const say = sentence(snap, timeOpts)
  const head = headline(say, snap, m.columns, m.showSavings)
  const roomy = m.columns >= ROOMY_COLUMNS
  // Offered here, not only in the explanation: a card can be closed when the cache is about to drop.
  const warm = m.canWarm && !snap.busy && !snap.freshArmed && say.action?.id !== 'warm' && (snap.cache.state === 'warm' || snap.cache.state === 'warning')
  const line = ui.row({ key: 'headline', grow: 1, shrink: true, w: roomy ? undefined : 'full', align: 'center', gap: 7, minW: roomy ? 260 : 0, pl: 6 }, [
    !roomy ? null : ui.text('Token Optimizer', { ...TEXT, weight: 'bold', noWrap: true, pr: 3 }),
    head.kind === 'savings' ? icon('saved', t.good) : icon(say.icon, toneColor(say.tone, t)),
    // Savings stay one line; a warning wraps so its reason is never lost.
    runsOf(head.runs, t, { grow: 1, shrink: true, ...(head.kind === 'savings' ? { truncate: true } : { wrap: true }) }),
  ])
  const buttons = ui.row({ key: 'buttons', pl: roomy ? 0 : 6, wrap: !roomy, align: 'center', gap: 6, shrink: false }, [
    say.action ? ui.button({ key: 'action', variant: 'primary', size: 'small', text: say.action.label, onPress: () => on.act(say.action!.id) }) : null,
    warm ? ui.button({ key: 'row-warm', size: 'small', text: 'Keep warm', onPress: () => on.act('warm') }) : null,
    ui.button({ key: 'dashboard', variant: 'ghost', size: 'small', text: 'Dashboard ↗', disabled: snap.busy !== null, onPress: () => on.dashboard() }),
  ])
  return ui.col({ key: 'words', grow: 1, shrink: true, minW: 0, gap: 4 }, [
    // Wrapping, so beside an open side panel the buttons drop under the words instead of squeezing them.
    ui.row({ key: 'top', w: 'full', wrap: true, align: 'center', gap: 8, minW: 0 }, roomy ? [line, buttons] : [line]),
    markRow(m, marks(snap, timeOpts), on),
    roomy ? null : buttons,
  ])
}

/** What is unfolded, across the whole card: a mark's explanation, or the details. */
export function drawBelow(m: Model, on: Handlers, timeOpts: FormatOptions) {
  const openCard = m.hoverCards ? cards(m.snap, timeOpts).find(c => c.id === m.openMark) : undefined
  // A mark that has since gone (a limit renewed) holds no panel, so it must not hide the row either.
  if (!openCard && !m.sheetOpen) return null
  const head = headline(sentence(m.snap, timeOpts), m.snap, m.columns, m.showSavings)
  return ui.col({ key: 'below', w: 'full', gap: 10 }, [
    rule('below-rule'),
    ui.box({ w: 'full', px: 6 }, [openCard ? panel(openCard, m.tones, on) : detailRow(m, head, on, timeOpts)]),
  ])
}
