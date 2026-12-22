// The 16x16 stroke icons from the design page live in icons/hud-<name>.svg.
export type IconName = 'branch' | 'clock' | 'tool' | 'compact' | 'bookmark' | 'cold' | 'hourglass' | 'gauge' | 'check' | 'slip' | 'ask' | 'saved'

/** Default alt text naming each icon, used when the caller passes none. */
export const ICON_ALT: Record<IconName, string> = {
  branch: 'Branch',
  clock: 'Clock',
  tool: 'Tool calls',
  compact: 'Compaction',
  bookmark: 'Checkpoint',
  cold: 'Cold cache',
  hourglass: 'Cache countdown',
  gauge: 'Gauge',
  check: 'All clear',
  slip: 'Quality slipping',
  ask: 'Question',
  saved: 'Tokens saved',
}
