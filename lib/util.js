/**
 * Small shared helpers for the sweeper host plugin: JSON http plumbing,
 * storage location under DSH_HOME, and byte/time formatting used by tool
 * output.
 *
 * @module dsh-sweeper/lib/util
 */

import { mkdir, appendFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'

/** @returns {string} DSH home directory (honours DSH_HOME). */
export function dshHome() {
  return process.env.DSH_HOME || path.join(homedir(), '.dsh')
}

/** @returns {string} plugin-owned storage directory, created on demand. */
export function storageDir() {
  return path.join(dshHome(), 'dsh-sweeper')
}

/** @returns {Promise<string>} storage directory after ensuring it exists. */
export async function ensureStorage(sub = '') {
  const dir = path.join(storageDir(), sub)
  await mkdir(dir, { recursive: true })
  return dir
}

/**
 * Send a JSON response.
 * @param {import('node:http').ServerResponse} res
 * @param {number} status
 * @param {unknown} body
 */
export function sendJson(res, status, body) {
  const payload = Buffer.from(JSON.stringify(body ?? null), 'utf8')
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': payload.byteLength,
    'cache-control': 'no-store',
  })
  res.end(payload)
}

/**
 * Read and parse a JSON request body.
 * @param {import('node:http').IncomingMessage} req
 * @param {number} [limit]
 * @returns {Promise<Record<string, unknown>>}
 */
export async function readJsonBody(req, limit = 1 << 20) {
  const chunks = []
  let total = 0
  for await (const chunk of req) {
    total += chunk.length
    if (total > limit) throw new Error('请求体过大')
    chunks.push(chunk)
  }
  if (chunks.length === 0) return {}
  const text = Buffer.concat(chunks).toString('utf8').trim()
  if (text === '') return {}
  const parsed = JSON.parse(text)
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('请求体必须是 JSON 对象')
  }
  return parsed
}

/** @param {number} bytes */
export function formatBytes(bytes) {
  const n = Number(bytes)
  if (!Number.isFinite(n) || n <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  const exp = Math.min(units.length - 1, Math.floor(Math.log(n) / Math.log(1024)))
  const value = n / 1024 ** exp
  return `${value >= 100 || exp === 0 ? Math.round(value) : value.toFixed(1)} ${units[exp]}`
}

/**
 * Append one record to a JSONL log under the plugin storage directory.
 * Never throws: logging must not fail the operation it describes.
 */
export async function appendLog(file, record) {
  try {
    const dir = await ensureStorage('logs')
    const line = JSON.stringify({ at: new Date().toISOString(), ...record })
    await appendFile(path.join(dir, file), `${line}\n`, 'utf8')
  } catch {
    // ignore
  }
}

/** @param {unknown} value */
export function asArray(value) {
  if (value === null || value === undefined) return []
  return Array.isArray(value) ? value : [value]
}

/** @param {string} value */
export function clampText(value, max = 4000) {
  const text = String(value ?? '')
  return text.length > max ? `${text.slice(0, max)}…` : text
}
