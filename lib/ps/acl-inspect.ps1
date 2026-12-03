# DSH Sweeper - directory ACL inspection.
#
# Reads one directory's effective DACL plus the explicit ACEs of its ancestors,
# and reports every rule that can block non-sandbox tooling:
#
#   (D;CI;0x40;;;WD)   deny Everyone FILE_DELETE_CHILD, inherited by children
#
# Only the world SID (WD / S-1-1-0) is interesting. The sandbox's own
# capability SIDs (S-1-4-*) are intentional confinement and are reported as
# informational context, never as a problem.
#
# Input  : $env:DSH_SWEEPER_PATH
# Output : JSON written by Out-Json

$targetPath = $env:DSH_SWEEPER_PATH
$sidType = [System.Security.Principal.SecurityIdentifier]
$deleteChild = 0x40
$everyoneSid = 'S-1-1-0'

$result = [ordered]@{
  ok         = $true
  path       = $targetPath
  exists     = $false
  isDir      = $false
  isReparse  = $false
  sddl       = ''
  owner      = ''
  ownerSid   = ''
  userSid    = ''
  isAdmin    = $false
  rules      = @()
  ancestors  = @()
  integrity  = [ordered]@{ available = $false; level = ''; flags = 0; mask = 0; error = $null }
  error      = $null
}

# Integrity label probe: the mandatory label lives in the SACL and PowerShell's
# Get-Acl does not expose it (Get-Acl -Audit needs SeSecurityPrivilege). A tiny
# interop call reads LABEL_SECURITY_INFORMATION, which normal users may read.
$labelSource = @'
using System;
using System.Runtime.InteropServices;

public static class DshSweeperLabel
{
    [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    private static extern uint GetNamedSecurityInfoW(string name, int type, uint info,
        IntPtr owner, IntPtr group, IntPtr dacl, IntPtr sacl, out IntPtr sd);

    [DllImport("advapi32.dll", SetLastError = true)]
    private static extern bool GetSecurityDescriptorSacl(IntPtr sd, out int present,
        out IntPtr sacl, out int def);

    [DllImport("advapi32.dll", SetLastError = true)]
    private static extern bool GetAce(IntPtr acl, uint index, out IntPtr ace);

    [DllImport("advapi32.dll", SetLastError = true)]
    private static extern IntPtr GetSidSubAuthority(IntPtr sid, uint index);

    [StructLayout(LayoutKind.Sequential)]
    private struct AceHeader { public byte AceType; public byte AceFlags; public ushort AceSize; }

    public static string Probe(string path)
    {
        IntPtr sd, sacl;
        int present, def;
        const uint LABEL_SECURITY_INFORMATION = 0x10;
        uint rc = GetNamedSecurityInfoW(path, 1, LABEL_SECURITY_INFORMATION,
            IntPtr.Zero, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero, out sd);
        if (rc != 0) return "ERR:" + rc;
        if (!GetSecurityDescriptorSacl(sd, out present, out sacl, out def)) return "ERR:2";
        if (present == 0 || sacl == IntPtr.Zero) return "NONE";
        for (uint i = 0; i < 64; i++)
        {
            IntPtr ace;
            if (!GetAce(sacl, i, out ace)) break;
            AceHeader header = (AceHeader)Marshal.PtrToStructure(ace, typeof(AceHeader));
            if (header.AceType != 0x11) continue; // SYSTEM_MANDATORY_LABEL_ACE_TYPE
            IntPtr sid = new IntPtr(ace.ToInt64() + 8);
            byte count = Marshal.ReadByte(sid, 1);
            IntPtr sub = GetSidSubAuthority(sid, (uint)(count - 1));
            int rid = Marshal.ReadInt32(sub);
            string level =
                rid == 0x1000 ? "low" :
                rid == 0x2000 ? "medium" :
                rid == 0x3000 ? "high" :
                rid == 0x4000 ? "system" : "0x" + rid.ToString("x");
            int mask = Marshal.ReadInt32(new IntPtr(ace.ToInt64() + 4));
            return level + ":" + header.AceFlags.ToString() + ":" + mask.ToString();
        }
        return "NONE";
    }
}
'@

function Get-RuleList {
    param($Acl, [bool]$ExplicitOnly)
    $out = @()
    foreach ($rule in $Acl.GetAccessRules($true, $false, $sidType)) {
        if ($ExplicitOnly -and $rule.IsInherited) { continue }
        $deny = $rule.AccessControlType -eq [System.Security.AccessControl.AccessControlType]::Deny
        $account = $null
        try { $account = $rule.IdentityReference.Translate([System.Security.Principal.NTAccount]).Value } catch { $account = '' }
        $out += [ordered]@{
            deny             = $deny
            sid              = $rule.IdentityReference.Value
            account          = [string]$account
            rights           = [int64]$rule.FileSystemRights
            deleteChild      = ([int64]$rule.FileSystemRights -band $deleteChild) -ne 0
            containerInherit = [bool]($rule.InheritanceFlags -band [System.Security.AccessControl.InheritanceFlags]::ContainerInherit)
            objectInherit    = [bool]($rule.InheritanceFlags -band [System.Security.AccessControl.InheritanceFlags]::ObjectInherit)
            noPropagate      = [bool]($rule.PropagationFlags -band [System.Security.AccessControl.PropagationFlags]::NoPropagateInherit)
            inherited        = [bool]$rule.IsInherited
        }
    }
    return $out
}

try {
    $result.userSid = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value
    $principal = New-Object System.Security.Principal.WindowsPrincipal([System.Security.Principal.WindowsIdentity]::GetCurrent())
    $result.isAdmin = $principal.IsInRole([System.Security.Principal.WindowsBuiltInRole]::Administrator)

    if (-not (Test-Path -LiteralPath $targetPath)) {
        $result.ok = $true
        Out-Json $result
        exit 0
    }

    $item = Get-Item -LiteralPath $targetPath -Force
    $result.exists = $true
    $result.isDir = [bool]$item.PSIsContainer
    $result.isReparse = [bool]($item.Attributes -band [System.IO.FileAttributes]::ReparsePoint)

    $acl = Get-Acl -LiteralPath $targetPath
    $result.sddl = [string]$acl.Sddl
    $result.owner = [string]$acl.Owner
    try {
        $result.ownerSid = (New-Object System.Security.Principal.NTAccount($acl.Owner)).Translate($sidType).Value
    } catch {
        $result.ownerSid = ''
    }
    $result.rules = @(Get-RuleList -Acl $acl -ExplicitOnly $false)

    try {
        if (-not ('DshSweeperLabel' -as [type])) { Add-Type -TypeDefinition $labelSource }
        $probe = [DshSweeperLabel]::Probe($targetPath)
        if ($probe -eq 'NONE') {
            $result.integrity = [ordered]@{ available = $true; level = 'unset'; flags = 0; mask = 0; error = $null }
        } elseif ($probe.StartsWith('ERR')) {
            $result.integrity = [ordered]@{ available = $false; level = ''; flags = 0; mask = 0; error = $probe }
        } else {
            $parts = $probe.Split(':')
            $result.integrity = [ordered]@{
                available = $true
                level     = $parts[0]
                flags     = [int]$parts[1]
                mask      = [int]$parts[2]
                error     = $null
            }
        }
    } catch {
        $result.integrity = [ordered]@{ available = $false; level = ''; flags = 0; mask = 0; error = $_.Exception.Message }
    }

    # Ancestors: only directories that carry the offending ACE *explicitly* are
    # actionable there; an inherited copy above means the source is higher up.
    $parent = Split-Path -Path $targetPath -Parent
    $depth = 0
    while ($parent -and $depth -lt 40) {
        try {
            if (Test-Path -LiteralPath $parent) {
                $parentAcl = Get-Acl -LiteralPath $parent
                $hits = @()
                foreach ($rule in @(Get-RuleList -Acl $parentAcl -ExplicitOnly $true)) {
                    if ($rule.deny -and $rule.deleteChild -and $rule.sid -eq $everyoneSid) { $hits += $rule }
                }
                if ($hits.Count -gt 0) {
                    $result.ancestors += [ordered]@{ path = $parent; rules = $hits }
                }
            }
        } catch { }
        $next = Split-Path -Path $parent -Parent
        if (-not $next -or $next -eq $parent) { break }
        $parent = $next
        $depth++
    }
} catch {
    $result.ok = $false
    $result.error = $_.Exception.Message
}

Out-Json $result
