/**
 * Module 3 — developer toolchain cache scanning and sweeping.
 *
 * Build tools and language package managers keep large caches: uv wheels,
 * pnpm/npm/yarn/bun stores, pip wheels, Go build and module caches, Cargo
 * registry archives, Gradle/Maven/NuGet repositories, browser downloads for
 * Playwright. They grow without bound and are never swept automatically.
 *
 * Safety rules, all enforced here rather than in the UI:
 * - only directories declared in CACHES below are candidates; there is no
 *   "delete this path" entry point at all;
 * - node_modules, virtualenvs, project sources, target/dist/build dirs are
 *   refused by name even if a definition pointed at them;
 * - content-addressable stores that existing projects hardlink from
 *   (`pnpm store`) are never deleted — they are pruned with the tool's own
 *   command, which only drops unreferenced packages;
 * - symlinked or junctioned cache roots are refused, so a redirected folder
 *   can never turn a cache sweep into a delete of something else;
 * - "costly" caches (Go module cache, Playwright browsers, Maven repository,
 *   NuGet/conda package stores) are reported but never selected by default:
 *   deleting them is not destructive, but it forces a large re-download and
 *   in the browser case breaks projects until `playwright install` runs.
 *
 * @module dsh-sweeper/lib/devcache
 */

import { spawn } from 'node:child_process'
import { lstat, mkdir, readdir, readFile, unlink, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import path from 'node:path'

import { runPs } from './powershell.js'
import { deleteTree, measureTree } from './temp.js'
import { storageDir } from './util.js'

const IS_WINDOWS = process.platform === 'win32'

const LOCAL = process.env.LOCALAPPDATA || path.join(homedir(), 'AppData', 'Local')
const ROAMING = process.env.APPDATA || path.join(homedir(), 'AppData', 'Roaming')
const HOME = homedir()

/** Directories that must never be swept, whatever a definition says. */
const FORBIDDEN_BASENAMES = new Set([
  'node_modules',
  '.git',
  '.hg',
  '.svn',
  'src',
  'source',
  'lib',
  'app',
  'target',
  'dist',
  'build',
  'out',
  'bin',
  'obj',
  '.venv',
  'venv',
  'env',
  'site-packages',
  'documents',
  'desktop',
  'downloads',
])

function envDir(name, fallback) {
  const value = process.env[name]
  if (typeof value === 'string' && value.trim() && path.isAbsolute(value.trim())) return value.trim()
  return fallback
}

function cachePath(...parts) {
  return path.join(...parts)
}

/**
 * Every cache this module knows about. Adding a tool means adding one entry
 * here: the HTTP routes, the tools and the panel pick it up automatically.
 *
 * mode:
 * - `delete`  — clear the directory contents (the directory itself is kept).
 * - `command` — run the tool's own prune command; used where deleting the
 *               directory would break installed projects.
 *
 * risk:
 * - `safe`    — pure download/build cache, re-created on demand.
 * - `costly`  — safe but expensive to rebuild; not selected by default.
 */
export const CACHES = [
  {
    id: 'uv',
    tool: 'uv',
    risk: 'safe',
    mode: 'delete',
    path: () => envDir('UV_CACHE_DIR', cachePath(LOCAL, 'uv', 'cache')),
    label: { zh: 'uv 包缓存', en: 'uv package cache' },
    note: {
      zh: 'wheel、sdist 与构建缓存；删除后 uv 在下次安装时重新下载，已创建的虚拟环境不受影响。',
      en: 'Wheels, sdists and build cache. uv re-downloads on the next install; existing virtualenvs are untouched.',
    },
  },
  {
    id: 'pnpm-store',
    tool: 'pnpm',
    risk: 'safe',
    mode: 'command',
    command: ['pnpm', 'store', 'prune'],
    // The effective store is `pnpm store path`, not necessarily the default:
    // a `store-dir` in .npmrc often points at another drive.
    resolvePath: () => pnpmStorePath(),
    path: () => envDir('PNPM_STORE_DIR', cachePath(LOCAL, 'pnpm', 'store')),
    label: { zh: 'pnpm 内容寻址仓库', en: 'pnpm content-addressable store' },
    note: {
      zh: '不删除仓库本身：现有项目通过硬链接引用其中的文件，直接删除会让它们缺文件。这里只执行 pnpm store prune，清理没有被任何项目引用的包。仓库位置取自 pnpm store path（.npmrc 里的 store-dir 同样生效）。',
      en: 'The store itself is never deleted: installed projects hardlink into it, so removing it would leave them broken. Only `pnpm store prune` runs, dropping packages no project references. The location comes from `pnpm store path`, including a store-dir in .npmrc.',
    },
  },
  {
    id: 'npm',
    tool: 'npm',
    risk: 'safe',
    mode: 'delete',
    // `cache=` in .npmrc often points at another drive, so ask npm itself.
    resolvePath: () => npmCachePath(),
    path: () => envDir('NPM_CONFIG_CACHE', cachePath(LOCAL, 'npm-cache')),
    label: { zh: 'npm 缓存', en: 'npm cache' },
    note: {
      zh: 'npm 的 HTTP 缓存与 tarball 缓存；删除后重新安装会重新下载，不影响已安装的依赖。',
      en: 'npm HTTP and tarball cache. A later install re-downloads; already installed dependencies are untouched.',
    },
  },
  {
    id: 'npm-roaming',
    tool: 'npm',
    risk: 'safe',
    mode: 'delete',
    path: () => cachePath(ROAMING, 'npm-cache'),
    label: { zh: 'npm 旧版缓存', en: 'npm legacy cache' },
    note: {
      zh: '旧版本 npm 在 Roaming 下留下的缓存目录，新版 npm 已不再使用。',
      en: 'Cache directory left by older npm versions under Roaming; current npm no longer uses it.',
    },
  },
  {
    id: 'yarn',
    tool: 'yarn',
    risk: 'safe',
    mode: 'delete',
    path: () => envDir('YARN_CACHE_FOLDER', cachePath(LOCAL, 'Yarn', 'Cache')),
    label: { zh: 'Yarn 缓存', en: 'Yarn cache' },
    note: {
      zh: 'Yarn 1 的全局包缓存；删除后重新安装会重新下载。Yarn 2+ 的项目级缓存不在扫描范围内。',
      en: 'Yarn 1 global package cache; a later install re-downloads. Yarn 2+ project-local caches are out of scope.',
    },
  },
  {
    id: 'bun',
    tool: 'bun',
    risk: 'safe',
    mode: 'delete',
    path: () => envDir('BUN_INSTALL_CACHE_DIR', cachePath(HOME, '.bun', 'install', 'cache')),
    label: { zh: 'bun 安装缓存', en: 'bun install cache' },
    note: {
      zh: 'bun 下载的包归档；删除后重新安装会重新下载，node_modules 不受影响。',
      en: 'Package archives downloaded by bun; a later install re-downloads. node_modules is untouched.',
    },
  },
  {
    id: 'pip',
    tool: 'pip',
    risk: 'safe',
    mode: 'delete',
    // pip.ini / PIP_CACHE_DIR decide this, so ask pip.
    resolvePath: () => askToolPath('pip', ['pip', 'config', 'get', 'global.cache-dir'], envDir('PIP_CACHE_DIR', cachePath(LOCAL, 'pip', 'Cache')), 20_000),
    path: () => envDir('PIP_CACHE_DIR', cachePath(LOCAL, 'pip', 'Cache')),
    label: { zh: 'pip 缓存', en: 'pip cache' },
    note: {
      zh: 'pip 下载的 wheel 与 HTTP 缓存；删除后重新安装会重新下载，已安装的包与虚拟环境不受影响。',
      en: 'Downloaded wheels and HTTP cache for pip; a later install re-downloads. Installed packages and virtualenvs are untouched.',
    },
  },
  {
    id: 'go-build',
    tool: 'go',
    risk: 'safe',
    mode: 'delete',
    // `go env -w GOCACHE=…` writes the tool's own env file; only `go` knows the
    // result, so ask it instead of trusting our default.
    resolvePath: () => askToolPath('go:GOCACHE', ['go', 'env', 'GOCACHE'], envDir('GOCACHE', cachePath(LOCAL, 'go-build')), 20_000),
    path: () => envDir('GOCACHE', cachePath(LOCAL, 'go-build')),
    label: { zh: 'Go 构建缓存（GOCACHE）', en: 'Go build cache (GOCACHE)' },
    note: {
      zh: '编译中间产物缓存；删除后下一次 go build 会重新编译，不会动 GOPATH 与模块下载。',
      en: 'Compiled object cache. The next go build recompiles; GOPATH and downloaded modules are untouched.',
    },
  },
  {
    id: 'go-mod',
    tool: 'go',
    risk: 'costly',
    mode: 'delete',
    resolvePath: () => askToolPath('go:GOMODCACHE', ['go', 'env', 'GOMODCACHE'], envDir('GOMODCACHE', cachePath(HOME, 'go', 'pkg', 'mod')), 20_000),
    path: () => envDir('GOMODCACHE', cachePath(HOME, 'go', 'pkg', 'mod')),
    label: { zh: 'Go 模块缓存（GOMODCACHE）', en: 'Go module cache (GOMODCACHE)' },
    note: {
      zh: '已下载的模块源码。删除不会破坏项目文件，但下一次构建需要重新下载全部依赖，离线环境会构建失败。默认不勾选。',
      en: 'Downloaded module sources. Project files stay valid, but the next build re-downloads every dependency and offline builds will fail. Not selected by default.',
    },
  },
  {
    id: 'cargo-registry',
    tool: 'cargo',
    risk: 'safe',
    mode: 'delete',
    path: () => cachePath(envDir('CARGO_HOME', cachePath(HOME, '.cargo')), 'registry', 'cache'),
    label: { zh: 'Cargo 下载缓存', en: 'Cargo download cache' },
    note: {
      zh: 'registry 下的 .crate 归档；删除后 cargo 会按 Cargo.lock 重新下载，已展开的源码与编译产物不受影响。',
      en: '`.crate` archives under registry. Cargo re-downloads by Cargo.lock on demand; extracted sources and build artifacts are untouched.',
    },
  },
  {
    id: 'node-gyp',
    tool: 'node-gyp',
    risk: 'safe',
    mode: 'delete',
    path: () => cachePath(LOCAL, 'node-gyp', 'Cache'),
    label: { zh: 'node-gyp 头文件缓存', en: 'node-gyp header cache' },
    note: {
      zh: 'node-gyp 下载的 Node/Electron 头文件；删除后下一次原生模块构建会重新下载。',
      en: 'Node/Electron headers downloaded by node-gyp; the next native build re-downloads them.',
    },
  },
  {
    id: 'electron',
    tool: 'electron',
    risk: 'safe',
    mode: 'delete',
    path: () => cachePath(LOCAL, 'electron', 'Cache'),
    label: { zh: 'Electron 下载缓存', en: 'Electron download cache' },
    note: {
      zh: 'electron 安装包下载缓存；删除后下一次安装会重新下载。',
      en: 'Downloaded electron binaries; the next install re-downloads them.',
    },
  },
  {
    id: 'deno',
    tool: 'deno',
    risk: 'safe',
    mode: 'delete',
    path: () => envDir('DENO_DIR', cachePath(LOCAL, 'deno')),
    label: { zh: 'Deno 依赖缓存', en: 'Deno dependency cache' },
    note: {
      zh: '远程模块与编译缓存；删除后 deno 会按需重新下载。',
      en: 'Remote modules and compile cache; deno re-fetches on demand.',
    },
  },
  {
    id: 'gradle',
    tool: 'gradle',
    risk: 'safe',
    mode: 'delete',
    path: () => cachePath(envDir('GRADLE_USER_HOME', cachePath(HOME, '.gradle')), 'caches'),
    label: { zh: 'Gradle 缓存', en: 'Gradle caches' },
    note: {
      zh: '依赖与构建缓存；删除后下一次 Gradle 构建会重新下载并重建缓存。',
      en: 'Dependency and build caches; the next Gradle build re-downloads and rebuilds them.',
    },
  },
  {
    id: 'maven',
    tool: 'maven',
    risk: 'costly',
    mode: 'delete',
    path: () => cachePath(envDir('MAVEN_REPO_LOCAL', cachePath(HOME, '.m2')), 'repository'),
    label: { zh: 'Maven 本地仓库', en: 'Maven local repository' },
    note: {
      zh: '本地依赖仓库。删除后 Maven/Gradle 需要重新下载所有依赖，离线构建会失败。默认不勾选。',
      en: 'Local dependency repository. Maven/Gradle re-download everything afterwards and offline builds fail. Not selected by default.',
    },
  },
  {
    id: 'nuget',
    tool: 'nuget',
    risk: 'costly',
    mode: 'delete',
    path: () => cachePath(envDir('NUGET_PACKAGES', cachePath(HOME, '.nuget')), 'packages'),
    label: { zh: 'NuGet 全局包目录', en: 'NuGet global packages' },
    note: {
      zh: '已解包的 NuGet 包。删除后会触发完整的包还原，离线构建会失败。默认不勾选。',
      en: 'Extracted NuGet packages. Deletion forces a full restore and offline builds fail. Not selected by default.',
    },
  },
  {
    id: 'conda',
    tool: 'conda',
    risk: 'costly',
    mode: 'delete',
    path: () => cachePath(envDir('CONDA_PKGS_DIRS', cachePath(HOME, '.conda')), 'pkgs'),
    label: { zh: 'conda 包缓存', en: 'conda package cache' },
    note: {
      zh: 'conda 解包后的包缓存。删除后新建环境需要重新下载；部分环境可能引用其中的文件，请先确认。默认不勾选。',
      en: 'Extracted conda packages. New environments re-download; some existing environments may reference them, so check first. Not selected by default.',
    },
  },
  {
    id: 'playwright',
    tool: 'playwright',
    risk: 'costly',
    mode: 'delete',
    path: () => envDir('PLAYWRIGHT_BROWSERS_PATH', cachePath(LOCAL, 'ms-playwright')),
    label: { zh: 'Playwright 浏览器', en: 'Playwright browsers' },
    note: {
      zh: 'Playwright 下载的浏览器二进制。删除后依赖它的测试会立刻失败，需要重新运行 npx playwright install。默认不勾选。',
      en: 'Browser binaries downloaded by Playwright. Tests relying on them fail until `npx playwright install` runs again. Not selected by default.',
    },
  },
]

/** @type {Map<string, (typeof CACHES)[number]>} */
const BY_ID = new Map(CACHES.map((entry) => [entry.id, entry]))

/**
 * How each tool can be told to use another cache directory. This is curated,
 * not guessed: an entry is only `env` or `config` when the tool documents that
 * knob, and every other tool is disabled in the panel instead of being offered
 * a setting that would silently do nothing.
 *
 * - `kind: 'env'` sets a USER-level environment variable (HKCU), read by the
 *   tool when its process starts. With `sub`, the variable names a tool home
 *   and the cache itself lives `sub` levels below it.
 * - `kind: 'config'` runs the tool's own config command, so the value lands in
 *   the file the tool already reads (`.npmrc`, `pip.ini`, Go's env file, pnpm
 *   global rc). `{dir}` is replaced with the chosen directory.
 * - `kind: 'none'` disables the setting with a reason shown in the panel.
 */
const PATH_RULES = {
  uv: { kind: 'env', env: 'UV_CACHE_DIR' },
  'pnpm-store': {
    kind: 'config',
    set: ['pnpm', 'config', 'set', 'store-dir', '{dir}', '--global'],
    clear: ['pnpm', 'config', 'delete', 'store-dir', '--global'],
  },
  npm: {
    kind: 'config',
    set: ['npm', 'config', 'set', 'cache', '{dir}', '--location=user'],
    clear: ['npm', 'config', 'delete', 'cache', '--location=user'],
  },
  'npm-roaming': {
    kind: 'none',
    reason: {
      zh: 'npm 只有一个 cache 配置项，这个旧版目录无法单独指定位置。',
      en: 'npm has a single cache setting, so this legacy directory cannot be pointed elsewhere on its own.',
    },
  },
  yarn: {
    kind: 'none',
    reason: {
      zh: '这里扫描的是 Yarn 1 的旧缓存目录；本机 Yarn 2+ 使用项目级缓存，该目录无法重新指定。',
      en: 'This entry is the legacy Yarn 1 cache; Yarn 2+ keeps caches per project, so the directory cannot be relocated.',
    },
  },
  bun: { kind: 'env', env: 'BUN_INSTALL_CACHE_DIR' },
  pip: {
    kind: 'config',
    set: ['pip', 'config', 'set', 'global.cache-dir', '{dir}'],
    clear: ['pip', 'config', 'unset', 'global.cache-dir'],
  },
  'go-build': {
    kind: 'config',
    set: ['go', 'env', '-w', 'GOCACHE={dir}'],
    clear: ['go', 'env', '-u', 'GOCACHE'],
  },
  'go-mod': {
    kind: 'config',
    set: ['go', 'env', '-w', 'GOMODCACHE={dir}'],
    clear: ['go', 'env', '-u', 'GOMODCACHE'],
  },
  'cargo-registry': { kind: 'env', env: 'CARGO_HOME', sub: ['registry', 'cache'] },
  'node-gyp': {
    kind: 'none',
    reason: {
      zh: 'node-gyp 的头文件目录由 npm 的 devdir 配置决定，改这里会和 npm 缓存设置互相覆盖。',
      en: 'node-gyp header location follows npm’s devdir setting; changing it here would fight the npm cache setting.',
    },
  },
  electron: {
    kind: 'none',
    reason: {
      zh: 'electron 的下载缓存根由安装脚本决定，没有稳定的用户级环境变量，需要在安装命令里传 --cache-root。',
      en: 'Electron’s download cache root is chosen by its install script; there is no stable user-level variable, so pass --cache-root when installing.',
    },
  },
  deno: { kind: 'env', env: 'DENO_DIR' },
  gradle: { kind: 'env', env: 'GRADLE_USER_HOME', sub: ['caches'] },
  maven: {
    kind: 'none',
    reason: {
      zh: 'Maven 只认 ~/.m2/settings.xml 里的 localRepository，本插件不改写用户配置文件。',
      en: 'Maven only honours localRepository in ~/.m2/settings.xml; this plugin does not rewrite user config files.',
    },
  },
  nuget: { kind: 'env', env: 'NUGET_PACKAGES' },
  conda: { kind: 'env', env: 'CONDA_PKGS_DIRS' },
  playwright: { kind: 'env', env: 'PLAYWRIGHT_BROWSERS_PATH' },
}

/** Directories a cache may never be relocated into. */
const UNSAFE_TARGETS = [
  () => process.env.SystemRoot || 'C:\\Windows',
  () => process.env.ProgramFiles || 'C:\\Program Files',
  () => process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)',
  () => process.env.ProgramData || 'C:\\ProgramData',
]

/** Chosen directories, loaded from disk and applied on top of the definitions. */
const dirOverrides = new Map()
/** The location each tool used before this plugin moved it (null when unknown). */
const previousPaths = new Map()
let overridesLoaded = false

function overridesFile() {
  return path.join(storageDir(), 'devcache-paths.json')
}

async function loadOverrides() {
  if (overridesLoaded) return
  overridesLoaded = true
  try {
    const raw = await readFile(overridesFile(), 'utf8')
    const parsed = JSON.parse(raw)
    for (const [id, record] of Object.entries(parsed ?? {})) {
      if (!record || typeof record.dir !== 'string' || !path.isAbsolute(record.dir)) continue
      dirOverrides.set(id, record.dir)
      if (typeof record.previous === 'string' && path.isAbsolute(record.previous)) previousPaths.set(id, record.previous)
    }
  } catch {
    /* no file yet, or unreadable: nothing overridden */
  }
}

async function saveOverrides() {
  const saved = {}
  for (const [id, dir] of dirOverrides) {
    saved[id] = { dir, previous: previousPaths.get(id) ?? null, at: Date.now() }
  }
  try {
    await mkdir(storageDir(), { recursive: true })
    await writeFile(overridesFile(), JSON.stringify(saved, null, 2), 'utf8')
  } catch {
    /* the environment variable / tool config is authoritative; the mirror is a cache */
  }
}

/** Where a chosen directory puts the *cache* when the variable names a tool home. */
function cacheUnderRule(rule, dir) {
  return Array.isArray(rule?.sub) && rule.sub.length > 0 ? path.join(dir, ...rule.sub) : dir
}

/** Validate a directory the user picked before it becomes a tool setting. */
function checkTargetDir(input) {
  const value = String(input ?? '').trim().replace(/^"(.*)"$/, '$1')
  if (!value) return { error: '目录为空' }
  if (!path.isAbsolute(value)) return { error: '请填写绝对路径' }
  const resolved = path.resolve(value)
  if (resolved === path.parse(resolved).root) return { error: '不能把缓存指向盘符根目录' }
  for (const unsafe of UNSAFE_TARGETS) {
    const value = unsafe()
    if (value && resolved.toLowerCase().startsWith(path.resolve(value).toLowerCase())) {
      return { error: '不能把缓存指向系统目录' }
    }
  }
  return { resolved }
}

/**
 * Check a resolved cache path before anything is measured or deleted.
 * Returns null when the path is acceptable, otherwise a human-readable reason.
 *
 * `minDepth` guards against pointing a definition at something huge. A
 * `command`-mode entry only ever runs the tool's own prune, so store roots
 * like `H:\.pnpm-store\v11` (three segments) must stay usable. Delete-mode
 * entries need three segments, because npm's configured cache can legitimately
 * sit at `E:\appdata\npm-cache`, while a drive or `E:\appdata` itself is
 * still refused.
 *
 * @param {string} target
 * @param {{minDepth?: number}} [options]
 * @returns {string | null}
 */
export function guardPath(target, options = {}) {
  const minDepth = Number.isFinite(options.minDepth) ? Number(options.minDepth) : 4
  if (!IS_WINDOWS) return '仅支持 Windows'
  if (typeof target !== 'string' || !target) return '路径为空'
  if (!path.isAbsolute(target)) return '路径不是绝对路径'
  const resolved = path.resolve(target)
  if (!path.isAbsolute(resolved)) return '路径无法解析'
  const root = path.parse(resolved).root
  if (resolved === root) return '拒绝清理盘符根目录'
  const parts = resolved.split(path.sep).filter(Boolean)
  if (parts.length < minDepth) return '路径层级过浅，拒绝清理'
  const base = path.basename(resolved).toLowerCase()
  if (FORBIDDEN_BASENAMES.has(base)) return `目录名 ${base} 不允许清理`
  const lower = resolved.toLowerCase()
  for (const [label, value] of [
    ['用户主目录', HOME],
    ['临时目录', tmpdir()],
    ['LocalAppData', LOCAL],
    ['AppData', ROAMING],
    ['当前工作目录', process.cwd()],
  ]) {
    if (value && lower === path.resolve(value).toLowerCase()) return `拒绝清理${label}本身`
  }
  const cwd = path.resolve(process.cwd()).toLowerCase()
  if (lower.startsWith(cwd + path.sep)) return '缓存路径位于当前工作目录内，拒绝清理'
  return null
}

/** Resolve one definition to its current path without touching disk. */
async function resolveEntry(entry) {
  try {
    const chosen = dirOverrides.get(entry.id)
    if (chosen) return cacheUnderRule(PATH_RULES[entry.id], chosen)
    if (typeof entry.resolvePath === 'function') {
      const resolved = await entry.resolvePath()
      if (typeof resolved === 'string' && path.isAbsolute(resolved)) return path.resolve(resolved)
    }
    return path.resolve(String(entry.path()))
  } catch {
    return null
  }
}

/** Run a tool command and capture stdout/stderr; never throws. */
function runCapture(argv, timeoutMs = 30_000) {
  return new Promise((resolve) => {
    let stdout = ''
    let stderr = ''
    let settled = false
    const finish = (result) => {
      if (settled) return
      settled = true
      resolve(result)
    }
    let child
    try {
      child = spawn('cmd.exe', ['/d', '/s', '/c', argv.join(' ')], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    } catch (error) {
      finish({ ok: false, stdout, stderr, error: String(error?.message ?? error) })
      return
    }
    const timer = setTimeout(() => {
      try {
        child.kill()
      } catch {}
      finish({ ok: false, stdout, stderr, error: 'timeout' })
    }, timeoutMs)
    child.stdout?.on('data', (chunk) => {
      if (stdout.length < 20_000) stdout += chunk.toString()
    })
    child.stderr?.on('data', (chunk) => {
      if (stderr.length < 20_000) stderr += chunk.toString()
    })
    child.on('error', (error) => {
      clearTimeout(timer)
      finish({ ok: false, stdout, stderr, error: String(error?.message ?? error) })
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      finish({ ok: code === 0, stdout, stderr, error: code === 0 ? null : `exit ${code}` })
    })
  })
}

let pnpmStore = null

/** Effective-path answers from the tools themselves, keyed by question. */
const toolPathCache = new Map()

/**
 * Ask a tool where it actually keeps something right now. Tools decide this
 * themselves — `go env -w`, a version manager, `.npmrc`, `pip.ini` — so the
 * answer has to come from the tool instead of our copy of the defaults.
 *
 * @param {string} key cache key
 * @param {string[]} argv command that prints the path
 * @param {string} fallback value when the command fails or prints nothing usable
 * @param {number} timeoutMs
 */
async function askToolPath(key, argv, fallback, timeoutMs = 30_000) {
  const hit = toolPathCache.get(key)
  if (hit && Date.now() - hit.at < 600_000) return hit.path
  const result = await runCapture(argv, timeoutMs)
  const lines = String(result.stdout ?? '')
    .split(/\r?\n/)
    .map((line) => line.trim().replace(/^'(.*)'$/, '$1'))
    .filter((line) => line.length > 2 && path.isAbsolute(line))
  const value = result.ok && lines.length > 0 ? lines[lines.length - 1] : fallback
  toolPathCache.set(key, { at: Date.now(), path: value })
  return value
}


/** Ask pnpm where its effective store lives; memoised for ten minutes. */
async function pnpmStorePath() {
  if (pnpmStore && Date.now() - pnpmStore.at < 600_000) return pnpmStore.path
  const fallback = envDir('PNPM_STORE_DIR', cachePath(LOCAL, 'pnpm', 'store'))
  const result = await runCapture(['pnpm', 'store', 'path'])
  if (!result.ok) return fallback
  const lines = String(result.stdout ?? '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 2 && path.isAbsolute(line))
  const found = lines.length > 0 ? lines[lines.length - 1] : null
  if (!found) return fallback
  pnpmStore = { at: Date.now(), path: found }
  return found
}

let npmCache = null

/** Ask npm where its effective cache lives; memoised for ten minutes. */
async function npmCachePath() {
  if (npmCache && Date.now() - npmCache.at < 600_000) return npmCache.path
  const fallback = envDir('NPM_CONFIG_CACHE', cachePath(LOCAL, 'npm-cache'))
  const result = await runCapture(['npm', 'config', 'get', 'cache'])
  const line = String(result.stdout ?? '')
    .split(/\r?\n/)
    .map((value) => value.trim())
    .filter((value) => value.length > 2 && path.isAbsolute(value))
  const found = result.ok && line.length > 0 ? line[line.length - 1] : null
  if (!found) return fallback
  npmCache = { at: Date.now(), path: found }
  return found
}

/** Describe how a definition's directory can be changed (or why not). */
function pathRuleInfo(entry) {
  const rule = PATH_RULES[entry.id]
  const chosen = dirOverrides.get(entry.id)
  if (!rule) {
    return { configurable: false, reason: { zh: '暂不支持修改该缓存目录', en: 'Changing this cache directory is not supported yet' } }
  }
  if (rule.kind === 'none') return { configurable: false, reason: rule.reason }
  const previous = previousPaths.get(entry.id) ?? null
  return {
    configurable: true,
    mechanism: rule.kind,
    env: rule.env ?? null,
    sub: rule.sub ?? null,
    home: Boolean(rule.sub),
    override: chosen ?? null,
    effective: chosen ? cacheUnderRule(rule, chosen) : null,
    previous: chosen && previous && previous !== chosen ? previous : null,
  }
}

/** Read a user-level environment variable; null when it is not set. */
async function readUserEnv(name) {
  const result = await runPs(
    `$value = [Environment]::GetEnvironmentVariable($env:DSH_SWEEPER_VAR, 'User')
Out-Json @{ value = $value }`,
    { DSH_SWEEPER_VAR: name },
    { timeoutMs: 20_000 },
  )
  if (!result || result.ok === false) return null
  return typeof result.value === 'string' && result.value.trim() ? result.value.trim() : null
}

/** Write or remove a user-level environment variable; returns the value after. */
async function writeUserEnv(name, value) {
  const result = await runPs(
    `$name = $env:DSH_SWEEPER_VAR
$dir = $env:DSH_SWEEPER_DIR
if (-not $dir) { [Environment]::SetEnvironmentVariable($name, $null, 'User') } else { [Environment]::SetEnvironmentVariable($name, $dir, 'User') }
Out-Json @{ value = [Environment]::GetEnvironmentVariable($name, 'User') }`,
    { DSH_SWEEPER_VAR: name, DSH_SWEEPER_DIR: value ?? '' },
    { timeoutMs: 20_000 },
  )
  if (!result || result.ok === false) {
    throw new Error(String(result?.error ?? '写入用户环境变量失败'))
  }
  return result.value ?? null
}

/** Where the tool itself says the cache lives, bypassing our own override. */
async function effectiveToolPath(entry) {
  if (typeof entry.resolvePath === 'function') {
    const value = await entry.resolvePath()
    if (typeof value === 'string' && path.isAbsolute(value)) return path.resolve(value)
  }
  return path.resolve(String(entry.path()))
}

/**
 * Run a config command such as `npm config set cache <dir>`.
 */
async function runConfigCommand(argv) {
  const result = await runCapture(argv, 120_000)
  if (!result.ok) {
    const detail = String(result.stderr || result.stdout || result.error || '').trim().slice(0, 400)
    throw new Error(detail || `命令失败：${argv.join(' ')}`)
  }
  return result
}

/**
 * Point a tool's cache at another directory. The new directory is created, the
 * previous effective location is remembered, and every resolution caches are
 * dropped so the next scan shows the new path.
 *
 * Only the allow-listed cache ids in CACHES are accepted; the value is written
 * with the tool's own mechanism (user environment variable or config command).
 *
 * @param {{id?: string, dir?: string}} input
 * @returns {Promise<object>}
 */
export async function setCachePath(input = {}) {
  await loadOverrides()
  if (!IS_WINDOWS) return { ok: false, error: '仅支持 Windows' }
  const entry = BY_ID.get(String(input.id ?? ''))
  if (!entry) return { ok: false, error: '未知的缓存标识' }
  const info = pathRuleInfo(entry)
  if (!info.configurable) {
    const reason = info.reason
    return { ok: false, error: typeof reason === 'string' ? reason : reason?.zh ?? '不支持修改该缓存目录' }
  }
  const check = checkTargetDir(input.dir)
  if (check.error) return { ok: false, error: check.error }
  const dir = check.resolved

  const rule = PATH_RULES[entry.id]
  // A config-kind tool gets the previous *effective path* written back on undo.
  // An env-kind tool only restores a variable the user really had set; writing
  // the resolved default back as an explicit variable would pollute the profile.
  const previousPath = dirOverrides.has(entry.id) ? previousPaths.get(entry.id) ?? null : await resolveEntry(entry)
  const previousEnv = rule.kind === 'env' && !dirOverrides.has(entry.id) ? await readUserEnv(rule.env) : previousPaths.get(entry.id) ?? null
  const previous = rule.kind === 'env' ? previousEnv ?? null : previousPath ?? null
  try {
    await mkdir(dir, { recursive: true })
    if (rule.kind === 'env') {
      await writeUserEnv(rule.env, dir)
    } else {
      await runConfigCommand(rule.set.map((part) => part.replace('{dir}', dir)))
    }
  } catch (error) {
    return { ok: false, error: String(error?.message ?? error) }
  }

  dirOverrides.set(entry.id, dir)
  if (previous && path.isAbsolute(previous)) previousPaths.set(entry.id, previous)
  await saveOverrides()
  pnpmStore = null
  npmCache = null
  toolPathCache.clear()
  lastScan = null

  // Ask the tool again: a leftover environment variable or another config layer
  // can outrank what we just wrote, and silently ignoring the setting is the
  // one outcome a user cannot see from the panel.
  let verify = null
  try {
    const expected = path.resolve(cacheUnderRule(rule, dir))
    const actual = rule.kind === 'env' ? await readUserEnv(rule.env) : await effectiveToolPath(entry)
    verify = {
      ok: Boolean(actual) && path.resolve(actual).toLowerCase() === expected.toLowerCase(),
      expected,
      actual: actual ?? null,
    }
  } catch {
    verify = null
  }
  return {
    ok: true,
    id: entry.id,
    dir,
    cachePath: cacheUnderRule(rule, dir),
    mechanism: rule.kind,
    env: rule.env ?? null,
    previous,
    note: rule.kind === 'env' ? '已写入用户环境变量，仅对之后启动的工具进程生效' : '已写入工具自身配置，仅对之后启动的工具进程生效',
    verify,
    warning:
      verify && verify.ok === false
        ? `工具仍报告缓存位于 ${verify.actual ?? '未知位置'}，可能有更高优先级的设置（例如同名环境变量或另一个配置文件）覆盖了这次修改。`
        : null,
  }
}

/**
 * Undo a change made by {@link setCachePath}. When a previous location was
 * recorded it is written back, otherwise the tool's own key is removed.
 *
 * @param {{id?: string}} input
 * @returns {Promise<object>}
 */
export async function clearCachePath(input = {}) {
  await loadOverrides()
  const entry = BY_ID.get(String(input.id ?? ''))
  if (!entry) return { ok: false, error: '未知的缓存标识' }
  if (!dirOverrides.has(entry.id)) return { ok: true, id: entry.id, changed: false, cachePath: await resolveEntry(entry) }
  const rule = PATH_RULES[entry.id]
  const stored = previousPaths.get(entry.id) ?? null
  try {
    if (rule.kind === 'env') {
      await writeUserEnv(rule.env, stored)
    } else if (stored) {
      await runConfigCommand(rule.set.map((part) => part.replace('{dir}', stored)))
    } else {
      await runConfigCommand(rule.clear)
    }
  } catch (error) {
    return { ok: false, error: String(error?.message ?? error) }
  }
  dirOverrides.delete(entry.id)
  previousPaths.delete(entry.id)
  await saveOverrides()
  pnpmStore = null
  npmCache = null
  toolPathCache.clear()
  lastScan = null
  return { ok: true, id: entry.id, changed: true, cachePath: await resolveEntry(entry) }
}


/** Last completed scan, reused for a while so revisiting the panel is instant. */
let lastScan = null

/** Measure and classify one cache definition. */
async function scanOne(entry, options) {
  const resolved = await resolveEntry(entry)
  const base = {
    id: entry.id,
    tool: entry.tool,
    label: entry.label,
    note: entry.note,
    risk: entry.risk,
    mode: entry.mode,
    path: resolved,
    pathInfo: pathRuleInfo(entry),
    command: entry.command ? entry.command.join(' ') : null,
  }
  if (!resolved) {
    return { ...base, exists: false, state: 'error', reason: '无法解析缓存路径' }
  }
  const blocked = guardPath(resolved, { minDepth: entry.mode === 'command' ? 2 : 3 })
  if (blocked) {
    return { ...base, exists: false, state: 'blocked', reason: blocked }
  }
  let info
  try {
    info = await lstat(resolved)
  } catch (error) {
    const code = error?.code
    if (code === 'ENOENT' || code === 'ENOTDIR') {
      return { ...base, exists: false, state: 'missing', reason: '本机未发现该缓存' }
    }
    return { ...base, exists: false, state: 'error', reason: String(error?.message ?? error) }
  }
  if (info.isSymbolicLink()) {
    return { ...base, exists: true, state: 'blocked', reason: '缓存目录是符号链接或重解析点，拒绝清理' }
  }
  if (!info.isDirectory()) {
    return { ...base, exists: true, state: 'blocked', reason: '缓存路径不是目录，拒绝清理' }
  }
  let measured
  try {
    measured = await measureTree(resolved, { maxEntries: options.maxEntries })
  } catch (error) {
    return { ...base, exists: true, state: 'error', reason: String(error?.message ?? error) }
  }
  return {
    ...base,
    exists: true,
    state: 'ready',
    bytes: measured.bytes,
    files: measured.files,
    lastTouched: measured.newest || info.mtimeMs,
    truncated: measured.truncated,
    defaultSelected: entry.risk === 'safe',
  }
}

/**
 * Scan every known developer cache. Missing tools are reported as `missing`
 * rather than skipped, so the panel can show what is installed on this box.
 *
 * @param {{maxEntries?: number, force?: boolean, ttlMs?: number}} [options]
 * @returns {Promise<object>}
 */
export async function scanDevCaches(options = {}) {
  await loadOverrides()
  const ttl = Number.isFinite(options.ttlMs) ? Number(options.ttlMs) : 600_000
  if (options.force !== true && lastScan && Date.now() - lastScan.at < ttl) {
    return { ...lastScan.report, cached: true, checkedAt: lastScan.at }
  }

  // Measuring half a million files serially takes the better part of a minute;
  // a handful of workers keeps the panel responsive without thrashing the disk.
  const items = new Array(CACHES.length)
  let cursor = 0
  const workers = Array.from({ length: Math.min(5, CACHES.length) }, async () => {
    while (cursor < CACHES.length) {
      const index = cursor++
      items[index] = await scanOne(CACHES[index], options)
    }
  })
  await Promise.all(workers)

  const present = items.filter((item) => item.state === 'ready')
  const sum = (list) => list.reduce((total, item) => total + Number(item.bytes || 0), 0)
  const report = {
    ok: true,
    platform: process.platform,
    isWindows: IS_WINDOWS,
    checkedAt: Date.now(),
    items,
    totals: {
      count: present.length,
      bytes: sum(present),
      files: present.reduce((total, item) => total + Number(item.files || 0), 0),
      safeBytes: sum(present.filter((item) => item.risk === 'safe')),
      costlyBytes: sum(present.filter((item) => item.risk === 'costly')),
      missing: items.filter((item) => item.state === 'missing').length,
      blocked: items.filter((item) => item.state === 'blocked').length,
    },
  }
  lastScan = { at: report.checkedAt, report }
  return report
}

/** Forget the cached scan; the next scan measures again. */
export function invalidateDevScan() {
  lastScan = null
}

/** Run one prune command through cmd.exe; never throws. */
function runCommand(argv, timeoutMs = 300_000) {
  return new Promise((resolve) => {
    const started = Date.now()
    let output = ''
    let settled = false
    const finish = (result) => {
      if (settled) return
      settled = true
      resolve({ ...result, output: output.slice(0, 20_000), tookMs: Date.now() - started })
    }
    let child
    try {
      child = spawn('cmd.exe', ['/d', '/s', '/c', argv.join(' ')], {
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      })
    } catch (error) {
      finish({ ok: false, error: String(error?.message ?? error) })
      return
    }
    const timer = setTimeout(() => {
      try {
        child.kill()
      } catch {}
      finish({ ok: false, error: `命令超时（${Math.round(timeoutMs / 1000)}s）` })
    }, timeoutMs)
    child.stdout?.on('data', (chunk) => {
      if (output.length < 40_000) output += chunk.toString()
    })
    child.stderr?.on('data', (chunk) => {
      if (output.length < 40_000) output += chunk.toString()
    })
    child.on('error', (error) => {
      clearTimeout(timer)
      finish({ ok: false, error: String(error?.message ?? error) })
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      finish({ ok: code === 0, exitCode: code, error: code === 0 ? null : `退出码 ${code}` })
    })
  })
}

/** Delete everything inside a directory but keep the directory itself. */
async function clearChildren(root) {
  const failed = []
  let bytes = 0
  let files = 0
  let dirents
  try {
    dirents = await readdir(root, { withFileTypes: true })
  } catch (error) {
    return { bytes, files, failed: [{ path: root, error: String(error?.message ?? error) }] }
  }
  for (const dirent of dirents) {
    const full = path.join(root, dirent.name)
    let info
    try {
      info = await lstat(full)
    } catch (error) {
      failed.push({ path: full, error: String(error?.message ?? error) })
      continue
    }
    if (info.isSymbolicLink()) {
      try {
        await unlink(full)
        files++
      } catch (error) {
        failed.push({ path: full, error: String(error?.message ?? error) })
      }
      continue
    }
    if (info.isDirectory()) {
      const result = await deleteTree(full)
      bytes += result.bytes
      files += result.files
      failed.push(...result.failed)
    } else {
      try {
        await unlink(full)
        bytes += info.size
        files++
      } catch (error) {
        failed.push({ path: full, error: String(error?.message ?? error) })
      }
    }
  }
  return { bytes, files, failed }
}

/**
 * Clean the selected caches. Only ids from CACHES are accepted; unknown ids
 * are rejected, not silently ignored.
 *
 * @param {{ids?: string[], dryRun?: boolean}} input
 * @returns {Promise<object>}
 */
export async function cleanDevCaches(input = {}) {
  await loadOverrides()
  const ids = Array.isArray(input.ids) ? input.ids : []
  const dryRun = input.dryRun !== false
  const results = []
  const rejected = []
  let freedBytes = 0

  for (const id of ids) {
    const entry = BY_ID.get(String(id))
    if (!entry) {
      rejected.push({ id, error: '未知的缓存标识' })
      continue
    }
    const resolved = await resolveEntry(entry)
    const base = { id: entry.id, tool: entry.tool, label: entry.label, path: resolved, mode: entry.mode, risk: entry.risk }
    const blocked = resolved ? guardPath(resolved, { minDepth: entry.mode === 'command' ? 2 : 3 }) : '无法解析缓存路径'
    if (blocked) {
      results.push({ ...base, ok: false, error: blocked, freedBytes: 0 })
      continue
    }
    let info
    try {
      info = await lstat(resolved)
    } catch (error) {
      results.push({ ...base, ok: false, error: `缓存目录不存在：${String(error?.message ?? error)}`, freedBytes: 0 })
      continue
    }
    if (info.isSymbolicLink() || !info.isDirectory()) {
      results.push({ ...base, ok: false, error: '缓存目录类型异常，拒绝清理', freedBytes: 0 })
      continue
    }

    const before = await measureTree(resolved, { maxEntries: 2_000_000 }).catch(() => ({ bytes: 0 }))
    if (dryRun) {
      results.push({ ...base, ok: true, dryRun: true, beforeBytes: before.bytes, wouldFreeBytes: before.bytes })
      freedBytes += before.bytes
      continue
    }

    if (entry.mode === 'command') {
      const argv = Array.isArray(entry.command) ? entry.command : []
      const run = await runCommand(argv)
      const after = await measureTree(resolved, { maxEntries: 2_000_000 }).catch(() => ({ bytes: 0 }))
      const freed = Math.max(0, Number(before.bytes || 0) - Number(after.bytes || 0))
      freedBytes += freed
      results.push({
        ...base,
        ok: Boolean(run.ok),
        command: argv.join(' '),
        output: run.output || '',
        exitCode: run.exitCode ?? null,
        beforeBytes: before.bytes,
        afterBytes: after.bytes,
        freedBytes: freed,
        error: run.ok ? null : run.error || run.output || '命令执行失败',
      })
      continue
    }

    const cleared = await clearChildren(resolved)
    const after = await measureTree(resolved, { maxEntries: 2_000_000 }).catch(() => ({ bytes: 0 }))
    freedBytes += cleared.bytes
    results.push({
      ...base,
      ok: cleared.failed.length === 0,
      beforeBytes: before.bytes,
      afterBytes: after.bytes,
      freedBytes: cleared.bytes,
      files: cleared.files,
      failed: cleared.failed.slice(0, 50),
      error: cleared.failed.length === 0 ? null : `${cleared.failed.length} 个条目未能删除`,
    })
  }

  lastScan = null
  return {
    ok: rejected.length === 0 && results.every((item) => item.ok),
    dryRun,
    freedBytes,
    results,
    rejected,
  }
}

/** Human-readable list for the agent tools. */
export function describeDevScan(report) {
  const lines = []
  const totals = report.totals
  const ready = report.items.filter((item) => item.state === 'ready')
  lines.push(`开发缓存：${ready.length} 处，共 ${(totals.bytes / 1024 / 1024 / 1024).toFixed(2)} GB`)
  lines.push(`安全可清理 ${(totals.safeBytes / 1024 / 1024 / 1024).toFixed(2)} GB，需重新下载 ${(totals.costlyBytes / 1024 / 1024 / 1024).toFixed(2)} GB（默认不勾选）`)
  for (const item of ready) {
    const label = item.label?.zh ?? item.id
    const size = (item.bytes / 1024 / 1024).toFixed(1)
    lines.push(
      `- ${label}（${item.tool}）：${size} MB，${item.files} 个文件，${item.mode === 'command' ? `仅执行 ${item.command}` : '可清空'}${item.risk === 'costly' ? '，重建代价大' : ''}`,
    )
  }
  if (totals.missing > 0) {
    lines.push(
      `本机未安装或未使用：${report.items
        .filter((item) => item.state === 'missing')
        .map((item) => item.label?.zh ?? item.id)
        .join('、')}`,
    )
  }
  return lines.join('\n')
}
