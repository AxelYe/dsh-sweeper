# DSH Sweeper

DSH Sweeper is a workbench for the parts of DSH's footprint that stay behind: the Windows permission ACEs left on workspaces, and the temp trees left in the system temp directory.

Both are ordinary consequences of how DSH ran, but neither is reclaimed automatically, and both outlive the session that created them. Sweeper finds them, shows you what it found, and removes them only after you confirm.

The left rail holds the modules of the workbench. Two ship today; later cleanup capabilities join the same panel.

## Module 1: workspace permissions

### The problem

On Windows, DSH's `sandbox-windows-acl` backend needs a DACL rule that stops sandboxed children from deleting files that already exist in the workspace. Builds up to 0.2.2-rc.3 put that rule on **Everyone**:

```
(D;CI;0x40;;;WD)
```

It denies Everyone (`WD` = `S-1-1-0`) `FILE_DELETE_CHILD` (`0x40`), and `CI` makes it inherit into every subdirectory. Creating a new file still works; replacing or deleting an existing one fails with `Access is denied`. That is why the symptom usually looks like "`pnpm deploy` cannot write `dist/index.js`, but it can create new files in `dist`".

Everyone covers far more than sandboxed children: it covers every process on the machine that does not carry a sandbox token — wrangler, esbuild, git, IDE saves. And the ACE is permanent: the old revoke path only cleared capability-SID ACEs, so once an Everyone ACE was written it stayed. Any directory that was authorized by the sandbox once keeps reproducing the problem.

### Checking

Enter or pick a directory, then press Check. Sweeper reads the directory's DACL and evaluates each ACE:

- it is a deny ACE;
- the trustee is Everyone (`S-1-1-0`);
- the mask contains `FILE_DELETE_CHILD` (`0x40`);
- inheritance contains `CI`.

Detection uses the Windows ACE objects rather than localized `icacls` text or SDDL strings. On a Chinese system `icacls` speaks Chinese, and in SDDL the right appears as the abbreviation `DT`, not `0x40` — neither is a reliable basis for matching.

Results are grouped:

| Result | Meaning |
| --- | --- |
| Deny-delete-child ACE on this directory | The rule is held explicitly here and can be cleared directly |
| Inherited from an ancestor | The current directory has no explicit rule; the sources are listed |
| Low mandatory integrity label | The sandbox also left `(OI)(CI)(NW)` here |
| Capability SID grants | `S-1-4-*` grants, the correct modern mechanism; leave them |
| Other deny ACEs | Out of scope; shown, never modified |

The panel also shows the owner, the SDDL of the DACL, and an expandable ACE table (trustee, mask, inheritance flags, explicit/inherited).

### Repairing

Clear restriction opens a confirmation dialog listing the directories that will be touched. On confirm, Sweeper runs:

```
icacls <dir> /remove:d *S-1-1-0
```

It uses the SID literal rather than the display name `Everyone`, removes only deny entries, never touches allow entries, and never uses `/reset` (which rewrites the whole DACL and drops inheritance and custom rights).

Three options mirror the situations the check can report:

- **Also clear explicit deny ACEs on ancestor directories** — needed when the problem is inherited.
- **Recurse into children (/T)** — for subtrees that already materialized the inherited copy. A `/T` run that hits `Access is denied` usually means the current user is neither an administrator nor the owner; clearing just the workspace root is enough because inheritance then re-propagates.
- **Restore a Low integrity label to Medium** — runs `icacls <dir> /setintegritylevel (OI)(CI)M`.

Before changing anything, Sweeper writes the DACL, ACE list and integrity label to `~/.dsh/dsh-sweeper/backups/acl-<timestamp>-<random>.json`. It re-reads the ACL afterwards and reports "problems N → M" plus a per-target status.

### Limits

- Only the Everyone `FILE_DELETE_CHILD` deny is removed. Capability SIDs (`S-1-4-*`) are always preserved — `icacls` cannot delete them anyway.
- Other accounts' or custom deny ACEs are listed, not modified.
- Inheritance settings are not changed and the DACL is never rewritten wholesale.
- If the process is not elevated and the directory is owned by another account, the repair may fail; the panel says so.

### Will it come back

The Everyone ACE belongs to an older sandbox implementation. Newer builds restrict only child processes that carry the capability SID, so ordinary tools are no longer blocked. If the same ACE reappears after clearing, the running DSH still restricts writes through the world SID: upgrade DSH, rebuild and restart the host. That is the real fix for recurrence.

## Module 2: temp cleanup

### The problem

DSH creates many temporary trees while it runs. Sessions that exit cleanly do not always reclaim them; crashes and interrupted sessions always leave them. The usual families:

| Prefix | Source |
| --- | --- |
| `dsh-<6 chars>` | Per-execution sandbox temp directory |
| `dsh-spill-<6 chars>` | Tool-output spill, one subdirectory per session |
| `dsh-workspace-changes-<6 chars>` | Change-recorder scratch tree |
| `dsh-subprocess-<6 chars>` | Subprocess output logs |
| `dsh-acl-skill-<6 chars>` | Temp directory for the sandbox ACL helper scripts |
| `dsh-acl-locks` | ACL operation lock directory (zero-byte lock files) |
| `dsh-web-app-*`, `dsh-hmr-clock-*`, … | Build and HMR leftovers |

They accumulate on the system drive; tens of megabytes and thousands of files per entry are normal.

### Scanning

Scan lists the direct children of the system temp directory, classifies each one, and walks it to total its size and file count. The walk never follows symlinks or reparse points, so it cannot measure — or escape into — something outside the temp root or loop back to a parent.

The summary gives four numbers: total temp usage, DSH leftovers, reclaimable bytes, reclaimable entries. Below that are per-category rows and an item table (name, category, size, files, last touched, state).

Each entry is in one of four states:

- **Cleanable** — older than the protection window
- **Protected** — touched recently; not deleted by default
- **Link, skipped** — a symlink or reparse point, never followed
- **Too large to measure** — a directory above the measuring cap; shown but not sized

The protection window can be 1 hour, 24 hours, 7 days or 30 days (default 24 hours). It gates deletion, not scanning.

The table enables two filters by default — DSH only and Cleanable only — so the panel first shows the DSH leftovers you can actually remove; clear them to see every temp entry. Rows are ordered DSH categories first, then by size.

### Cleaning

Select entries and press Clean selected. The confirmation lists the entries and their combined size; on confirm they are deleted one by one. The result banner appears under the summary cards.

Select DSH leftovers picks only directories DSH itself created; it never selects another program's temp files.

Rules:

- Only entries older than the protection window are deleted; age is re-checked immediately before deletion.
- Symlinks and reparse points are never followed; a link is removed as a file.
- Files are removed before directories, directories deepest-first.
- Locked or permission-denied files are counted and skipped; one failure does not abort the run.
- Non-DSH entries are not selected by default; selecting one is your confirmation that it may be deleted.

The result reports bytes freed, entries handled, skipped and failed.

### Limits

- Only the direct children of the system temp directory are scanned; nothing else on the system is touched.
- Temp directories in use by a running session are normally protected by the age window, or survive because their files are locked.
- Caches outside `%TEMP%` (some tools keep their own) are out of scope.

## Module 3: developer cache cleanup

### The problem

Package managers and build tools leave gigabytes behind in the user profile: uv wheels and build cache, the pnpm/npm/Yarn/bun stores, pip wheel cache, Go build and module caches, Cargo `.crate` archives, Gradle/Maven/NuGet/conda repositories, Playwright browser binaries. Nothing reclaims them when a project ends, and few people sweep them by hand.

### Scanning

The scope is a built-in list of known cache locations. There is no "delete this arbitrary path" entry point:

| Group | Typical size | How it is cleaned |
| --- | --- | --- |
| uv / pip / npm / Yarn / bun / Cargo / node-gyp / Electron / Deno | hundreds of MB to several GB | cache directory contents cleared |
| pnpm content-addressable store | several GB | `pnpm store prune` only |
| Go build cache (GOCACHE), Gradle caches | hundreds of MB | cache directory contents cleared |
| Go module cache, Maven repository, NuGet, conda, Playwright browsers | several GB | cleared, but must be downloaded again |

Each entry shows its size, file count, last-modified time and cleaning mode. Entries marked "safe to clear" are pure download or build caches and are regenerated on demand. Entries marked "re-download required" are not selected by default and only reach the confirmation dialog when you select them explicitly.

A scan is memoised for ten minutes, so switching modules does not re-measure hundreds of thousands of files; **Rescan** forces a fresh measurement.

### Cleaning

- Clear-type caches lose their contents but keep the directory itself, so the tool does not rebuild an entire cache tree from scratch.
- The pnpm store is never deleted: projects hardlink into it, and removing it would leave their `node_modules` broken. The panel only runs `pnpm store prune`, which drops packages no project references.
- The effective pnpm store comes from `pnpm store path`, so a `store-dir` in `.npmrc` (for example a store on `H:`) is honoured instead of a default path that is not in use.
- Costly entries are flagged "expensive to rebuild" in the confirmation dialog.

### Safety boundaries

- Drive roots, the home directory, the temp root, LocalAppData, AppData and the working directory itself are refused.
- Shallow paths are refused, as are directories named `node_modules`, `.git`, `src`, `lib`, `target`, `dist`, `build`, `.venv`, `site-packages` and similar.
- Cache paths inside the current working directory are refused.
- Cache roots that are symlinks or junctions are refused, so a redirected folder cannot move the sweep somewhere else.
- Only the direct children of a cache root are touched, and links are unlinked rather than followed.

### The cost of re-downloading

Clearing the Go module cache, Maven local repository, NuGet global packages, conda package cache or Playwright browsers forces a full download on the next build or test, and those tools fail outright without network access. Such entries are never selected by default and are excluded from **Select safe entries**.

### Changing a cache directory

Every cache row shows either **Change** (when the tool supports it) or **Fixed** with the reason.

- Saving a new directory uses the tool's own mechanism: environment-variable tools (uv, bun, deno, NuGet, conda, Playwright, Cargo, Gradle) get a user-level environment variable, while npm, pnpm, pip and Go are called through their own config commands (`npm config set cache`, `pnpm config set store-dir`, `pip config set global.cache-dir`, `go env -w`), which write the file that tool already reads.
- Cargo and Gradle variables name a tool home, so the dialog says the cache itself lands in `registry\cache` or `caches` under the chosen directory; the panel still measures and cleans the real cache directory.
- A change only affects tool processes started afterwards, and existing cache files are not moved. Clear the old directory first if you want the space back right away; a changed row shows its previous directory so it is easy to find and clean.
- Paths in the list are not hard-coded defaults: Go (`go env GOCACHE` / `go env GOMODCACHE`), npm (`npm config get cache`), pnpm (`pnpm store path`) and pip (`pip config get global.cache-dir`) are asked directly, so locations configured through `go env -w`, `.npmrc`, `pip.ini` or a version manager are reported correctly.
- After saving, the plugin asks the tool once more. If the tool still reports another location (a same-named environment variable can outrank the config file), the panel shows the tool's real path instead of pretending the change worked.
- A changed entry is tagged **Changed** and offers **Restore default**, which writes back the previous value — or removes the variable/config key when there was none.
- Tools that cannot relocate their cache disable the setting and explain why: npm's legacy directory (npm has one cache setting), the Yarn 1 directory (Yarn 2+ caches per project), node-gyp (set through npm's devdir), Electron (cache root chosen by its installer) and Maven (only reads settings.xml).
- The chosen directory is created for you; drive roots, system directories and relative paths are rejected.

## Module 4: session recycle bin

### Deleting a session

Every session's "…" menu now has "Delete session", placed before the built-in Archive action.

- It asks for confirmation first; on confirm the session disappears from the sidebar and moves into the plugin's own recycle bin — it is not deleted from disk yet.
- The sidebar row disappears through DSH's supported archive semantics: the session directory is moved into the bin and the session is marked archived; restoring reverses that mark. This leaves the workspace structure in `workspace.json` intact.
- A session that is currently open or running cannot be moved (Windows reports the directory as in use); the dialog tells you to switch to another session first.
- Deletions are recorded in `~/.dsh/dsh-sweeper/logs/sessions.log`.

### The bin

The fourth workbench module is the recycle bin; the rail badge shows how many sessions it holds.

- Each row shows the title, owning workspace, deletion time, last activity and size.
- "Expand" reveals the session id, event and turn counts, creation time, workspace path and the opening message, read from the session log itself — DSH does not need to be running.
- "Restore" moves the directory back into its workspace folder and clears the archived mark, so the sidebar row returns immediately.
- "Delete permanently" and "Empty bin" are the only paths that remove files, both behind a confirmation, and they only touch paths inside the bin.

### Limits

- The whole `~/.dsh/sessions/<workspace key>/<session id>/` directory is moved, so the operation is a same-volume rename and copies nothing.
- Directories that do not start with `session-` (for example mnemon review data) are not treated as deletable sessions.
- The bin does not expire automatically; permanent deletion is irreversible.

## Agent tools

All four modules also register as conversation tools, for use without the GUI:

- `sweeper_acl_check` — read-only inspection, returns a verdict and a structured summary.
- `sweeper_acl_repair` — clears the deny ACE; options match the panel.
- `sweeper_temp_scan` — read-only scan with per-category totals and reclaimable space.
- `sweeper_temp_clean` — deletes by name; dry run by default, `dryRun: false` to delete.
- `sweeper_dev_scan` — lists developer caches with their footprint, cleaning mode and whether the directory can be changed.
- `sweeper_dev_clean` — cleans by cache id, dry run by default; only ids from the built-in list are accepted.
- `sweeper_session_delete` — moves one session into the recycle bin (and archives it), returning the summary.
- `sweeper_session_trash` — `list` the bin, `restore` a session, `purge` one permanently, or `purge-all`.

## Data and logs

State lives under the DSH config home:

- `~/.dsh/dsh-sweeper/backups/` — JSON backups written before each ACL repair.
- `~/.dsh/dsh-sweeper/trash/sessions/` — the session recycle bin: one directory per session holding the original session folder and `meta.json`.
- `~/.dsh/dsh-sweeper/logs/acl.log`, `temp.log`, `dev.log`, `sessions.log` — JSONL records of repairs, temp cleanups, cache cleanups, cache-directory changes and session delete/restore/purge.
- `~/.dsh/dsh-sweeper/devcache-paths.json` — changed cache directories and their previous values; the environment variable or tool config remains authoritative.

These are never pruned automatically, so the previous permission state of a repaired directory remains available.
