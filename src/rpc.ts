// What the band and its server part say to each other. The band imports the types only.
import type { Limits } from './limits.ts'

export type Reply = {
  ok: boolean
  message?: string
  /** What a Keep warm found. */
  warm?: { lapsed: boolean; contextTokens: number; cacheRead: number; lifetimeS: number }
}

export type EngineFacts = {
  installed: boolean
  quality: {
    score: number
    grade: string
    drag: string | null
    toolCalls: number | null
    compactions: number
    recoveryStatus: string | null
    checkpointEpoch: number | null
    sessionStartEpoch: number | null
    fillPct: number | null
  } | null
  checkpointEpoch: number | null
  earlierCheckpoint: { epoch: number; about: string | null } | null
  savings: { last30Tokens: number | null } | null
  savingsHeadline: {
    usd30d: number | null
    usdWeek: number | null
    tokens30d: number | null
    display: { kind: 'week' | '30d' | 'tokens' | null; short: string; long: string } | null
  } | null
  savingsReason: string | null
}

export type Snapshot = {
  switches: { enabled: boolean; animate: boolean; cards: boolean; savings: boolean; ponytail: boolean; timeFormat: string }
  branch: string | null
  handoff: boolean
  engine: EngineFacts
  ponytail: { level: 'off' | 'lite' | 'full' | 'ultra'; installed: boolean; hasBoard: boolean }
  /** null on a new session's draft. */
  session: {
    createdAt: number
    limits: Limits | null
    cache: {
      /** When the cache was last used (ms). */
      anchor: number | null
      /** Measured lifetime in seconds; null when only the provider's usual one is known. */
      lifetime: number | null
      usual: number
      contextTokens: number | null
      reported: boolean
      readShare: number | null
      warming: boolean
      lapsed: boolean
    }
    lastTurnCost: number | null
    turns: number | null
    toolCalls: number
    compactions: number
  } | null
}

const object = { type: 'object' } as const
const session = { type: 'object', properties: { sessionID: { type: 'string' } }, required: ['sessionID'] } as const

export const hud = {
  id: 'token-hud',
  methods: {
    snapshot: { input: { type: 'object', properties: { sessionID: { type: 'string' } } }, output: object },
    clean: { input: session, output: object },
    warm: { input: session, output: object },
    fresh: { input: session, output: object },
    dashboard: { input: object, output: object },
    level: { input: { type: 'object', properties: { level: { enum: ['off', 'lite', 'full', 'ultra'] } }, required: ['level'] }, output: object },
    board: { input: object, output: object },
  },
  events: {},
} as const