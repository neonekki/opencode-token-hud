// Ponytail's level and board, read and written where its own OpenCode plugin keeps them.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { Snapshot } from './rpc.ts'

type Level = Snapshot['ponytail']['level']
const LEVELS: readonly string[] = ['off', 'lite', 'full', 'ultra']

const flagPath = () => join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'opencode', '.ponytail-active')
const configDirs = () => [
  process.env.XDG_CONFIG_HOME ? join(process.env.XDG_CONFIG_HOME, 'ponytail') : process.platform === 'win32' ? join(process.env.APPDATA || join(homedir(), 'AppData', 'Roaming'), 'ponytail') : join(homedir(), '.config', 'ponytail'),
  // Its Claude Code band writes the board here on every system.
  join(homedir(), '.config', 'ponytail'),
]

const levelOf = (text: unknown): Level | null => {
  const level = typeof text === 'string' ? text.trim().toLowerCase() : ''
  return LEVELS.includes(level) ? (level as Level) : null
}

function config(): { defaultMode?: unknown; hideStatus?: unknown } {
  try {
    return JSON.parse(readFileSync(join(configDirs()[0]!, 'config.json'), 'utf8').replace(/^\uFEFF/, '')) ?? {}
  } catch {
    return {}
  }
}

function level(): Level {
  try {
    const saved = levelOf(readFileSync(flagPath(), 'utf8'))
    if (saved) return saved
  } catch {
    // No level chosen yet: Ponytail runs at its default.
  }
  return levelOf(process.env.PONYTAIL_DEFAULT_MODE) ?? levelOf(config().defaultMode) ?? 'full'
}

/** Ponytail's own switch for its status line. */
export function hidden(): boolean {
  const env = process.env.PONYTAIL_HIDE_STATUS
  return env === undefined ? config().hideStatus === true : !/^(|0|false|no)$/i.test(env.trim())
}

export function boardPath(): string {
  const pages = configDirs().map(dir => join(dir, 'band', 'board.html'))
  return pages.find(existsSync) ?? pages[0]!
}

export function state(installed: boolean): Snapshot['ponytail'] {
  return { level: level(), installed, hasBoard: existsSync(boardPath()) }
}

/** Ponytail reads the file on every turn, so the next one runs at the new level. */
export function setLevel(wanted: string): boolean {
  const next = levelOf(wanted)
  if (!next) return false
  const file = flagPath()
  mkdirSync(join(file, '..'), { recursive: true })
  writeFileSync(`${file}.tmp`, next)
  renameSync(`${file}.tmp`, file)
  return true
}