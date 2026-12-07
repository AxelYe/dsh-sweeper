/**
 * Session trash for dsh-sweeper.
 *
 * DSH keeps one directory per Session under `<DSH home>/sessions/<workspace key>/<session id>/`
 * holding `session.v4.jsonl.zstd` (a chain of independent zstd frames, each one or
 * more JSONL events). There is no Host API to remove a Session, so deleting means
 * moving that directory out of the live tree; the workspace header index then
 * stops listing it because its directory is gone, and moving it back restores it.
 *
 * Safety rules:
 *   - a Session id must match the `session-<uuid>` shape; nothing else is touched;
 *   - only directories that sit directly under a workspace key and contain a
 *     Session log are candidates, and they must resolve inside the Sessions root;
 *   - delete is a same-volume `rename` (never a copy-then-delete), so a failure
 *     leaves the Session exactly where it was;
 *   - permanent deletion happens only on an explicit per-entry request and only
 *     inside the trash root.
 *
 * @module dsh-sweeper/lib/sessions
 */

import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { zstdDecompressSync } from 'node:zlib'
import { measureTree } from './temp.js'
import { dshHome, ensureStorage } from './util.js'

/** File name of one Session log inside its directory. */
export const SESSION_FILE = 'session.v4.jsonl.zstd'

/** Shape of a Session id (title-agnostic; ids are `session-<uuid>` in practice). */
const SESSION_ID_RE = /^session-[A-Za-z0-9][A-Za-z0-9-]*$/

/** Frame budget while reading a log: enough for a title and the opening turn. */
const MAX_FRAMES = 2400

/** Largest log prefix read while extracting a preview. */
const MAX_BYTES = 48 * 1024 * 1024

/** Largest preview string kept in metadata. */
const PREVIEW_MAX = 240

/** @returns {string} absolute Sessions root under the DSH home. */
export function sessionsRoot() {
  return path.join(dshHome(), 'sessions')
}

/** @returns {string} absolute trash root used by this module. */
export function trashRoot() {
  return path.join(dshHome(), 'dsh-sweeper', 'trash', 'sessions')
}

/**
 * Reject anything that is not a plain Session id, so no caller can walk the tree.
 * @param {unknown} value
 * @returns {string}
 */
export function sessionId(value) {
  const text = String(value ?? '').trim()
  if (!SESSION_ID_RE.test(text) || text.includes('..')) {
    throw new Error(`不是有效的会话 ID：${text || '(空)'}`)
  }
  return text
}

/**
 * Length of one zstd frame starting at `offset`, or -1 when the bytes there are
 * not a well-formed frame. Frames are concatenated in these logs, and Node's
 * one-shot decompressor stops after the first one, so the walk is manual.
 * @param {Buffer} buffer
 * @param {number} offset
 * @returns {number}
 */
function frameLength(buffer, offset) {
  if (offset + 5 > buffer.length) return -1
  if (buffer.readUInt32LE(offset) !== 0xfd2fb528) return -1
  const descriptor = buffer[offset + 4]
  const fcsFlag = descriptor >> 6
  const singleSegment = (descriptor >> 5) & 1
  const checksum = (descriptor >> 2) & 1
  const dictionaryFlag = descriptor & 3
  let cursor = offset + 5
  if (singleSegment === 0) cursor += 1
  cursor += dictionaryFlag === 0 ? 0 : dictionaryFlag === 1 ? 1 : dictionaryFlag === 2 ? 2 : 4
  cursor += fcsFlag === 0 ? (singleSegment === 1 ? 1 : 0) : fcsFlag === 1 ? 2 : fcsFlag === 2 ? 4 : 8
  if (cursor > buffer.length) return -1
  while (true) {
    if (cursor + 3 > buffer.length) return -1
    const header = buffer.readUIntLE(cursor, 3)
    cursor += 3
    const last = header & 1
    const size = (header >>> 3) & 0x1fffff
    cursor += size
    if (cursor > buffer.length) return -1
    if (last === 1) break
  }
  if (checksum === 1) cursor += 4
  return cursor > buffer.length ? -1 : cursor - offset
}

/**
 * Read one Session log and pull the facts a trash row needs: header fields, the
 * latest committed title, the opening user text, and turn/event counts. Reading
 * stops at the frame/byte budget so a huge log stays cheap.
 * @param {string} file
 * @returns {Promise<{
 *   ok: boolean, error?: string, header?: object, title?: string, preview?: string,
 *   events: number, turns: number, truncated: boolean, frames: number,
 * }>}
 */
export async function readSessionLog(file) {
  let buffer
  try {
    const info = await stat(file)
    buffer = (await readFile(file)).subarray(0, Math.min(info.size, MAX_BYTES))
  } catch (cause) {
    return { ok: false, error: String(cause?.message ?? cause), events: 0, turns: 0, truncated: false, frames: 0 }
  }
  const result = { ok: true, header: null, title: '', preview: '', events: 0, turns: 0, truncated: false, frames: 0 }
  let offset = 0
  let pending = ''
  while (offset < buffer.length) {
    const length = frameLength(buffer, offset)
    if (length <= 0) { result.truncated = true; break }
    if (result.frames >= MAX_FRAMES) { result.truncated = true; break }
    result.frames += 1
    let text = ''
    try {
      text = zstdDecompressSync(buffer.subarray(offset, offset + length)).toString('utf8')
    } catch {
      result.truncated = true
    }
    offset += length
    pending += text
    const lines = pending.split('\n')
    pending = lines.pop() ?? ''
    for (const line of lines) {
      if (line === '') continue
      let event
      try { event = JSON.parse(line) } catch { continue }
      result.events += 1
      if (event.type === 'session') {
        result.header = event
        continue
      }
      if (event.type === 'session/title') {
        const title = event?.data?.title
        if (typeof title === 'string' && title.trim() !== '') result.title = title.trim()
        continue
      }
      if (event.type === 'turn/start') {
        result.turns += 1
        continue
      }
      if (result.preview === '' && event.type === 'user/message') {
        result.preview = userText(event).slice(0, PREVIEW_MAX)
      }
    }
  }
  if (pending !== '' && result.header === null) {
    try { result.header = JSON.parse(pending) } catch { /* incomplete tail */ }
  }
  return result
}

/**
 * Text of one user/message event, tolerating the shapes DSH has used.
 * @param {any} event
 * @returns {string}
 */
function userText(event) {
  const content = event?.data?.content
  if (Array.isArray(content)) {
    const parts = content
      .map(part => (part && part.type === 'text' && typeof part.text === 'string' ? part.text : ''))
      .filter(Boolean)
    if (parts.length > 0) return parts.join(' ').replace(/\s+/g, ' ').trim()
  }
  if (typeof content === 'string') return content.replace(/\s+/g, ' ').trim()
  return ''
}

/**
 * Every Session directory currently present in the live tree.
 * @returns {Promise<{sessionId: string, workspaceKey: string, dir: string, file: string}[]>}
 */
export async function listSessionDirs() {
  const root = sessionsRoot()
  let workspaceKeys
  try {
    workspaceKeys = await readdir(root, { withFileTypes: true })
  } catch {
    return []
  }
  const found = []
  for (const key of workspaceKeys) {
    if (!key.isDirectory()) continue
    const keyDir = path.join(root, key.name)
    let children
    try {
      children = await readdir(keyDir, { withFileTypes: true })
    } catch {
      continue
    }
    for (const child of children) {
      if (!child.isDirectory()) continue
      const dir = path.join(keyDir, child.name)
      const file = path.join(dir, SESSION_FILE)
      try {
        const info = await stat(file)
        if (!info.isFile()) continue
      } catch {
        continue
      }
      found.push({ sessionId: child.name, workspaceKey: key.name, dir, file })
    }
  }
  return found
}

/**
 * Locate one Session directory in the live tree.
 * @param {string} id
 * @returns {Promise<{sessionId: string, workspaceKey: string, dir: string, file: string} | null>}
 */
export async function findSession(id) {
  const wanted = sessionId(id)
  const all = await listSessionDirs()
  return all.find(item => item.sessionId === wanted) ?? null
}

/**
 * Move one Session out of the live tree into the trash and record its metadata.
 * @param {{sessionId: unknown, title?: string, workspaceTitle?: string}} input
 * @returns {Promise<{ok: true, entry: object} | {ok: false, error: string}>}
 */
export async function deleteSession(input = {}) {
  const id = sessionId(input.sessionId)
  const found = await findSession(id)
  if (found === null) return { ok: false, error: '没找到这个会话：它可能已经被删除，或目录已不存在。' }
  const target = path.join(trashRoot(), id)
  try {
    await stat(target)
    return { ok: false, error: '回收站里已经有同 ID 的条目，请先在回收站里彻底删除它。' }
  } catch {
    // absent, as expected
  }

  const log = await readSessionLog(found.file)
  const measured = await measureTree(found.dir, { maxEntries: 50000 })
  const header = log.header ?? {}
  const title = String(input.title ?? '').trim() || log.title || '未命名会话'
  const workspacePath = typeof header.cwd === 'string' ? header.cwd : ''
  const treeMtime = await modifiedAt(found.dir)

  await mkdir(target, { recursive: true })
  const payload = path.join(target, 'data')
  try {
    await rename(found.dir, payload)
  } catch (cause) {
    await rm(target, { recursive: true, force: true })
    const code = cause?.code ?? ''
    const busy = code === 'EPERM' || code === 'EBUSY' || code === 'EACCES'
    return {
      ok: false,
      error: busy
        ? '这个会话正在被 DSH 使用（当前打开或正在运行），请先切换到其他会话后再删除。'
        : `移动会话目录失败：${String(cause?.message ?? cause)}`,
    }
  }

  const entry = {
    sessionId: id,
    title,
    workspacePath,
    workspaceTitle: String(input.workspaceTitle ?? '').trim(),
    workspaceKey: found.workspaceKey,
    originalDir: found.dir,
    cwd: workspacePath,
    createdAt: typeof header.createdAt === 'number' ? header.createdAt : null,
    updatedAt: treeMtime,
    deletedAt: Date.now(),
    agentPreset: typeof header.agentPreset === 'string' ? header.agentPreset : '',
    parentSession: typeof header.parentSession === 'string' ? header.parentSession : '',
    origin: typeof header.origin === 'string' ? header.origin : '',
    bytes: measured.bytes,
    files: measured.files,
    events: log.events,
    turns: log.turns,
    preview: String(input.preview ?? '').trim() || log.preview || '',
    logTitle: log.title,
    truncated: log.truncated,
  }
  await writeFile(path.join(target, 'meta.json'), `${JSON.stringify(entry, null, 2)}\n`, 'utf8')
  return { ok: true, entry }
}

/** @param {string} dir */
async function modifiedAt(dir) {
  try {
    const info = await stat(dir)
    return info.mtimeMs
  } catch {
    return null
  }
}

/**
 * Trash entries, newest deletion first, each verified against its payload.
 * @returns {Promise<{ok: true, root: string, entries: object[], count: number, bytes: number}>}
 */
export async function listTrash() {
  const root = trashRoot()
  let dirents
  try {
    dirents = await readdir(root, { withFileTypes: true })
  } catch {
    return { ok: true, root, entries: [], count: 0, bytes: 0 }
  }
  const entries = []
  for (const dirent of dirents) {
    if (!dirent.isDirectory()) continue
    const dir = path.join(root, dirent.name)
    let meta
    try {
      meta = JSON.parse(await readFile(path.join(dir, 'meta.json'), 'utf8'))
    } catch {
      meta = null
    }
    const payload = path.join(dir, 'data')
    const present = await stat(payload).then(info => info.isDirectory()).catch(() => false)
    entries.push({
      ...(meta ?? {}),
      sessionId: typeof meta?.sessionId === 'string' ? meta.sessionId : dirent.name,
      entryDir: dir,
      payloadPresent: present,
      intact: present && meta !== null,
    })
  }
  entries.sort((a, b) => Number(b.deletedAt ?? 0) - Number(a.deletedAt ?? 0))
  return {
    ok: true,
    root,
    entries,
    count: entries.length,
    bytes: entries.reduce((sum, entry) => sum + (typeof entry.bytes === 'number' ? entry.bytes : 0), 0),
  }
}

/**
 * Move one trashed Session back to its original workspace key.
 * @param {unknown} value
 * @returns {Promise<{ok: true, sessionId: string, target: string} | {ok: false, error: string}>}
 */
export async function restoreSession(value) {
  const id = sessionId(value)
  const dir = path.join(trashRoot(), id)
  let meta
  try {
    meta = JSON.parse(await readFile(path.join(dir, 'meta.json'), 'utf8'))
  } catch {
    return { ok: false, error: '回收站条目缺少元数据，无法确定它原来属于哪个工作区。' }
  }
  const payload = path.join(dir, 'data')
  const present = await stat(payload).then(info => info.isDirectory()).catch(() => false)
  if (!present) return { ok: false, error: '回收站条目缺少会话数据（可能已被手动移动或清理）。' }
  const key = typeof meta.workspaceKey === 'string' && meta.workspaceKey !== '' ? meta.workspaceKey : null
  if (key === null) return { ok: false, error: '回收站条目没有记录原工作区目录，无法恢复。' }
  const targetDir = path.join(sessionsRoot(), key)
  const target = path.join(targetDir, id)
  const taken = await stat(target).then(() => true).catch(() => false)
  if (taken) return { ok: false, error: '原位置已经存在同名会话目录，请先处理该目录再恢复。' }
  try {
    await mkdir(targetDir, { recursive: true })
    await rename(payload, target)
  } catch (cause) {
    return { ok: false, error: `恢复失败：${String(cause?.message ?? cause)}` }
  }
  await rm(dir, { recursive: true, force: true })
  return { ok: true, sessionId: id, target }
}

/**
 * Delete one trash entry for good.
 * @param {unknown} value
 * @returns {Promise<{ok: true, sessionId: string, bytes: number} | {ok: false, error: string}>}
 */
export async function purgeSession(value) {
  const id = sessionId(value)
  const dir = path.join(trashRoot(), id)
  const exists = await stat(dir).then(info => info.isDirectory()).catch(() => false)
  if (!exists) return { ok: false, error: '回收站里没有这个条目。' }
  const measured = await measureTree(dir, { maxEntries: 50000 })
  try {
    await rm(dir, { recursive: true, force: true, maxRetries: 3 })
  } catch (cause) {
    return { ok: false, error: `彻底删除失败：${String(cause?.message ?? cause)}` }
  }
  return { ok: true, sessionId: id, bytes: measured.bytes }
}

/**
 * Empty the trash.
 * @returns {Promise<{ok: true, removed: number, bytes: number, failed: object[]}>}
 */
export async function purgeAll() {
  const listing = await listTrash()
  let removed = 0
  let bytes = 0
  const failed = []
  for (const entry of listing.entries) {
    const result = await purgeSession(entry.sessionId)
    if (result.ok) {
      removed += 1
      bytes += result.bytes
    } else {
      failed.push({ sessionId: entry.sessionId, error: result.error })
    }
  }
  return { ok: true, removed, bytes, failed }
}

/**
 * Make sure the trash root exists (used before the first write).
 * @returns {Promise<string>}
 */
export async function ensureTrash() {
  await ensureStorage(path.join('trash', 'sessions'))
  return trashRoot()
}
