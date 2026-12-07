/**
 * dsh-sweeper — host plugin.
 *
 * Three modules behind one workbench:
 *   1. Windows workspace ACL repair (the residual Everyone FILE_DELETE_CHILD
 *      deny ACE left by older sandbox builds);
 *   2. DSH temp-tree scan and cleanup;
 *   3. developer toolchain cache scan and careful cleanup.
 *
 * The client bundle is a static React workbench; everything privileged happens
 * here, behind authenticated routes under one prefix, plus agent tools so the
 * same operations are reachable from a conversation.
 *
 * @module dsh-sweeper
 */

import { spawn } from 'node:child_process'
import { access, readdir, stat } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import path from 'node:path'
import { describeInspection, inspectDirectory, normalizeDir, repairDirectory } from './lib/acl.js'
import { cleanDevCaches, clearCachePath, describeDevScan, scanDevCaches, setCachePath } from './lib/devcache.js'
import {
  deleteSession,
  listTrash,
  purgeAll,
  purgeSession,
  restoreSession,
} from './lib/sessions.js'
import { cleanTemp, scanTemp, tempRoot } from './lib/temp.js'
import {
  appendLog,
  asArray,
  dshHome,
  ensureStorage,
  formatBytes,
  readJsonBody,
  sendJson,
} from './lib/util.js'

const PREFIX = '/dsh-sweeper'

const TEXT_OUTPUT = {
  schema: { type: 'object', properties: { text: { type: 'string' } } },
  render(args, value) {
    const text = value && typeof value === 'object' && typeof value.text === 'string' ? value.text : String(value ?? '')
    return [{ type: 'text', text }]
  },
}

/**
 * @param {import('@deepseek-ai/dsh-host-plugin').Context} ctx
 * @param {Record<string, unknown>} [config]
 */
export async function apply(ctx, config) {
  const prefix = typeof config?.prefix === 'string' && config.prefix.startsWith('/') ? config.prefix : PREFIX
  const isWindows = process.platform === 'win32'

  // The durable workspace registry is what keeps a Session row in the sidebar; hiding a
  // deleted Session therefore goes through its supported archive/unarchive operations
  // instead of editing DSH's storage files behind its back.
  let workspaceRegistry
  ctx.inject(['workspaceRegistry'], (registryCtx) => {
    const registry = registryCtx.workspaceRegistry
    workspaceRegistry = registry
    registryCtx.effect(() => () => {
      if (workspaceRegistry === registry) workspaceRegistry = undefined
    })
  })

  ctx.inject(['webServer'], (webCtx) => {
    const disposer = webCtx.webServer.register({
      kind: 'prefix',
      path: prefix,
      auth: 'required',
      handler: async (req, res) => {
        try {
          await route(req, res, { prefix, isWindows, workspaceRegistry: () => workspaceRegistry })
        } catch (error) {
          sendJson(res, 500, { ok: false, error: String(error?.message ?? error) })
        }
      },
    })
    webCtx.effect(() => disposer)
  })

  ctx.inject(['tools'], (toolCtx) => {
    for (const definition of buildTools({ isWindows })) {
      toolCtx.effect(() => toolCtx.tools.register(definition))
    }
  })
}

/**
 * @param {import('node:http').IncomingMessage} req
 * @param {import('node:http').ServerResponse} res
 * @param {{prefix: string, isWindows: boolean}} context
 */
async function route(req, res, context) {
  const url = new URL(req.url ?? '/', 'http://localhost')
  const rest = url.pathname.slice(context.prefix.length) || '/'
  const method = req.method ?? 'GET'

  if (rest === '/api/state' && method === 'GET') {
    sendJson(res, 200, {
      ok: true,
      platform: process.platform,
      isWindows: context.isWindows,
      versions: {
        node: process.versions.node,
        dsh: typeof context.dshVersion === 'string' ? context.dshVersion : null,
      },
      tempRoot: tempRoot(),
      dshHome: dshHome(),
      storageDir: path.join(dshHome(), 'dsh-sweeper'),
      user: process.env.USERNAME ?? '',
      hostname: process.env.COMPUTERNAME ?? '',
      sessionRegistry: Boolean(context.workspaceRegistry?.()),
    })
    return
  }

  if (rest === '/api/fs/roots' && method === 'GET') {
    sendJson(res, 200, { ok: true, roots: await listRoots() })
    return
  }

  if (rest === '/api/fs/list' && method === 'GET') {
    sendJson(res, 200, await listDirectories(url.searchParams.get('path') ?? ''))
    return
  }

  if (rest === '/api/acl/inspect' && (method === 'POST' || method === 'GET')) {
    const body = method === 'POST' ? await readJsonBody(req) : Object.fromEntries(url.searchParams.entries())
    assertWindows(context)
    const report = await inspectDirectory(body.path)
    sendJson(res, 200, report)
    return
  }

  if (rest === '/api/acl/repair' && method === 'POST') {
    const body = await readJsonBody(req)
    assertWindows(context)
    const result = await repairDirectory({
      path: body.path,
      includeAncestors: body.includeAncestors === true,
      recursive: body.recursive === true,
      fixIntegrity: body.fixIntegrity === true,
    })
    await appendLog('acl.log', {
      action: 'repair',
      path: result.path,
      backup: result.backupPath,
      before: result.before.problems,
      after: result.after.problems,
    })
    sendJson(res, 200, result)
    return
  }

  if (rest === '/api/temp/scan' && method === 'POST') {
    const body = await readJsonBody(req)
    const report = await scanTemp({ minAgeHours: body.minAgeHours })
    sendJson(res, 200, report)
    return
  }

  if (rest === '/api/temp/clean' && method === 'POST') {
    const body = await readJsonBody(req)
    const result = await cleanTemp({
      names: asArray(body.names),
      minAgeHours: body.minAgeHours,
      dryRun: body.dryRun !== false,
    })
    if (result.dryRun !== true) {
      await appendLog('temp.log', {
        action: 'clean',
        freedBytes: result.freedBytes,
        removed: result.removed.length,
        skipped: result.skipped.length,
        failed: result.failed.length,
      })
    }
    sendJson(res, 200, result)
    return
  }

  if (rest === '/api/dev/scan' && method === 'POST') {
    const body = await readJsonBody(req)
    const report = await scanDevCaches({ maxEntries: body.maxEntries, force: body.force === true })
    sendJson(res, 200, report)
    return
  }

  if (rest === '/api/dev/clean' && method === 'POST') {
    const body = await readJsonBody(req)
    const result = await cleanDevCaches({
      ids: asArray(body.ids),
      dryRun: body.dryRun !== false,
    })
    if (result.dryRun !== true) {
      await appendLog('dev.log', {
        action: 'clean',
        ids: asArray(body.ids),
        freedBytes: result.freedBytes,
        failed: result.results.filter((item) => !item.ok).map((item) => item.id),
      })
    }
    sendJson(res, 200, result)
    return
  }

  if (rest === '/api/dev/path' && method === 'POST') {
    const body = await readJsonBody(req)
    const id = String(body.id ?? '')
    const clear = body.dir === null || body.dir === undefined || body.dir === ''
    const result = clear ? await clearCachePath({ id }) : await setCachePath({ id, dir: String(body.dir) })
    await appendLog('dev.log', {
      action: clear ? 'restore-path' : 'set-path',
      id,
      dir: body.dir ?? null,
      ok: result.ok !== false,
      error: result.error ?? null,
    })
    sendJson(res, result.ok === false ? 400 : 200, result)
    return
  }

  if (rest === '/api/sessions/trash' && method === 'GET') {
    sendJson(res, 200, await listTrash())
    return
  }

  if (rest === '/api/sessions/delete' && method === 'POST') {
    const body = await readJsonBody(req)
    const result = await deleteSession({
      sessionId: body.sessionId,
      title: body.title,
      workspaceTitle: body.workspaceTitle,
      preview: body.preview,
    })
    if (result.ok !== false) {
      try {
        await context.workspaceRegistry()?.archiveSession(result.entry.sessionId)
      } catch (error) {
        // Roll back so the Session is never hidden without its log living in our bin.
        await restoreSession(result.entry.sessionId)
        const message = `DSH 未接受隐藏该会话的请求，已撤回：${String(error?.message ?? error)}`
        await appendLog('sessions.log', { action: 'delete', sessionId: String(body.sessionId ?? ''), ok: false, error: message })
        sendJson(res, 400, { ok: false, error: message })
        return
      }
    }
    await appendLog('sessions.log', {
      action: 'delete',
      sessionId: String(body.sessionId ?? ''),
      ok: result.ok !== false,
      error: result.ok === false ? result.error : null,
      bytes: result.ok === true ? result.entry.bytes : null,
    })
    sendJson(res, result.ok === false ? 400 : 200, result)
    return
  }

  if (rest === '/api/sessions/restore' && method === 'POST') {
    const body = await readJsonBody(req)
    const result = await restoreSession(body.sessionId)
    if (result.ok !== false) {
      try {
        await context.workspaceRegistry()?.unarchiveSession(result.sessionId)
      } catch (error) {
        // The log is already back; the Session stays archived until the next archive toggle.
        await appendLog('sessions.log', { action: 'restore', sessionId: result.sessionId, ok: false, error: String(error?.message ?? error) })
      }
    }
    await appendLog('sessions.log', {
      action: 'restore',
      sessionId: String(body.sessionId ?? ''),
      ok: result.ok !== false,
      error: result.ok === false ? result.error : null,
    })
    sendJson(res, result.ok === false ? 400 : 200, result)
    return
  }

  if (rest === '/api/sessions/purge' && method === 'POST') {
    const body = await readJsonBody(req)
    const result = body.all === true ? await purgeAll() : await purgeSession(body.sessionId)
    await appendLog('sessions.log', {
      action: body.all === true ? 'purge-all' : 'purge',
      sessionId: body.all === true ? null : String(body.sessionId ?? ''),
      ok: result.ok !== false,
      bytes: result.bytes ?? null,
    })
    sendJson(res, result.ok === false ? 400 : 200, result)
    return
  }

  if (rest === '/api/backups' && method === 'GET') {
    sendJson(res, 200, { ok: true, backups: await listBackups() })
    return
  }

  if (rest === '/api/reveal' && method === 'POST') {
    const body = await readJsonBody(req)
    const target = path.resolve(String(body.path ?? ''))
    await access(target)
    const child = spawn('explorer.exe', [target], { detached: true, stdio: 'ignore' })
    child.unref()
    sendJson(res, 200, { ok: true })
    return
  }

  if (rest === '/api/health' && method === 'GET') {
    sendJson(res, 200, { ok: true })
    return
  }

  sendJson(res, 404, { ok: false, error: `未知路由：${method} ${rest}` })
}

/** @param {{isWindows: boolean}} context */
function assertWindows(context) {
  if (context.isWindows !== true) throw new Error('ACL 修复只在 Windows 上可用')
}

/** @returns {Promise<{name: string, path: string, kind: string}[]>} */
async function listRoots() {
  const roots = []
  if (process.platform === 'win32') {
    for (let code = 65; code <= 90; code++) {
      const drive = `${String.fromCharCode(code)}:\\`
      try {
        await access(drive)
        roots.push({ name: `${String.fromCharCode(code)}:`, path: drive, kind: 'drive' })
      } catch {
        // drive letter unused
      }
    }
  } else {
    roots.push({ name: '/', path: '/', kind: 'drive' })
  }
  const shortcuts = [
    { name: '用户主目录', path: homedir(), kind: 'home' },
    { name: '系统临时目录', path: tmpdir(), kind: 'temp' },
    { name: 'DSH 配置', path: dshHome(), kind: 'config' },
    { name: '当前工作目录', path: process.cwd(), kind: 'cwd' },
  ]
  for (const shortcut of shortcuts) {
    try {
      await access(shortcut.path)
      roots.push(shortcut)
    } catch {
      // not present
    }
  }
  return roots
}

/** @param {string} raw */
async function listDirectories(raw) {
  const target = raw.trim() === '' ? tempRoot() : normalizeDir(raw)
  const entries = []
  let error = null
  try {
    const dirents = await readdir(target, { withFileTypes: true })
    for (const dirent of dirents) {
      if (!dirent.isDirectory() && !dirent.isSymbolicLink()) continue
      const full = path.join(target, dirent.name)
      entries.push({
        name: dirent.name,
        path: full,
        link: dirent.isSymbolicLink(),
      })
    }
  } catch (cause) {
    error = String(cause?.message ?? cause)
  }
  entries.sort((a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN'))
  const parent = path.dirname(target)
  return {
    ok: error === null,
    error,
    path: target,
    parent: parent === target ? null : parent,
    entries,
  }
}

async function listBackups() {
  const dir = path.join(dshHome(), 'dsh-sweeper', 'backups')
  try {
    const names = await readdir(dir)
    const rows = []
    for (const name of names) {
      if (!name.endsWith('.json')) continue
      try {
        const info = await stat(path.join(dir, name))
        rows.push({ name, path: path.join(dir, name), bytes: info.size, modifiedAt: info.mtimeMs })
      } catch {
        // vanished
      }
    }
    rows.sort((a, b) => b.modifiedAt - a.modifiedAt)
    return rows.slice(0, 30)
  } catch {
    return []
  }
}

/**
 * Agent-facing tools: the same two modules, without the GUI.
 * @param {{isWindows: boolean}} context
 */
function buildTools(context) {
  return [
    {
      name: 'sweeper_acl_check',
      description:
        'Inspect a Windows directory for the residual sandbox deny ACE "(D;CI;0x40;;;WD)" (deny Everyone FILE_DELETE_CHILD) that blocks wrangler/esbuild/git/IDE writes. Read-only. Also reports a Low mandatory integrity label and inherited sources.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Absolute directory path to inspect.' },
        },
        required: ['path'],
      },
      output: TEXT_OUTPUT,
      async execute(args) {
        if (!context.isWindows) return { text: 'ACL 检查只在 Windows 上可用。' }
        const report = await inspectDirectory(args?.path)
        const data = {
          healthy: report.healthy,
          problems: report.problems,
          lowIntegrity: report.lowIntegrity,
          counts: report.counts,
          repairTargets: report.repairTargets,
          sddl: report.sddl,
        }
        return { text: `${describeInspection(report)}\n\n${JSON.stringify(data, null, 2)}` }
      },
    },
    {
      name: 'sweeper_acl_repair',
      description:
        'Remove the residual "deny Everyone FILE_DELETE_CHILD" ACE from a directory (and optionally from the ancestor that owns it, and recursively from the subtree) using icacls /remove:d *S-1-1-0. Never uses /reset, never touches capability SIDs. Writes a JSON backup of the previous DACL.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Absolute directory path to repair.' },
          includeAncestors: { type: 'boolean', description: 'Also clear the same ACE on ancestors that carry it explicitly.' },
          recursive: { type: 'boolean', description: 'Pass /T so children with materialized copies are cleared too.' },
          fixIntegrity: { type: 'boolean', description: 'Reset a Low mandatory integrity label to Medium.' },
        },
        required: ['path'],
      },
      output: TEXT_OUTPUT,
      async execute(args) {
        if (!context.isWindows) return { text: 'ACL 修复只在 Windows 上可用。' }
        const result = await repairDirectory({
          path: args?.path,
          includeAncestors: args?.includeAncestors === true,
          recursive: args?.recursive === true,
          fixIntegrity: args?.fixIntegrity === true,
        })
        const lines = [
          `修复目标：${result.path}`,
          `修复前问题数：${result.before.problems}；修复后问题数：${result.after.problems}`,
          `备份文件：${result.backupPath ?? '(未能写入备份)'}`,
        ]
        for (const entry of result.applied) {
          lines.push(`- ${entry.path}：${entry.ok ? (entry.changed ? '已清除' : '无变化') : `失败 ${entry.error ?? ''}`}`)
        }
        lines.push('')
        lines.push(describeInspection(result.after))
        return { text: lines.join('\n') }
      },
    },
    {
      name: 'sweeper_temp_scan',
      description:
        'Scan the Windows system temp directory for DSH-owned leftover trees (dsh-*, dsh-spill-*, dsh-workspace-changes-*, dsh-subprocess-*, dsh-acl-skill-*, dsh-acl-locks, build leftovers) and report per-category size plus how much is reclaimable. Read-only.',
      parameters: {
        type: 'object',
        properties: {
          minAgeHours: { type: 'number', description: 'Protect anything touched more recently than this (default 24).' },
        },
      },
      output: TEXT_OUTPUT,
      async execute(args) {
        const report = await scanTemp({ minAgeHours: args?.minAgeHours })
        const lines = [
          `临时目录：${report.root}`,
          `总占用：${formatBytes(report.totals.bytes)}，其中 DSH 遗留 ${formatBytes(report.totals.dshBytes)}`,
          `可清理：${formatBytes(report.reclaimableBytes)}（${report.reclaimableCount} 项，超过 ${report.minAgeHours} 小时未改动）`,
        ]
        for (const group of report.groups) {
          lines.push(`- ${group.label.zh}：${group.count} 项 / ${formatBytes(group.bytes)}，可清理 ${formatBytes(group.reclaimableBytes)}`)
        }
        if (report.errors.length > 0) lines.push(`读取失败 ${report.errors.length} 处（可能被占用）`)
        return { text: lines.join('\n') }
      },
    },
    {
      name: 'sweeper_temp_clean',
      description:
        'Delete scanned DSH temp entries by name. Defaults to a dry run: pass dryRun:false to actually delete. Refuses entries touched inside minAgeHours and never follows reparse points; locked files are reported and skipped.',
      parameters: {
        type: 'object',
        properties: {
          names: { type: 'array', items: { type: 'string' }, description: 'Entry names directly under the temp root, e.g. ["dsh-spill-YbpYKl"].' },
          minAgeHours: { type: 'number', description: 'Refuse entries touched more recently than this (default 24).' },
          dryRun: { type: 'boolean', description: 'true (default) reports what would be deleted; false deletes.' },
        },
        required: ['names'],
      },
      output: TEXT_OUTPUT,
      async execute(args) {
        const result = await cleanTemp({
          names: asArray(args?.names),
          minAgeHours: args?.minAgeHours,
          dryRun: args?.dryRun !== false,
        })
        const lines = [
          result.dryRun ? '（试运行，未删除任何文件）' : '清理结果',
          `计划/释放：${formatBytes(result.freedBytes)}`,
          `处理条目：${result.removed.length}，跳过：${result.skipped.length}，失败：${result.failed.length}`,
        ]
        const skipped = result.skipped.slice(0, 8).map((entry) => `${entry.name}（${entry.reason}）`)
        if (skipped.length > 0) lines.push(`跳过：${skipped.join('、')}`)
        const failed = result.failed.slice(0, 5).map((entry) => `${entry.path}：${entry.error}`)
        if (failed.length > 0) lines.push(`失败：\n${failed.join('\n')}`)
        return { text: lines.join('\n') }
      },
    },
    {
      name: 'sweeper_dev_scan',
      description:
        'Scan known developer-toolchain caches (uv, pnpm store, npm, yarn, bun, pip, Go build/module cache, Cargo registry, Gradle, Maven, NuGet, conda, node-gyp, Electron, Deno, Playwright browsers) and report sizes plus which ones are safe versus costly to rebuild. Read-only.',
      parameters: {
        type: 'object',
        properties: {},
      },
      output: TEXT_OUTPUT,
      async execute() {
        const report = await scanDevCaches()
        return { text: describeDevScan(report) }
      },
    },
    {
      name: 'sweeper_dev_clean',
      description:
        'Clean selected developer caches by id from sweeper_dev_scan. Defaults to a dry run: pass dryRun:false to really delete. Only a fixed allow-list of cache ids is accepted; pnpm\'s store is pruned with "pnpm store prune" instead of deleted, and costly caches (Go module cache, Maven, NuGet, conda, Playwright) are refused unless explicitly listed.',
      parameters: {
        type: 'object',
        properties: {
          ids: { type: 'array', items: { type: 'string' }, description: 'Cache ids, e.g. ["uv","pip","npm"].' },
          dryRun: { type: 'boolean', description: 'true (default) reports what would be freed; false deletes.' },
        },
        required: ['ids'],
      },
      output: TEXT_OUTPUT,
      async execute(args) {
        const result = await cleanDevCaches({ ids: asArray(args?.ids), dryRun: args?.dryRun !== false })
        const lines = [
          result.dryRun ? '（试运行，未删除任何文件）' : '开发缓存清理结果',
          `计划/释放：${formatBytes(result.freedBytes)}`,
        ]
        for (const item of result.results) {
          const label = item.label?.zh ?? item.id
          if (!item.ok) {
            lines.push(`- ${label}：失败 ${item.error ?? ''}`)
            continue
          }
          lines.push(`- ${label}：${item.dryRun ? `可释放 ${formatBytes(item.wouldFreeBytes)}` : `释放 ${formatBytes(item.freedBytes)}`}${item.command ? `（执行 ${item.command}）` : ''}`)
        }
        if (result.rejected.length > 0) {
          lines.push(`拒绝：${result.rejected.map((item) => `${item.id}（${item.error}）`).join('、')}`)
        }
        return { text: lines.join('\n') }
      },
    },
    {
      name: 'sweeper_session_delete',
      description:
        'Move one DSH Session out of the live tree into the dsh-sweeper recycle bin instead of deleting it for good. The Session directory is renamed under the DSH home, so it disappears from the sidebar and can be restored later from the plugin workbench. Refuses while the Session is in use.',
      parameters: {
        type: 'object',
        properties: {
          sessionId: { type: 'string', description: 'Session id, e.g. "session-1f0c…".' },
          title: { type: 'string', description: 'Display title to record in the bin (optional; derived from the log otherwise).' },
        },
        required: ['sessionId'],
      },
      output: TEXT_OUTPUT,
      async execute(args) {
        const result = await deleteSession({ sessionId: args?.sessionId, title: args?.title })
        if (result.ok === false) return { text: `未删除：${result.error}` }
        const entry = result.entry
        return {
          text: [
            `已移入回收站：${entry.title}`,
            `会话：${entry.sessionId}`,
            entry.workspacePath ? `工作区：${entry.workspacePath}` : null,
            `大小：${formatBytes(entry.bytes)} · 事件 ${entry.events} · 轮次 ${entry.turns}`,
            '可在「DSH 清道夫 → 会话回收站」恢复或彻底删除。',
          ].filter(Boolean).join('\n'),
        }
      },
    },
    {
      name: 'sweeper_session_trash',
      description:
        'Inspect or act on the dsh-sweeper Session recycle bin. action "list" (default) reports every trashed Session with its workspace, title, times and size; "restore" puts one back; "purge" deletes one for good; "purge-all" empties the bin.',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['list', 'restore', 'purge', 'purge-all'], description: 'Operation to perform; defaults to list.' },
          sessionId: { type: 'string', description: 'Required for restore and purge.' },
        },
      },
      output: TEXT_OUTPUT,
      async execute(args) {
        const action = String(args?.action ?? 'list')
        if (action === 'restore') {
          const result = await restoreSession(args?.sessionId)
          return { text: result.ok === false ? `恢复失败：${result.error}` : `已恢复会话 ${result.sessionId}` }
        }
        if (action === 'purge') {
          const result = await purgeSession(args?.sessionId)
          return { text: result.ok === false ? `彻底删除失败：${result.error}` : `已彻底删除会话 ${result.sessionId}，释放 ${formatBytes(result.bytes)}` }
        }
        if (action === 'purge-all') {
          const result = await purgeAll()
          return {
            text: `清空回收站：删除 ${result.removed} 项，释放 ${formatBytes(result.bytes)}${result.failed.length > 0 ? `，失败 ${result.failed.length} 项` : ''}`,
          }
        }
        const listing = await listTrash()
        if (listing.entries.length === 0) return { text: '回收站为空。' }
        const lines = [`会话回收站：${listing.count} 项，占用 ${formatBytes(listing.bytes)}`]
        for (const entry of listing.entries) {
          const when = entry.deletedAt ? new Date(entry.deletedAt).toLocaleString('zh-CN') : '未知时间'
          lines.push(
            `- ${entry.title}（${entry.sessionId}）`,
            `  工作区：${entry.workspacePath || entry.workspaceTitle || '(未知)'} · 删除于 ${when} · ${formatBytes(entry.bytes ?? 0)}${entry.intact === false ? ' · 数据缺失' : ''}`,
          )
        }
        return { text: lines.join('\n') }
      },
    },
  ]
}

