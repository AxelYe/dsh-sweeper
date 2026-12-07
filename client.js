/**
 * dsh-sweeper — client workbench.
 *
 * One keyed `main` panel plus a sidebar entry, in the same shape as the other
 * DSH workbench plugins. All privileged work goes through the host routes under
 * ROUTE; this file only renders state and asks for confirmation before anything
 * destructive happens.
 */

window.__ModuleLoader__.load({
  id: 'dsh-sweeper',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useCallback, useContext, useEffect, useMemo, useRef, useState } = React

    const PANEL_ID = 'dsh-sweeper'
    const ROUTE = '/dsh-sweeper'
    const PAGE_KEY = 'dsh.sweeper.page'
    const PATH_KEY = 'dsh.sweeper.acl.path'

    /* ------------------------------------------------------------------ text */

    const TEXT = {
      zh: {
        panel: 'DSH 清道夫',
        subtitle: 'DSH 运行环境体检与清理工作台',
        railMore: '更多清理模块会陆续加入这里',
        envWindows: 'Windows',
        envTemp: '临时目录',
        envHome: '配置目录',

        modAcl: '权限清道夫',
        modAclHint: 'Windows 工作区 Everyone 拒绝项',
        modTemp: '临时文件清理',
        modTempHint: '扫描并释放 DSH 遗留临时空间',
        modDev: '开发缓存清理',
        modDevHint: 'uv / pnpm / npm / Go / Cargo 等',

        aclHead: '工作区权限',
        aclHint:
          '沙箱曾在工作区根目录写入一条拒绝 Everyone 删除子项的 ACE：(D;CI;0x40;;;WD)。它挡住的不只是沙箱子进程，而是 wrangler、esbuild、git、IDE 保存这些普通进程，而且会话结束也不会撤销。',
        aclPath: '目标目录',
        aclPathPlaceholder: '例如 H:\\cloudflare\\worker\\my-worker',
        aclBrowse: '浏览…',
        aclCheck: '检查',
        aclChecking: '检查中…',
        aclRepair: '清除权限限制',
        aclUnchecked: '选择一个目录后点击“检查”',
        aclMissing: '目录不存在或无法访问',
        aclHealthy: '未发现该问题',
        aclHealthyHint: '这里没有 Everyone 的 FILE_DELETE_CHILD 拒绝项，也没有 Low 完整性标签。',
        aclProblems: '{n} 处问题',
        aclExplicit: '本目录存在拒绝删除子项 ACE',
        aclExplicitBody:
          'Everyone（S-1-1-0）被拒绝 FILE_DELETE_CHILD（0x40），并继承到子目录。替换或删除已有输出文件时就会报 Access is denied——新建文件却不受影响，这是最典型的症状。',
        aclInherited: '拒绝项从上级目录继承而来',
        aclInheritedBody: '当前目录本身没有显式拒绝项；只清当前目录不会生效，需要清掉下列来源目录上的那一条。',
        aclSource: '来源',
        aclLow: 'Low 强制完整性标签',
        aclLowBody:
          '沙箱同时把目录标成低完整性：(OI)(CI)(NW)。它不挡你，但同机任何 Low-IL 进程都能改这棵目录树。可选恢复为 Medium。',
        aclCapability: '能力 SID 授权项（正常）',
        aclCapabilityBody:
          '共 {n} 条 S-1-4-* 能力 SID 授权项。这是沙箱现在正确的限制方式：只对携带该 SID 的受限子进程生效，不会影响你的工具。不要清理，icacls 也无法删除它们。',
        aclOtherDeny: '其他拒绝项 {n} 条',
        aclOtherDenyBody: '不属于本次修复范围，工具不会修改它们。',
        aclOwner: '所有者',
        aclSddl: 'DACL (SDDL)',
        aclRules: 'ACE 明细',
        aclInheritedTag: '继承',
        aclExplicitTag: '显式',
        aclCopy: '复制',
        aclCopied: '已复制',
        aclDetails: '查看原始 ACL',
        aclRulesEmpty: '没有可显示的 ACE',
        aclFixTitle: '确认清除',
        aclFixIntro: '将对以下目录执行 icacls /remove:d *S-1-1-0（只删拒绝项，不动允许项，也不会 /reset）：',
        aclOptAncestors: '同时清理上级目录中的显式拒绝项',
        aclOptRecursive: '递归清除子目录（/T，用于子目录里被固化的副本）',
        aclOptIntegrity: '把 Low 完整性标签恢复为 Medium',
        aclFixBackup: '执行前会把当前 DACL 与 ACE 明细备份到 DSH 配置目录的 dsh-sweeper/backups。',
        aclFixCancel: '取消',
        aclFixRun: '确认清除',
        aclFixing: '正在清除…',
        aclFixDone: '已完成：问题数 {before} → {after}',
        aclBackup: '备份文件',
        aclIcacls: 'icacls 输出',
        aclRecheck: '重新检查',
        aclNext: '清除后立刻重试之前的部署命令。若这条拒绝项仍会回来，说明当前沙箱实现还在用 world SID 限制写权限，需要升级 DSH 后重启宿主。',
        aclError: '检查失败',
        aclRepairError: '清除失败',
        aclNotAdmin: '当前进程不是管理员；若目录所有者不是你，清理会失败。',
        aclNotOwner: '目录所有者与本进程用户不同，清理可能需要管理员权限。',

        tempHead: '系统临时目录',
        tempHint: 'DSH 运行会留下沙箱目录、工具输出溢出、变更记录等临时树。正常退出不一定回收，崩溃或被中断的会话则一定留下。',
        tempScan: '扫描',
        tempScanning: '扫描中…',
        tempRescan: '重新扫描',
        tempTotal: '临时目录总占用',
        tempDsh: 'DSH 遗留',
        tempReclaim: '可清理',
        tempEntries: '条目',
        tempAge: '保护期',
        tempAgeHint: '最近改动过的条目不会被清理',
        tempClean: '清理选中',
        tempSelected: '已选 {n} 项 · {size}',
        tempSelectReady: '全选 DSH 残留',
        tempClearSel: '清空选择',
        tempFilterReady: '只看可清理',
    tempFilterDsh: '只看 DSH',
        tempName: '名称',
        tempCategory: '类别',
        tempSize: '大小',
        tempFiles: '文件',
        tempTouched: '最后改动',
        tempState: '状态',
        tempReady: '可清理',
        tempYoung: '保护期内',
        tempLink: '链接，跳过',
        tempUnmeasured: '过大，未统计',
        tempEmpty: '没有可显示的临时项',
        tempNoReady: '没有可清理的条目',
        tempOtherNote: '非 DSH 条目默认不选；勾选表示你确认可以删除。',
        tempCleanTitle: '确认清理',
        tempCleanIntro: '将删除以下 {n} 个条目：',
        tempCleanRule: '只删除最后改动早于 {age} 的条目；软链接与重解析点一律不跟随；被占用的文件会跳过并报告。',
        tempCleanCancel: '取消',
        tempCleanRun: '确认清理',
        tempCleaning: '清理中…',
        tempDone: '释放 {size}，处理 {n} 项',
        tempFailed: '{n} 个文件未能删除',
        tempSkipped: '跳过 {n} 项',
        tempReveal: '打开目录',
        tempError: '扫描失败',
        tempTruncated: '条目过多，已截断统计',
        tempAge1: '1 小时',
        tempAge24: '24 小时',
        tempAge168: '7 天',
        tempAge720: '30 天',

        devHead: '开发环境缓存',
        devHint:
          '扫描常见开发工具与包管理器的缓存目录。只清理已知缓存位置：node_modules、虚拟环境、项目源码与构建产物不在范围内；pnpm 仓库只执行 prune，不删除现有项目依赖的硬链接；标注「需重新下载」的缓存默认不勾选。',
        devScan: '扫描缓存',
        devScanning: '扫描中…',
        devRescan: '重新扫描',
        devSafe: '安全可清理',
        devCostly: '需重新下载',
        devCount: '缓存位置',
        devFiles: '文件数',
        devRiskSafe: '可直接清理',
        devRiskCostly: '需重新下载',
        devSelectSafe: '全选安全项',
        devClearSel: '清空选择',
        devSelected: '已选 {n} 项 · {size}',
        devClean: '清理选中',
        devCleanTitle: '确认清理开发缓存',
        devCleanIntro: '将清理以下 {n} 个缓存位置：',
        devCleanRule:
          '只清空缓存目录内容，保留目录本身；不会删除 node_modules、虚拟环境、项目源码或构建产物。标注「需重新下载」的项在清理后需要重新联网下载，构建与测试会变慢。',
        devCleanCancel: '取消',
        devCleanRun: '确认清理',
        devCleaning: '清理中…',
        devDone: '释放 {size}，处理 {n} 个缓存位置',
        devCostlyWarning: '以下缓存重建代价较大，清理后需要重新下载：',
        devCommand: '仅执行 prune',
        devCommandNote: '不删除仓库，只清理无引用包',
        devMissing: '本机未发现',
        devBlocked: '已跳过',
        devEmpty: '没有需要显示的缓存',
        devNoReady: '本机没有发现可清理的开发缓存',
        devError: '扫描失败',
        devPath: '路径',
        devLast: '最近改动',
        devCostlyTag: '重建代价大',
        devPathChange: '改目录',
        devPathRestore: '恢复默认',
        devPathChanged: '已修改',
        devPathPrevious: '原目录（不会自动搬移）：',
        devPathTitle: '修改缓存目录',
        devPathIntro: '选择新的缓存目录。插件会写入该工具自己的配置，只影响之后启动的工具进程；已有缓存不会自动搬过去。',
        devPathEnvNote: '将写入用户环境变量 {name}',
        devPathHomeNote: '将写入 {name}；缓存实际位于所选目录下的 {sub}',
        devPathCurrent: '当前生效',
        devPathInput: '新目录',
        devPathBrowse: '浏览',
        devPathSave: '保存',
        devPathCancel: '取消',
        devPathRestoring: '正在恢复…',
        devPathSaving: '正在保存…',
        devPathDone: '已更新 {name} 的缓存目录',
        devPathRestored: '已恢复 {name} 的默认缓存目录',
        devPathUnsupported: '不可修改',
        devPathUnsupportedHint: '该工具不支持修改缓存目录',
        devPathNeedsAbs: '请填写绝对路径',

        modSessions: '会话回收站',
        modSessionsHint: '恢复或彻底删除已删除的会话',
        sessDeleteMenu: '删除会话',
        sessDeleteTitle: '删除会话',
        sessDeleteIntro: '会话不会被立即删除，而是移入「DSH 清道夫」的会话回收站，之后可以恢复或彻底删除。',
        sessDeleteTarget: '会话',
        sessDeleteWorkdir: 'DSH 使用会话时无法移动，请先切换到其他会话。',
        sessDeleteCancel: '取消',
        sessDeleteRun: '移入回收站',
        sessDeleting: '正在移入回收站…',
        sessRestore: '恢复',
        sessRestoring: '恢复中…',
        sessPurge: '彻底删除',
        sessPurging: '删除中…',
        sessPurgeAll: '清空回收站',
        sessPurgeTitle: '彻底删除会话',
        sessPurgeIntro: '这项操作会从磁盘上永久删除会话数据，无法撤销。',
        sessPurgeAllTitle: '清空会话回收站',
        sessPurgeAllIntro: '回收站里的所有会话都会被永久删除，无法撤销。',
        sessTrashHead: '会话回收站',
        sessTrashHint: '删除的会话暂存在这里。可以恢复到原工作区，也可以彻底删除释放空间。',
        sessRefresh: '刷新',
        sessEmpty: '回收站是空的。在左栏会话菜单里选择「删除会话」即可把会话移到这里。',
        sessCount: '{count} 个会话',
        sessBinCount: '回收站会话数',
        sessRestored: '已恢复会话「{title}」',
        sessPurged: '已彻底删除会话，释放 {size}',
        sessPurgedAll: '已清空回收站，释放 {size}',
        sessDeleteDone: '已把会话移入回收站',
        sessWorkspace: '工作区',
        sessDeletedAt: '删除时间',
        sessLastActive: '最后活动',
        sessCreatedAt: '创建时间',
        sessSize: '大小',
        sessEvents: '事件',
        sessTurns: '轮次',
        sessPreview: '开头内容',
        sessDetail: '会话详情',
        sessDetailHint: '点击会话行展开查看事件数、轮次、开头内容与路径',
        sessMissing: '数据缺失',
        sessInUse: '会话正在使用中',
        sessFailed: '操作失败',
        sessRestoreDone: '已恢复会话',
        sessOpen: '展开',
        sessClose: '收起',
        sessTitleFallback: '(无标题会话)',

        pickerTitle: '选择目录',
        pickerUp: '上级',
        pickerPick: '选择此目录',
        pickerCancel: '取消',
        pickerEmpty: '这个目录里没有子目录',
        pickerLoading: '读取中…',
        pickerError: '无法读取目录',

        unitB: 'B',
        unitKB: 'KB',
        unitMB: 'MB',
        unitGB: 'GB',
      },
      en: {
        panel: 'DSH Sweeper',
        subtitle: 'Inspect and clean the DSH runtime environment',
        railMore: 'More cleaning modules will land here',
        envWindows: 'Windows',
        envTemp: 'Temp root',
        envHome: 'Config home',

        modAcl: 'ACL repair',
        modAclHint: 'Everyone deny ACEs on Windows workspaces',
        modTemp: 'Temp cleanup',
        modTempHint: 'Scan and reclaim DSH temp trees',
        modDev: 'Dev cache cleanup',
        modDevHint: 'uv / pnpm / npm / Go / Cargo …',

        aclHead: 'Workspace permissions',
        aclHint:
          'The sandbox used to stamp a permanent deny ACE on the workspace root: (D;CI;0x40;;;WD). It blocks wrangler, esbuild, git and IDE saves — not just sandboxed children — and it survives the session.',
        aclPath: 'Target directory',
        aclPathPlaceholder: 'e.g. H:\\cloudflare\\worker\\my-worker',
        aclBrowse: 'Browse…',
        aclCheck: 'Check',
        aclChecking: 'Checking…',
        aclRepair: 'Clear restriction',
        aclUnchecked: 'Pick a directory, then press Check',
        aclMissing: 'Directory does not exist or is not accessible',
        aclHealthy: 'No problem found',
        aclHealthyHint: 'No Everyone FILE_DELETE_CHILD deny ACE and no Low integrity label here.',
        aclProblems: '{n} problem(s)',
        aclExplicit: 'Deny-delete-child ACE on this directory',
        aclExplicitBody:
          'Everyone (S-1-1-0) is denied FILE_DELETE_CHILD (0x40), inherited by children. Replacing or deleting an existing output file fails with Access is denied while creating a new file still works — the classic symptom.',
        aclInherited: 'The deny is inherited from an ancestor',
        aclInheritedBody: 'This directory has no explicit offending ACE; clearing it here alone will not help. Clear the ACE on the sources below.',
        aclSource: 'Source',
        aclLow: 'Low mandatory integrity label',
        aclLowBody:
          'The sandbox also lowered the integrity level: (OI)(CI)(NW). It does not block you, but any Low-IL process on this machine can write this tree. Optionally restore Medium.',
        aclCapability: 'Capability SID grants (expected)',
        aclCapabilityBody:
          '{n} capability-SID grants (S-1-4-*). This is how the sandbox confines children today: only tokens carrying the SID are affected. Do not clean them, and icacls cannot remove them anyway.',
        aclOtherDeny: 'Other deny ACEs: {n}',
        aclOtherDenyBody: 'Out of scope for this repair; left untouched.',
        aclOwner: 'Owner',
        aclSddl: 'DACL (SDDL)',
        aclRules: 'ACE list',
        aclInheritedTag: 'inherited',
        aclExplicitTag: 'explicit',
        aclCopy: 'Copy',
        aclCopied: 'Copied',
        aclDetails: 'Show raw ACL',
        aclRulesEmpty: 'No ACEs to show',
        aclFixTitle: 'Confirm repair',
        aclFixIntro: 'icacls /remove:d *S-1-1-0 will run on:',
        aclOptAncestors: 'Also clear explicit deny ACEs on ancestor directories',
        aclOptRecursive: 'Recurse into children (/T, for materialized copies)',
        aclOptIntegrity: 'Restore a Low integrity label to Medium',
        aclFixBackup: 'The current DACL and ACE list are backed up under dsh-sweeper/backups in the DSH home first.',
        aclFixCancel: 'Cancel',
        aclFixRun: 'Clear',
        aclFixing: 'Clearing…',
        aclFixDone: 'Done: problems {before} → {after}',
        aclBackup: 'Backup file',
        aclIcacls: 'icacls output',
        aclRecheck: 'Check again',
        aclNext: 'Retry the deploy command now. If the ACE comes back, the sandbox implementation still restricts writes through the world SID — upgrade DSH and restart the host.',
        aclError: 'Check failed',
        aclRepairError: 'Repair failed',
        aclNotAdmin: 'This process is not elevated; clearing may fail when the directory is owned by another account.',
        aclNotOwner: 'The directory owner differs from this process user; clearing may need administrator rights.',

        tempHead: 'System temp directory',
        tempHint: 'DSH leaves sandbox dirs, tool-output spill and change records behind. A normal exit may reclaim some; a crash or interrupted session leaves all of it.',
        tempScan: 'Scan',
        tempScanning: 'Scanning…',
        tempRescan: 'Scan again',
        tempTotal: 'Temp total',
        tempDsh: 'DSH leftovers',
        tempReclaim: 'Reclaimable',
        tempEntries: 'Entries',
        tempAge: 'Protection window',
        tempAgeHint: 'Anything touched inside this window is never cleaned',
        tempClean: 'Clean selected',
        tempSelected: '{n} selected · {size}',
        tempSelectReady: 'Select DSH leftovers',
        tempClearSel: 'Clear selection',
        tempFilterReady: 'Cleanable only',
    tempFilterDsh: 'DSH only',
        tempName: 'Name',
        tempCategory: 'Category',
        tempSize: 'Size',
        tempFiles: 'Files',
        tempTouched: 'Last touched',
        tempState: 'State',
        tempReady: 'Cleanable',
        tempYoung: 'Protected',
        tempLink: 'Link, skipped',
        tempUnmeasured: 'Too large to measure',
        tempEmpty: 'No temp entries to show',
        tempNoReady: 'Nothing is cleanable',
        tempOtherNote: 'Non-DSH entries are not selected by default; selecting one means you accept deleting it.',
        tempCleanTitle: 'Confirm cleanup',
        tempCleanIntro: 'These {n} entries will be deleted:',
        tempCleanRule: 'Only entries last touched before {age} are deleted; symlinks and reparse points are never followed; locked files are skipped and reported.',
        tempCleanCancel: 'Cancel',
        tempCleanRun: 'Delete',
        tempCleaning: 'Cleaning…',
        tempDone: 'Freed {size}, handled {n} entries',
        tempFailed: '{n} files could not be deleted',
        tempSkipped: '{n} entries skipped',
        tempReveal: 'Open folder',
        tempError: 'Scan failed',
        tempTruncated: 'Too many entries; counts truncated',
        tempAge1: '1 hour',
        tempAge24: '24 hours',
        tempAge168: '7 days',
        tempAge720: '30 days',

        devHead: 'Developer caches',
        devHint:
          'Scans the caches of common developer tools and package managers. Only known cache locations are touched: node_modules, virtualenvs, project sources and build outputs are out of scope; the pnpm store is pruned, never deleted, because installed projects hardlink into it; "needs re-download" caches are not selected by default.',
        devScan: 'Scan caches',
        devScanning: 'Scanning…',
        devRescan: 'Scan again',
        devSafe: 'Safe to clean',
        devCostly: 'Needs re-download',
        devCount: 'Cache locations',
        devFiles: 'Files',
        devRiskSafe: 'Direct cleanup',
        devRiskCostly: 'Re-download',
        devSelectSafe: 'Select safe entries',
        devClearSel: 'Clear selection',
        devSelected: '{n} selected · {size}',
        devClean: 'Clean selected',
        devCleanTitle: 'Confirm cache cleanup',
        devCleanIntro: 'These {n} cache locations will be cleaned:',
        devCleanRule:
          'Only the contents of the listed cache directories are cleared; the directories stay. node_modules, virtualenvs, project sources and build outputs are never deleted. Entries marked "needs re-download" require a network fetch afterwards and will slow the next build or test run.',
        devCleanCancel: 'Cancel',
        devCleanRun: 'Clean',
        devCleaning: 'Cleaning…',
        devDone: 'Freed {size} across {n} cache locations',
        devCostlyWarning: 'These caches are expensive to rebuild and will need a fresh download:',
        devCommand: 'prune only',
        devCommandNote: 'Store kept; only unreferenced packages are dropped',
        devMissing: 'Not found on this machine',
        devBlocked: 'Skipped',
        devEmpty: 'No caches to show',
        devNoReady: 'No cleanable developer caches found',
        devError: 'Scan failed',
        devPath: 'Path',
        devLast: 'Last touched',
        devCostlyTag: 'Expensive rebuild',
        devPathChange: 'Change',
        devPathRestore: 'Restore default',
        devPathChanged: 'Changed',
        devPathPrevious: 'Previous directory (not moved):',
        devPathTitle: 'Change cache directory',
        devPathIntro: 'Pick a new cache directory. The plugin writes the tool’s own setting; only processes started later see it, and existing cache files are not moved.',
        devPathEnvNote: 'Writes the user environment variable {name}',
        devPathHomeNote: 'Writes {name}; the cache itself lives in {sub} under the chosen directory',
        devPathCurrent: 'In effect',
        devPathInput: 'New directory',
        devPathBrowse: 'Browse',
        devPathSave: 'Save',
        devPathCancel: 'Cancel',
        devPathRestoring: 'Restoring…',
        devPathSaving: 'Saving…',
        devPathDone: 'Cache directory updated for {name}',
        devPathRestored: 'Default cache directory restored for {name}',
        devPathUnsupported: 'Fixed',
        devPathUnsupportedHint: 'This tool cannot relocate its cache',
        devPathNeedsAbs: 'Enter an absolute path',

        modSessions: 'Session bin',
        modSessionsHint: 'Restore or permanently delete removed sessions',
        sessDeleteMenu: 'Delete session',
        sessDeleteTitle: 'Delete session',
        sessDeleteIntro: 'The session is not deleted immediately. It moves into the DSH Sweeper session bin, where it can be restored or permanently deleted.',
        sessDeleteTarget: 'Session',
        sessDeleteWorkdir: 'A session in use cannot be moved. Switch to another session first.',
        sessDeleteCancel: 'Cancel',
        sessDeleteRun: 'Move to bin',
        sessDeleting: 'Moving to bin…',
        sessRestore: 'Restore',
        sessRestoring: 'Restoring…',
        sessPurge: 'Delete forever',
        sessPurging: 'Deleting…',
        sessPurgeAll: 'Empty bin',
        sessPurgeTitle: 'Delete session permanently',
        sessPurgeIntro: 'This permanently removes the session data from disk and cannot be undone.',
        sessPurgeAllTitle: 'Empty session bin',
        sessPurgeAllIntro: 'Every session in the bin is permanently deleted. This cannot be undone.',
        sessTrashHead: 'Session bin',
        sessTrashHint: 'Deleted sessions wait here. Restore one to its workspace, or delete it for good to free space.',
        sessRefresh: 'Refresh',
        sessEmpty: 'The bin is empty. Choose "Delete session" in the sidebar session menu to move one here.',
        sessCount: '{count} sessions',
        sessBinCount: 'Sessions in bin',
        sessRestored: 'Restored "{title}"',
        sessPurged: 'Session deleted, {size} freed',
        sessPurgedAll: 'Bin emptied, {size} freed',
        sessDeleteDone: 'Session moved to the bin',
        sessWorkspace: 'Workspace',
        sessDeletedAt: 'Deleted',
        sessLastActive: 'Last active',
        sessCreatedAt: 'Created',
        sessSize: 'Size',
        sessEvents: 'Events',
        sessTurns: 'Turns',
        sessPreview: 'Opening text',
        sessDetail: 'Session details',
        sessDetailHint: 'Click a row to expand events, turns, opening text and paths',
        sessMissing: 'Data missing',
        sessInUse: 'Session is in use',
        sessFailed: 'Operation failed',
        sessRestoreDone: 'Session restored',
        sessOpen: 'Expand',
        sessClose: 'Collapse',
        sessTitleFallback: '(untitled session)',

        pickerTitle: 'Choose a directory',
        pickerUp: 'Up',
        pickerPick: 'Use this directory',
        pickerCancel: 'Cancel',
        pickerEmpty: 'No subdirectories here',
        pickerLoading: 'Reading…',
        pickerError: 'Cannot read directory',

        unitB: 'B',
        unitKB: 'KB',
        unitMB: 'MB',
        unitGB: 'GB',
      },
    }

    /* ------------------------------------------------------------------- css */

    const CSS = `
.swp-page{display:flex;flex-direction:column;height:100%;min-height:0;background:var(--dsw-alias-bg-document-preview,#141416);color:var(--dsw-alias-label-primary,#e9e7e2);font-size:13px;overflow:hidden}
.swp-page *{box-sizing:border-box}
.swp-head{display:flex;align-items:center;gap:12px;padding:12px 18px;border-bottom:1px solid var(--dsw-alias-border-l1,#24262c);background:var(--dsw-alias-bg-layer-1,#111214);flex:none}
.swp-mark{width:34px;height:34px;border-radius:10px;display:grid;place-items:center;background:linear-gradient(145deg,#1c3a5e,#2b2f6e);color:#7dd3fc;flex:none}
.swp-head-txt{display:flex;flex-direction:column;gap:2px;min-width:0}
.swp-title{font-size:14px;font-weight:650;letter-spacing:.01em;display:flex;align-items:center;gap:8px}
.swp-sub{font-size:11.5px;color:var(--dsw-alias-label-tertiary,#7f8694);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.swp-spacer{flex:1}
.swp-chips{display:flex;align-items:center;gap:6px;flex-wrap:wrap;justify-content:flex-end;max-width:52%}
.swp-chip{display:inline-flex;align-items:center;gap:5px;font-size:11px;padding:3px 8px;border-radius:999px;border:1px solid var(--dsw-alias-border-l1,#2a2c33);color:var(--dsw-alias-label-secondary,#98a0b0);background:var(--dsw-alias-bg-layer-2,#171920);max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.swp-chip b{font-weight:500;color:var(--dsw-alias-label-tertiary,#7f8694)}
.swp-body{display:flex;flex:1;min-height:0}
.swp-rail{width:236px;flex:none;border-right:1px solid var(--dsw-alias-border-l1,#24262c);background:var(--dsw-alias-bg-layer-1,#101113);padding:14px 10px;display:flex;flex-direction:column;gap:6px;min-height:0;overflow:auto}
.swp-rail-btn{display:flex;gap:10px;align-items:flex-start;text-align:left;width:100%;padding:10px 11px;border-radius:10px;border:1px solid transparent;background:transparent;color:inherit;font:inherit;cursor:pointer;transition:background .12s,border-color .12s}
.swp-rail-btn:hover{background:var(--dsw-alias-bg-layer-2,#171920)}
.swp-rail-btn[data-active="1"]{background:var(--dsw-alias-bg-layer-2,#1a1c23);border-color:var(--dsw-alias-border-l1,#33363f)}
.swp-rail-ico{width:28px;height:28px;border-radius:8px;display:grid;place-items:center;flex:none;background:rgba(77,107,254,.12);color:#9db0ff}
.swp-rail-btn[data-active="1"] .swp-rail-ico{background:rgba(77,107,254,.22);color:#b9c6ff}
.swp-rail-txt{display:flex;flex-direction:column;gap:2px;min-width:0}
.swp-rail-name{font-size:12.5px;font-weight:600;line-height:1.3}
.swp-rail-hint{font-size:11px;color:var(--dsw-alias-label-tertiary,#7d8593);line-height:1.4}
.swp-rail-badge{margin-top:4px;align-self:flex-start;font-size:10.5px;padding:1px 7px;border-radius:999px;border:1px solid transparent;font-weight:500}
.swp-rail-badge[data-tone="ok"]{color:#34d399;background:rgba(52,211,153,.12);border-color:rgba(52,211,153,.28)}
.swp-rail-badge[data-tone="warn"]{color:#fbbf24;background:rgba(251,191,36,.12);border-color:rgba(251,191,36,.28)}
.swp-rail-badge[data-tone="error"]{color:#fb7185;background:rgba(251,113,133,.12);border-color:rgba(251,113,133,.3)}
.swp-rail-badge[data-tone="idle"]{color:#8b93a3;background:rgba(139,147,163,.1);border-color:rgba(139,147,163,.22)}
.swp-rail-note{margin-top:auto;padding:10px 11px;font-size:11px;line-height:1.5;color:var(--dsw-alias-label-tertiary,#6f7683);border-top:1px dashed var(--dsw-alias-border-l1,#262830)}
.swp-main{flex:1;min-width:0;overflow:auto;padding:18px 22px 30px;display:flex;flex-direction:column;gap:14px}
.swp-main::-webkit-scrollbar,.swp-rail::-webkit-scrollbar{width:8px;height:8px}
.swp-main::-webkit-scrollbar-thumb,.swp-rail::-webkit-scrollbar-thumb{background:#2c2f38;border-radius:4px}
.swp-card{border:1px solid var(--dsw-alias-border-l1,#262830);border-radius:12px;background:var(--dsw-alias-bg-layer-1,#121316);padding:14px 16px;display:flex;flex-direction:column;gap:10px}
.swp-card-head{display:flex;align-items:center;gap:8px;justify-content:space-between}
.swp-h2{font-size:13px;font-weight:650;display:flex;align-items:center;gap:7px}
.swp-h3{font-size:12px;font-weight:600;letter-spacing:.02em;color:var(--dsw-alias-label-secondary,#a8afbd)}
.swp-p{font-size:12px;line-height:1.65;color:var(--dsw-alias-label-secondary,#9aa2b1);margin:0}
.swp-muted{font-size:11.5px;color:var(--dsw-alias-label-tertiary,#79808d);line-height:1.55}
.swp-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.swp-input{flex:1;min-width:200px;background:var(--dsw-alias-bg-layer-2,#191b22);border:1px solid var(--dsw-alias-border-l1,#2c2f38);border-radius:8px;color:inherit;font:inherit;font-size:12.5px;padding:7px 10px;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
.swp-input:focus{outline:none;border-color:#4d6bfe;box-shadow:0 0 0 3px rgba(77,107,254,.16)}
.swp-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;border:1px solid var(--dsw-alias-border-l1,#2c2f38);background:var(--dsw-alias-bg-layer-2,#1b1d24);color:var(--dsw-alias-label-primary,#e9e7e2);border-radius:8px;padding:7px 12px;font:inherit;font-size:12px;line-height:1.2;cursor:pointer;white-space:nowrap;transition:background .12s,border-color .12s,color .12s}
.swp-btn:hover{background:#23262e;border-color:#3a3e4a}
.swp-btn[data-primary="1"]{background:#4d6bfe;border-color:#4d6bfe;color:#fff}
.swp-btn[data-primary="1"]:hover{background:#3f5cf0;border-color:#3f5cf0}
.swp-btn[data-danger="1"]{background:rgba(244,63,94,.14);border-color:rgba(244,63,94,.4);color:#fda4af}
.swp-btn[data-danger="1"]:hover{background:rgba(244,63,94,.22);border-color:rgba(244,63,94,.55)}
.swp-btn[data-ghost="1"]{background:transparent}
.swp-btn[data-on="1"]{border-color:#4d6bfe;background:rgba(77,107,254,.14);color:#b9c6ff}
.swp-btn:disabled{opacity:.42;cursor:not-allowed}
.swp-btn[data-small="1"]{padding:4px 8px;font-size:11px;border-radius:6px}
.swp-quick{display:flex;gap:6px;flex-wrap:wrap}
.swp-quick button{border:1px solid var(--dsw-alias-border-l1,#2a2c33);background:transparent;color:var(--dsw-alias-label-secondary,#9aa2b1);border-radius:999px;font:inherit;font-size:11px;padding:3px 9px;cursor:pointer}
.swp-quick button:hover{color:#c7cdd9;border-color:#3a3e4a}
.swp-banner{display:flex;gap:10px;padding:11px 13px;border-radius:10px;border:1px solid transparent;font-size:12px;line-height:1.6;align-items:flex-start}
.swp-banner[data-tone="ok"]{background:rgba(52,211,153,.09);border-color:rgba(52,211,153,.26);color:#a7f3d0}
.swp-banner[data-tone="warn"]{background:rgba(251,191,36,.09);border-color:rgba(251,191,36,.26);color:#fde68a}
.swp-banner[data-tone="error"]{background:rgba(251,113,133,.09);border-color:rgba(251,113,133,.28);color:#fecdd3}
.swp-banner[data-tone="info"]{background:rgba(96,165,250,.08);border-color:rgba(96,165,250,.24);color:#bfdbfe}
.swp-banner[data-tone="idle"]{background:rgba(148,163,184,.06);border-color:rgba(148,163,184,.18);color:#aeb6c4}
.swp-banner-ico{flex:none;margin-top:1px}
.swp-banner-body{display:flex;flex-direction:column;gap:3px;min-width:0}
.swp-banner b{font-weight:650}
.swp-find{border:1px solid var(--dsw-alias-border-l1,#262830);border-radius:10px;padding:11px 13px;display:flex;flex-direction:column;gap:5px;background:var(--dsw-alias-bg-layer-2,#16171c)}
.swp-find[data-tone="error"]{border-color:rgba(251,113,133,.34);background:rgba(251,113,133,.06)}
.swp-find[data-tone="warn"]{border-color:rgba(251,191,36,.3);background:rgba(251,191,36,.05)}
.swp-find[data-tone="info"]{border-color:rgba(96,165,250,.24);background:rgba(96,165,250,.05)}
.swp-find-head{display:flex;align-items:center;gap:7px;font-size:12px;font-weight:600}
.swp-find-head[data-tone="error"]{color:#fda4af}
.swp-find-head[data-tone="warn"]{color:#fcd34d}
.swp-find-head[data-tone="info"]{color:#93c5fd}
.swp-find-body{font-size:11.5px;line-height:1.62;color:var(--dsw-alias-label-secondary,#98a0ae)}
.swp-mono{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11.5px}
.swp-sddl{background:#0d0e11;border:1px solid var(--dsw-alias-border-l1,#22242b);border-radius:8px;padding:9px 10px;word-break:break-all;line-height:1.6;color:#9fd0ff;max-height:150px;overflow:auto}
.swp-table{width:100%;border-collapse:collapse;font-size:11.5px}
.swp-table th{text-align:left;font-weight:600;color:var(--dsw-alias-label-tertiary,#7d8593);padding:6px 8px;border-bottom:1px solid var(--dsw-alias-border-l1,#262830);white-space:nowrap;font-size:11px;letter-spacing:.03em}
.swp-table td{padding:6px 8px;border-bottom:1px solid rgba(255,255,255,.045);vertical-align:top;line-height:1.5}
.swp-table tr:last-child td{border-bottom:none}
.swp-table-wrap{border:1px solid var(--dsw-alias-border-l1,#262830);border-radius:10px;overflow:auto;max-height:320px}
.swp-tag{display:inline-flex;align-items:center;gap:4px;font-size:10.5px;padding:1px 6px;border-radius:5px;border:1px solid var(--dsw-alias-border-l1,#31343d);color:var(--dsw-alias-label-secondary,#9aa2b1);white-space:nowrap}
.swp-tag[data-tone="deny"]{color:#fda4af;border-color:rgba(251,113,133,.35);background:rgba(251,113,133,.08)}
.swp-tag[data-tone="allow"]{color:#86efac;border-color:rgba(74,222,128,.3);background:rgba(74,222,128,.07)}
.swp-tag[data-tone="inherited"]{color:#93c5fd;border-color:rgba(96,165,250,.3);background:rgba(96,165,250,.07)}
.swp-details summary{cursor:pointer;font-size:11.5px;color:var(--dsw-alias-label-tertiary,#8b93a3);list-style:none}
.swp-details summary::-webkit-details-marker{display:none}
.swp-details summary::before{content:"▸ ";color:#6b7280}
.swp-details[open] summary::before{content:"▾ "}
.swp-stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px}
.swp-stat{border:1px solid var(--dsw-alias-border-l1,#262830);border-radius:11px;padding:11px 13px;background:var(--dsw-alias-bg-layer-2,#16171c);display:flex;flex-direction:column;gap:3px}
.swp-stat-label{font-size:11px;color:var(--dsw-alias-label-tertiary,#7d8593);letter-spacing:.03em}
.swp-stat-value{font-size:19px;font-weight:650;letter-spacing:-.01em;font-variant-numeric:tabular-nums}
.swp-stat-hint{font-size:10.5px;color:var(--dsw-alias-label-tertiary,#6f7683)}
.swp-groups{display:flex;flex-direction:column;gap:6px}
.swp-group{display:flex;align-items:center;gap:10px;padding:8px 10px;border:1px solid var(--dsw-alias-border-l1,#262830);border-radius:9px;background:var(--dsw-alias-bg-layer-2,#15161a);font-size:12px}
.swp-group-name{display:flex;flex-direction:column;gap:1px;min-width:0;flex:1}
.swp-group-name b{font-weight:600;font-size:12px}
.swp-group-name span{font-size:10.5px;color:var(--dsw-alias-label-tertiary,#737a87);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.swp-group-size{font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-secondary,#a5adbb);white-space:nowrap;font-size:11.5px}
.swp-table2 thead th{position:sticky;top:0;background:var(--dsw-alias-bg-layer-1,#121316);z-index:1}
.swp-table2 td{vertical-align:middle}
.swp-check{width:14px;height:14px;accent-color:#4d6bfe;cursor:pointer;flex:none}
.swp-check:disabled{cursor:not-allowed;opacity:.4}
.swp-name{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11.5px;max-width:340px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;display:block}
.swp-num{font-variant-numeric:tabular-nums;white-space:nowrap}
.swp-overlay{position:fixed;inset:0;background:rgba(4,6,10,.62);backdrop-filter:blur(2px);display:grid;place-items:center;z-index:80;padding:24px}
.swp-modal{width:min(640px,100%);max-height:86vh;display:flex;flex-direction:column;background:var(--dsw-alias-bg-layer-1,#15171c);border:1px solid var(--dsw-alias-border-l1,#31343d);border-radius:14px;box-shadow:0 24px 60px rgba(0,0,0,.5);overflow:hidden}
.swp-modal[data-wide="1"]{width:min(820px,100%)}
.swp-modal-head{padding:14px 18px;border-bottom:1px solid var(--dsw-alias-border-l1,#262830);font-size:13px;font-weight:650;display:flex;align-items:center;gap:8px;flex:none}
.swp-modal-body{padding:14px 18px;overflow:auto;display:flex;flex-direction:column;gap:12px;min-height:0}
.swp-modal-foot{padding:12px 18px;border-top:1px solid var(--dsw-alias-border-l1,#262830);display:flex;justify-content:flex-end;gap:8px;flex:none}
.swp-opt{display:flex;gap:9px;align-items:flex-start;font-size:12px;line-height:1.55;cursor:pointer;padding:8px 10px;border-radius:8px;border:1px solid var(--dsw-alias-border-l1,#262830);background:var(--dsw-alias-bg-layer-2,#16171c)}
.swp-opt input{margin-top:2px;accent-color:#4d6bfe}
.swp-opt-txt{display:flex;flex-direction:column;gap:2px}
.swp-opt-txt small{color:var(--dsw-alias-label-tertiary,#7d8593);font-size:10.5px}
.swp-pathlist{display:flex;flex-direction:column;gap:4px;margin:0;padding:0;list-style:none}
.swp-pathlist code{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11px;color:#c7cdd9;word-break:break-all}
.swp-picker-path{display:flex;gap:6px;align-items:center}
.swp-picker-list{border:1px solid var(--dsw-alias-border-l1,#262830);border-radius:10px;overflow:auto;max-height:46vh;min-height:180px;background:var(--dsw-alias-bg-layer-2,#141519)}
.swp-picker-row{display:flex;align-items:center;gap:8px;padding:7px 11px;border-bottom:1px solid rgba(255,255,255,.04);cursor:pointer;font-size:12px}
.swp-picker-row:hover{background:rgba(77,107,254,.1)}
.swp-picker-row:last-child{border-bottom:none}
.swp-picker-empty{padding:24px;text-align:center;font-size:12px;color:var(--dsw-alias-label-tertiary,#7d8593)}
.swp-error{font-size:12px;line-height:1.6;color:#fda4af;background:rgba(251,113,133,.08);border:1px solid rgba(251,113,133,.28);border-radius:9px;padding:9px 11px;white-space:pre-wrap}
.swp-ok{color:#6ee7b7}
.swp-spin{width:13px;height:13px;border-radius:50%;border:2px solid rgba(255,255,255,.22);border-top-color:#c7cdd9;animation:swp-rot .8s linear infinite;flex:none}
@keyframes swp-rot{to{transform:rotate(360deg)}}
.swp-empty{padding:26px 14px;text-align:center;font-size:12px;color:var(--dsw-alias-label-tertiary,#7d8593);border:1px dashed var(--dsw-alias-border-l1,#2a2c33);border-radius:10px}
.swp-cache{display:flex;gap:10px;align-items:flex-start;padding:10px 11px;border-bottom:1px solid rgba(255,255,255,.05)}
.swp-cache:last-child{border-bottom:none}
.swp-cache-main{flex:1;min-width:0;display:flex;flex-direction:column;gap:4px}
.swp-cache-title{display:flex;align-items:center;gap:6px;flex-wrap:wrap;font-size:12.5px}
.swp-cache-title b{font-weight:600;color:var(--dsw-alias-label-primary,#e7eaf0)}
.swp-cache-note{font-size:11.5px;line-height:1.55;color:var(--dsw-alias-label-tertiary,#7d8593)}
.swp-cache-path{font-size:11px;color:#8b93a3;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.swp-cache-meta{flex:none;display:flex;flex-direction:column;align-items:flex-end;gap:2px;font-size:11px;color:var(--dsw-alias-label-tertiary,#7d8593);font-variant-numeric:tabular-nums}
.swp-cache-meta b{font-size:13px;color:var(--dsw-alias-label-primary,#e7eaf0)}
.swp-cache[data-risk="costly"] .swp-cache-title b{color:#fcd34d}
.swp-cache[data-state="blocked"]{opacity:.62}
.swp-cache-list{padding:2px 0}
.swp-menu-item{display:flex;align-items:center;gap:8px;width:100%;padding:7px 10px;border:0;border-radius:7px;background:transparent;color:var(--dsw-alias-label-primary,#e9ecf1);font:inherit;font-size:12.5px;text-align:left;cursor:pointer}
.swp-menu-item:hover{background:var(--dsw-alias-bg-layer-2,#242832)}
.swp-menu-item svg{flex:none;opacity:.8}
.swp-muted{margin:0;color:var(--dsw-alias-label-tertiary,#8b93a3);font-size:12px;line-height:1.7}
.swp-kv{display:flex;align-items:baseline;gap:10px;padding:4px 0;font-size:12.5px}
.swp-kv > span{flex:none;min-width:96px;color:var(--dsw-alias-label-tertiary,#8b93a3)}
.swp-kv > b{font-weight:600;word-break:break-all}
.swp-kv-block{flex-direction:column;gap:4px}
.swp-kv-block > p{width:100%}
.swp-trash-list{display:flex;flex-direction:column;gap:8px;padding:4px 0}
.swp-trash{border:1px solid var(--dsw-alias-border-l1,#2a2f3a);border-radius:10px;background:var(--dsw-alias-bg-layer-1,#1d2129);overflow:hidden}
.swp-trash[data-open="1"]{border-color:#3d5bd6}
.swp-trash-main{padding:12px 14px}
.swp-trash-head{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.swp-trash-title{font-size:13px;font-weight:650}
.swp-trash-size{margin-left:auto;color:var(--dsw-alias-label-secondary,#b6bdca);font-size:11.5px}
.swp-trash-meta{display:flex;gap:14px;flex-wrap:wrap;margin-top:6px;color:var(--dsw-alias-label-tertiary,#8b93a3);font-size:11.5px}
.swp-trash-detail{padding:10px 14px 14px;border-top:1px dashed var(--dsw-alias-border-l1,#2a2f3a);background:var(--dsw-alias-bg-layer-2,#20242d)}
.swp-tag{display:inline-flex;align-items:center;padding:1px 6px;border-radius:5px;font-size:10.5px;background:rgba(148,163,184,.14);color:#cbd5e1}
.swp-tag[data-tone="warn"]{background:rgba(251,191,36,.16);color:#fcd34d}
@media (max-width: 900px){
  .swp-body{flex-direction:column}
  .swp-rail{width:auto;flex:none;border-right:none;border-bottom:1px solid var(--dsw-alias-border-l1,#24262c);flex-direction:row;overflow-x:auto;padding:8px}
  .swp-rail-btn{width:auto;flex:none}
  .swp-rail-note,.swp-rail-hint{display:none}
  .swp-chips{display:none}
}
`

    /** Inject the stylesheet once per document. */
    function ensureStyles() {
      if (typeof document === 'undefined') return
      if (document.getElementById('dsh-sweeper-styles') !== null) return
      const style = document.createElement('style')
      style.id = 'dsh-sweeper-styles'
      style.textContent = CSS
      document.head.appendChild(style)
    }

    /* ------------------------------------------------------------------ utils */

    /** @param {number} bytes */
    function formatBytes(bytes) {
      const n = Number(bytes)
      if (!Number.isFinite(n) || n <= 0) return '0 B'
      const units = ['B', 'KB', 'MB', 'GB', 'TB']
      const exp = Math.min(units.length - 1, Math.floor(Math.log(n) / Math.log(1024)))
      const value = n / 1024 ** exp
      const digits = exp === 0 ? 0 : value >= 100 ? 0 : value >= 10 ? 1 : 2
      return `${value.toFixed(digits)} ${units[exp]}`
    }

    /** @param {number} hours */
    function formatAge(hours) {
      const h = Number(hours)
      if (!Number.isFinite(h)) return '—'
      if (h < 1) return `${Math.max(1, Math.round(h * 60))} 分钟`
      if (h < 48) return `${h.toFixed(h < 10 ? 1 : 0)} 小时`
      return `${(h / 24).toFixed(h < 240 ? 1 : 0)} 天`
    }

    /** @param {number} ms */
    function formatTime(ms) {
      try {
        return new Date(ms).toLocaleString(undefined, {
          month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
        })
      } catch {
        return '—'
      }
    }

    /** @param {number} rights */
    function rightsText(rights) {
      const value = Number(rights) >>> 0
      return `0x${value.toString(16).toUpperCase()}`
    }

    function cx(...values) {
      return values.filter(Boolean).join(' ')
    }

    function useLocalPage(initial) {
      const [page, setPage] = useState(() => {
        try {
          return localStorage.getItem(PAGE_KEY) ?? initial
        } catch {
          return initial
        }
      })
      const select = useCallback((next) => {
        setPage(next)
        try {
          localStorage.setItem(PAGE_KEY, next)
        } catch {
          // storage disabled
        }
      }, [])
      return [page, select]
    }

    /* ------------------------------------------------------------------- api */

    async function apiRequest(pathname, options = {}) {
      const response = await fetch(ROUTE + pathname, {
        credentials: 'include',
        headers: { 'content-type': 'application/json' },
        ...options,
        body: options.body === undefined ? undefined : JSON.stringify(options.body),
      })
      const text = await response.text()
      let data
      try {
        data = JSON.parse(text)
      } catch {
        throw new Error(`响应不是 JSON（HTTP ${response.status}）：${text.slice(0, 160)}`)
      }
      if (!response.ok || data?.ok === false) {
        throw new Error(String(data?.error ?? `HTTP ${response.status}`))
      }
      return data
    }

    const api = {
      state: () => apiRequest('/api/state'),
      roots: () => apiRequest('/api/fs/roots'),
      list: (target) => apiRequest(`/api/fs/list?path=${encodeURIComponent(target)}`),
      aclInspect: (target) => apiRequest('/api/acl/inspect', { method: 'POST', body: { path: target } }),
      aclRepair: (payload) => apiRequest('/api/acl/repair', { method: 'POST', body: payload }),
      tempScan: (payload) => apiRequest('/api/temp/scan', { method: 'POST', body: payload }),
      tempClean: (payload) => apiRequest('/api/temp/clean', { method: 'POST', body: payload }),
      devScan: (payload) => apiRequest('/api/dev/scan', { method: 'POST', body: payload ?? {} }),
      devClean: (payload) => apiRequest('/api/dev/clean', { method: 'POST', body: payload }),
      devPath: (payload) => apiRequest('/api/dev/path', { method: 'POST', body: payload }),
      sessionTrash: () => apiRequest('/api/sessions/trash'),
      sessionDelete: (payload) => apiRequest('/api/sessions/delete', { method: 'POST', body: payload }),
      sessionRestore: (payload) => apiRequest('/api/sessions/restore', { method: 'POST', body: payload }),
      sessionPurge: (payload) => apiRequest('/api/sessions/purge', { method: 'POST', body: payload }),
      reveal: (target) => apiRequest('/api/reveal', { method: 'POST', body: { path: target } }),
    }

    /* ---------------------------------------------------------------- context */

    const WorkbenchContext = React.createContext({ t: (key) => key, api, env: null })

    function useWorkbench() {
      return useContext(WorkbenchContext)
    }

    /* ----------------------------------------------------------------- icons */

    function Icon({ size = 16, children, className }) {
      return h(
        'svg',
        {
          width: size,
          height: size,
          viewBox: '0 0 24 24',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.7,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          className,
          'aria-hidden': 'true',
        },
        children,
      )
    }

    const ShieldIcon = (props) =>
      h(Icon, props, [
        h('path', { key: 'a', d: 'M12 3l7 3v5.2c0 4.3-2.9 7.6-7 9.3-4.1-1.7-7-5-7-9.3V6l7-3z' }),
        h('path', { key: 'b', d: 'M9.2 12.1l1.9 1.9 3.8-4' }),
      ])

    const BroomIcon = (props) =>
      h(Icon, props, [
        h('path', { key: 'a', d: 'M15.4 4.6l4 4' }),
        h('path', { key: 'b', d: 'M14 6 8.6 11.4a2 2 0 0 0 0 2.8l1.2 1.2a2 2 0 0 0 2.8 0L18 10' }),
        h('path', { key: 'c', d: 'M7.6 13.4 4 20l6.6-3.6' }),
        h('path', { key: 'd', d: 'M11 15l2 2-2.6 2.6-2-2' }),
      ])

    const RefreshIcon = (props) =>
      h(Icon, props, [
        h('path', { key: 'a', d: 'M20 11a8 8 0 1 0-2.4 5.7' }),
        h('path', { key: 'b', d: 'M20 4.5V11h-6.5' }),
      ])

    const FolderIcon = (props) =>
      h(Icon, props, [
        h('path', { key: 'a', d: 'M3.5 7.5A1.5 1.5 0 0 1 5 6h4l2 2h8a1.5 1.5 0 0 1 1.5 1.5v8A1.5 1.5 0 0 1 19 19H5a1.5 1.5 0 0 1-1.5-1.5v-10z' }),
      ])

    const WarnIcon = (props) =>
      h(Icon, props, [
        h('path', { key: 'a', d: 'M12 4.5 21 20H3L12 4.5z' }),
        h('path', { key: 'b', d: 'M12 10v4.5' }),
        h('path', { key: 'c', d: 'M12 17.4v.2' }),
      ])

    const CheckIcon = (props) =>
      h(Icon, props, [h('path', { key: 'a', d: 'M4.5 12.5l5 5 10-11' })])

    const InfoIcon = (props) =>
      h(Icon, props, [
        h('circle', { key: 'a', cx: 12, cy: 12, r: 8.5 }),
        h('path', { key: 'b', d: 'M12 11v5.4' }),
        h('path', { key: 'c', d: 'M12 8v.2' }),
      ])

    const TrashIcon = (props) =>
      h(Icon, props, [
        h('path', { key: 'a', d: 'M4.5 7h15' }),
        h('path', { key: 'b', d: 'M9.5 7V4.8h5V7' }),
        h('path', { key: 'c', d: 'M6.5 7l.8 12.2h9.4L17.5 7' }),
      ])

    const ExternalIcon = (props) =>
      h(Icon, props, [
        h('path', { key: 'a', d: 'M13 5h6v6' }),
        h('path', { key: 'b', d: 'M19 5l-8 8' }),
        h('path', { key: 'c', d: 'M18 14.5V19H5V6h4.5' }),
      ])

    const CacheIcon = (props) =>
      h(Icon, props, [
        h('path', { key: 'a', d: 'M4.5 7.5 12 3.8l7.5 3.7L12 11.2 4.5 7.5z' }),
        h('path', { key: 'b', d: 'M4.5 12 12 15.7l7.5-3.7' }),
        h('path', { key: 'c', d: 'M4.5 16.5 12 20.2l7.5-3.7' }),
      ])

    const RecycleIcon = (props) =>
      h(Icon, props, [
        h('path', { key: 'a', d: 'M6.2 9.2 5 13.4' }),
        h('path', { key: 'b', d: 'M4.4 12.2 3 13.6l1.9 1.2' }),
        h('path', { key: 'c', d: 'M9.6 5.4h9.2l-1.2 13H8.2z' }),
        h('path', { key: 'd', d: 'M8.2 9h11.6' }),
        h('path', { key: 'e', d: 'M11.2 12.2v3.4M14.8 12.2v3.4' }),
      ])

    /* ------------------------------------------------------------- primitives */

    function Card({ children, className }) {
      return h('section', { className: cx('swp-card', className) }, children)
    }

    function CardHead({ title, icon, right }) {
      return h(
        'div',
        { className: 'swp-card-head' },
        h('div', { className: 'swp-h2' }, icon ? h('span', { style: { display: 'inline-flex' } }, icon) : null, title),
        right ?? null,
      )
    }

    function Button({ children, primary, danger, ghost, on, small, ...rest }) {
      return h(
        'button',
        {
          type: 'button',
          className: 'swp-btn',
          'data-primary': primary ? '1' : undefined,
          'data-danger': danger ? '1' : undefined,
          'data-ghost': ghost ? '1' : undefined,
          'data-on': on ? '1' : undefined,
          'data-small': small ? '1' : undefined,
          ...rest,
        },
        children,
      )
    }

    function Spinner({ label }) {
      return h('span', { className: 'swp-row', style: { gap: 6 } }, h('span', { className: 'swp-spin' }), label ? h('span', { style: { fontSize: 11.5 } }, label) : null)
    }

    function Banner({ tone = 'idle', title, children, icon }) {
      return h(
        'div',
        { className: 'swp-banner', 'data-tone': tone },
        h('span', { className: 'swp-banner-ico' }, icon ?? (tone === 'ok' ? h(CheckIcon, { size: 15 }) : tone === 'error' || tone === 'warn' ? h(WarnIcon, { size: 15 }) : h(InfoIcon, { size: 15 }))),
        h('div', { className: 'swp-banner-body' }, title ? h('b', null, title) : null, children ? h('span', null, children) : null),
      )
    }

    function Modal({ title, icon, children, footer, onClose, wide }) {
      useEffect(() => {
        const handler = (event) => {
          if (event.key === 'Escape') onClose()
        }
        window.addEventListener('keydown', handler)
        return () => window.removeEventListener('keydown', handler)
      }, [onClose])
      return h(
        'div',
        {
          className: 'swp-overlay',
          role: 'presentation',
          onMouseDown: (event) => {
            if (event.target === event.currentTarget) onClose()
          },
        },
        h(
          'div',
          { className: 'swp-modal', 'data-wide': wide ? '1' : undefined, role: 'dialog', 'aria-modal': 'true' },
          h('div', { className: 'swp-modal-head' }, icon ? h('span', { style: { display: 'inline-flex' } }, icon) : null, title),
          h('div', { className: 'swp-modal-body' }, children),
          footer ? h('div', { className: 'swp-modal-foot' }, footer) : null,
        ),
      )
    }

    function CopyButton({ text, label }) {
      const { t } = useWorkbench()
      const [done, setDone] = useState(false)
      const copy = useCallback(async () => {
        try {
          await navigator.clipboard.writeText(text)
          setDone(true)
          setTimeout(() => setDone(false), 1600)
        } catch {
          setDone(false)
        }
      }, [text])
      return h(Button, { small: true, ghost: true, onClick: copy }, done ? t('aclCopied') : label ?? t('aclCopy'))
    }

    /* ------------------------------------------------------- directory picker */

    function DirectoryPicker({ open, start, onPick, onClose }) {
      const { t } = useWorkbench()
      const [current, setCurrent] = useState(start ?? '')
      const [parent, setParent] = useState(null)
      const [entries, setEntries] = useState([])
      const [roots, setRoots] = useState([])
      const [loading, setLoading] = useState(false)
      const [error, setError] = useState(null)
      const [draft, setDraft] = useState(start ?? '')

      const load = useCallback(async (target) => {
        setLoading(true)
        setError(null)
        try {
          const data = await api.list(target)
          setCurrent(data.path)
          setDraft(data.path)
          setParent(data.parent)
          setEntries(Array.isArray(data.entries) ? data.entries : [])
        } catch (cause) {
          setError(String(cause?.message ?? cause))
        } finally {
          setLoading(false)
        }
      }, [])

      useEffect(() => {
        if (!open) return
        load(start ?? '')
        api.roots().then((data) => setRoots(Array.isArray(data.roots) ? data.roots : [])).catch(() => setRoots([]))
      }, [open, start, load])

      if (!open) return null

      const submitDraft = () => {
        if (draft.trim() !== '') load(draft.trim())
      }

      return h(
        Modal,
        {
          title: t('pickerTitle'),
          icon: h(FolderIcon, { size: 15 }),
          onClose,
          wide: true,
          footer: [
            h(Button, { key: 'cancel', ghost: true, onClick: onClose }, t('pickerCancel')),
            h(Button, { key: 'pick', primary: true, onClick: () => { onPick(current); onClose() } }, t('pickerPick')),
          ],
        },
        h(
          'div',
          { className: 'swp-picker-path' },
          h(Button, { small: true, onClick: () => parent && load(parent), disabled: !parent }, '↑ ' + t('pickerUp')),
          h('input', {
            className: 'swp-input',
            value: draft,
            spellCheck: false,
            onChange: (event) => setDraft(event.target.value),
            onKeyDown: (event) => {
              if (event.key === 'Enter') submitDraft()
            },
          }),
          h(Button, { small: true, onClick: submitDraft }, '→'),
        ),
        roots.length > 0
          ? h(
              'div',
              { className: 'swp-quick' },
              roots.map((root) =>
                h('button', { key: root.path + root.kind, type: 'button', onClick: () => load(root.path) }, `${root.name}`),
              ),
            )
          : null,
        error ? h('div', { className: 'swp-error' }, `${t('pickerError')}：${error}`) : null,
        h(
          'div',
          { className: 'swp-picker-list' },
          loading
            ? h('div', { className: 'swp-picker-empty' }, t('pickerLoading'))
            : entries.length === 0
              ? h('div', { className: 'swp-picker-empty' }, t('pickerEmpty'))
              : entries.map((entry) =>
                  h(
                    'div',
                    {
                      key: entry.path,
                      className: 'swp-picker-row',
                      onDoubleClick: () => load(entry.path),
                      onClick: () => load(entry.path),
                    },
                    h('span', { style: { color: '#93c5fd', display: 'inline-flex' } }, h(FolderIcon, { size: 14 })),
                    h('span', { style: { flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, entry.name),
                    entry.link ? h('span', { className: 'swp-tag' }, 'link') : null,
                  ),
                ),
        ),
      )
    }

    /* ------------------------------------------------------------ ACL module */

    function AclModule({ onSignal }) {
      const { t, env } = useWorkbench()
      const [path, setPath] = useState(() => {
        try {
          return localStorage.getItem(PATH_KEY) ?? ''
        } catch {
          return ''
        }
      })
      const [report, setReport] = useState(null)
      const [busy, setBusy] = useState(false)
      const [error, setError] = useState(null)
      const [picker, setPicker] = useState(false)
      const [roots, setRoots] = useState([])
      const [fixing, setFixing] = useState(false)
      const [fixError, setFixError] = useState(null)
      const [fixResult, setFixResult] = useState(null)
      const [options, setOptions] = useState({ ancestors: false, recursive: false, integrity: false })
      const [showFix, setShowFix] = useState(false)
      const [showRaw, setShowRaw] = useState(false)

      const isWindows = env ? env.isWindows : true

      useEffect(() => {
        api.roots().then((data) => setRoots(Array.isArray(data.roots) ? data.roots : [])).catch(() => {})
      }, [])

      useEffect(() => {
        if (!report) {
          onSignal({ tone: 'idle', text: t('aclUnchecked') })
          return
        }
        if (!report.exists) {
          onSignal({ tone: 'warn', text: t('aclMissing') })
          return
        }
        if (report.healthy) {
          onSignal({ tone: 'ok', text: t('aclHealthy') })
          return
        }
        onSignal({ tone: 'error', text: t('aclProblems').replace('{n}', String(report.problems)) })
      }, [report, onSignal, t])

      const inspect = useCallback(
        async (target) => {
          const value = String(target ?? path).trim()
          if (value === '') return
          setBusy(true)
          setError(null)
          setFixResult(null)
          try {
            const data = await api.aclInspect(value)
            setReport(data)
            setPath(value)
            try {
              localStorage.setItem(PATH_KEY, value)
            } catch {
              // ignore
            }
          } catch (cause) {
            setError(String(cause?.message ?? cause))
            setReport(null)
          } finally {
            setBusy(false)
          }
        },
        [path],
      )

      const openFix = useCallback(() => {
        if (!report) return
        setOptions({
          ancestors: (report.ancestors ?? []).length > 0,
          recursive: false,
          integrity: report.lowIntegrity === true,
        })
        setFixError(null)
        setShowFix(true)
      }, [report])

      const runFix = useCallback(async () => {
        setFixing(true)
        setFixError(null)
        try {
          const data = await api.aclRepair({
            path: report.path,
            includeAncestors: options.ancestors,
            recursive: options.recursive,
            fixIntegrity: options.integrity,
          })
          setFixResult(data)
          setReport(data.after)
          setShowFix(false)
        } catch (cause) {
          setFixError(String(cause?.message ?? cause))
        } finally {
          setFixing(false)
        }
      }, [report, options])

      if (!isWindows) {
        return h(Card, null, h(CardHead, { title: t('aclHead'), icon: h(ShieldIcon, { size: 15 }) }), h(Banner, { tone: 'idle' }, 'ACL 检查只在 Windows 上可用。'))
      }

      const targets = useMemo(() => {
        if (!report) return []
        const list = []
        if ((report.counts?.denyExplicit ?? 0) > 0) list.push(report.path)
        for (const source of report.ancestors ?? []) list.push(source.path)
        return list
      }, [report])

      return h(
        React.Fragment,
        null,
        h(
          Card,
          null,
          h(CardHead, { title: t('aclHead'), icon: h(ShieldIcon, { size: 15 }), right: h('span', { className: 'swp-tag' }, 'sandbox-windows-acl') }),
          h('p', { className: 'swp-p', style: { margin: 0 } }, t('aclHint')),
          h(
            'div',
            { className: 'swp-row' },
            h('span', { className: 'swp-muted', style: { width: 64, flex: 'none' } }, t('aclPath')),
            h('input', {
              className: 'swp-input',
              value: path,
              placeholder: t('aclPathPlaceholder'),
              spellCheck: false,
              onChange: (event) => setPath(event.target.value),
              onKeyDown: (event) => {
                if (event.key === 'Enter') inspect(path)
              },
            }),
            h(Button, { onClick: () => setPicker(true) }, t('aclBrowse')),
            h(Button, { primary: true, onClick: () => inspect(path), disabled: busy }, busy ? h(Spinner, { label: t('aclChecking') }) : t('aclCheck')),
          ),
          roots.length > 0
            ? h(
                'div',
                { className: 'swp-quick' },
                roots.map((root) =>
                  h('button', { key: root.kind + root.path, type: 'button', onClick: () => inspect(root.path) }, root.name),
                ),
              )
            : null,
          error ? h('div', { className: 'swp-error' }, `${t('aclError')}：${error}`) : null,
        ),

        report === null
          ? h('div', { className: 'swp-empty' }, t('aclUnchecked'))
          : !report.exists
            ? h(Banner, { tone: 'warn', title: t('aclMissing') }, report.path)
            : h(
                React.Fragment,
                null,
                h(
                  Banner,
                  {
                    tone: report.healthy ? 'ok' : 'error',
                    title: report.healthy ? t('aclHealthy') : t('aclProblems').replace('{n}', String(report.problems)),
                  },
                  report.healthy ? t('aclHealthyHint') : report.path,
                ),

                (report.counts?.denyExplicit ?? 0) > 0
                  ? h(
                      'div',
                      { className: 'swp-find', 'data-tone': 'error' },
                      h('div', { className: 'swp-find-head', 'data-tone': 'error' }, h(WarnIcon, { size: 14 }), t('aclExplicit')),
                      h('div', { className: 'swp-find-body' }, t('aclExplicitBody')),
                      h(
                        'div',
                        { className: 'swp-row' },
                        h('span', { className: 'swp-tag', 'data-tone': 'deny' }, 'Everyone'),
                        h('span', { className: 'swp-tag' }, 'FILE_DELETE_CHILD 0x40'),
                        h('span', { className: 'swp-tag', 'data-tone': 'inherited' }, 'CI · ' + t('aclExplicitTag')),
                        h('code', { className: 'swp-mono', style: { color: '#fda4af' } }, '(D;CI;0x40;;;WD)'),
                      ),
                    )
                  : null,

                (report.ancestors ?? []).length > 0
                  ? h(
                      'div',
                      { className: 'swp-find', 'data-tone': 'warn' },
                      h('div', { className: 'swp-find-head', 'data-tone': 'warn' }, h(WarnIcon, { size: 14 }), t('aclInherited')),
                      h('div', { className: 'swp-find-body' }, t('aclInheritedBody')),
                      h(
                        'ul',
                        { className: 'swp-pathlist' },
                        report.ancestors.map((source) =>
                          h(
                            'li',
                            { key: source.path, className: 'swp-row' },
                            h('span', { className: 'swp-tag' }, t('aclSource')),
                            h('code', null, source.path),
                          ),
                        ),
                      ),
                    )
                  : null,

                report.lowIntegrity
                  ? h(
                      'div',
                      { className: 'swp-find', 'data-tone': 'warn' },
                      h('div', { className: 'swp-find-head', 'data-tone': 'warn' }, h(WarnIcon, { size: 14 }), t('aclLow')),
                      h('div', { className: 'swp-find-body' }, t('aclLowBody')),
                      h('div', { className: 'swp-row' }, h('span', { className: 'swp-tag' }, 'Mandatory Label\\Low (OI)(CI)(NW)')),
                    )
                  : null,

                (report.counts?.capability ?? 0) > 0
                  ? h(
                      'div',
                      { className: 'swp-find', 'data-tone': 'info' },
                      h('div', { className: 'swp-find-head', 'data-tone': 'info' }, h(InfoIcon, { size: 14 }), t('aclCapability').replace('{n}', String(report.counts.capability))),
                      h('div', { className: 'swp-find-body' }, t('aclCapabilityBody').replace('{n}', String(report.counts.capability))),
                    )
                  : null,

                (report.counts?.otherDeny ?? 0) > 0
                  ? h(
                      'div',
                      { className: 'swp-find' },
                      h('div', { className: 'swp-find-head' }, t('aclOtherDeny').replace('{n}', String(report.counts.otherDeny))),
                      h('div', { className: 'swp-find-body' }, t('aclOtherDenyBody')),
                    )
                  : null,

                h(
                  'div',
                  { className: 'swp-row', style: { marginTop: 2 } },
                  h(Button, { primary: true, onClick: openFix, disabled: busy || (!report.canRepair && !report.lowIntegrity) }, h(TrashIcon, { size: 14 }), t('aclRepair')),
                  h(Button, { ghost: true, onClick: () => inspect(report.path), disabled: busy }, h(RefreshIcon, { size: 14 }), t('aclRecheck')),
                  h('span', { className: 'swp-spacer', style: { flex: 1 } }),
                  env?.isAdmin === false ? h('span', { className: 'swp-muted' }, t('aclNotAdmin')) : null,
                ),

                fixResult
                  ? h(
                      'div',
                      { className: 'swp-card', style: { gap: 8 } },
                      h(
                        'div',
                        { className: 'swp-h2', style: { color: '#6ee7b7' } },
                        h(CheckIcon, { size: 15 }),
                        t('aclFixDone').replace('{before}', String(fixResult.before.problems)).replace('{after}', String(fixResult.after.problems)),
                      ),
                      fixResult.backupPath
                        ? h('div', { className: 'swp-row' }, h('span', { className: 'swp-muted' }, t('aclBackup')), h('code', { className: 'swp-mono', style: { wordBreak: 'break-all', color: '#9aa2b1' } }, fixResult.backupPath))
                        : null,
                      (fixResult.applied ?? []).map((entry) =>
                        h(
                          'div',
                          { key: entry.path, className: 'swp-row', style: { fontSize: 11.5 } },
                          h('span', { className: 'swp-tag', 'data-tone': entry.ok ? 'allow' : 'deny' }, entry.ok ? (entry.changed ? 'done' : 'noop') : 'failed'),
                          h('code', { className: 'swp-mono', style: { wordBreak: 'break-all' } }, entry.path),
                          entry.error ? h('span', { className: 'swp-muted' }, entry.error) : null,
                        ),
                      ),
                      h('p', { className: 'swp-muted', style: { margin: 0 } }, t('aclNext')),
                    )
                  : null,

                h(
                  'div',
                  { className: 'swp-card' },
                  h(
                    'div',
                    { className: 'swp-row' },
                    h('span', { className: 'swp-h3' }, t('aclOwner')),
                    h('code', { className: 'swp-mono' }, report.owner || '—'),
                    h('span', { className: 'swp-tag' }, report.ownerSid || '—'),
                    h('span', { style: { flex: 1 } }),
                    h(CopyButton, { text: report.sddl, label: t('aclCopy') + ' SDDL' }),
                  ),
                  h('div', { className: 'swp-muted' }, t('aclSddl')),
                  h('div', { className: 'swp-sddl swp-mono' }, report.sddl || '—'),
                  h(
                    'details',
                    { className: 'swp-details', open: showRaw, onToggle: (event) => setShowRaw(event.currentTarget.open) },
                    h('summary', null, t('aclRules') + ` (${(report.rules ?? []).length})`),
                    h(
                      'div',
                      { className: 'swp-table-wrap', style: { marginTop: 8 } },
                      h(
                        'table',
                        { className: 'swp-table' },
                        h(
                          'thead',
                          null,
                          h(
                            'tr',
                            null,
                            ['Type', 'Account', 'SID', 'Rights', 'Flags', ''].map((label, index) => h('th', { key: index }, label)),
                          ),
                        ),
                        h(
                          'tbody',
                          null,
                          (report.rules ?? []).length === 0
                            ? h('tr', null, h('td', { colSpan: 6, className: 'swp-muted' }, t('aclRulesEmpty')))
                            : report.rules.map((rule, index) =>
                                h(
                                  'tr',
                                  { key: index },
                                  h('td', null, h('span', { className: 'swp-tag', 'data-tone': rule.deny ? 'deny' : 'allow' }, rule.deny ? 'DENY' : 'ALLOW')),
                                  h('td', null, rule.account || '—'),
                                  h('td', { className: 'swp-mono' }, rule.sid),
                                  h('td', { className: 'swp-mono' }, rightsText(rule.rights)),
                                  h(
                                    'td',
                                    null,
                                    rule.containerInherit ? h('span', { className: 'swp-tag' }, 'CI') : null,
                                    ' ',
                                    rule.objectInherit ? h('span', { className: 'swp-tag' }, 'OI') : null,
                                  ),
                                  h('td', null, rule.inherited ? h('span', { className: 'swp-tag', 'data-tone': 'inherited' }, t('aclInheritedTag')) : h('span', { className: 'swp-tag' }, t('aclExplicitTag'))),
                                ),
                              ),
                        ),
                      ),
                    ),
                  ),
                ),
              ),

        picker
          ? h(DirectoryPicker, {
              open: picker,
              start: report?.path ?? path,
              onPick: (picked) => inspect(picked),
              onClose: () => setPicker(false),
            })
          : null,

        showFix && report
          ? h(
              Modal,
              {
                title: t('aclFixTitle'),
                icon: h(ShieldIcon, { size: 15 }),
                onClose: () => (fixing ? null : setShowFix(false)),
                footer: [
                  h(Button, { key: 'cancel', ghost: true, disabled: fixing, onClick: () => setShowFix(false) }, t('aclFixCancel')),
                  h(Button, { key: 'go', danger: true, disabled: fixing, onClick: runFix }, fixing ? h(Spinner, { label: t('aclFixing') }) : t('aclFixRun')),
                ],
              },
              h(
                'div',
                { className: 'swp-muted' },
                t('aclFixIntro'),
              ),
              h(
                'ul',
                { className: 'swp-pathlist' },
                targets.map((target) => h('li', { key: target }, h('code', null, target))),
              ),
              (report.ancestors ?? []).length > 0
                ? h(
                    'label',
                    { className: 'swp-opt' },
                    h('input', {
                      type: 'checkbox',
                      checked: options.ancestors,
                      onChange: (event) => setOptions((prev) => ({ ...prev, ancestors: event.target.checked })),
                    }),
                    h(
                      'span',
                      { className: 'swp-opt-txt' },
                      h('span', null, t('aclOptAncestors')),
                      h('small', null, (report.ancestors ?? []).map((source) => source.path).join('\n')),
                    ),
                  )
                : null,
              h(
                'label',
                { className: 'swp-opt' },
                h('input', {
                  type: 'checkbox',
                  checked: options.recursive,
                  onChange: (event) => setOptions((prev) => ({ ...prev, recursive: event.target.checked })),
                }),
                h('span', { className: 'swp-opt-txt' }, h('span', null, t('aclOptRecursive')), h('small', null, 'icacls <dir> /remove:d *S-1-1-0 /T')),
              ),
              report.lowIntegrity
                ? h(
                    'label',
                    { className: 'swp-opt' },
                    h('input', {
                      type: 'checkbox',
                      checked: options.integrity,
                      onChange: (event) => setOptions((prev) => ({ ...prev, integrity: event.target.checked })),
                    }),
                    h('span', { className: 'swp-opt-txt' }, h('span', null, t('aclOptIntegrity')), h('small', null, 'icacls <dir> /setintegritylevel (OI)(CI)M')),
                  )
                : null,
              h('p', { className: 'swp-muted', style: { margin: 0 } }, t('aclFixBackup')),
              fixError ? h('div', { className: 'swp-error' }, `${t('aclRepairError')}：${fixError}`) : null,
            )
          : null,
      )
    }

    /* ----------------------------------------------------------- temp module */

    const AGE_CHOICES = [
      { hours: 1, key: 'tempAge1' },
      { hours: 24, key: 'tempAge24' },
      { hours: 168, key: 'tempAge168' },
      { hours: 720, key: 'tempAge720' },
    ]

    function TempModule({ onSignal }) {
      const { t, env, lang } = useWorkbench()
      const [minAgeHours, setMinAgeHours] = useState(24)
      const [report, setReport] = useState(null)
      const [busy, setBusy] = useState(false)
      const [error, setError] = useState(null)
      const [selected, setSelected] = useState(() => new Set())
      const [confirm, setConfirm] = useState(false)
      const [cleaning, setCleaning] = useState(false)
      const [result, setResult] = useState(null)
      const [onlyReady, setOnlyReady] = useState(true)
      const [onlyDsh, setOnlyDsh] = useState(true)
      const scanned = useRef(false)

      const scan = useCallback(
        async (hours) => {
          setBusy(true)
          setError(null)
          try {
            const data = await api.tempScan({ minAgeHours: hours ?? minAgeHours })
            setReport(data)
            setResult(null)
            setSelected(new Set())
          } catch (cause) {
            setError(String(cause?.message ?? cause))
            setReport(null)
          } finally {
            setBusy(false)
          }
        },
        [minAgeHours],
      )

      useEffect(() => {
        if (scanned.current) return
        scanned.current = true
        scan(24)
      }, [scan])

      useEffect(() => {
        if (!report) {
          onSignal({ tone: 'idle', text: '—' })
          return
        }
        if (report.reclaimableCount > 0) {
          onSignal({ tone: 'warn', text: formatBytes(report.reclaimableBytes) })
        } else {
          onSignal({ tone: 'ok', text: t('tempNoReady') })
        }
      }, [report, onSignal, t])

      const items = useMemo(() => {
        const list = Array.isArray(report?.items) ? report.items : []
        let visible = onlyReady ? list.filter((item) => item.state === 'ready') : list.slice()
        if (onlyDsh) visible = visible.filter((item) => item.category !== 'other')
        visible.sort((a, b) => {
          const ownA = a.category === 'other' ? 1 : 0
          const ownB = b.category === 'other' ? 1 : 0
          if (ownA !== ownB) return ownA - ownB
          const sizeA = Number(a.bytes || 0)
          const sizeB = Number(b.bytes || 0)
          if (sizeA !== sizeB) return sizeB - sizeA
          return String(a.name).localeCompare(String(b.name))
        })
        return visible
      }, [report, onlyReady])

      const selectableNames = useMemo(
        () => items.filter((item) => item.state === 'ready' && item.category !== 'other').map((item) => item.name),
        [items],
      )

      const toggle = useCallback((name) => {
        setSelected((prev) => {
          const next = new Set(prev)
          if (next.has(name)) next.delete(name)
          else next.add(name)
          return next
        })
      }, [])

      const toggleGroup = useCallback(
        (groupId, names) => {
          setSelected((prev) => {
            const next = new Set(prev)
            const all = names.every((name) => next.has(name))
            for (const name of names) {
              if (all) next.delete(name)
              else next.add(name)
            }
            return next
          })
        },
        [],
      )

      const selectedItems = useMemo(() => (report?.items ?? []).filter((item) => selected.has(item.name)), [report, selected])
      const selectedBytes = useMemo(() => selectedItems.reduce((total, item) => total + Number(item.bytes || 0), 0), [selectedItems])

      const groupNames = useCallback(
        (groupId) => (report?.items ?? []).filter((item) => item.category === groupId && item.state === 'ready').map((item) => item.name),
        [report],
      )

      const runClean = useCallback(async () => {
        setCleaning(true)
        try {
          const data = await api.tempClean({ names: Array.from(selected), minAgeHours, dryRun: false })
          setResult(data)
          setConfirm(false)
          await scan(minAgeHours)
          setResult(data)
        } catch (cause) {
          setError(String(cause?.message ?? cause))
        } finally {
          setCleaning(false)
        }
      }, [selected, minAgeHours, scan])

      const groups = Array.isArray(report?.groups) ? report.groups : []

      return h(
        React.Fragment,
        null,
        h(
          Card,
          null,
          h(CardHead, {
            title: t('tempHead'),
            icon: h(BroomIcon, { size: 15 }),
            right: env?.tempRoot ? h('code', { className: 'swp-mono', style: { color: '#8b93a3', fontSize: 11, maxWidth: 380, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, env.tempRoot) : null,
          }),
          h('p', { className: 'swp-p', style: { margin: 0 } }, t('tempHint')),
          h(
            'div',
            { className: 'swp-row' },
            h('span', { className: 'swp-muted' }, t('tempAge')),
            h(
              'div',
              { className: 'swp-quick' },
              AGE_CHOICES.map((choice) =>
                h(
                  'button',
                  {
                    key: choice.hours,
                    type: 'button',
                    className: minAgeHours === choice.hours ? 'swp-btn' : '',
                    'data-on': minAgeHours === choice.hours ? '1' : undefined,
                    style: minAgeHours === choice.hours ? { borderRadius: 999, padding: '3px 10px', fontSize: 11 } : { borderRadius: 999, padding: '3px 10px', fontSize: 11 },
                    onClick: () => {
                      setMinAgeHours(choice.hours)
                      scan(choice.hours)
                    },
                  },
                  t(choice.key),
                ),
              ),
            ),
            h('span', { className: 'swp-muted' }, t('tempAgeHint')),
            h('span', { style: { flex: 1 } }),
            report && env?.tempRoot
              ? h(Button, { ghost: true, onClick: () => api.reveal(env.tempRoot).catch(() => {}) }, h(ExternalIcon, { size: 13 }), t('tempReveal'))
              : null,
            h(Button, { onClick: () => scan(minAgeHours), disabled: busy }, busy ? h(Spinner, { label: t('tempScanning') }) : h(RefreshIcon, { size: 14 }), busy ? null : t('tempRescan')),
          ),
          error ? h('div', { className: 'swp-error' }, `${t('tempError')}：${error}`) : null,
        ),

        report
          ? h(
              React.Fragment,
              null,
              h(
                'div',
                { className: 'swp-stats' },
                stat(t('tempTotal'), formatBytes(report.totals.bytes), `${report.totals.entries} ${t('tempEntries')} · ${report.totals.files} ${t('tempFiles')}`),
                stat(t('tempDsh'), formatBytes(report.totals.dshBytes), `${report.totals.dshEntries} ${t('tempEntries')}`),
                stat(t('tempReclaim'), formatBytes(report.reclaimableBytes), `${report.reclaimableCount} ${t('tempEntries')}`, '#fbbf24'),
                stat(t('tempEntries'), String(report.totals.files), `${report.minAgeHours}h ${t('tempAge')}`),
              ),

              result
                ? h(
                    Banner,
                    { tone: 'ok', title: t('tempDone').replace('{size}', formatBytes(result.freedBytes)).replace('{n}', String(result.removed.length)) },
                    [
                      result.skipped.length > 0 ? t('tempSkipped').replace('{n}', String(result.skipped.length)) : null,
                      result.failed.length > 0 ? t('tempFailed').replace('{n}', String(result.failed.length)) : null,
                    ]
                      .filter(Boolean)
                      .join(' · '),
                  )
                : null,

              groups.length > 0
                ? h(
                    Card,
                    null,
                    h(CardHead, {
                      title: t('tempCategory'),
                      icon: h(TrashIcon, { size: 15 }),
                      right: h('span', { className: 'swp-muted' }, report.truncated ? t('tempTruncated') : `${report.errors.length} errors`),
                    }),
                    h(
                      'div',
                      { className: 'swp-groups' },
                      groups.map((group) => {
                        const names = groupNames(group.id)
                        const allSelected = names.length > 0 && names.every((name) => selected.has(name))
                        return h(
                          'div',
                          { key: group.id, className: 'swp-group' },
                          h('input', {
                            type: 'checkbox',
                            className: 'swp-check',
                            checked: allSelected,
                            disabled: names.length === 0,
                            onChange: () => toggleGroup(group.id, names),
                          }),
                          h(
                            'div',
                            { className: 'swp-group-name' },
                            h('b', null, pickLabel(group.label, lang)),
                            h('span', null, pickLabel(group.detail, lang)),
                          ),
                          h(
                            'div',
                            { className: 'swp-group-size' },
                            `${group.count} · ${formatBytes(group.bytes)}`,
                            group.reclaimableBytes > 0 ? h('span', { style: { color: '#fbbf24' } }, ` · ${formatBytes(group.reclaimableBytes)}`) : null,
                          ),
                        )
                      }),
                    ),
                  )
                : null,

              h(
                Card,
                null,
                h(CardHead, {
                  title: t('tempEntries'),
                  icon: h(FolderIcon, { size: 15 }),
                  right: h(
                    'div',
                    { className: 'swp-row' },
                    h(
                      'label',
                      { className: 'swp-row', style: { gap: 5, fontSize: 11.5, cursor: 'pointer' } },
                      h('input', {
                        type: 'checkbox',
                        className: 'swp-check',
                        checked: onlyDsh,
                        onChange: (event) => setOnlyDsh(event.target.checked),
                      }),
                      t('tempFilterDsh'),
                    ),
                    h(
                      'label',
                      { className: 'swp-row', style: { gap: 5, fontSize: 11.5, cursor: 'pointer' } },
                      h('input', {
                        type: 'checkbox',
                        className: 'swp-check',
                        checked: onlyReady,
                        onChange: (event) => setOnlyReady(event.target.checked),
                      }),
                      t('tempFilterReady'),
                    ),
                    h(Button, { small: true, ghost: true, disabled: selectableNames.length === 0, onClick: () => setSelected(new Set(selectableNames)) }, t('tempSelectReady')),
                    h(Button, { small: true, ghost: true, disabled: selected.size === 0, onClick: () => setSelected(new Set()) }, t('tempClearSel')),
                  ),
                }),
                h(
                  'div',
                  { className: 'swp-row', style: { gap: 8 } },
                  h(
                    'span',
                    { className: 'swp-muted', style: { flex: 1 } },
                    selected.size > 0 ? t('tempSelected').replace('{n}', String(selected.size)).replace('{size}', formatBytes(selectedBytes)) : t('tempOtherNote'),
                  ),
                  h(Button, { primary: true, danger: true, disabled: selected.size === 0 || cleaning, onClick: () => setConfirm(true) }, h(TrashIcon, { size: 14 }), t('tempClean')),
                ),
                h(
                  'div',
                  { className: 'swp-table-wrap', style: { maxHeight: 420 } },
                  h(
                    'table',
                    { className: 'swp-table swp-table2' },
                    h(
                      'thead',
                      null,
                      h(
                        'tr',
                        null,
                        h('th', { style: { width: 30 } }),
                        h('th', null, t('tempName')),
                        h('th', null, t('tempCategory')),
                        h('th', { style: { textAlign: 'right' } }, t('tempSize')),
                        h('th', { style: { textAlign: 'right' } }, t('tempFiles')),
                        h('th', null, t('tempTouched')),
                        h('th', null, t('tempState')),
                      ),
                    ),
                    h(
                      'tbody',
                      null,
                      items.length === 0
                        ? h('tr', null, h('td', { colSpan: 7, className: 'swp-empty', style: { border: 'none' } }, t('tempEmpty')))
                        : items.map((item) =>
                            h(
                              'tr',
                              { key: item.name },
                              h(
                                'td',
                                null,
                                h('input', {
                                  type: 'checkbox',
                                  className: 'swp-check',
                                  checked: selected.has(item.name),
                                  disabled: item.state !== 'ready',
                                  onChange: () => toggle(item.name),
                                }),
                              ),
                              h('td', null, h('span', { className: 'swp-name', title: item.path }, item.name)),
                              h('td', null, h('span', { className: 'swp-tag' }, categoryLabel(report, item.category, lang))),
                              h('td', { className: 'swp-num', style: { textAlign: 'right' } }, formatBytes(item.bytes)),
                              h('td', { className: 'swp-num', style: { textAlign: 'right' } }, String(item.files)),
                              h('td', { className: 'swp-num', style: { fontSize: 11, color: '#8b93a3' } }, `${formatTime(item.lastTouched)}`),
                              h(
                                'td',
                                null,
                                h(
                                  'span',
                                  {
                                    className: 'swp-tag',
                                    'data-tone': item.state === 'ready' ? 'allow' : item.state === 'young' ? '' : 'inherited',
                                  },
                                  item.state === 'ready'
                                    ? t('tempReady')
                                    : item.state === 'young'
                                      ? t('tempYoung')
                                      : item.state === 'link'
                                        ? t('tempLink')
                                        : t('tempUnmeasured'),
                                ),
                              ),
                            ),
                          ),
                    ),
                  ),
                ),
              ),
            )
          : busy
            ? h('div', { className: 'swp-empty' }, h(Spinner, { label: t('tempScanning') }))
            : h('div', { className: 'swp-empty' }, t('tempNoReady')),

        confirm
          ? h(
              Modal,
              {
                title: t('tempCleanTitle'),
                icon: h(TrashIcon, { size: 15 }),
                onClose: () => (cleaning ? null : setConfirm(false)),
                footer: [
                  h(Button, { key: 'cancel', ghost: true, disabled: cleaning, onClick: () => setConfirm(false) }, t('tempCleanCancel')),
                  h(Button, { key: 'go', danger: true, disabled: cleaning, onClick: runClean }, cleaning ? h(Spinner, { label: t('tempCleaning') }) : t('tempCleanRun')),
                ],
              },
              h('div', { className: 'swp-p' }, t('tempCleanIntro').replace('{n}', String(selected.size))),
              h(
                'div',
                { className: 'swp-stat' },
                h('span', { className: 'swp-stat-label' }, t('tempReclaim')),
                h('span', { className: 'swp-stat-value' }, formatBytes(selectedBytes)),
              ),
              h(
                'div',
                { className: 'swp-table-wrap', style: { maxHeight: 220 } },
                h(
                  'table',
                  { className: 'swp-table' },
                  h(
                    'tbody',
                    null,
                    selectedItems.slice(0, 80).map((item) =>
                      h(
                        'tr',
                        { key: item.name },
                        h('td', null, h('code', { className: 'swp-mono' }, item.name)),
                        h('td', { style: { textAlign: 'right' } }, formatBytes(item.bytes)),
                      ),
                    ),
                  ),
                ),
              ),
              h('p', { className: 'swp-muted', style: { margin: 0 } }, t('tempCleanRule').replace('{age}', `${minAgeHours}h`)),
            )
          : null,
      )
    }

    function DevModule({ onSignal }) {
      const { t, lang } = useWorkbench()
      const [report, setReport] = useState(null)
      const [busy, setBusy] = useState(false)
      const [error, setError] = useState(null)
      const [selected, setSelected] = useState(() => new Set())
      const [confirm, setConfirm] = useState(false)
      const [cleaning, setCleaning] = useState(false)
      const [result, setResult] = useState(null)
      const [pathEdit, setPathEdit] = useState(null)
      const [pathDir, setPathDir] = useState('')
      const [pathBusy, setPathBusy] = useState(false)
      const [pathError, setPathError] = useState(null)
      const [pathPicker, setPathPicker] = useState(false)
      const [pathNotice, setPathNotice] = useState(null)
      const scanned = useRef(false)

      const scan = useCallback(async () => {
        setBusy(true)
        setError(null)
        try {
          const data = await api.devScan({ force: true })
          setReport(data)
          setResult(null)
          setSelected(new Set())
        } catch (cause) {
          setError(String(cause?.message ?? cause))
          setReport(null)
        } finally {
          setBusy(false)
        }
      }, [])

      useEffect(() => {
        if (scanned.current) return
        scanned.current = true
        scan()
      }, [scan])

      useEffect(() => {
        if (!report) {
          onSignal({ tone: 'idle', text: '—' })
          return
        }
        if (report.totals.safeBytes > 0) {
          onSignal({ tone: 'warn', text: formatBytes(report.totals.safeBytes) })
        } else {
          onSignal({ tone: 'ok', text: t('devNoReady') })
        }
      }, [report, onSignal, t])

      const items = useMemo(() => {
        const list = Array.isArray(report?.items) ? report.items : []
        return list
          .filter((item) => item.state !== 'missing')
          .sort((a, b) => {
            const riskA = a.risk === 'safe' ? 0 : 1
            const riskB = b.risk === 'safe' ? 0 : 1
            if (riskA !== riskB) return riskA - riskB
            return Number(b.bytes || 0) - Number(a.bytes || 0)
          })
      }, [report])

      const missing = useMemo(() => (report?.items ?? []).filter((item) => item.state === 'missing'), [report])
      const safeIds = useMemo(() => items.filter((item) => item.state === 'ready' && item.risk === 'safe').map((item) => item.id), [items])
      const selectedItems = useMemo(() => (report?.items ?? []).filter((item) => selected.has(item.id)), [report, selected])
      const selectedBytes = useMemo(() => selectedItems.reduce((total, item) => total + Number(item.bytes || 0), 0), [selectedItems])
      const costlySelected = useMemo(() => selectedItems.filter((item) => item.risk === 'costly'), [selectedItems])

      const toggle = useCallback((id) => {
        setSelected((prev) => {
          const next = new Set(prev)
          if (next.has(id)) next.delete(id)
          else next.add(id)
          return next
        })
      }, [])

      const runClean = useCallback(async () => {
        setCleaning(true)
        try {
          const data = await api.devClean({ ids: Array.from(selected), dryRun: false })
          setConfirm(false)
          await scan()
          setResult(data)
        } catch (cause) {
          setError(String(cause?.message ?? cause))
        } finally {
          setCleaning(false)
        }
      }, [selected, scan])

      const openPathEdit = useCallback((item) => {
        setPathEdit(item)
        setPathDir(item?.pathInfo?.override ?? item?.path ?? '')
        setPathError(null)
      }, [])

      const closePathEdit = useCallback(() => {
        if (pathBusy) return
        setPathEdit(null)
        setPathPicker(false)
        setPathError(null)
      }, [pathBusy])

      const applyPath = useCallback(async () => {
        if (!pathEdit) return
        setPathBusy(true)
        setPathError(null)
        try {
          const result = await api.devPath({ id: pathEdit.id, dir: pathDir })
          const name = pickLabel(pathEdit.label, lang)
          setPathEdit(null)
          setPathPicker(false)
          if (result?.warning) {
            setPathNotice({ tone: 'warn', text: String(result.warning) })
          } else {
            setPathNotice({ tone: 'ok', text: t('devPathDone').replace('{name}', name) })
          }
          await scan()
        } catch (cause) {
          setPathError(String(cause?.message ?? cause))
        } finally {
          setPathBusy(false)
        }
      }, [pathEdit, pathDir, lang, t, scan])

      const restorePath = useCallback(
        async (item) => {
          setPathBusy(true)
          setPathError(null)
          try {
            await api.devPath({ id: item.id, dir: null })
            setPathNotice({ tone: 'ok', text: t('devPathRestored').replace('{name}', pickLabel(item.label, lang)) })
            await scan()
          } catch (cause) {
            setError(String(cause?.message ?? cause))
          } finally {
            setPathBusy(false)
          }
        },
        [lang, t, scan],
      )

      return h(
        React.Fragment,
        null,
        h(
          Card,
          null,
          h(CardHead, {
            title: t('devHead'),
            icon: h(CacheIcon, { size: 15 }),
            right: h(Button, { onClick: () => scan(), disabled: busy }, busy ? h(Spinner, { label: t('devScanning') }) : h(RefreshIcon, { size: 14 }), busy ? null : t('devRescan')),
          }),
          h('p', { className: 'swp-p', style: { margin: 0 } }, t('devHint')),
          error ? h('div', { className: 'swp-error' }, `${t('devError')}：${error}`) : null,
        ),

        report
          ? h(
              React.Fragment,
              null,
              h(
                'div',
                { className: 'swp-stats' },
                stat(t('devSafe'), formatBytes(report.totals.safeBytes), `${safeIds.length} ${t('devCount')}`, '#34d399'),
                stat(t('devCostly'), formatBytes(report.totals.costlyBytes), t('devCostlyTag'), '#fbbf24'),
                stat(t('devCount'), String(items.filter((item) => item.state === 'ready').length), `${report.totals.missing} ${t('devMissing')}`),
                stat(t('devFiles'), String(report.totals.files), formatBytes(report.totals.bytes)),
              ),

              result
                ? h(
                    Banner,
                    { tone: result.freedBytes > 0 ? 'ok' : 'warn', title: t('devDone').replace('{size}', formatBytes(result.freedBytes)).replace('{n}', String(result.results.length)) },
                    result.results
                      .filter((item) => !item.ok)
                      .slice(0, 3)
                      .map((item) => `${pickLabel(item.label, lang)}：${item.error ?? ''}`)
                      .join(' · '),
                  )
                : null,

              pathNotice
                ? h(Banner, { tone: pathNotice.tone ?? 'ok', title: pathNotice.text, children: null })
                : null,

              h(
                Card,
                null,
                h(CardHead, {
                  title: t('devCount'),
                  icon: h(FolderIcon, { size: 15 }),
                  right: h(
                    'div',
                    { className: 'swp-row' },
                    h(Button, { small: true, ghost: true, disabled: safeIds.length === 0, onClick: () => setSelected(new Set(safeIds)) }, t('devSelectSafe')),
                    h(Button, { small: true, ghost: true, disabled: selected.size === 0, onClick: () => setSelected(new Set()) }, t('devClearSel')),
                  ),
                }),
                h(
                  'div',
                  { className: 'swp-row', style: { gap: 8 } },
                  h(
                    'span',
                    { className: 'swp-muted', style: { flex: 1 } },
                    selected.size > 0 ? t('devSelected').replace('{n}', String(selected.size)).replace('{size}', formatBytes(selectedBytes)) : t('devHint').split('。')[0],
                  ),
                  h(Button, { primary: true, danger: true, disabled: selected.size === 0 || cleaning, onClick: () => setConfirm(true) }, h(TrashIcon, { size: 14 }), t('devClean')),
                ),
                h(
                  'div',
                  { className: 'swp-cache-list' },
                  items.length === 0
                    ? h('div', { className: 'swp-empty' }, t('devEmpty'))
                    : items.map((item) => {
                        const ready = item.state === 'ready'
                        const label = pickLabel(item.label, lang)
                        return h(
                          'div',
                          { key: item.id, className: 'swp-cache', 'data-risk': item.risk, 'data-state': item.state },
                          h('input', {
                            type: 'checkbox',
                            className: 'swp-check',
                            checked: selected.has(item.id),
                            disabled: !ready,
                            onChange: () => toggle(item.id),
                          }),
                          h(
                            'div',
                            { className: 'swp-cache-main' },
                            h(
                              'div',
                              { className: 'swp-cache-title' },
                              h('b', null, label),
                              h('span', { className: 'swp-tag' }, item.tool),
                              item.mode === 'command' ? h('span', { className: 'swp-tag', 'data-tone': 'allow', title: t('devCommandNote') }, t('devCommand')) : null,
                              item.risk === 'costly' ? h('span', { className: 'swp-tag', 'data-tone': 'inherited' }, t('devRiskCostly')) : h('span', { className: 'swp-tag', 'data-tone': 'allow' }, t('devRiskSafe')),
                            ),
                            h('div', { className: 'swp-cache-note' }, pickLabel(item.note, lang)),
                            item.path ? h('div', { className: 'swp-cache-path swp-mono', title: item.path }, item.path) : null,
                            item.pathInfo?.previous
                              ? h(
                                  'div',
                                  { className: 'swp-cache-path swp-mono', title: item.pathInfo.previous },
                                  `${t('devPathPrevious')} ${item.pathInfo.previous}`,
                                )
                              : null,
                            (() => {
                              const info = item.pathInfo ?? {}
                              if (!info.configurable) {
                                const reason = pickLabel(info.reason, lang) || t('devPathUnsupportedHint')
                                return h(
                                  'div',
                                  { className: 'swp-row', style: { gap: 6, marginTop: 2 } },
                                  h('span', { className: 'swp-tag', 'data-tone': 'inherited', title: reason }, t('devPathUnsupported')),
                                  h('span', { className: 'swp-muted', style: { fontSize: 11 } }, reason),
                                )
                              }
                              return h(
                                'div',
                                { className: 'swp-row', style: { gap: 6, marginTop: 2 } },
                                h(Button, { small: true, ghost: true, disabled: pathBusy, onClick: () => openPathEdit(item) }, t('devPathChange')),
                                info.override
                                  ? h(Button, { small: true, ghost: true, disabled: pathBusy, onClick: () => restorePath(item) }, t('devPathRestore'))
                                  : null,
                                info.override ? h('span', { className: 'swp-tag', 'data-tone': 'allow' }, t('devPathChanged')) : null,
                              )
                            })(),
                            ready ? null : h('div', { className: 'swp-cache-note' }, `${t('devBlocked')}：${item.reason ?? ''}`),
                          ),
                          h(
                            'div',
                            { className: 'swp-cache-meta' },
                            ready ? h('b', null, formatBytes(item.bytes)) : h('b', null, '—'),
                            ready ? h('span', null, `${item.files} ${t('devFiles')}`) : null,
                            ready ? h('span', null, `${t('devLast')} ${formatTime(item.lastTouched)}`) : null,
                          ),
                        )
                      }),
                ),
                missing.length > 0
                  ? h(
                      'p',
                      { className: 'swp-muted', style: { margin: 0, fontSize: 11.5 } },
                      `${t('devMissing')}：${missing.map((item) => pickLabel(item.label, lang)).join('、')}`,
                    )
                  : null,
              ),
            )
          : busy
            ? h('div', { className: 'swp-empty' }, h(Spinner, { label: t('devScanning') }))
            : h('div', { className: 'swp-empty' }, t('devNoReady')),

        pathEdit
          ? h(
              Modal,
              {
                title: t('devPathTitle'),
                icon: h(FolderIcon, { size: 15 }),
                onClose: closePathEdit,
                footer: [
                  h(Button, { key: 'cancel', ghost: true, disabled: pathBusy, onClick: closePathEdit }, t('devPathCancel')),
                  h(Button, { key: 'save', primary: true, disabled: pathBusy || !pathDir.trim(), onClick: applyPath }, pathBusy ? h(Spinner, { label: t('devPathSaving') }) : t('devPathSave')),
                ],
              },
              h('div', { className: 'swp-p' }, t('devPathIntro')),
              h(
                'div',
                { className: 'swp-find', 'data-tone': 'info' },
                h('div', { className: 'swp-find-head' }, h(FolderIcon, { size: 14 }), t('devPathCurrent')),
                h('div', { className: 'swp-find-body swp-mono', style: { wordBreak: 'break-all' } }, pathEdit.path ?? '—'),
                (() => {
                  const info = pathEdit.pathInfo ?? {}
                  if (info.env) {
                    return h('div', { className: 'swp-find-body' }, t('devPathEnvNote').replace('{name}', info.env))
                  }
                  if (info.home) {
                    return h('div', { className: 'swp-find-body' }, t('devPathHomeNote').replace('{name}', info.env ?? '').replace('{sub}', (info.sub ?? []).join('\\')))
                  }
                  return h('div', { className: 'swp-find-body' }, t('devPathIntro'))
                })(),
              ),
              h(
                'div',
                { className: 'swp-row', style: { gap: 8 } },
                h('input', {
                  className: 'swp-input',
                  value: pathDir,
                  spellCheck: false,
                  placeholder: 'D:\\caches\\…',
                  onChange: (event) => setPathDir(event.target.value),
                  onKeyDown: (event) => {
                    if (event.key === 'Enter' && !pathBusy && pathDir.trim()) applyPath()
                  },
                }),
                h(Button, { ghost: true, disabled: pathBusy, onClick: () => setPathPicker(true) }, h(FolderIcon, { size: 14 }), t('devPathBrowse')),
              ),
              pathError ? h('div', { className: 'swp-error' }, pathError) : null,

              pathPicker
                ? h(DirectoryPicker, {
                    open: pathPicker,
                    start: pathDir || pathEdit.path || '',
                    onPick: (picked) => {
                      setPathDir(picked)
                      setPathPicker(false)
                    },
                    onClose: () => setPathPicker(false),
                  })
                : null,
            )
          : null,

        confirm
          ? h(
              Modal,
              {
                title: t('devCleanTitle'),
                icon: h(TrashIcon, { size: 15 }),
                onClose: () => (cleaning ? null : setConfirm(false)),
                footer: [
                  h(Button, { key: 'cancel', ghost: true, disabled: cleaning, onClick: () => setConfirm(false) }, t('devCleanCancel')),
                  h(Button, { key: 'go', danger: true, disabled: cleaning, onClick: runClean }, cleaning ? h(Spinner, { label: t('devCleaning') }) : t('devCleanRun')),
                ],
              },
              h('div', { className: 'swp-p' }, t('devCleanIntro').replace('{n}', String(selectedItems.length))),
              h(
                'div',
                { className: 'swp-stat' },
                h('span', { className: 'swp-stat-label' }, t('devSafe')),
                h('span', { className: 'swp-stat-value' }, formatBytes(selectedBytes)),
              ),
              costlySelected.length > 0
                ? h(
                    'div',
                    { className: 'swp-error', style: { background: 'rgba(251,191,36,.08)', borderColor: 'rgba(251,191,36,.3)', color: '#fcd34d' } },
                    t('devCostlyWarning'),
                    costlySelected.map((item) => pickLabel(item.label, lang)).join('、'),
                  )
                : null,
              h(
                'div',
                { className: 'swp-table-wrap', style: { maxHeight: 220 } },
                h(
                  'table',
                  { className: 'swp-table' },
                  h(
                    'tbody',
                    null,
                    selectedItems.map((item) =>
                      h(
                        'tr',
                        { key: item.id },
                        h('td', null, h('code', { className: 'swp-mono' }, pickLabel(item.label, lang))),
                        h('td', null, h('span', { className: 'swp-tag', 'data-tone': item.risk === 'costly' ? 'inherited' : 'allow' }, item.risk === 'costly' ? t('devRiskCostly') : t('devRiskSafe'))),
                        h('td', { style: { textAlign: 'right' } }, formatBytes(item.bytes)),
                      ),
                    ),
                  ),
                ),
              ),
              h('p', { className: 'swp-muted', style: { margin: 0 } }, t('devCleanRule')),
            )
          : null,
      )
    }

    function stat(label, value, hint, color) {
      return h(
        'div',
        { className: 'swp-stat', key: label },
        h('span', { className: 'swp-stat-label' }, label),
        h('span', { className: 'swp-stat-value', style: color ? { color } : undefined }, value),
        h('span', { className: 'swp-stat-hint' }, hint),
      )
    }

    function pickLabel(field, lang) {
      if (!field) return ''
      if (typeof field === 'string') return field
      return field[lang] ?? field.zh ?? field.en ?? ''
    }

    function categoryLabel(report, id, lang) {
      const group = (report.groups ?? []).find((entry) => entry.id === id)
      if (group) return pickLabel(group.label, lang)
      return id
    }

    /* --------------------------------------------------------- session module */

    let getTranslator = () => (key) => key

    /** Session-menu requests: the menu item only records a request, the overlay dialog owns the flow. */
    const deleteRequest = {
      current: null,
      listeners: new Set(),
      push(request) {
        this.current = request
        this.notify()
      },
      clear() {
        this.current = null
        this.notify()
      },
      subscribe(listener) {
        this.listeners.add(listener)
        return () => this.listeners.delete(listener)
      },
      notify() {
        for (const listener of [...this.listeners]) {
          try {
            listener()
          } catch {
            // ignore listener failures
          }
        }
      },
    }

    function useDeleteRequest() {
      const [, bump] = useState(0)
      useEffect(() => deleteRequest.subscribe(() => bump((value) => value + 1)), [])
      return deleteRequest.current
    }

    /** Fires when the bin changed elsewhere (the session menu deletes without the module open). */
    const trashBus = {
      listeners: new Set(),
      subscribe(listener) {
        this.listeners.add(listener)
        return () => this.listeners.delete(listener)
      },
      notify() {
        for (const listener of [...this.listeners]) {
          try {
            listener()
          } catch {
            // ignore listener failures
          }
        }
      },
    }

    function DeleteSessionMenuItem(props) {
      const [, setMenuOpen] = props.useMenuOpenState()
      const t = getTranslator()
      return h(
        'button',
        {
          type: 'button',
          role: 'menuitem',
          className: 'swp-menu-item',
          onClick: () => {
            setMenuOpen(false)
            deleteRequest.push({ sessionId: props.sessionId, title: props.displayTitle })
          },
        },
        h(TrashIcon, { size: 14 }),
        h('span', null, t('sessDeleteMenu')),
      )
    }

    function DeleteSessionDialog({ sessions }) {
      const request = useDeleteRequest()
      const [busy, setBusy] = useState(false)
      const [error, setError] = useState(null)
      const t = getTranslator()
      if (!request) return null
      const close = () => {
        if (busy) return
        setError(null)
        deleteRequest.clear()
      }
      const confirm = async () => {
        setBusy(true)
        setError(null)
        try {
          await api.sessionDelete({ sessionId: request.sessionId, title: request.title })
          deleteRequest.clear()
          trashBus.notify()
          try {
            await sessions?.refresh?.()
          } catch {
            // a refresh failure must not undo the move
          }
        } catch (err) {
          setError(String(err?.message ?? err))
        } finally {
          setBusy(false)
        }
      }
      return h(
        Modal,
        {
          title: t('sessDeleteTitle'),
          icon: h(TrashIcon, { size: 16 }),
          onClose: close,
          footer: h(
            React.Fragment,
            null,
            h(Button, { ghost: true, disabled: busy, onClick: close }, t('sessDeleteCancel')),
            h(Button, { danger: true, disabled: busy, onClick: confirm }, busy ? t('sessDeleting') : t('sessDeleteRun')),
          ),
        },
        h('p', { className: 'swp-muted' }, t('sessDeleteIntro')),
        h('div', { className: 'swp-kv' }, h('span', null, t('sessDeleteTarget')), h('b', null, request.title || request.sessionId)),
        h('p', { className: 'swp-muted' }, t('sessDeleteWorkdir')),
        error ? h(Banner, { tone: 'error', title: t('sessFailed') }, error) : null,
      )
    }

    function SessionTrashModule({ onSignal }) {
      const { t } = useWorkbench()
      const [report, setReport] = useState(null)
      const [busy, setBusy] = useState(false)
      const [error, setError] = useState(null)
      const [notice, setNotice] = useState(null)
      const [expanded, setExpanded] = useState(null)
      const [confirm, setConfirm] = useState(null)
      const [working, setWorking] = useState(null)

      const load = useCallback(async () => {
        setBusy(true)
        setError(null)
        try {
          setReport(await api.sessionTrash())
        } catch (err) {
          setError(String(err?.message ?? err))
        } finally {
          setBusy(false)
        }
      }, [])

      useEffect(() => {
        load()
      }, [load])

      useEffect(() => trashBus.subscribe(() => load()), [load])

      useEffect(() => {
        if (!onSignal) return
        const count = report?.count ?? 0
        onSignal(count > 0 ? { tone: 'warn', text: String(count) } : { tone: 'ok', text: '0' })
      }, [report?.count, onSignal])

      const restore = async (entry) => {
        setWorking(entry.sessionId)
        setError(null)
        try {
          await api.sessionRestore({ sessionId: entry.sessionId })
          setNotice(t('sessRestored', { title: entry.title || entry.sessionId }))
          await load()
        } catch (err) {
          setError(String(err?.message ?? err))
        } finally {
          setWorking(null)
        }
      }

      const purge = async (target) => {
        setConfirm(null)
        setWorking(target?.sessionId ?? 'all')
        setError(null)
        try {
          const result = target ? await api.sessionPurge({ sessionId: target.sessionId }) : await api.sessionPurge({ all: true })
          const freed = formatBytes(result.bytes ?? 0)
          setNotice(target ? t('sessPurged', { size: freed }) : t('sessPurgedAll', { size: freed }))
          await load()
        } catch (err) {
          setError(String(err?.message ?? err))
        } finally {
          setWorking(null)
        }
      }

      const entries = report?.entries ?? []

      return h(
        'div',
        { className: 'swp-main' },
        h(
          Card,
          null,
          h(CardHead, {
            title: t('sessTrashHead'),
            icon: h(RecycleIcon, { size: 16 }),
            right: h(
              'div',
              { className: 'swp-row' },
              h(Button, { small: true, ghost: true, onClick: load, disabled: busy }, t('sessRefresh')),
              h(Button, { small: true, danger: true, onClick: () => setConfirm({ kind: 'all' }), disabled: busy || entries.length === 0 }, t('sessPurgeAll')),
            ),
          }),
          h('p', { className: 'swp-muted' }, t('sessTrashHint')),
          report
            ? h(
                'div',
                { className: 'swp-stats' },
                stat(t('sessBinCount'), String(report.count ?? 0)),
                stat(t('sessSize'), formatBytes(report.bytes ?? 0)),
              )
            : null,
          error ? h(Banner, { tone: 'error', title: t('sessFailed') }, error) : null,
          notice ? h(Banner, { tone: 'ok', title: notice }) : null,
          busy && !report ? h(Spinner, { label: t('pickerLoading') }) : null,
          entries.length === 0 && report && !busy ? h('p', { className: 'swp-muted' }, t('sessEmpty')) : null,
          entries.length > 0
            ? h(
                'div',
                { className: 'swp-trash-list' },
                entries.map((entry) => renderTrashRow(entry)),
              )
            : null,
        ),
        confirm
          ? h(
              Modal,
              {
                title: confirm.kind === 'all' ? t('sessPurgeAllTitle') : t('sessPurgeTitle'),
                icon: h(TrashIcon, { size: 16 }),
                onClose: () => setConfirm(null),
                footer: h(
                  React.Fragment,
                  null,
                  h(Button, { ghost: true, onClick: () => setConfirm(null) }, t('sessDeleteCancel')),
                  h(Button, { danger: true, onClick: () => purge(confirm.kind === 'all' ? null : confirm.entry) }, t('sessPurge')),
                ),
              },
              h('p', { className: 'swp-muted' }, confirm.kind === 'all' ? t('sessPurgeAllIntro') : t('sessPurgeIntro')),
              confirm.kind === 'all'
                ? h('div', { className: 'swp-kv' }, h('span', null, t('sessCount', { count: entries.length })), h('b', null, formatBytes(report?.bytes ?? 0)))
                : h('div', { className: 'swp-kv' }, h('span', null, t('sessDeleteTarget')), h('b', null, confirm.entry.title || confirm.entry.sessionId)),
            )
          : null,
      )

      function renderTrashRow(entry) {
        const open = expanded === entry.sessionId
        const title = entry.title || entry.logTitle || t('sessTitleFallback')
        return h(
          'div',
          { className: 'swp-trash', key: entry.sessionId, 'data-open': open ? '1' : undefined },
          h(
            'div',
            { className: 'swp-trash-main' },
            h(
              'div',
              { className: 'swp-trash-head' },
              h('b', { className: 'swp-trash-title' }, title),
              entry.intact === false ? h('span', { className: 'swp-tag', 'data-tone': 'warn' }, t('sessMissing')) : null,
              h('span', { className: 'swp-trash-size swp-mono' }, formatBytes(entry.bytes ?? 0)),
            ),
            h(
              'div',
              { className: 'swp-trash-meta' },
              h('span', null, t('sessWorkspace') + '：' + (entry.workspacePath || entry.workspaceTitle || '—')),
              h('span', null, t('sessDeletedAt') + '：' + formatTime(entry.deletedAt)),
              h('span', null, t('sessLastActive') + '：' + formatTime(entry.updatedAt ?? entry.createdAt)),
            ),
            h(
              'div',
              { className: 'swp-row', style: { marginTop: 8 } },
              h(Button, { small: true, ghost: true, onClick: () => setExpanded(open ? null : entry.sessionId) }, open ? t('sessClose') : t('sessOpen')),
              h(Button, { small: true, primary: true, onClick: () => restore(entry), disabled: working === entry.sessionId }, working === entry.sessionId ? t('sessRestoring') : t('sessRestore')),
              h(Button, { small: true, danger: true, onClick: () => setConfirm({ kind: 'one', entry }), disabled: working === entry.sessionId }, t('sessPurge')),
            ),
          ),
          open
            ? h(
                'div',
                { className: 'swp-trash-detail' },
                h('div', { className: 'swp-kv' }, h('span', null, t('sessDetail')), h('b', null, entry.sessionId)),
                h('div', { className: 'swp-kv' }, h('span', null, t('sessEvents')), h('b', null, String(entry.events ?? '—'))),
                h('div', { className: 'swp-kv' }, h('span', null, t('sessTurns')), h('b', null, String(entry.turns ?? '—'))),
                h('div', { className: 'swp-kv' }, h('span', null, t('sessCreatedAt')), h('b', null, formatTime(entry.createdAt))),
                h('div', { className: 'swp-kv' }, h('span', null, t('sessWorkspace')), h('b', { className: 'swp-mono' }, entry.workspacePath || entry.cwd || '—')),
                entry.preview ? h('div', { className: 'swp-kv swp-kv-block' }, h('span', null, t('sessPreview')), h('p', { className: 'swp-muted' }, entry.preview)) : null,
              )
            : null,
        )
      }
    }

    /* -------------------------------------------------------------- workbench */

    function Workbench() {
      const { t, env } = useWorkbench()
      const [page, setPage] = useLocalPage('acl')
      const [signals, setSignals] = useState({})
      const signal = useCallback((id, value) => {
        setSignals((prev) => {
          const current = prev[id]
          if (current && current.tone === value.tone && current.text === value.text) return prev
          return { ...prev, [id]: value }
        })
      }, [])

      const aclSignal = signals.acl ?? { tone: 'idle', text: '—' }
      const tempSignal = signals.temp ?? { tone: 'idle', text: '—' }
      const devSignal = signals.dev ?? { tone: 'idle', text: '—' }
      const sessionsSignal = signals.sessions ?? { tone: 'idle', text: '—' }

      return h(
        'div',
        { className: 'swp-page' },
        h(
          'header',
          { className: 'swp-head' },
          h('div', { className: 'swp-mark' }, h(BroomIcon, { size: 19 })),
          h(
            'div',
            { className: 'swp-head-txt' },
            h('div', { className: 'swp-title' }, t('panel')),
            h('div', { className: 'swp-sub' }, t('subtitle')),
          ),
          h('span', { className: 'swp-spacer' }),
          h(
            'div',
            { className: 'swp-chips' },
            h('span', { className: 'swp-chip' }, env?.isWindows ? t('envWindows') : (env?.platform ?? '—')),
            env?.tempRoot ? h('span', { className: 'swp-chip', title: env.tempRoot }, `${t('envTemp')} `, h('b', null, shortenPath(env.tempRoot))) : null,
            env?.dshHome ? h('span', { className: 'swp-chip', title: env.dshHome }, `${t('envHome')} `, h('b', null, shortenPath(env.dshHome))) : null,
          ),
        ),
        h(
          'div',
          { className: 'swp-body' },
          h(
            'nav',
            { className: 'swp-rail' },
            railButton({
              active: page === 'acl',
              icon: h(ShieldIcon, { size: 16 }),
              name: t('modAcl'),
              hint: t('modAclHint'),
              badge: aclSignal.tone === 'idle' ? null : aclSignal,
              onClick: () => setPage('acl'),
            }),
            railButton({
              active: page === 'temp',
              icon: h(BroomIcon, { size: 16 }),
              name: t('modTemp'),
              hint: t('modTempHint'),
              badge: tempSignal.tone === 'idle' ? null : tempSignal,
              onClick: () => setPage('temp'),
            }),
            railButton({
              active: page === 'dev',
              icon: h(CacheIcon, { size: 16 }),
              name: t('modDev'),
              hint: t('modDevHint'),
              badge: devSignal.tone === 'idle' ? null : devSignal,
              onClick: () => setPage('dev'),
            }),
            railButton({
              active: page === 'sessions',
              icon: h(RecycleIcon, { size: 16 }),
              name: t('modSessions'),
              hint: t('modSessionsHint'),
              badge: sessionsSignal.tone === 'idle' ? null : sessionsSignal,
              onClick: () => setPage('sessions'),
            }),
            h('div', { className: 'swp-rail-note' }, t('railMore')),
          ),
          h(
            'main',
            { className: 'swp-main' },
            page === 'acl'
              ? h(AclModule, { onSignal: (value) => signal('acl', value) })
              : page === 'temp'
                ? h(TempModule, { onSignal: (value) => signal('temp', value) })
              : page === 'dev'
                ? h(DevModule, { onSignal: (value) => signal('dev', value) })
                : h(SessionTrashModule, { onSignal: (value) => signal('sessions', value) }),
          ),
        ),
      )
    }

    function railButton({ active, icon, name, hint, badge, onClick }) {
      return h(
        'button',
        { type: 'button', className: 'swp-rail-btn', 'data-active': active ? '1' : undefined, onClick },
        h('span', { className: 'swp-rail-ico' }, icon),
        h(
          'span',
          { className: 'swp-rail-txt' },
          h('span', { className: 'swp-rail-name' }, name),
          h('span', { className: 'swp-rail-hint' }, hint),
          badge ? h('span', { className: 'swp-rail-badge', 'data-tone': badge.tone }, badge.text) : null,
        ),
      )
    }

    function shortenPath(target) {
      const text = String(target ?? '')
      if (text.length <= 34) return text
      const head = text.slice(0, 12)
      const tail = text.slice(-18)
      return `${head}…${tail}`
    }

    /* ------------------------------------------------------------------ shell */

    function Shell({ makeTranslator }) {
      const [env, setEnv] = useState(null)
      const [envError, setEnvError] = useState(null)

      useEffect(() => {
        let alive = true
        api.state()
          .then((data) => {
            if (alive) setEnv(data)
          })
          .catch((cause) => {
            if (alive) setEnvError(String(cause?.message ?? cause))
          })
        return () => {
          alive = false
        }
      }, [])

      const value = useMemo(() => {
        const tr = makeTranslator()
        return { t: tr, lang: tr.lang ?? 'en', api, env }
      }, [makeTranslator, env])

      return h(
        WorkbenchContext.Provider,
        { value },
        envError ? h('div', { className: 'swp-page' }, h('div', { className: 'swp-main' }, h(Banner, { tone: 'error', title: 'Host 未响应' }, envError))) : h(Workbench, null),
      )
    }

    const StudioIcon = (props) => {
      const size = Number(props?.size) || 18
      return h(BroomIcon, { size })
    }

    return {
      inject: ['slots', 'locale', 'sessions'],
      apply(ctx) {
        ensureStyles()

        const makeTranslator = () => {
          let language = 'en'
          try {
            const active = String(ctx.locale.getSnapshot()?.active ?? '').toLowerCase()
            language = active.startsWith('zh') ? 'zh' : 'en'
          } catch {
            language = 'en'
          }
          const dictionary = TEXT[language] ?? TEXT.en
          const tr = (key, vars) => {
            let text = dictionary[key] ?? TEXT.en[key] ?? key
            if (vars && typeof vars === 'object') {
              for (const [name, value] of Object.entries(vars)) text = text.split(`{${name}}`).join(String(value))
            }
            return text
          }
          tr.lang = language
          return tr
        }

        ctx.slots.inject('main', function* () {
          yield ctx.slots.register({ name: 'main', key: PANEL_ID }, () => h(Shell, { makeTranslator }))
        })

        getTranslator = () => makeTranslator()

        ctx.slots.inject('sidebar.workspaces.session.menu.item', () =>
          ctx.slots.register(
            {
              name: 'sidebar.workspaces.session.menu.item',
              id: 'dsh-sweeper-session-delete',
              order: 40,
              label: () => getTranslator()('sessDeleteMenu'),
            },
            DeleteSessionMenuItem,
          ),
        )

        ctx.slots.inject('shell.overlay', () =>
          ctx.slots.register(
            { name: 'shell.overlay', id: 'dsh-sweeper-session-delete-confirm' },
            () => h(DeleteSessionDialog, { sessions: ctx.sessions }),
          ),
        )

        ctx.slots.inject('sidebar.panellist', () =>
          ctx.slots.register(
            {
              name: 'sidebar.panellist',
              id: PANEL_ID,
              order: 13,
              label: () => makeTranslator()('panel'),
            },
            StudioIcon,
          ),
        )
      },
    }
  },
})
