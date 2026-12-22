// The Ponytail row, after its Claude Code band: compact, or detailed with the levels and figures.
import ui from '@opencode/ui'
import { dollars, duration, tokens } from './format.ts'

export const LEVELS = ['off', 'lite', 'full', 'ultra'] as const
export type Level = (typeof LEVELS)[number]

export type PonytailModel = {
  /** null until the server has answered. */
  level: Level | null
  installed: boolean
  hasBoard: boolean
  open: boolean
  cost: number | null
  /** What the last finished turn cost. */
  lastCost: number | null
  /** Turns in the session; null when a compaction hides the earlier ones. */
  turns: number | null
  tokens: number | null
  output: number | null
  startedAt: number | null
  now: number
}

export type PonytailHandlers = { level: (l: Level) => void; toggle: () => void; review: () => void; audit: () => void; board: () => void; copy: (markdown: string) => void }

export function money(v: number | null): string {
  if (v === null) return '$--'
  return v >= 1000 ? dollars(v) : `$${v.toFixed(2)}`
}

const age = (m: PonytailModel): number | null => (m.startedAt === null ? null : Math.max(0, (m.now - m.startedAt) / 1000))
const levelText = (m: PonytailModel): string => (m.level === null ? '--' : m.installed ? m.level : 'not installed')

/** The figures as Markdown, for a pull request or an issue. */
export function taskMarkdown(m: PonytailModel): string {
  const s = age(m)
  return [
    '**Task**',
    `- cost: ${money(m.cost)}${m.lastCost !== null ? ` (last turn ${money(m.lastCost)})` : ''}`,
    `- context tokens: ${m.tokens === null ? '--' : tokens(m.tokens)}`,
    `- session time: ${s === null ? '--' : duration(s)}`,
    `- ponytail: ${levelText(m)}`,
  ].join('\n')
}

export function drawPonytail(m: PonytailModel, on: PonytailHandlers) {
  const missing = m.level !== null && !m.installed
  const link = (key: string, text: string, onPress: () => void, disabled = false) => ui.button({ key: `pt-${key}`, text, variant: 'ghost', size: 'small', disabled, onPress })
  const links = [link('review', 'Review', on.review, missing), link('audit', 'Audit', on.audit, missing), m.hasBoard ? link('board', 'Board', on.board) : null]
  const s = age(m)
  const time = s === null ? '--' : duration(s)
  const active = m.installed && m.level !== null && m.level !== 'off'
  const dot = ui.box({ w: 8, h: 8, radius: 4, fill: active ? 'status-info' : 'text-weaker' })

  if (!m.open) {
    return ui.row({ key: 'pt-compact', w: 'full', gap: 12, align: 'center', wrap: true }, [
      ui.row({ key: 'pt-level', gap: 7, px: 6, py: 3, radius: 6, align: 'center', role: 'button', label: `Ponytail ${levelText(m)}`, help: 'Show the four levels', focusable: true, hover: 'surface-hover', press: 'surface-press', onPress: on.toggle }, [
        dot,
        ui.rich([{ text: 'Ponytail ', bold: true }, levelText(m)], { size: 13, color: 'text-strong', noWrap: true }),
      ]),
      ui.text(money(m.cost), { size: 13, color: 'text-strong', tabular: true, noWrap: true }),
      m.lastCost !== null ? ui.text(`last ${money(m.lastCost)}`, { size: 13, color: 'text-weak', tabular: true, noWrap: true }) : null,
      ui.text(time, { size: 13, color: 'text-weak', noWrap: true }),
      ui.spacer(),
      ui.row({ key: 'pt-links', gap: 2, align: 'center' }, [...links, link('open', 'Details', on.toggle)]),
    ])
  }

  const column = (key: string, label: string, value: string, sub: string) =>
    ui.col({ key: `pt-col-${key}`, grow: 1, shrink: true, minW: 0, gap: 2 }, [
      ui.text(label, { size: 12, color: 'text-weak' }),
      ui.text(value, { size: 20, weight: 'semibold', color: 'text-strong', tabular: true, noWrap: true }),
      ui.text(sub, { size: 12, color: 'text-weak', truncate: true }),
    ])
  const per = m.turns !== null && m.turns > 0 ? m.turns : null
  return ui.col({ key: 'pt-detail', w: 'full', gap: 10 }, [
    ui.row({ key: 'pt-top', w: 'full', gap: 8, align: 'center', wrap: true }, [
      ui.row({ key: 'pt-levels', gap: 2, align: 'center' }, LEVELS.map(l => ui.button({
        key: `pt-level-${l}`, text: l, size: 'small', disabled: missing, pressed: m.installed && l === m.level,
        variant: m.installed && l === m.level ? 'primary' : 'ghost-muted', onPress: () => on.level(l),
      }))),
      ui.spacer(),
      ui.row({ key: 'pt-links', gap: 2, align: 'center' }, [link('copy', 'Copy', () => on.copy(taskMarkdown(m))), ...links, link('close', 'Compact', on.toggle)]),
    ]),
    !missing ? null : ui.text('Ponytail is not installed in OpenCode. Run: opencode plugin add @dietrichgebert/ponytail', { size: 12, color: 'text-weak', wrap: true, selectable: true, px: 6 }),
    ui.row({ key: 'pt-columns', w: 'full', gap: 16, px: 6 }, [
      column('cost', 'cost', money(m.cost), [m.lastCost !== null ? `last ${money(m.lastCost)}` : '', per && m.cost !== null ? `avg ${money(m.cost / per)}` : ''].filter(Boolean).join(' · ')),
      column('tokens', 'context tokens', m.tokens === null ? '--' : tokens(m.tokens), [m.output !== null ? `${tokens(m.output)} out` : '', per ? `${per} ${per === 1 ? 'turn' : 'turns'}` : ''].filter(Boolean).join(' · ')),
      column('time', 'session time', time, per && s !== null ? `avg ${duration(s / per)} / turn` : ''),
    ]),
  ])
}