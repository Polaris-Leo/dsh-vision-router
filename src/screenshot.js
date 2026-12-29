import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

// The OS requires a fresh manual selection. No shell, arbitrary paths, clipboard or full-screen fallback.
export async function captureSelection(signal) {
  signal.throwIfAborted()
  if (process.platform !== 'darwin') throw new Error('选区截图仅支持 macOS。')
  const dir = await mkdtemp(join(tmpdir(), 'vr-selection-'))
  try {
    const file = join(dir, 'selection.png')
    await promisify(execFile)('/usr/sbin/screencapture', ['-i', '-s', '-x', '-t', 'png', file], {
      signal,
      timeout: 60000,
    })
    if ((await stat(file)).size > 16 * 1024 * 1024) throw new Error()
    return await readFile(file, { signal })
  } catch {
    throw new Error('已取消选区、未获屏幕录制权限或截图超过 16 MiB。')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}
