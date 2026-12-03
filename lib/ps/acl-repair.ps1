# DSH Sweeper - remove the offending world-SID deny ACE.
#
# Repair primitive, per directory:
#   icacls <dir> /remove:d *S-1-1-0        (add /T to sweep the subtree)
#
# Why not /reset: it rewrites the whole DACL and throws away inheritance and
# custom grants. Why the SID and not "Everyone": the account name is localized,
# the SID is not. icacls cannot remove the sandbox's capability ACEs
# (S-1-4-*): those are left untouched on purpose.
#
# Optional: reset a Low mandatory integrity label left behind by the sandbox
#   icacls <dir> /setintegritylevel (OI)(CI)M
#
# Input  : $env:DSH_SWEEPER_TARGETS (JSON array of absolute paths)
#          $env:DSH_SWEEPER_RECURSIVE ('1' | '0')
#          $env:DSH_SWEEPER_FIX_INTEGRITY ('1' | '0')
# Output : JSON written by Out-Json

$rawTargets = $env:DSH_SWEEPER_TARGETS
$targets = @()
if ($rawTargets) { $targets = @($rawTargets | ConvertFrom-Json) }
$recursive = $env:DSH_SWEEPER_RECURSIVE -eq '1'
$fixIntegrity = $env:DSH_SWEEPER_FIX_INTEGRITY -eq '1'

$results = @()
foreach ($target in $targets) {
    $entry = [ordered]@{
        path             = [string]$target
        ok               = $false
        before           = ''
        after            = ''
        changed          = $false
        exitCode         = 0
        icacls           = ''
        integrityOutput  = ''
        error            = $null
    }
    try {
        if (-not (Test-Path -LiteralPath $target)) { throw "目录不存在：$target" }
        $entry.before = [string](Get-Acl -LiteralPath $target).Sddl

        $removeArgs = @($target, '/remove:d', '*S-1-1-0')
        if ($recursive) { $removeArgs += '/T' }
        $removeText = (& icacls.exe @removeArgs 2>&1 | Out-String).Trim()
        $entry.exitCode = $LASTEXITCODE
        if ($removeText.Length -gt 4000) { $removeText = $removeText.Substring(0, 4000) }
        $entry.icacls = $removeText

        $entry.after = [string](Get-Acl -LiteralPath $target).Sddl
        $entry.changed = $entry.before -ne $entry.after

        if ($fixIntegrity) {
            $labelArgs = @($target, '/setintegritylevel', '(OI)(CI)M')
            if ($recursive) { $labelArgs += '/T' }
            $labelText = (& icacls.exe @labelArgs 2>&1 | Out-String).Trim()
            if ($labelText.Length -gt 2000) { $labelText = $labelText.Substring(0, 2000) }
            $entry.integrityOutput = $labelText
        }
        $entry.ok = $true
    } catch {
        $entry.ok = $false
        $entry.error = $_.Exception.Message
    }
    $results += $entry
}

Out-Json ([ordered]@{
    ok           = $true
    recursive    = $recursive
    fixIntegrity = $fixIntegrity
    targets      = $results
})
