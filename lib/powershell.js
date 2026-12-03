/**
 * PowerShell bridge for the sweeper host plugin.
 *
 * Two things matter here and nothing else:
 * - The host runs on Windows where Node's `fs` has no ACL API. Everything that
 *   needs a DACL/SACL goes through one `powershell.exe` process.
 * - Results must survive non-ASCII paths. `ConvertTo-Json` writes to a UTF-8
 *   file we read back, instead of the console stream whose codepage is the
 *   OEM one.
 *
 * @module dsh-sweeper/lib/powershell
 */

import { spawn } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

const PS_EXE = process.env.DSH_SWEEPER_POWERSHELL || 'powershell.exe'

/** Script preamble: error discipline, UTF-8 JSON result channel, helper. */
const PRELUDE = String.raw`
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
function Out-Json($obj) {
  $json = ConvertTo-Json -InputObject $obj -Compress -Depth 12
  [IO.File]::WriteAllText($env:DSH_SWEEPER_OUT, $json, (New-Object System.Text.UTF8Encoding($false)))
}
`

/** @param {number} ms - upper bound for one PowerShell call. */
const DEFAULT_TIMEOUT = 45000

/**
 * Spawn PowerShell with a script on stdin and collect its JSON result.
 * @param {string} script - script body; runs after {@link PRELUDE}.
 * @param {Record<string, string>} [env] - extra environment for the child.
 * @param {{timeoutMs?: number}} [options]
 * @returns {Promise<{ok: boolean, error?: string} & Record<string, any>>}
 */
export async function runPs(script, env = {}, options = {}) {
  const dir = await mkdtemp(path.join(tmpdir(), 'dsh-sweeper-ps-'))
  const outFile = path.join(dir, 'result.json')
  try {
    const child = await spawnAsync(
      PS_EXE,
      ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', '-'],
      `${PRELUDE}\n${script}\n`,
      { ...env, DSH_SWEEPER_OUT: outFile },
      options.timeoutMs ?? DEFAULT_TIMEOUT,
    )
    let raw = ''
    try {
      raw = await readFile(outFile, 'utf8')
    } catch {
      // no result file: the script died before writing one
    }
    const trimmed = raw.replace(/^\uFEFF/, '').trim()
    if (trimmed === '') {
      const detail = child.stderr.trim() || child.stdout.trim()
      return { ok: false, error: detail || `PowerShell 退出码 ${child.code}` }
    }
    try {
      return JSON.parse(trimmed)
    } catch {
      return { ok: false, error: `无法解析 PowerShell 输出：${trimmed.slice(0, 400)}` }
    }
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {})
  }
}

/**
 * Run a child process, feed stdin, and resolve with exit code plus captured
 * streams. Never rejects: failures surface through `code === -1` and `stderr`.
 */
function spawnAsync(command, args, input, env, timeoutMs) {
  return new Promise((resolve) => {
    let settled = false
    const done = (value) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(value)
    }
    const child = spawn(command, args, {
      windowsHide: true,
      env: { ...process.env, ...env },
    })
    let stdout = ''
    let stderr = ''
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (chunk) => { stdout += chunk })
    child.stderr.on('data', (chunk) => { stderr += chunk })
    const timer = setTimeout(() => {
      child.kill()
      done({ code: -1, stdout, stderr: `${stderr}\n超时（${timeoutMs}ms）` })
    }, timeoutMs)
    child.on('error', (error) => done({ code: -1, stdout, stderr: `${stderr}\n${String(error)}` }))
    child.on('close', (code) => done({ code, stdout, stderr }))
    child.stdin.on('error', () => {})
    child.stdin.end(input)
  })
}
