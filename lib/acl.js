/**
 * Module 1 — Windows workspace ACL, legacy world-SID deny repair.
 *
 * Background: DSH's `sandbox-windows-acl` backend historically narrowed child
 * process writes by placing a permanent deny ACE on the workspace root:
 *
 *   (D;CI;0x40;;;WD)   deny Everyone FILE_DELETE_CHILD, inherits to children
 *
 * It survives the session (the old revoke path only cleared capability-SID
 * ACEs) and it blocks every non-sandbox token on the machine: wrangler, esbuild,
 * git, an IDE save. Current DSH versions name the capability SID instead, which
 * is why only `S-1-1-0` rules are treated as a problem here.
 *
 * @module dsh-sweeper/lib/acl
 */

import { readFile, stat } from 'node:fs/promises'
import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import { runPs } from './powershell.js'
import { asArray, clampText, ensureStorage } from './util.js'

/** FILE_DELETE_CHILD — "delete items under this directory". */
const DELETE_CHILD = 0x40
/** Everyone / world. */
const WORLD_SID = 'S-1-1-0'
/** Capability SID prefix used by the sandbox for confinement. */
const CAPABILITY_PREFIX = 'S-1-4-'

const SCRIPT_INSPECT = new URL('./ps/acl-inspect.ps1', import.meta.url)
const SCRIPT_REPAIR = new URL('./ps/acl-repair.ps1', import.meta.url)

/** @type {{inspect?: {mtime: number, text: string}, repair?: {mtime: number, text: string}}} */
const scriptCache = {}

/** @param {'inspect' | 'repair'} name */
async function script(name) {
  const url = name === 'inspect' ? SCRIPT_INSPECT : SCRIPT_REPAIR
  const info = await stat(url)
  const cached = scriptCache[name]
  if (cached !== undefined && cached.mtime === info.mtimeMs) return cached.text
  const text = await readFile(url, 'utf8')
  scriptCache[name] = { mtime: info.mtimeMs, text }
  return text
}

/**
 * Normalize user input into an absolute Windows path.
 * @param {unknown} input
 * @returns {string}
 */
export function normalizeDir(input) {
  const raw = String(input ?? '').trim().replace(/^"+|"+$/g, '')
  if (raw === '') throw new Error('请提供一个目录路径')
  if (raw.length > 32767) throw new Error('路径过长')
  return path.win32.resolve(raw)
}

/**
 * @typedef {object} AclRule
 * @property {boolean} deny
 * @property {string} sid
 * @property {string} account
 * @property {number} rights
 * @property {boolean} deleteChild
 * @property {boolean} containerInherit
 * @property {boolean} objectInherit
 * @property {boolean} noPropagate
 * @property {boolean} inherited
 */

/** @param {AclRule} rule */
export function isWorldDeleteChildDeny(rule) {
  return rule.deny === true && rule.sid === WORLD_SID && (Number(rule.rights) & DELETE_CHILD) !== 0
}

/**
 * Inspect one directory and derive the repair plan.
 * @param {string} inputPath
 */
export async function inspectDirectory(inputPath) {
  const target = normalizeDir(inputPath)
  const raw = await runPs(await script('inspect'), { DSH_SWEEPER_PATH: target })
  if (raw.ok !== true) throw new Error(String(raw.error ?? 'PowerShell 检查失败'))

  const rules = asArray(raw.rules)
  const ancestors = asArray(raw.ancestors).map((entry) => ({
    path: String(entry?.path ?? ''),
    rules: asArray(entry?.rules),
  }))

  const offending = rules.filter(isWorldDeleteChildDeny)
  const explicit = offending.filter((rule) => rule.inherited !== true)
  const inherited = offending.filter((rule) => rule.inherited === true)
  const otherDeny = rules.filter((rule) => rule.deny === true && !isWorldDeleteChildDeny(rule))
  const capability = rules.filter((rule) => String(rule.sid).startsWith(CAPABILITY_PREFIX))

  const integrity = raw.integrity ?? {}
  const lowIntegrity = integrity.available === true && integrity.level === 'low'

  const ancestorSources = ancestors.filter((entry) => entry.rules.some((rule) => isWorldDeleteChildDeny(rule)))

  /** Directories whose explicit ACE must be removed for this to stop. */
  const repairTargets = []
  if (explicit.length > 0) repairTargets.push(target)
  for (const source of ancestorSources) repairTargets.push(source.path)
  if (explicit.length === 0 && ancestorSources.length === 0) repairTargets.length = 0

  const problems = explicit.length + inherited.length + ancestorSources.length + (lowIntegrity ? 1 : 0)

  return {
    ok: true,
    path: target,
    exists: raw.exists === true,
    isDir: raw.isDir === true,
    isReparse: raw.isReparse === true,
    sddl: String(raw.sddl ?? ''),
    owner: String(raw.owner ?? ''),
    ownerSid: String(raw.ownerSid ?? ''),
    userSid: String(raw.userSid ?? ''),
    isAdmin: raw.isAdmin === true,
    integrity: {
      available: integrity.available === true,
      level: String(integrity.level ?? ''),
      flags: Number(integrity.flags ?? 0),
      mask: Number(integrity.mask ?? 0),
      error: integrity.error ? String(integrity.error) : null,
    },
    rules,
    ancestors,
    counts: {
      denyExplicit: explicit.length,
      denyInherited: inherited.filter((rule) => ancestorSources.length === 0).length,
      otherDeny: otherDeny.length,
      capability: capability.length,
    },
    problems,
    healthy: problems === 0,
    lowIntegrity,
    repairTargets: dedupe(repairTargets),
    canRepair: dedupe(repairTargets).length > 0 || lowIntegrity,
    checkedAt: new Date().toISOString(),
  }
}

/** @param {string[]} values */
function dedupe(values) {
  const seen = new Set()
  const output = []
  for (const value of values) {
    const key = value.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    output.push(value)
  }
  return output
}

/**
 * Remove the offending deny ACEs (and optionally reset a Low integrity label).
 *
 * @param {{path: string, includeAncestors?: boolean, recursive?: boolean, fixIntegrity?: boolean}} input
 */
export async function repairDirectory(input) {
  const target = normalizeDir(input.path)
  const before = await inspectDirectory(target)

  const targets = [target]
  if (input.includeAncestors === true) {
    for (const source of before.ancestors) targets.push(source.path)
  }
  const unique = dedupe(targets)

  const raw = await runPs(
    await script('repair'),
    {
      DSH_SWEEPER_TARGETS: JSON.stringify(unique),
      DSH_SWEEPER_RECURSIVE: input.recursive === true ? '1' : '0',
      DSH_SWEEPER_FIX_INTEGRITY: input.fixIntegrity === true ? '1' : '0',
    },
    { timeoutMs: 120000 },
  )
  if (raw.ok !== true) throw new Error(String(raw.error ?? 'PowerShell 修复失败'))

  const applied = asArray(raw.targets).map((entry) => ({
    path: String(entry?.path ?? ''),
    ok: entry?.ok === true,
    changed: entry?.changed === true,
    exitCode: Number(entry?.exitCode ?? 0),
    icacls: clampText(entry?.icacls, 1200),
    integrityOutput: clampText(entry?.integrityOutput, 400),
    error: entry?.error ? String(entry.error) : null,
    before: String(entry?.before ?? ''),
    after: String(entry?.after ?? ''),
  }))

  const after = await inspectDirectory(target)

  const backupPath = await writeBackup({
    target,
    requested: {
      recursive: input.recursive === true,
      includeAncestors: input.includeAncestors === true,
      fixIntegrity: input.fixIntegrity === true,
    },
    applied,
    before,
    after,
  })

  return {
    ok: true,
    path: target,
    backupPath,
    applied,
    before: { sddl: before.sddl, problems: before.problems, healthy: before.healthy },
    after,
  }
}

/**
 * Persist a pre-repair snapshot so an administrator can reconstruct (or at
 * least audit) the previous DACL. Full automatic restore is deliberately not
 * offered: rewriting a live DACL from SDDL loses inherited ACE semantics.
 */
async function writeBackup(payload) {
  try {
    const dir = await ensureStorage('backups')
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    const name = `acl-${stamp}-${Math.random().toString(36).slice(2, 7)}.json`
    const file = path.join(dir, name)
    const record = {
      kind: 'acl-repair',
      createdAt: new Date().toISOString(),
      platform: process.platform,
      ...payload,
      before: {
        path: payload.before.path,
        sddl: payload.before.sddl,
        owner: payload.before.owner,
        rules: payload.before.rules,
        integrity: payload.before.integrity,
        ancestors: payload.before.ancestors,
      },
      after: {
        path: payload.after.path,
        sddl: payload.after.sddl,
        problems: payload.after.problems,
        healthy: payload.after.healthy,
        integrity: payload.after.integrity,
      },
    }
    await writeFile(file, `${JSON.stringify(record, null, 2)}\n`, 'utf8')
    return file
  } catch {
    return null
  }
}

/**
 * Human readable one-paragraph verdict for tool output.
 * @param {Awaited<ReturnType<typeof inspectDirectory>>} report
 */
export function describeInspection(report) {
  const lines = []
  const state = !report.exists ? '目录不存在' : report.healthy ? '正常' : '发现问题'
  lines.push(`${report.path} — ${state}`)
  if (!report.exists) return lines.join('\n')
  if (!report.isDir) lines.push('提示：这是一个文件，不是目录。')
  lines.push(`所有者：${report.owner || '未知'}${report.ownerSid ? ` (${report.ownerSid})` : ''}`)
  if (report.counts.denyExplicit > 0) {
    lines.push(`发现 ${report.counts.denyExplicit} 条本目录上的 Everyone 拒绝删除子项 ACE（0x40 / FILE_DELETE_CHILD）。`)
    lines.push('这正是 wrangler / esbuild / git / IDE 保存报 Access is denied 的原因。')
  }
  if (report.counts.denyInherited > 0) {
    lines.push(`有 ${report.counts.denyInherited} 条同类 ACE 是从上级继承下来的。`)
  }
  for (const source of report.ancestors) {
    lines.push(`上级目录仍有显式拒绝项：${source.path}`)
  }
  if (report.lowIntegrity) {
    lines.push('同时存在 Low 强制完整性标签（Mandatory Label\\Low Mandatory Level），普通工具能写，但任何 Low-IL 进程也能写这个目录。')
  }
  if (report.counts.capability > 0) {
    lines.push(`另有 ${report.counts.capability} 条能力 SID（S-1-4-*）授权项：这是沙箱的正常限制方式，不需要也不应该清理。`)
  }
  if (report.counts.otherDeny > 0) {
    lines.push(`此外还有 ${report.counts.otherDeny} 条其他拒绝项，本工具不会动它们。`)
  }
  if (!report.healthy) {
    lines.push(`修复建议：${report.repairTargets.join(' , ')} 执行 icacls /remove:d *S-1-1-0`)
  }
  return lines.join('\n')
}
