[CmdletBinding()]
param(
  [string]$Vault = '',
  [string]$Version = 'latest',
  [switch]$Pre,
  [string]$Edition = 'orbit',
  [switch]$WithNetwork,
  [string]$Offline = '',
  [switch]$DryRun,
  [switch]$Uninstall,
  [switch]$Yes,
  [switch]$Downgrade,
  [switch]$TeamVault
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

$Editions = [ordered]@{
  orbit = [ordered]@{
    Repo = 'Orbit-Labs-AI/Orbit-in-Obsidian'
    Product = 'Orbit in Obsidian'
    TagPrefix = 'orbit-v'
    Plugins = @('orbit')
    Refuses = @('orbit-identity', 'orbit-board', 'orbit-decisions', 'orbit-comments', 'orbit-notify', 'orbit-sync', 'orbit-projects', 'orbit-tweet-card', 'orbit-split-explorer', 'orbit-diagrams', 'orbit-personal', 'orbit-pdf', 'orbit-collab')
    Other = ''
  }
  team = [ordered]@{
    Repo = 'Orbit-Labs-AI/Orbit-in-Obsidian'
    Product = 'Orbit in Obsidian Team'
    TagPrefix = 'orbit-collab-v'
    Plugins = @('orbit-identity', 'orbit-board', 'orbit-decisions', 'orbit-comments', 'orbit-notify', 'orbit-sync', 'orbit-projects', 'orbit-tweet-card', 'orbit-split-explorer', 'orbit-diagrams')
    Refuses = @('orbit-personal', 'orbit-pdf')
    Other = 'personal'
    RefusesEnabled = @('orbit')
  }
  personal = [ordered]@{
    Repo = 'Orbit-Labs-AI/Orbit-in-Obsidian'
    Product = 'Orbit in Obsidian Personal'
    TagPrefix = 'orbit-personal-v'
    Plugins = @('orbit-personal', 'orbit-board', 'orbit-notify', 'orbit-split-explorer', 'orbit-diagrams', 'orbit-pdf', 'orbit-projects', 'orbit-tweet-card')
    DefaultPlugins = @('orbit-personal', 'orbit-board', 'orbit-notify', 'orbit-split-explorer', 'orbit-diagrams', 'orbit-pdf')
    Refuses = @('orbit-identity', 'orbit-sync', 'orbit-decisions', 'orbit-comments')
    Other = 'team'
    RefusesEnabled = @('orbit')
  }
}
$PinnedRelease = ''
$Bundled = $false
$BuildFiles = @('manifest.json', 'styles.css', 'main.js')
$Checksums = 'SHA256SUMS'
$ApiDefault = 'https://api.github.com'
$WebDefault = 'https://github.com'
$ApiBase = if ($env:ORBIT_INSTALL_API) { $env:ORBIT_INSTALL_API } else { $ApiDefault }
$WebBase = if ($env:ORBIT_INSTALL_WEB) { $env:ORBIT_INSTALL_WEB } else { $WebDefault }
$Utf8 = New-Object System.Text.UTF8Encoding($false)

if (-not ('OrbitInstallFiles' -as [type])) {
  Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using Microsoft.Win32.SafeHandles;

public static class OrbitInstallFiles {
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  private static extern bool MoveFileEx(string source, string target, uint flags);

  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  private static extern SafeFileHandle CreateFile(string name, uint access, uint share, IntPtr security, uint disposition, uint flags, IntPtr template);

  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  private static extern uint GetFinalPathNameByHandle(SafeFileHandle file, StringBuilder path, uint size, uint flags);

  [StructLayout(LayoutKind.Sequential)]
  private struct FileAttributeTagInfo {
    public uint FileAttributes;
    public uint ReparseTag;
  }

  [DllImport("kernel32.dll", SetLastError = true)]
  private static extern bool GetFileInformationByHandleEx(SafeFileHandle file, int type, out FileAttributeTagInfo info, uint size);

  public static bool IsCloudPlaceholder(string name) {
    using (SafeFileHandle file = CreateFile(name, 0, 7, IntPtr.Zero, 3, 0x02000000 | 0x00200000, IntPtr.Zero)) {
      FileAttributeTagInfo info;
      if (file.IsInvalid || !GetFileInformationByHandleEx(file, 9, out info, (uint)Marshal.SizeOf(typeof(FileAttributeTagInfo))))
        throw new Win32Exception(Marshal.GetLastWin32Error());
      return (info.ReparseTag & ~0x0000F000u) == 0x9000001Au;
    }
  }

  public static string DirectoryPath(string name) {
    if (name.Length > Path.GetPathRoot(name).Length) name = name.TrimEnd('\\');
    using (SafeFileHandle dir = CreateFile(name, 0, 7, IntPtr.Zero, 3, 0x02000000, IntPtr.Zero)) {
      if (dir.IsInvalid) throw new Win32Exception(Marshal.GetLastWin32Error());
      StringBuilder buffer = new StringBuilder(32768);
      uint length = GetFinalPathNameByHandle(dir, buffer, (uint)buffer.Capacity, 0);
      if (length == 0 || length >= buffer.Capacity) throw new Win32Exception(Marshal.GetLastWin32Error());
      string path = buffer.ToString();
      if (path.StartsWith(@"\\?\UNC\", StringComparison.OrdinalIgnoreCase)) path = @"\\" + path.Substring(8);
      else if (path.StartsWith(@"\\?\", StringComparison.Ordinal)) path = path.Substring(4);
      string root = Path.GetPathRoot(path);
      if (String.IsNullOrEmpty(root)) throw new IOException("Cannot identify the volume of " + name);
      return path.Length > root.Length ? path.TrimEnd('\\') : root;
    }
  }

  public static void Replace(string source, string target) {
    if (!MoveFileEx(source, target, 1)) throw new Win32Exception(Marshal.GetLastWin32Error());
  }
}
'@
}

class InstallStop : System.Exception {
  [int]$Code
  InstallStop([string]$m, [int]$c) : base($m) { $this.Code = $c }
}

function Stop-Install([string]$m, [int]$c = 1) { throw [InstallStop]::new($m, $c) }
function Stop-U([string]$m, [int]$c = 1) { if ($script:Installing) { Stop-Install $m $c }; Stop-Install "$m Nothing was changed." $c }
function Stop-FileError([string]$Path, [System.Exception]$Cause) {
  Stop-U "Cannot access $Path ($($Cause.GetBaseException().Message)). Close Obsidian and run the installer again."
}
function Say([string]$t) { Write-Host $t }
function P { [System.IO.Path]::Combine([string[]]$args) }
function Has([string]$p, [string]$t = 'Any') { Test-Path -LiteralPath $p -PathType $t }
function Mkdir([string]$p) { [System.IO.Directory]::CreateDirectory($p) | Out-Null }
function Rm-Quiet([string]$p) { if (Has $p) { Remove-Item -LiteralPath $p -Force -ErrorAction SilentlyContinue } }
function Rm-Empty([string]$p) {
  try { if ((Has $p) -and -not (Get-ChildItem -LiteralPath $p -Force)) { [System.IO.Directory]::Delete($p) } }
  catch { Write-Warning "Could not remove the empty folder $p." }
}
function Real-Dir([string]$p) {
  $full = (Get-Item -LiteralPath $p -Force).FullName
  try { [OrbitInstallFiles]::DirectoryPath($full) }
  catch {
    if ($full.Length -gt [System.IO.Path]::GetPathRoot($full).Length) { return $full.TrimEnd('\') }
    return $full
  }
}
function Read-Json([string]$p) { ConvertFrom-Json -InputObject ([System.IO.File]::ReadAllText($p, $Utf8)) }
function Staged-Name([string]$d) { P $d ('.orbit-new.' + [guid]::NewGuid().ToString('N')) }
function Is-Interactive { if ($Yes) { return $false }; try { [Environment]::UserInteractive -and -not [Console]::IsInputRedirected } catch { $false } }

function Version-Key([string]$t) {
  $m = [regex]::Match($t, '^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$')
  if (-not $m.Success) { return $null }
  [pscustomobject]@{ C = @([int]$m.Groups[1].Value, [int]$m.Groups[2].Value, [int]$m.Groups[3].Value); P = @(if ($m.Groups[4].Success) { $m.Groups[4].Value.Split('.') }) }
}

function Cmp-Ver($a, $b) {
  for ($i = 0; $i -lt 3; $i++) { if ($a.C[$i] -ne $b.C[$i]) { return $a.C[$i] - $b.C[$i] } }
  if ($a.P.Count -eq 0 -or $b.P.Count -eq 0) { return [int]($a.P.Count -eq 0) - [int]($b.P.Count -eq 0) }
  for ($i = 0; $i -lt [Math]::Max($a.P.Count, $b.P.Count); $i++) {
    if ($i -ge $a.P.Count) { return -1 }; if ($i -ge $b.P.Count) { return 1 }
    $x = $a.P[$i]; $y = $b.P[$i]; $nx = $x -match '^\d+$'; $ny = $y -match '^\d+$'
    if ($nx -and $ny -and [long]$x -ne [long]$y) { return [Math]::Sign([long]$x - [long]$y) }
    if ($nx -ne $ny) { return $(if ($nx) { -1 } else { 1 }) }
    $o = [string]::CompareOrdinal($x, $y); if ($o -ne 0) { return $o }
  }
  return 0
}

function Read-Plugins([string]$p, [string]$Label = $p) {
  if (-not (Has $p)) { return ,@() }
  try { $txt = [System.IO.File]::ReadAllText($p, $Utf8).Trim() }
  catch { Stop-FileError $Label $_.Exception }
  if (-not $txt.StartsWith('[')) { Stop-U "$Label is not a list of plugin IDs; fix or remove it." }
  $it = (ConvertFrom-Json -InputObject ('{"items":' + $txt + '}')).items
  foreach ($x in $it) { if ($x -isnot [string]) { Stop-U "$Label is not a list of plugin IDs; fix or remove it." } }
  return ,$it
}

function Write-Plugins([string]$p, [string[]]$it) {
  $json = if ($it.Count -eq 0) { '[]' } else { ConvertTo-Json -InputObject @($it) }
  $bytes = $Utf8.GetBytes($json + [char]10)
  $s = [System.IO.File]::Open($p, [System.IO.FileMode]::CreateNew, [System.IO.FileAccess]::Write)
  try { $s.Write($bytes, 0, $bytes.Length) } finally { $s.Dispose() }
}

function Assert-Path([string]$p, [bool]$dir) {
  if (-not (Has $p)) { return }
  $it = Get-Item -LiteralPath $p -Force
  if ($it.Attributes -band [IO.FileAttributes]::ReparsePoint) {
    try { $cloud = [OrbitInstallFiles]::IsCloudPlaceholder($it.FullName) }
    catch { Stop-FileError $p $_.Exception }
    if (-not $cloud) { Stop-U "$p is a link; refusing to write through it." }
  }
  if ($dir -and -not $it.PSIsContainer) { Stop-U "$p is not a folder." }
  if (-not $dir -and $it.PSIsContainer) { Stop-U "$p is not a regular file." }
}

function Get-Token {
  if ($ApiBase -ne $ApiDefault -and $env:ORBIT_INSTALL_SEND_TOKEN -ne '1') { Say "Orbit installer: no token is sent to $ApiBase; it is not api.github.com."; return '' }
  if ($env:GITHUB_TOKEN) { return $env:GITHUB_TOKEN }
  if ($env:GH_TOKEN) { return $env:GH_TOKEN }
  if (Get-Command gh -ErrorAction SilentlyContinue) {
    try { $tok = (& gh auth token 2>$null | Out-String).Trim(); if ($LASTEXITCODE -eq 0 -and $tok) { return $tok } } catch {}
  }
  return ''
}

function Fetch([string]$url, [string]$out, [string]$accept = '') {
  if (-not $url.StartsWith('https://')) { Stop-Install 'Refusing a non-HTTPS address.' }
  $a = @(
    '--fail', '--silent', '--show-error', '--location', '--proto', '=https', '--proto-redir', '=https',
    '--tlsv1.2', '--connect-timeout', '20', '--max-time', '600', '--output', $out, '--header', 'User-Agent: orbit-installer'
  )
  if ($accept) { $a += @('--header', "Accept: $accept") }
  Rm-Quiet $out
  if ($script:Token -and $url.StartsWith("$ApiBase/")) { ('header = "Authorization: Bearer ' + $script:Token + '"') | & curl.exe --config - @a $url }
  else { & curl.exe @a $url }
  return ($LASTEXITCODE -eq 0 -and (Has $out Leaf))
}

function Team-Reason([string]$v) {
  foreach ($s in @('Tools', 'tools')) {
    foreach ($n in @('sync.json', 'collaboration-plugins.json', 'team-plugins.json', 'protection.json')) { if (Has (P $v $s 'obsidian' $n)) { return "$s/obsidian/$n" } }
  }
  if (Has (P $v '.git' 'orbit-sync') Container) { return '.git/orbit-sync' }
  return ''
}

function Assert-OrbitSupportedVault {
  foreach ($id in @('orbit-service', 'orbit-core-service')) {
    if (Has (P $pluginsDir $id)) { Stop-U "Orbit cannot migrate this Team 0.0.1 vault directly (plugins/$id). Keep the original vault intact and ask a maintainer to plan the upgrade using a full backup." }
  }
  $marker = ''
  if (Has (P $vaultPath 'Orbit' 'store-v1.json')) { $marker = 'Orbit/store-v1.json' }
  elseif (Has (P $vaultPath '.orbit-personal-v1')) { $marker = '.orbit-personal-v1' }
  else {
    if (Has (P $pluginsDir 'orbit-personal' 'manifest.json') Leaf) {
      $ver = ''
      try {
        $doc = Read-Json (P $pluginsDir 'orbit-personal' 'manifest.json')
        if ($null -ne $doc -and $doc.PSObject.Properties['version']) { $ver = [string]$doc.version }
      }
      catch { Stop-U 'This vault may hold an unsupported Personal 0.0.1, but plugins/orbit-personal/manifest.json cannot be read as JSON. Repair or remove it, then run this installer again.' }
      if ($ver -match '^0\.0\.1(?:$|[+-])') { $marker = 'plugins/orbit-personal 0.0.1' }
    }
    if (-not $marker -and (Has (P $pluginsDir 'orbit-identity' 'manifest.json') Leaf)) {
      $name = ''
      try {
        $doc = Read-Json (P $pluginsDir 'orbit-identity' 'manifest.json')
        if ($null -ne $doc -and $doc.PSObject.Properties['name']) { $name = [string]$doc.name }
      }
      catch { Stop-U 'This vault may hold an unsupported Personal 0.0.1, but plugins/orbit-identity/manifest.json cannot be read as JSON. Repair or remove it, then run this installer again.' }
      if ($name -ceq 'Orbit Personal' -or $name -ceq 'Orbit in Obsidian Personal') { $marker = 'plugins/orbit-identity' }
    }
    if (-not $marker) {
      $collab = Get-ChildItem -LiteralPath $vaultPath -Directory -Force -ErrorAction SilentlyContinue | Where-Object { $_.Name -ieq 'collaboration' } | Select-Object -First 1
      if ($null -ne $collab -and (Has (P $collab.FullName 'store.json') Leaf)) {
        $moved = ''
        try {
          $doc = Read-Json (P $collab.FullName 'store.json')
          if ($null -ne $doc -and $doc.PSObject.Properties['movedBy']) { $moved = [string]$doc.movedBy }
        }
        catch { Stop-U "This vault may hold an unsupported Personal 0.0.1, but $($collab.Name)/store.json cannot be read as JSON. Repair or remove it, then run this installer again." }
        if ($moved -ceq 'me') { $marker = "$($collab.Name)/store.json" }
      }
    }
  }
  if ($marker) {
    Stop-U "This vault runs an unsupported Personal 0.0.1 with its old store ($marker). Upgrade to Orbit Personal 0.0.9 or later and open the vault in Obsidian once, then run the installer again."
  }
}

function Test-OldSharedList {
  if ($Edition -cne 'orbit' -or $Uninstall -or -not $teamReason) { return $false }
  if (-not (Has (P $vaultPath '.git'))) { return $false }
  $rel = '.obsidian/community-plugins.json'
  if (Get-Command git -ErrorAction SilentlyContinue) {
    $prev = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
      & git -C $vaultPath --no-optional-locks ls-files --error-unmatch -- $rel 2>$null | Out-Null
      if ($LASTEXITCODE -eq 0) { return $true }
      & git -C $vaultPath --no-optional-locks check-ignore -q -- $rel 2>$null | Out-Null
      $code = $LASTEXITCODE
      if ($code -eq 1) { return $true }
      if ($code -eq 0) { return $false }
    } catch {} finally { $ErrorActionPreference = $prev }
  }
  $ignore = P $vaultPath '.gitignore'
  if (-not (Has $ignore Leaf)) { return $true }
  $ignored = $false
  foreach ($line in [System.IO.File]::ReadAllLines($ignore, $Utf8)) {
    $one = $line.Trim()
    if (-not $one -or $one.StartsWith('#')) { continue }
    $negated = $false
    if ($one.StartsWith('!')) { $negated = $true; $one = $one.Substring(1) }
    while ($one.StartsWith('/')) { $one = $one.Substring(1) }
    while ($one.EndsWith('/')) { $one = $one.Substring(0, $one.Length - 1) }
    if ($one -cin @('.obsidian', '.obsidian/*', '.obsidian/**', '.obsidian/community-plugins.json', 'community-plugins.json')) {
      $ignored = -not $negated
    }
  }
  return -not $ignored
}

function Assert-Vault([string]$ListFile = $enabledFile) {
  Assert-Path $configDir $true; Assert-Path $pluginsDir $true; Assert-Path $enabledFile $false
  $enabled = Read-Plugins $ListFile $enabledFile
  if ($Edition -eq 'orbit') {
    if (-not $Uninstall) { Assert-OrbitSupportedVault }
    foreach ($id in $Plugins) {
      $dir = P $pluginsDir $id
      Assert-Path $dir $true
      foreach ($n in ($BuildFiles + 'data.json')) { Assert-Path (P $dir $n) $false }
    }
    return
  }
  if (-not $Uninstall) {
    foreach ($id in $RefusesEnabled) {
      if ($enabled -ccontains $id) {
        $orbitProduct = $Editions['orbit'].Product
        Stop-Install "This vault has $orbitProduct ($id) enabled. $Product is never installed alongside it. Nothing was changed. Keep $orbitProduct in this vault, or remove it first with -Edition orbit -Uninstall and run this installer again."
      }
    }
  }
  $installed = $false
  foreach ($id in $Plugins) {
    $dir = P $pluginsDir $id
    Assert-Path $dir $true
    foreach ($n in ($BuildFiles + 'data.json')) { Assert-Path (P $dir $n) $false }
    if ($OtherEdition -and $Editions[$OtherEdition].Refuses -ccontains $id -and (Has (P $dir 'main.js') Leaf)) { $installed = $true }
  }
  foreach ($id in $Refuses) {
    $dir = P $pluginsDir $id
    Assert-Path $dir $true
    $present = -not $installed -and $enabled -ccontains $id
    foreach ($name in $BuildFiles) {
      if (Has (P $dir $name)) { $present = $true; break }
    }
    if ($present) {
      $hint = if ($Edition -eq 'personal' -and $id -eq 'orbit-identity') { ' (orbit-identity is also the record service of Orbit Personal 0.0.1, whose own install.mjs updates such a vault)' } else { '' }
      $tail = "and removing it here would delete plugins that both editions share. Nothing was changed. " +
        "Keep $OtherProduct in this vault, or remove it first with its own installer (-Edition $OtherEdition -Uninstall) and run this one again."
      Stop-Install "This vault runs ${OtherProduct}: it has the plugin $id$hint. $Product is never installed beside $OtherProduct, $tail"
    }
  }
}

function Same-File([string]$Dest, [string]$Source) {
  Assert-Path $Dest $false
  if (-not $Source) { return (-not (Has $Dest)) }
  if (-not (Has $Dest Leaf)) { return $false }
  return ((Get-FileHash -Algorithm SHA256 -LiteralPath $Source).Hash -eq (Get-FileHash -Algorithm SHA256 -LiteralPath $Dest).Hash)
}

function Assert-SameFile([string]$Dest, [string]$Source) {
  if (-not (Same-File $Dest $Source)) { Stop-Install "Verification failed for $Dest." }
}

function Save-Original([string]$Source, [string]$Old) {
  Assert-Path $Source $false
  if (Has $Source Leaf) {
    try {
      [System.IO.File]::Copy($Source, $Old, $false)
      Assert-SameFile $Old $Source
    } catch [InstallStop] { throw }
    catch { Stop-FileError $Source $_.Exception }
  }
}

function Assert-EnabledUnchanged([string]$Expected) {
  Assert-Path $configDir $true
  $changed = if ($Expected) { -not (Same-File $enabledFile $Expected) } else { Assert-Path $enabledFile $false; Has $enabledFile }
  if ($changed) {
    if ($script:Installing) { Stop-Install "$enabledFile changed during installation." }
    Stop-U "$enabledFile changed during installation."
  }
}

function Set-ReadOnly([string]$Path, [bool]$Value) {
  $item = Get-Item -LiteralPath $Path -Force
  if ($item.IsReadOnly -ne $Value) { $item.IsReadOnly = $Value }
}

function Stage-File([string]$Source, [string]$Target) {
  $dir = Split-Path -Parent $Target
  Assert-Path $dir $true; Assert-Path $Target $false
  $staged = Staged-Name $dir
  try {
    [System.IO.File]::Copy($Source, $staged, $false)
    Assert-SameFile $staged $Source
    return $staged
  } catch {
    if (Has $staged) { Remove-Item -LiteralPath $staged -Force -ErrorAction Continue }
    throw
  }
}

function Put-File([string]$Source, [string]$Target) {
  $dir = Split-Path -Parent $Target
  Assert-Path $dir $true; Assert-Path $Target $false
  if (-not $Source) {
    if (Has $Target Leaf) { Set-ReadOnly $Target $false }
    [System.IO.File]::Delete($Target)
    return
  }
  $staged = Stage-File $Source $Target
  try {
    if (Has $Target Leaf) { Set-ReadOnly $Target $false }
    [OrbitInstallFiles]::Replace($staged, $Target)
  } finally {
    if (Has $staged) { Remove-Item -LiteralPath $staged -Force -ErrorAction Stop }
  }
}

function Ensure-Folder([string]$Path) {
  if (-not (Has $Path)) { $script:Created += $Path; Mkdir $Path }
}

function Change-File([string]$Dest, [string]$Old, [string]$Next) {
  if (-not (Has $Old Leaf)) { $Old = '' }
  $staged = ''
  try {
    if (-not $Old -and -not $Next) { Assert-SameFile $Dest $Old; return }
    if ($Next) {
      $staged = Stage-File $Next $Dest
      if (-not (Same-File $Dest $Old)) { Stop-Install "$Dest changed during installation." }
      $readOnly = $Old -and (Get-Item -LiteralPath $Dest -Force).IsReadOnly
      $script:Touched += [pscustomobject]@{ Dest = $Dest; Old = $Old; Next = $Next; ReadOnly = $readOnly }
      if ($readOnly) { Set-ReadOnly $Dest $false }
      [OrbitInstallFiles]::Replace($staged, $Dest)
      $staged = ''
    } else {
      if (-not (Same-File $Dest $Old)) { Stop-Install "$Dest changed during installation." }
      $readOnly = $Old -and (Get-Item -LiteralPath $Dest -Force).IsReadOnly
      $script:Touched += [pscustomobject]@{ Dest = $Dest; Old = $Old; Next = $Next; ReadOnly = $readOnly }
      if (Has $Dest Leaf) { Set-ReadOnly $Dest $false }
      [System.IO.File]::Delete($Dest)
    }
  } catch [InstallStop] { throw }
  catch { Stop-FileError $Dest $_.Exception }
  finally {
    if ($staged -and (Has $staged)) { Remove-Item -LiteralPath $staged -Force -ErrorAction Continue }
  }
}

function Restore-Changes {
  $restored = $true
  for ($i = $script:Touched.Count - 1; $i -ge 0; $i--) {
    $change = $script:Touched[$i]
    try {
      Assert-Path $configDir $true; Assert-Path $pluginsDir $true; Assert-Path (Split-Path -Parent $change.Dest) $true
      if (Same-File $change.Dest $change.Old) {
        if ($change.Old) { Set-ReadOnly $change.Dest $change.ReadOnly }
        continue
      }
      if ($change.Dest -ceq $enabledFile) {
        if (-not (Same-File $change.Dest $change.Next)) {
          $script:PreservedList = $true
          [Console]::Error.WriteLine("Orbit installer: keeping $enabledFile because it changed after the installer wrote it.")
          continue
        }
        if ($change.Old) {
          $staged = Stage-File $change.Old $change.Dest
          try {
            if (-not (Same-File $change.Dest $change.Next)) {
              $script:PreservedList = $true
              [Console]::Error.WriteLine("Orbit installer: keeping $enabledFile because it changed after the installer wrote it.")
              continue
            }
            if (Has $change.Dest Leaf) { Set-ReadOnly $change.Dest $false }
            [OrbitInstallFiles]::Replace($staged, $change.Dest)
            $staged = ''
          } finally {
            if ($staged -and (Has $staged)) { Remove-Item -LiteralPath $staged -Force -ErrorAction Continue }
          }
          Assert-SameFile $change.Dest $change.Old
          Set-ReadOnly $change.Dest $change.ReadOnly
        } else {
          if (-not (Same-File $change.Dest $change.Next)) {
            $script:PreservedList = $true
            [Console]::Error.WriteLine("Orbit installer: keeping $enabledFile because it changed after the installer wrote it.")
            continue
          }
          if (Has $change.Dest Leaf) { Set-ReadOnly $change.Dest $false }
          [System.IO.File]::Delete($change.Dest)
          Assert-SameFile $change.Dest ''
        }
        continue
      }
      Put-File $change.Old $change.Dest
      Assert-SameFile $change.Dest $change.Old
      if ($change.Old) { Set-ReadOnly $change.Dest $change.ReadOnly }
    } catch { $restored = $false; [Console]::Error.WriteLine("Cannot restore $($change.Dest): $($_.Exception.Message)") }
  }
  for ($i = $script:Created.Count - 1; $i -ge 0; $i--) {
    if ($script:PreservedList -and $script:Created[$i] -ceq $configDir) { continue }
    try { if (Has $script:Created[$i]) { [System.IO.Directory]::Delete($script:Created[$i]) } }
    catch { $restored = $false; [Console]::Error.WriteLine($_.Exception.Message) }
  }
  return $restored
}

function Invoke-Changes {
  Wait-Obsidian $target
  Assert-Path $configDir $true; Assert-Path $pluginsDir $true; Assert-Path $enabledFile $false
  Mkdir $backup
  $savedList = P $backup 'community-plugins.json'
  Save-Original $enabledFile $savedList
  $oldList = if (Has $savedList Leaf) { $savedList } else { '' }
  Assert-Vault $savedList
  $items = Read-Plugins $savedList $enabledFile
  $count = 0
  $listChanged = $false
  if (-not $script:SharedList) {
    if ($Uninstall) {
      $next = @($items | Where-Object { $Plugins -cnotcontains $_ })
      $count = $items.Count - $next.Count
      $listChanged = ($count -gt 0)
    } else {
      $added = @($Plugins | Where-Object { $items -cnotcontains $_ })
      $next = @($items) + @($added)
      $count = $added.Count
      $listChanged = ($count -gt 0 -or -not $oldList)
    }
    $nextList = P $work 'next-list'
    if ($listChanged) { Write-Plugins $nextList $next }
  }
  foreach ($id in $Plugins) {
    $dir = P $pluginsDir $id
    if (Has $dir) {
      $sv = P $backup $id; Mkdir $sv
      foreach ($n in $BuildFiles) { Save-Original (P $dir $n) (P $sv $n) }
    }
  }
  Assert-EnabledUnchanged $oldList
  $script:Installing = $true
  if (-not $Uninstall) {
    Ensure-Folder $configDir; Ensure-Folder $pluginsDir
    foreach ($id in $Plugins) {
      Ensure-Folder (P $pluginsDir $id)
      foreach ($n in @('styles.css', 'manifest.json', 'main.js')) { Change-File (P $pluginsDir $id $n) (P $backup $id $n) (P $stage $id $n) }
    }
    foreach ($id in $Plugins) { Assert-SameFile (P $pluginsDir $id 'main.js') (P $stage $id 'main.js') }
    if ($listChanged) { Change-File $enabledFile $savedList $nextList }
    else { Assert-EnabledUnchanged $oldList }
  } else {
    if ($listChanged) { Change-File $enabledFile $savedList $nextList }
    else { Assert-EnabledUnchanged $oldList }
    foreach ($id in $Plugins) {
      $dir = P $pluginsDir $id
      if (Has $dir) { Change-File (P $dir 'main.js') (P $backup $id 'main.js') '' }
    }
    foreach ($id in $Plugins) {
      $dir = P $pluginsDir $id
      if (Has $dir) { foreach ($n in @('styles.css', 'manifest.json')) { Change-File (P $dir $n) (P $backup $id $n) '' } }
    }
  }
  foreach ($change in $script:Touched) { Assert-SameFile $change.Dest $change.Next }
  if (-not $listChanged) { Assert-EnabledUnchanged $oldList }
  $script:Installing = $false
  return $count
}

function Select-Vault {
  $cfg = P $env:APPDATA 'obsidian' 'obsidian.json'; $known = @(); $byPath = @{}
  if (Has $cfg) {
    $reg = Read-Json $cfg
    if ($null -ne $reg -and $reg.PSObject.Properties['vaults']) {
      foreach ($pr in $reg.vaults.PSObject.Properties) {
        $e = $pr.Value
        if ($null -eq $e -or -not $e.PSObject.Properties['path']) { continue }
        $p = [string]$e.path
        if ($p -and (Has $p Container)) {
          $real = Real-Dir $p
          if (-not $byPath.ContainsKey($real)) {
            $byPath[$real] = [pscustomobject]@{ Path = $real; Open = $false }
            $known += $byPath[$real]
          }
          if ($e.PSObject.Properties['open'] -and $e.open) { $byPath[$real].Open = $true }
        }
      }
    }
  }
  if ($Vault) {
    if (-not (Has $Vault Container)) { Stop-Install "The vault folder $Vault does not exist." }
    $r = Real-Dir $Vault
    if ($byPath.ContainsKey($r)) { return $byPath[$r] }
    $open = if ($known.Count) { $false } else { $null }
    return [pscustomobject]@{ Path = $r; Open = $open }
  }
  if (-not (Has $cfg)) { Stop-Install 'Obsidian has no vault on this computer yet. Open or create a vault in Obsidian once, or pass -Vault <folder>.' }
  if ($known.Count -eq 0) { Stop-Install 'None of the vaults that Obsidian lists exists on this computer. Pass -Vault <folder>.' }
  Say 'Vaults that Obsidian knows on this computer:'
  for ($i = 0; $i -lt $known.Count; $i++) { Say ('  {0}) {1}' -f ($i + 1), $known[$i].Path) }
  if ($known.Count -eq 1) {
    if (Is-Interactive) { $a = Read-Host -Prompt 'Install into this vault? [Y/n]'; if ($a -and $a -notmatch '^[Yy]') { Stop-Install 'Nothing was changed.' } }
    elseif (-not $Yes) { Stop-Install 'Pass -Vault <folder>, or -Yes to take this vault without a question.' }
    return $known[0]
  }
  if (-not (Is-Interactive)) { Stop-Install 'Several vaults found: pass -Vault <folder>.' }
  $n = 0
  if (-not [int]::TryParse([string](Read-Host -Prompt 'Number of the vault to install into'), [ref]$n) -or $n -lt 1 -or $n -gt $known.Count) { Stop-Install 'No vault chosen; nothing was changed.' }
  return $known[$n - 1]
}

function Test-ObsidianRunning {
  if ($env:ORBIT_INSTALL_PROCESS_LIST -match '(?im)^[ \t]*(?:Obsidian[ \t]*\r?$|"?(?:[^\r\n"]*[\\/])?Obsidian\.exe(?=["\s]|$))') { return $true }
  return [bool](Get-Process -Name 'Obsidian','Obsidian.exe' -ErrorAction SilentlyContinue)
}

function Wait-Obsidian($t) {
  if ($t.Open -eq $false) { return }
  $status = if ($t.Open) { 'Obsidian is running with this vault open' } else { 'Obsidian is running' }
  while (Test-ObsidianRunning) {
    if (-not (Is-Interactive)) { Stop-Install "$status. Quit Obsidian and run the installer again; nothing was changed." 3 }
    if ((Read-Host -Prompt "$status. Quit Obsidian, then press Enter (q stops)") -eq 'q') { Stop-Install 'Nothing was changed.' 3 }
  }
}

function Assert-Release([string]$Archive, [string]$File, $Manifest) {
  $descriptor = P $sourceDir 'release.json'
  if (-not $Offline) {
    if (-not $assets.ContainsKey('release.json')) { Stop-U "Release $tag has no release.json." 4 }
    if (-not (Fetch (& $assetUrl 'release.json') $descriptor 'application/octet-stream')) { Stop-U 'Cannot download release.json.' 4 }
  }
  if (-not (Has $descriptor Leaf)) { Stop-U 'Missing release.json. Extract the complete installer ZIP and retry.' 5 }
  Assert-Path $descriptor $false
  if ((Get-FileHash -Algorithm SHA256 -LiteralPath $descriptor).Hash -ne $sums['release.json']) { Stop-U "release.json does not match $Checksums." 5 }
  try {
    $d = Read-Json $descriptor
    $v = $Manifest.version
    if (($d.schema -isnot [int] -and $d.schema -isnot [long]) -or $d.schema -ne 1 -or $d.tag -cne "orbit-v$v" -or
        $d.prerelease -isnot [bool] -or $d.prerelease -ne $v.Contains('-') -or $d.archive -cne $Archive -or $Archive -cne "orbit-$v.zip" -or
        @($d.pluginFiles.PSObject.Properties).Count -ne $BuildFiles.Count) { throw 'Invalid release metadata.' }
    foreach ($key in @('id','name','version','minAppVersion')) {
      if (-not $Manifest.$key -or $d.$key -cne $Manifest.$key) { throw "Invalid $key." }
    }
    foreach ($name in @($Archive) + $BuildFiles) {
      if ($name -ceq $Archive) {
        $record = $d.assets.$name; $path = $File; $hash = $sums[$Archive]
      } else {
        $record = $d.pluginFiles.$name; $path = P $stage 'orbit' $name
        $hash = (Get-FileHash -Algorithm SHA256 -LiteralPath $path).Hash.ToLowerInvariant()
      }
      if (@($record.PSObject.Properties).Count -ne 2 -or ($record.size -isnot [int] -and $record.size -isnot [long]) -or
          $record.size -ne (Get-Item -LiteralPath $path -Force).Length -or $record.sha256 -cne $hash) { throw "Invalid digest for $name." }
    }
  } catch {
    Stop-U "release.json does not match this build. Extract the complete installer ZIP and retry." 5
  }
}

function Expand-Plugin([string]$arc, [string]$id, [string]$st) {
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  $ok = @("$id/", "$id/main.js", "$id/manifest.json", "$id/styles.css"); $leaf = Split-Path -Leaf $arc
  try { $zip = [System.IO.Compression.ZipFile]::OpenRead($arc) } catch { Stop-U "$leaf is not a readable zip archive." 5 }
  try {
    foreach ($e in $zip.Entries) {
      if ($ok -notcontains $e.FullName) { Stop-U "$leaf holds an unexpected entry ($($e.FullName)); refusing it.$personalHint" 5 }
      if ($e.PSObject.Properties['ExternalAttributes'] -and ((($e.ExternalAttributes -shr 16) -band 0xF000) -eq 0xA000)) { Stop-U "$leaf holds a symbolic link; refusing it." 5 }
    }
    $dir = P $st $id; Mkdir $dir
    foreach ($e in $zip.Entries) { if (-not $e.FullName.EndsWith('/')) { [System.IO.Compression.ZipFileExtensions]::ExtractToFile($e, (P $dir $e.Name), $true) } }
  } finally { $zip.Dispose() }
}

$work = $null
$installing = $false
$script:PreservedList = $false
$script:SharedList = $false
$backup = $null
$created = @()
$script:Touched = @()
$exitCode = 0
$Plugins = @()
$pluginsDir = ''
$configDir = ''
$enabledFile = ''

try {
  if ($Bundled) {
    if ($Edition -cne 'orbit' -or $Pre -or $PSBoundParameters.ContainsKey('Version')) { Stop-U "This offline installer installs only $PinnedRelease." }
    if (-not $Offline) { $Offline = $PSScriptRoot }
  }
  if (-not $Editions.Contains($Edition)) { Stop-Install ("Unknown edition $Edition (known: " + (($Editions.Keys) -join ', ') + ').') }
  $info = $Editions[$Edition]
  $Repo = $info.Repo
  $Product = $info.Product
  $TagPrefix = $info.TagPrefix
  $personalHint = if ($Edition -eq 'personal') { ' For a trusted single-archive Personal release, unpack it separately and follow its README for install.mjs instead.' } elseif ($Edition -eq 'orbit') { ' Use the Orbit package with SHA256SUMS, not a legacy single-archive release.' } else { '' }
  $Plugins = if (-not $WithNetwork -and $info.Contains('DefaultPlugins')) { $info.DefaultPlugins } else { $info.Plugins }
  $Refuses = @($info.Refuses)
  $RefusesEnabled = if ($info.Contains('RefusesEnabled')) { @($info.RefusesEnabled) } else { @() }
  $OtherEdition = $info.Other
  $OtherProduct = if ($OtherEdition) { $Editions[$OtherEdition].Product } else { '' }
  if (-not $Pre -and -not $PSBoundParameters.ContainsKey('Version') -and $PinnedRelease.StartsWith($TagPrefix)) { $Version = $PinnedRelease.Substring($TagPrefix.Length) }
  if ($Version -ne 'latest' -and $Version -notmatch '^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$') { Stop-Install 'The version must look like 0.1.0 or 0.1.0-dev.24, or be latest.' }
  if (-not $ApiBase.StartsWith('https://') -or -not $WebBase.StartsWith('https://')) { Stop-Install 'Only HTTPS addresses are allowed.' }
  if ($ApiBase -ne $ApiDefault -or $WebBase -ne $WebDefault) { Say "Orbit installer: using the release addresses $ApiBase and $WebBase (ORBIT_INSTALL_API, ORBIT_INSTALL_WEB)." }
  if (-not $Offline -and -not $Uninstall -and -not (Get-Command curl.exe -ErrorAction SilentlyContinue)) { Stop-Install 'curl.exe is required (it comes with Windows 10 1803 and later).' }

  if ($Edition -eq 'orbit' -and -not $Uninstall) {
    Say 'Orbit in Obsidian is one plugin with PDF export. Team spaces require Git.'
    Say 'Use a new, empty test vault for development builds. The installer leaves Orbit/ and Orbit-Ob/ untouched.'
  }
  $target = Select-Vault
  $vaultPath = $target.Path
  $configDir = P $vaultPath '.obsidian'
  $pluginsDir = P $configDir 'plugins'
  $enabledFile = P $configDir 'community-plugins.json'
  $teamReason = Team-Reason $vaultPath
  if ($teamReason -and $Edition -eq 'personal') { Stop-Install "This is a team vault ($teamReason): $Product is for one person's vault and is never mixed with Orbit in Obsidian Team. Nothing was changed." }
  Assert-Vault
  if ($teamReason) {
    if ($Uninstall) {
      Stop-U "This is a team vault ($teamReason): the installer removes nothing here. Ask a maintainer to manage the team's plugins."
    }
    if (-not $TeamVault) {
      if (-not (Is-Interactive)) {
        Stop-Install (
          "This is a team vault ($teamReason): changing plugins here may affect other members. " +
          "Nothing was changed. A maintainer can pass -TeamVault to proceed."
        )
      }
      Say "Vault: $vaultPath"
      $answer = [string](Read-Host -Prompt "This is a team vault ($teamReason): changing plugins here may affect other members. Install anyway? [y/N]")
      if ($answer.Trim() -notmatch '^(y|yes)$') {
        Stop-Install 'Nothing was changed. A maintainer can pass -TeamVault to proceed.'
      }
      Say "Orbit installer: team vault ($teamReason): installing after confirmation. Check the plugin versions on every device."
    }
    else {
      Say "Orbit installer: team vault ($teamReason): installing because of -TeamVault. Check the plugin versions on every device."
    }
  }
  $script:SharedList = Test-OldSharedList
  $work = P ([System.IO.Path]::GetTempPath()) ('orbit-install-' + [guid]::NewGuid().ToString('N')); Mkdir $work; $backup = P $work 'backup'

  if ($Uninstall) {
    Say "${Product}: removing the program files of its plugins from $vaultPath"
    $removed = 0
    foreach ($id in $Plugins) { foreach ($n in $BuildFiles) { if (Has (P $pluginsDir $id $n) Leaf) { Say "  remove $id/$n"; $removed++ } } }
    if ($DryRun) {
      $cur = Read-Plugins $enabledFile
      $toDisable = @($Plugins | Where-Object { $cur -ccontains $_ })
      if ($toDisable.Count -gt 0) { Say ('  community-plugins.json: disable ' + ($toDisable -join ' ')) } else { Say '  community-plugins.json: no change' }
      Say 'Dry run: nothing was changed.'
    }
    else {
      $null = Invoke-Changes
      foreach ($id in $Plugins) { Rm-Empty (P $pluginsDir $id) }
      Say "Removed $removed files and disabled the plugins. Their settings (data.json) were kept."
    }
  } else {
    $sourceDir = P $work 'download'; Mkdir $sourceDir; $tag = ''; $script:Token = ''; $assets = @{}
    if ($Offline) {
      if (-not (Has $Offline Container)) { Stop-Install "The offline folder $Offline does not exist." }
      $sourceDir = Real-Dir $Offline
      Assert-Path (P $sourceDir $Checksums) $false
      if (-not (Has (P $sourceDir $Checksums) Leaf)) { Stop-U "$sourceDir has no $Checksums file.$personalHint" }
      $tag = 'offline'
    } else {
      $script:Token = Get-Token; $relFile = P $work 'release.json'
      $unreachable = 'no network, or a private repository without a token (set GITHUB_TOKEN or run gh auth login).'
      if ($Version -ne 'latest') {
        $tag = "${TagPrefix}${Version}"
        if (-not (Fetch "$ApiBase/repos/$Repo/releases/tags/$tag" $relFile 'application/vnd.github+json')) {
          Stop-U "Cannot reach release $Version of $Product in ${Repo}: no such release, $unreachable" 4
        }
      } else {
        $best = $null
        for ($pg = 1; $pg -le 20; $pg++) {
          $pf = P $work "releases-$pg.json"
          if (-not (Fetch "$ApiBase/repos/$Repo/releases?per_page=100&page=$pg" $pf 'application/vnd.github+json')) {
            Stop-U "Cannot reach the releases of ${Repo}: $unreachable" 4
          }
          $list = @((Read-Json $pf))
          foreach ($r in $list) {
            $name = [string]$r.tag_name
            if (-not $name.StartsWith($TagPrefix) -or $r.draft -or ($r.prerelease -and -not $Pre)) { continue }
            $k = Version-Key $name.Substring($TagPrefix.Length)
            if ($null -ne $k -and ($null -eq $best -or (Cmp-Ver $k $best.K) -gt 0)) { $best = @{ K = $k; Tag = $name } }
          }
          if ($list.Count -lt 100) { break }
        }
        if ($null -eq $best) { Stop-U ("No release $Version of $Product in $Repo" + $(if (-not $Pre) { ' (pass -Pre to include development builds)' } else { '' }) + '.') 4 }
        $tag = $best.Tag
        if (-not (Fetch "$ApiBase/repos/$Repo/releases/tags/$tag" $relFile 'application/vnd.github+json')) { Stop-U "Cannot read release $tag." 4 }
      }
      foreach ($a in @((Read-Json $relFile).assets)) {
        if ($null -eq $a -or -not $a.PSObject.Properties['id'] -or -not $a.PSObject.Properties['name'] -or $a.id -is [bool]) { continue }
        $aid = [string]$a.id; $an = [string]$a.name
        if ($aid -match '^\d+$' -and $an -match '^[0-9A-Za-z.+_-]+$' -and -not $assets.ContainsKey($an)) { $assets[$an] = $aid }
      }
      if (-not $assets.ContainsKey($Checksums)) { Stop-U "Release $tag has no $Checksums file, so it cannot be verified.$personalHint" 4 }
    }
    $assetUrl = { param([string]$n); if ($script:Token) { "$ApiBase/repos/$Repo/releases/assets/$($assets[$n])" } else { "$WebBase/$Repo/releases/download/$tag/$n" } }
    if (-not $Offline -and -not (Fetch (& $assetUrl $Checksums) (P $sourceDir $Checksums) 'application/octet-stream')) { Stop-U "Cannot download $Checksums." 4 }
    $sums = @{}
    foreach ($line in [System.IO.File]::ReadAllLines((P $sourceDir $Checksums), $Utf8)) {
      $m = [regex]::Match($line, '^([0-9a-f]{64}) [ *]([0-9A-Za-z.+_-]+\.zip|release\.json)$')
      if ($m.Success) {
        $entry = $m.Groups[2].Value
        if ($sums.ContainsKey($entry)) { Stop-U "$Checksums names $entry more than once." 5 }
        $sums[$entry] = $m.Groups[1].Value
      }
    }
    $stage = P $work 'stage'; Mkdir $stage; $plan = @()
    foreach ($id in $Plugins) {
      $names = @($sums.Keys | Where-Object { ($Edition -eq 'orbit' -and $_ -ceq "$id.zip") -or ($_.StartsWith("$id-") -and $_.Substring($id.Length + 1) -match '^\d') })
      if ($names.Count -eq 0) { Stop-U "$Checksums names no archive of $id.$personalHint" 5 }
      if ($names.Count -gt 1) { Stop-U "$Checksums names more than one archive of $id." 5 }
      $arc = $names[0]; $file = P $sourceDir $arc
      if (-not $Offline) {
        if (-not $assets.ContainsKey($arc)) { Stop-U "Release $tag lists $arc in $Checksums but does not carry it." 4 }
        if (-not (Fetch (& $assetUrl $arc) $file 'application/octet-stream')) { Stop-U "Cannot download $arc." 4 }
      }
      if (-not (Has $file Leaf)) { Stop-U "$arc is missing." 5 }
      Assert-Path $file $false
      $actual = (Get-FileHash -Algorithm SHA256 -LiteralPath $file).Hash.ToLowerInvariant()
      if ($actual -ne $sums[$arc]) { Stop-U "$arc does not match its SHA-256 in $Checksums (expected $($sums[$arc]), got $actual)." 5 }
      Expand-Plugin $file $id $stage
      foreach ($n in $BuildFiles) { if (-not (Has (P $stage $id $n) Leaf)) { Stop-U "$arc lacks $n." 5 } }
      $man = Read-Json (P $stage $id 'manifest.json')
      if ([string]$man.id -cne $id) { Stop-U "$arc carries the manifest of $($man.id), not $id." 5 }
      $pv = [string]$man.version
      if ($Edition -eq 'orbit') {
        if ($pv -notmatch '^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$') { Stop-U "$arc carries an invalid manifest version ($pv)." 5 }
        $expectedVer = ''
        if ($Version -ne 'latest') { $expectedVer = $Version }
        elseif ($tag.StartsWith($TagPrefix)) { $expectedVer = $tag.Substring($TagPrefix.Length) }
        elseif ($arc.StartsWith("$id-") -and $arc.EndsWith('.zip')) { $expectedVer = $arc.Substring($id.Length + 1, $arc.Length - $id.Length - 5) }
        if ($expectedVer -and $pv -cne $expectedVer) { Stop-U "$arc carries manifest version $pv, expected $expectedVer." 5 }
        if ($Bundled -or -not $Offline -or $arc -cne 'orbit.zip' -or $sums.ContainsKey('release.json') -or (Has (P $sourceDir 'release.json'))) {
          Assert-Release $arc $file $man
        }
      }
      $plan += [pscustomobject]@{ Id = $id; Version = $pv }
    }
    Say "$Product ($tag) into ${vaultPath}:"
    $older = @()
    foreach ($it in $plan) {
      $inst = P $pluginsDir $it.Id 'manifest.json'
      if (Has $inst Leaf) {
        $old = '?'; try { $old = [string](Read-Json $inst).version } catch {}
        $nk = Version-Key $it.Version; $ok = Version-Key $old
        if ($null -ne $nk -and $null -ne $ok -and (Cmp-Ver $nk $ok) -lt 0) { Say "  downgrade $($it.Id) $old -> $($it.Version)"; $older += "$($it.Id) $old -> $($it.Version)" }
        else { Say "  update  $($it.Id) $old -> $($it.Version)" }
      } else { Say "  install $($it.Id) $($it.Version)" }
    }
    if ($DryRun) {
      foreach ($id in $Plugins) { foreach ($n in $BuildFiles) { Say "  file    $id/$n" } }
      $cur = Read-Plugins $enabledFile
      if ($script:SharedList) { Say '  community-plugins.json: no change (this team shares its plugin list through Orbit Sync)' }
      else {
        $toEnable = @($Plugins | Where-Object { $cur -cnotcontains $_ })
        if ($toEnable.Count -gt 0) { Say ('  community-plugins.json: enable ' + ($toEnable -join ' ')) }
        else { Say '  community-plugins.json: no change' }
      }
    }
    Say "Every archive matches $Checksums. The checksums come from the same release as the archives: they show that the downloads are complete and undamaged, not who published them."
    if ($older.Count -gt 0 -and -not $Downgrade) { Stop-U ("The release is older than what the vault has (" + ($older -join ', ') + '). Pass -Downgrade to install it anyway.') }
    if ($DryRun) { Say 'Dry run: every archive was verified; nothing was changed.' }
    else {
      $addedCount = Invoke-Changes
      if ($script:SharedList) {
        Say "Installed $Product. Plugins: $($plan.Count) total, community-plugins.json was left unchanged because this team shares its plugin list through Orbit Sync."
        Say 'Next: stop sharing the active plugin list (or let a maintainer roll Orbit out), then enable Orbit in Settings > Community plugins.'
      } else {
        Say "Installed $Product. Plugins: $($plan.Count) total, $addedCount newly enabled. Existing settings were kept."
        Say 'Next: open the vault in Obsidian; if old Orbit plugins are enabled, choose Switch in the status bar.'
      }
    }
  }
} catch [InstallStop] {
  Write-Host ('Orbit installer: ' + $_.Exception.Message) -ForegroundColor Red; $exitCode = $_.Exception.Code
} catch {
  Write-Host ('Orbit installer: ' + $_.Exception.Message) -ForegroundColor Red; $exitCode = 1
} finally {
  $restored = $true
  if ($installing) {
    $restored = Restore-Changes
    if (-not $restored) { [Console]::Error.WriteLine("Orbit installer: could not restore every file; recover the originals from $backup") }
    elseif ($script:PreservedList) { [Console]::Error.WriteLine("Orbit installer: the operation failed; the previous plugins were restored, keeping the concurrent changes in $enabledFile.") }
    else { [Console]::Error.WriteLine('Orbit installer: the operation failed; the previous installation was restored.') }
    if ($exitCode -eq 0) { $exitCode = 1 }
  }
  if ($restored -and $work -and (Has $work)) { Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction Continue }
}
exit $exitCode
