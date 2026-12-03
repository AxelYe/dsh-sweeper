/**
 * Module 2 — system temp scanning and sweeping.
 *
 * DSH work leaves a family of temp trees behind (`dsh-<id>`, `dsh-spill-*`,
 * `dsh-workspace-changes-*`, ...). Some are cleaned by the runtime on a normal
 * exit, all of them survive a crash or a killed session, and nothing sweeps the
 * older sessions. This module recognises the DSH-owned prefixes, measures them,
 * and deletes only what is old enough to be nobody's live scratch space.
 *
 * Safety rules, all enforced here rather than in the UI:
 * - only direct children of the temp root are candidates;
 * - symlinks and other reparse points are never followed and never recursed;
 * - anything touched inside the age window is refused even if the caller asked;
 * - every deletion is attempted file by file so one locked file cannot hide the
 *   rest of the result.
 *
 * @module dsh-sweeper/lib/temp
 */

import { lstat, readdir, rmdir, unlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

/** Bytes/entry ceilings that keep one pathological tree from hanging a scan. */
const MAX_ENTRIES = 250_000
const MAX_DEPTH = 64
const MAX_ERRORS = 25

/**
 * @typedef {object} TempCategory
 * @property {string} id
 * @property {{zh: string, en: string}} label
 * @property {{zh: string, en: string}} detail
 * @property {boolean} dshOwned
 * @property {RegExp | null} pattern
 */

/** @type {TempCategory[]} */
export const CATEGORIES = [
  {
    id: 'sandbox',
    label: { zh: '沙箱临时目录', en: 'Sandbox temp dirs' },
    detail: {
      zh: 'mkdtemp("dsh-") 生成的沙箱子进程工作目录，每个会话数个，正常退出时不一定被删除。',
      en: 'Sandbox subprocess working directories from mkdtemp("dsh-"); a few per session, not always removed on exit.',
    },
    dshOwned: true,
    pattern: /^dsh-[A-Za-z0-9]{6}$/,
  },
  {
    id: 'aclSkill',
    label: { zh: 'ACL 技能解包目录', en: 'ACL skill unpack dirs' },
    detail: {
      zh: '沙箱为 Windows ACL 技能临时解包的目录（dsh-acl-skill-*），每个会话一个。',
      en: 'Per-session unpack dirs for the Windows ACL skill (dsh-acl-skill-*).',
    },
    dshOwned: true,
    pattern: /^dsh-acl-skill-[A-Za-z0-9]{6}$/,
  },
  {
    id: 'spill',
    label: { zh: '工具输出溢出目录', en: 'Tool-output spill roots' },
    detail: {
      zh: '超长工具输出落盘的目录（dsh-spill-*），内含 session-*/ 文本块。',
      en: 'On-disk spill for oversized tool output (dsh-spill-*), holding session-*/ text blocks.',
    },
    dshOwned: true,
    pattern: /^dsh-spill-[A-Za-z0-9]{6}$/,
  },
  {
    id: 'subprocess',
    label: { zh: '子进程输出日志', en: 'Subprocess output logs' },
    detail: {
      zh: '后台子进程的 stdout/stderr 落盘目录（dsh-subprocess-*）。',
      en: 'Spawned subprocess stdout/stderr capture dirs (dsh-subprocess-*).',
    },
    dshOwned: true,
    pattern: /^dsh-subprocess-[A-Za-z0-9]{6}$/,
  },
  {
    id: 'changes',
    label: { zh: '工作区变更记录', en: 'Workspace change records' },
    detail: {
      zh: 'workspace-changes 记录器的工作副本（dsh-workspace-changes-*），文件数往往上万。',
      en: 'Scratch copies from the workspace-changes recorder (dsh-workspace-changes-*), often thousands of files.',
    },
    dshOwned: true,
    pattern: /^dsh-workspace-changes-[A-Za-z0-9]{6}$/,
  },
  {
    id: 'aclLocks',
    label: { zh: 'ACL 锁文件目录', en: 'ACL lock files' },
    detail: {
      zh: 'dsh-acl-locks\\ 下的零字节锁文件，正在被持有的锁删除会失败并被跳过。',
      en: 'Zero-byte lock files under dsh-acl-locks\\; locks still held refuse deletion and are skipped.',
    },
    dshOwned: true,
    pattern: /^dsh-acl-locks$/,
  },
  {
    id: 'web',
    label: { zh: '构建与预览临时目录', en: 'Build/preview temp dirs' },
    detail: {
      zh: 'dsh-web-app-*、dsh-hmr-clock-*、dsh-attachment-*、dsh-request-image-* 等构建或预览残留。',
      en: 'Build or preview leftovers such as dsh-web-app-*, dsh-hmr-clock-*, dsh-attachment-*, dsh-request-image-*.',
    },
    dshOwned: true,
    pattern: /^dsh-(web-app|hmr-clock|attachment|request-image|launch-token|sweeper)/,
  },
  {
    id: 'other',
    label: { zh: '其他临时项', en: 'Other temp entries' },
    detail: {
      zh: '不属于 DSH 的临时文件。默认不勾选、不清理，需要你明确选择。',
      en: 'Temp entries not owned by DSH. Not selected and not cleaned unless you explicitly choose them.',
    },
    dshOwned: false,
    pattern: null,
  },
]

/** @param {string} name */
export function categorize(name) {
  for (const category of CATEGORIES) {
    if (category.pattern !== null && category.pattern.test(name)) return category
  }
  return CATEGORIES[CATEGORIES.length - 1]
}

/** @returns {string} the effective temp root. */
export function tempRoot() {
  return tmpdir()
}

/**
 * @typedef {object} TempItem
 * @property {string} name
 * @property {string} path
 * @property {string} category
 * @property {boolean} isDir
 * @property {boolean} isLink
 * @property {number} bytes
 * @property {number} files
 * @property {number} lastTouched
 * @property {number} ageHours
 * @property {'ready'|'young'|'link'|'unreadable'} state
 * @property {string | null} reason
 */

/**
 * Scan the temp root.
 * @param {{minAgeHours?: number, maxEntries?: number}} [options]
 */
export async function scanTemp(options = {}) {
  const root = tempRoot()
  const minAgeHours = clampAge(options.minAgeHours)
  const cutoff = Date.now() - minAgeHours * 3600_000
  const budget = { entries: 0, max: Number(options.maxEntries) || MAX_ENTRIES, truncated: false, errors: [] }

  /** @type {import('node:fs').Dirent[]} */
  let dirents = []
  let rootError = null
  try {
    dirents = await readdir(root, { withFileTypes: true })
  } catch (error) {
    rootError = String(error?.message ?? error)
  }

  /** @type {TempItem[]} */
  const items = []
  for (const dirent of dirents) {
    const name = dirent.name
    if (name === '.' || name === '..') continue
    const full = path.join(root, name)
    const category = categorize(name)
    let statResult
    try {
      statResult = await lstat(full)
    } catch (error) {
      pushError(budget.errors, full, error)
      continue
    }
    const isLink = statResult.isSymbolicLink()
    const isDir = statResult.isDirectory()
    let measured = { bytes: 0, files: 0, newest: statResult.mtimeMs, truncated: false }
    if (!isLink && isDir) measured = await walk(full, budget)
    else if (!isLink) measured.bytes = statResult.size

    const lastTouched = Math.max(statResult.mtimeMs, measured.newest)
    const ageHours = Math.max(0, (Date.now() - lastTouched) / 3600_000)
    let state = 'ready'
    let reason = null
    if (isLink) {
      state = 'link'
      reason = 'reparse-point'
    } else if (lastTouched > cutoff) {
      state = 'young'
      reason = 'too-recent'
    } else if (measured.truncated) {
      state = 'unreadable'
      reason = 'too-large-to-measure'
    }

    items.push({
      name,
      path: full,
      category: category.id,
      isDir,
      isLink,
      bytes: measured.bytes,
      files: measured.files,
      lastTouched,
      ageHours,
      state,
      reason,
    })
  }

  items.sort((a, b) => b.bytes - a.bytes)

  const groups = CATEGORIES.map((category) => {
    const entries = items.filter((item) => item.category === category.id)
    return {
      id: category.id,
      label: category.label,
      detail: category.detail,
      dshOwned: category.dshOwned,
      count: entries.length,
      bytes: sum(entries, 'bytes'),
      files: sum(entries, 'files'),
      reclaimableBytes: sum(entries.filter((item) => item.state === 'ready'), 'bytes'),
      reclaimableCount: entries.filter((item) => item.state === 'ready').length,
      selectedByDefault: category.dshOwned,
    }
  }).filter((group) => group.count > 0)

  const dshItems = items.filter((item) => categorize(item.name).dshOwned)
  const reclaimable = items.filter((item) => item.state === 'ready' && categorize(item.name).dshOwned)

  return {
    ok: true,
    root,
    scannedAt: new Date().toISOString(),
    minAgeHours,
    rootError,
    truncated: budget.truncated,
    errors: budget.errors,
    totals: {
      entries: items.length,
      bytes: sum(items, 'bytes'),
      files: sum(items, 'files'),
      dshEntries: dshItems.length,
      dshBytes: sum(dshItems, 'bytes'),
    },
    reclaimableBytes: sum(reclaimable, 'bytes'),
    reclaimableCount: reclaimable.length,
    groups,
    items,
  }
}

/**
 * Delete (or plan the deletion of) scanned items.
 * @param {{names?: string[], minAgeHours?: number, dryRun?: boolean}} input
 */
export async function cleanTemp(input = {}) {
  const root = tempRoot()
  const minAgeHours = clampAge(input.minAgeHours)
  const cutoff = Date.now() - minAgeHours * 3600_000
  const names = Array.isArray(input.names) ? input.names.map((name) => String(name)) : []
  if (names.length === 0) throw new Error('没有选择要清理的条目')
  if (names.length > 5000) throw new Error('一次最多清理 5000 项')

  const startedAt = Date.now()
  const removed = []
  const skipped = []
  const failed = []
  let freedBytes = 0

  for (const name of names) {
    const safe = sanitizeName(name)
    if (safe === null) {
      skipped.push({ name, reason: 'invalid-name' })
      continue
    }
    const full = path.join(root, safe)
    let statResult
    try {
      statResult = await lstat(full)
    } catch {
      skipped.push({ name: safe, reason: 'missing' })
      continue
    }
    if (statResult.isSymbolicLink()) {
      skipped.push({ name: safe, reason: 'reparse-point' })
      continue
    }

    const budget = { entries: 0, max: MAX_ENTRIES, truncated: false, errors: [] }
    const measured = statResult.isDirectory() ? await walk(full, budget) : { bytes: statResult.size, files: 1, newest: statResult.mtimeMs }
    const lastTouched = Math.max(statResult.mtimeMs, measured.newest)
    if (lastTouched > cutoff) {
      skipped.push({ name: safe, reason: 'too-recent' })
      continue
    }

    if (input.dryRun !== false) {
      freedBytes += measured.bytes
      removed.push({ name: safe, bytes: measured.bytes, files: measured.files })
      continue
    }

    const outcome = statResult.isDirectory()
      ? await removeTree(full)
      : await removeFile(full, statResult.size)
    freedBytes += outcome.bytes
    for (const error of outcome.failed) pushError(failed, error.path, error.error)
    if (outcome.failed.length === 0) {
      removed.push({ name: safe, bytes: outcome.bytes, files: outcome.files })
    } else {
      removed.push({ name: safe, bytes: outcome.bytes, files: outcome.files, partial: true })
    }
  }

  return {
    ok: true,
    root,
    dryRun: input.dryRun !== false,
    minAgeHours,
    freedBytes,
    removed,
    skipped,
    failed,
    tookMs: Date.now() - startedAt,
  }
}

/** @param {unknown} value */
function clampAge(value) {
  const hours = Number(value)
  if (!Number.isFinite(hours) || hours < 0) return 24
  return Math.min(24 * 365, hours)
}

/** Reject names that could escape the temp root. */
function sanitizeName(name) {
  const trimmed = String(name).trim()
  if (trimmed === '' || trimmed === '.' || trimmed === '..') return null
  if (/[\\/:*?"<>|]/.test(trimmed)) return null
  if (path.basename(trimmed) !== trimmed) return null
  return trimmed
}

/**
 * Recursively measure a directory without following reparse points.
 */
async function walk(root, budget) {
  let bytes = 0
  let files = 0
  let newest = 0
  let truncated = false
  const stack = [[root, 0]]
  while (stack.length > 0) {
    const [dir, depth] = stack.pop()
    let dirents
    try {
      dirents = await readdir(dir, { withFileTypes: true })
    } catch (error) {
      pushError(budget.errors, dir, error)
      continue
    }
    for (const dirent of dirents) {
      if (budget.entries >= budget.max) {
        budget.truncated = true
        truncated = true
        break
      }
      budget.entries++
      const full = path.join(dir, dirent.name)
      let statResult
      try {
        statResult = await lstat(full)
      } catch (error) {
        pushError(budget.errors, full, error)
        continue
      }
      if (statResult.mtimeMs > newest) newest = statResult.mtimeMs
      if (statResult.isSymbolicLink()) continue
      if (statResult.isDirectory()) {
        if (depth < MAX_DEPTH) stack.push([full, depth + 1])
      } else if (statResult.isFile()) {
        files++
        bytes += statResult.size
      }
    }
    if (truncated) break
  }
  return { bytes, files, newest, truncated }
}

/** Delete one directory tree, collecting failures instead of aborting. */
async function removeTree(root) {
  const failed = []
  let bytes = 0
  let files = 0
  const dirs = []

  async function visit(dir, depth) {
    let dirents
    try {
      dirents = await readdir(dir, { withFileTypes: true })
    } catch (error) {
      failed.push({ path: dir, error: String(error?.message ?? error) })
      return
    }
    for (const dirent of dirents) {
      const full = path.join(dir, dirent.name)
      let statResult
      try {
        statResult = await lstat(full)
      } catch (error) {
        failed.push({ path: full, error: String(error?.message ?? error) })
        continue
      }
      if (statResult.isSymbolicLink()) {
        try {
          await unlink(full)
          files++
        } catch (error) {
          failed.push({ path: full, error: String(error?.message ?? error) })
        }
        continue
      }
      if (statResult.isDirectory()) {
        if (depth < MAX_DEPTH) await visit(full, depth + 1)
        dirs.push(full)
        continue
      }
      try {
        await unlink(full)
        files++
        bytes += statResult.size
      } catch (error) {
        failed.push({ path: full, error: String(error?.message ?? error) })
      }
    }
  }

  await visit(root, 0)
  // Deepest first so a child does not keep its parent non-empty.
  dirs.sort((a, b) => b.length - a.length)
  for (const dir of dirs) {
    try {
      await rmdir(dir)
    } catch (error) {
      failed.push({ path: dir, error: String(error?.message ?? error) })
    }
  }
  try {
    await rmdir(root)
  } catch (error) {
    failed.push({ path: root, error: String(error?.message ?? error) })
  }

  return { bytes, files, failed }
}

/** Delete one file. */
async function removeFile(full, size) {
  try {
    await unlink(full)
    return { bytes: size, files: 1, failed: [] }
  } catch (error) {
    return { bytes: 0, files: 0, failed: [{ path: full, error: String(error?.message ?? error) }] }
  }
}

/** @param {unknown[]} list */
function sum(list, key) {
  let total = 0
  for (const entry of list) total += Number(entry?.[key] ?? 0) || 0
  return total
}

function pushError(list, target, error) {
  if (list.length >= MAX_ERRORS) return
  list.push({ path: String(target), error: String(error?.message ?? error) })
}

/* ------------------------------------------------------------------ shared */

/**
 * Measure one directory tree (bytes, file count, newest mtime) without
 * following links. Shared with the developer-cache module.
 *
 * @param {string} root
 * @param {{maxEntries?: number}} [options]
 * @returns {Promise<{bytes:number, files:number, newest:number, truncated:boolean, errors:object[]}>}
 */
export async function measureTree(root, options = {}) {
  const budget = { entries: 0, max: options.maxEntries ?? MAX_ENTRIES, errors: [], truncated: false }
  const info = await walk(root, budget)
  return { ...info, errors: budget.errors }
}

/**
 * Delete one directory tree, collecting failures instead of aborting.
 * Shared with the developer-cache module.
 *
 * @param {string} root
 * @returns {Promise<{bytes:number, files:number, failed:object[]}>}
 */
export async function deleteTree(root) {
  return removeTree(root)
}
