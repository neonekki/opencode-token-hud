import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'

/** Opens a file with the system's default app; false when nothing could open it. */
export function open(path: string): Promise<boolean> {
  if (!existsSync(path)) return Promise.resolve(false)
  const [command, args] =
    process.platform === 'win32'
      ? // Not `cmd /c start`: cmd would split a path at "&".
        [`${process.env.SystemRoot || 'C:\\Windows'}\\System32\\rundll32.exe`, ['url.dll,FileProtocolHandler', path]]
      : [process.platform === 'darwin' ? 'open' : 'xdg-open', [path]]
  return new Promise(resolve => {
    const child = spawn(command, args, { detached: true, stdio: 'ignore', windowsHide: true })
    child.once('error', () => resolve(false))
    child.once('exit', code => resolve(code === 0))
    child.once('spawn', () => {
      child.unref()
      // Still running after a moment: the app is starting.
      setTimeout(() => resolve(true), 2000).unref()
    })
  })
}