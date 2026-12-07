# dsh-sweeper

「DSH 清道夫」— a DSH workbench plugin that repairs three leftovers of DSH and developer-toolchain runs:

1. **Windows workspace ACL** — the residual `(D;CI;0x40;;;WD)` deny ACE (deny Everyone `FILE_DELETE_CHILD`, inherited into subdirectories) written by older `sandbox-windows-acl` builds. It blocks wrangler, esbuild, git and IDE saves, persists across sessions, and makes rewriting an existing output file fail with `Access is denied`.
2. **System temp trees** — the sandbox, spill, change-recorder, subprocess and skill temp directories DSH leaves in `%TEMP%` and does not reclaim reliably.
3. **Developer caches** — the multi-gigabyte stores kept by uv, pnpm, npm, Yarn, bun, pip, Go, Cargo, Gradle, Maven, NuGet, conda, Playwright, node-gyp and Electron.
4. **Session recycle bin** — a delete action in the sidebar session menu that moves a session into a plugin-managed bin instead of deleting it, with restore and permanent delete.

## Install

Install it as a bundle with the plugin manager (or from the plugin market once published):

```
plugin_manager action=install_bundle target=<path-to-this-directory>
```

The bundle patches one host plugin into the profile and exposes a `web` client panel. After installation the workbench appears in the sidebar as **DSH 清道夫 / DSH Sweeper**; no restart is needed when the bundler hot-loads the client. Host-side edits reload with `plugin_manager action=set_plugin target=include:dsh-sweeper enabled=false`, then `enabled=true`.

## Modules

### Workspace permissions

Check any directory for the Everyone deny ACE, a Low integrity label, inherited sources and capability-SID grants; then clear the deny ACE with `icacls <dir> /remove:d *S-1-1-0` (optionally on ancestors, recursively, and restoring Medium integrity). A JSON backup of the previous DACL is written to `~/.dsh/dsh-sweeper/backups/` before each repair.

The same is available as the agent tools `sweeper_acl_check` and `sweeper_acl_repair`.

### Temp cleanup

Scan the system temp root, classify DSH leftovers, compute reclaimable space per category, then delete selected entries that are older than a protection window (default 24 h). The table opens with the DSH-only and cleanable-only filters on; "Select DSH leftovers" never picks another program's temp files. Symlinks and reparse points are never followed; locked files are skipped and reported.

The same is available as the agent tools `sweeper_temp_scan` and `sweeper_temp_clean` (dry run by default).

### Developer caches

Scan a built-in list of known cache locations, show each one's footprint and cleaning mode, and clear the selected ones. Two modes: `delete` clears a cache directory's contents while keeping the directory; `command` runs the tool's own prune. The pnpm store is only ever pruned (`pnpm store prune`) because installed projects hardlink from it, and its location comes from `pnpm store path` so a `store-dir` in `.npmrc` is honoured.

Entries are split into **safe** (pure download/build cache, selected by default) and **costly** (Go module cache, Maven, NuGet, conda, Playwright browsers — never selected by default and flagged in the confirmation dialog). Guards refuse drive roots, the home/temp/LocalAppData/AppData/working directory themselves, shallow paths, source and dependency directory names (`node_modules`, `.git`, `src`, `dist`, `.venv`, `site-packages`, …) and symlinked cache roots.

The same is available as the agent tools `sweeper_dev_scan` and `sweeper_dev_clean` (dry run by default, ids from the built-in list only).

#### Changing a cache directory

Each cache row offers **Change** when the tool honours a relocation, and shows **Fixed** with the reason when it does not. Saving writes the tool's own setting: a user-level environment variable (`UV_CACHE_DIR`, `BUN_INSTALL_CACHE_DIR`, `DENO_DIR`, `NUGET_PACKAGES`, `CONDA_PKGS_DIRS`, `PLAYWRIGHT_BROWSERS_PATH`, `CARGO_HOME`, `GRADLE_USER_HOME`) or the tool's config command (`npm config set cache --location=user`, `pnpm config set store-dir --global`, `pip config set global.cache-dir`, `go env -w GOCACHE`). Cargo and Gradle variables name a tool home, so the cache lands in `registry\cache` / `caches` beneath the chosen directory.

Changes affect only processes started afterwards; existing caches are not moved, and a changed row keeps showing its previous directory. Entries track their previous value in `~/.dsh/dsh-sweeper/devcache-paths.json`, so **Restore default** writes it back — or deletes the variable/keys when there was none. Maven (settings.xml only), the Yarn 1 legacy directory, npm's roaming directory, node-gyp and Electron are disabled with a reason.

Cache locations are read from the tools themselves rather than from built-in defaults: `go env GOCACHE`, `go env GOMODCACHE`, `npm config get cache`, `pnpm store path`, `pip config get global.cache-dir`. After saving, the plugin asks the tool again and reports the tool's real path if something (a same-named environment variable, another config layer) still overrides the change.

## Layout

| Path | Purpose |
| --- | --- |
| `index.js` | Host plugin: authenticated HTTP routes under `/dsh-sweeper` plus the eight tools |
| `client.js` | Web workbench: keyed `main` panel, sidebar entry, four modules, session menu item and confirm dialog |
| `lib/acl.js` | ACL inspection, repair orchestration, DACL backup |
| `lib/temp.js` | Temp scanning, classification, safe deletion, shared tree helpers |
| `lib/devcache.js` | Developer cache catalogue, path guards, scan and clean |
| `lib/sessions.js` | Session log reader, trash move/restore/purge |
| `lib/powershell.js` | PowerShell bridge (JSON over a temp file, no shell quoting) |
| `lib/ps/*.ps1` | ACL inspection and repair scripts |
| `locale/` | Plugin metadata (title, description, detail page) |
| `detail/` | This documentation as rendered by DSH |
| `.github/workflows/release.yml` | Tag-triggered packaging and GitHub Release publishing |

## Releasing

Pushing a `v*` tag builds the archive and publishes a GitHub Release:

```bash
git tag v0.4.1
git push origin v0.4.1
```

`.github/workflows/release.yml` then:

1. fails the run when the tag and `package.json` `version` disagree (so `v0.4.1` needs `"version": "0.4.1"`);
2. copies every plugin file into a single `dsh-sweeper/` folder, excluding `.git`, `.github`, `.vscode`, `node_modules`, `build`, archives and OS junk;
3. writes `dsh-sweeper-<version>.zip` plus a `.sha256` checksum, uploads both as a workflow artifact, and attaches them to the release with generated notes.

Tags containing a hyphen (for example `v0.5.0-beta.1`) are published as prereleases.


## Notes

- Detection uses Windows ACE objects, not `icacls` text or SDDL strings.
- Capability SIDs (`S-1-4-*`) are never removed: they are the modern, correct sandbox confinement mechanism.
- Nothing is deleted without explicit confirmation; the temp cleaner re-checks each entry's age immediately before removing it.
- Session deletion moves the whole session directory inside `~/.dsh/dsh-sweeper/trash/sessions` and hides the row through DSH's supported archive flag; restore reverts both. There is no host API for removing a session, so the on-disk move is the only mechanism.
- Never round-trip these sources through Windows PowerShell `Get-Content`/`Set-Content`: PowerShell 5.1 decodes UTF-8 as GBK and corrupts every Chinese string. Use an editor or a UTF-8-aware tool.
