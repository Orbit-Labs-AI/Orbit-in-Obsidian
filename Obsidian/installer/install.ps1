[CmdletBinding()]
param(
  [string]$Vault = '',
  [string]$Version = 'latest',
  [switch]$Pre,
  [string]$Edition = 'team',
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
  team = [ordered]@{
    Repo = 'Orbit-Labs-AI/Orbit-in-Obsidian'
    Product = 'Orbit in Obsidian Team'
    TagPrefix = 'orbit-collab-v'
    Plugins = @('orbit-identity', 'orbit-board', 'orbit-decisions', 'orbit-comments', 'orbit-notify', 'orbit-sync', 'orbit-projects', 'orbit-tweet-card', 'orbit-split-explorer', 'orbit-diagrams')
    Refuses = @('orbit-personal', 'orbit-pdf')
    Other = 'personal'
  }
  personal = [ordered]@{
    Repo = 'Orbit-Labs-AI/Orbit-in-Obsidian'
    Product = 'Orbit in Obsidian Personal'
    TagPrefix = 'orbit-personal-v'
    Plugins = @('orbit-personal', 'orbit-board', 'orbit-notify', 'orbit-split-explorer', 'orbit-diagrams', 'orbit-pdf', 'orbit-projects', 'orbit-tweet-card')
    DefaultPlugins = @('orbit-personal', 'orbit-board', 'orbit-notify', 'orbit-split-explorer', 'orbit-diagrams', 'orbit-pdf')
    Refuses = @('orbit-identity', 'orbit-sync', 'orbit-decisions', 'orbit-comments')
    Other = 'team'
  }
}
$BuildFiles = @('main.js', 'manifest.json', 'styles.css')
$Checksums = 'SHA256SUMS'
$ApiDefault = 'https://api.github.com'
$WebDefault = 'https://github.com'
$ApiBase = if ($env:ORBIT_INSTALL_API) { $env:ORBIT_INSTALL_API } else { $ApiDefault }
$WebBase = if ($env:ORBIT_INSTALL_WEB) { $env:ORBIT_INSTALL_WEB } else { $WebDefault }
$Utf8 = New-Object System.Text.UTF8Encoding($false)

class InstallStop : System.Exception {
  [int]$Code
  InstallStop([string]$m, [int]$c) : base($m) { $this.Code = $c }
}

function Stop-Install([string]$m, [int]$c = 1) { throw [InstallStop]::new($m, $c) }
function Stop-U([string]$m, [int]$c = 1) { Stop-Install "$m Nothing was changed." $c }
function Say([string]$t) { Write-Host $t }
function P { [System.IO.Path]::Combine([string[]]$args) }
function Has([string]$p, [string]$t = 'Any') { Test-Path -LiteralPath $p -PathType $t }
function Mkdir([string]$p) { [System.IO.Directory]::CreateDirectory($p) | Out-Null }
function Rm-Quiet([string]$p) { if (Has $p) { Remove-Item -LiteralPath $p -Force -ErrorAction SilentlyContinue } }
function Rm-Empty([string]$p) { if ((Has $p) -and -not (Get-ChildItem -LiteralPath $p -Force)) { Remove-Item -LiteralPath $p -Force -ErrorAction SilentlyContinue } }
function Real-Dir([string]$p) { (Get-Item -LiteralPath $p -Force).FullName.TrimEnd('\') }
function Read-Json([string]$p) { ConvertFrom-Json -InputObject ([System.IO.File]::ReadAllText($p, $Utf8)) }
function Staged-Name([string]$d) { P $d ('.orbit-new.' + [guid]::NewGuid().ToString('N')) }
function Is-Interactive { if ($Yes) { return $false }; try { [Environment]::UserInteractive -and -not [Console]::IsInputRedirected } catch { $false } }

function Version-Key([string]$t) {
  $m = [regex]::Match($t, '^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$')
  if (-not $m.Success) { return $null }
  [pscustomobject]@{ C = @([int]$m.Groups[1].Value, [int]$m.Groups[2].Value, [int]$m.Groups[3].Value); P = $(if ($m.Groups[4].Success) { $m.Groups[4].Value.Split('.') } else { @() }) }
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

function Read-Plugins([string]$p) {
  if (-not (Has $p)) { return ,@() }
  $txt = [System.IO.File]::ReadAllText($p, $Utf8).Trim()
  if (-not $txt.StartsWith('[')) { Stop-U "$p is not a list of plugin IDs; fix or remove it." }
  $v = ConvertFrom-Json -InputObject $txt
  $it = if ($null -ne $v) { @($v) } else { @() }
  foreach ($x in $it) { if ($x -isnot [string]) { Stop-U "$p is not a list of plugin IDs; fix or remove it." } }
  return ,$it
}

function Write-Plugins([string]$p, [string[]]$it) {
  $json = if ($it.Count -eq 0) { '[]' } else { ConvertTo-Json -InputObject @($it) }
  $staged = Staged-Name (Split-Path -Parent $p)
  $bytes = $Utf8.GetBytes($json + [char]10)
  $s = [System.IO.File]::Open($staged, [System.IO.FileMode]::CreateNew, [System.IO.FileAccess]::Write)
  try { $s.Write($bytes, 0, $bytes.Length) } finally { $s.Dispose() }
  if (Has $p) { [System.IO.File]::Replace($staged, $p, $null) } else { [System.IO.File]::Move($staged, $p) }
}

function Assert-Path([string]$p, [bool]$dir) {
  if (-not (Has $p)) { return }
  $it = Get-Item -LiteralPath $p -Force
  if ($it.Attributes -band [IO.FileAttributes]::ReparsePoint) { Stop-U "$p is a link; refusing to write through it." }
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
    foreach ($n in @('sync.json', 'collaboration-plugins.json')) { if (Has (P $v $s 'obsidian' $n)) { return "$s/obsidian/$n" } }
  }
  if (Has (P $v '.git' 'orbit-sync') Container) { return '.git/orbit-sync' }
  return ''
}

function Assert-Vault {
  Assert-Path $configDir $true; Assert-Path $pluginsDir $true; Assert-Path $enabledFile $false
  $null = Read-Plugins $enabledFile
  foreach ($id in $Plugins) {
    Assert-Path (P $pluginsDir $id) $true
    foreach ($n in ($BuildFiles + 'data.json')) { Assert-Path (P $pluginsDir $id $n) $false }
  }
}

function Put-File([string]$Source, [string]$Target, [string]$Id) {
  $dir = Split-Path -Parent $Target
  Assert-Path $dir $true; Assert-Path $Target $false
  $staged = Staged-Name $dir
  $script:StagedFiles += $staged
  try {
    [System.IO.File]::Copy($Source, $staged, $false)
    Move-Item -LiteralPath $staged -Destination $Target -Force
  } catch [System.IO.IOException], [System.UnauthorizedAccessException] {
    Stop-Install "A file of $Id is in use or cannot be written ($($_.Exception.Message)). Close Obsidian and run the installer again."
  }
  $it = Get-Item -LiteralPath $Target -Force
  if (($it.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $it.PSIsContainer) { Stop-Install "$Target is not a regular file after the copy; refusing it." }
}

function Select-Vault {
  $cfg = P $env:APPDATA 'obsidian\obsidian.json'; $known = @()
  if (Has $cfg) {
    $reg = Read-Json $cfg
    if ($null -ne $reg -and $reg.PSObject.Properties['vaults']) {
      foreach ($pr in $reg.vaults.PSObject.Properties) {
        $e = $pr.Value
        if ($null -eq $e -or -not $e.PSObject.Properties['path']) { continue }
        $p = [string]$e.path
        if ($p -and (Has $p Container)) { $known += [pscustomobject]@{ Path = (Real-Dir $p); Open = [bool]($e.PSObject.Properties['open'] -and $e.open) } }
      }
    }
  }
  if ($Vault) {
    if (-not (Has $Vault Container)) { Stop-Install "The vault folder $Vault does not exist." }
    $r = Real-Dir $Vault; $m = @($known | Where-Object { $_.Path -eq $r })
    return [pscustomobject]@{ Path = $r; Open = ($m.Count -gt 0 -and $m[0].Open) }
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

function Wait-Obsidian($t) {
  if (-not $t.Open) { return }
  while ([bool](Get-Process -Name 'Obsidian' -ErrorAction SilentlyContinue)) {
    if (-not (Is-Interactive)) { Stop-Install 'Obsidian is running with this vault open. Quit Obsidian and run the installer again; nothing was changed.' 3 }
    if ((Read-Host -Prompt 'Obsidian is running with this vault open. Quit Obsidian, then press Enter (q stops)') -eq 'q') { Stop-Install 'Nothing was changed.' 3 }
  }
}

function Expand-Plugin([string]$arc, [string]$id, [string]$st) {
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  $ok = @("$id/", "$id/main.js", "$id/manifest.json", "$id/styles.css"); $leaf = Split-Path -Leaf $arc
  try { $zip = [System.IO.Compression.ZipFile]::OpenRead($arc) } catch { Stop-U "$leaf is not a readable zip archive." 5 }
  try {
    foreach ($e in $zip.Entries) {
      if ($ok -notcontains $e.FullName) { Stop-U "$leaf holds an unexpected entry ($($e.FullName)); refusing it." 5 }
      if ($e.PSObject.Properties['ExternalAttributes'] -and ((($e.ExternalAttributes -shr 16) -band 0xF000) -eq 0xA000)) { Stop-U "$leaf holds a symbolic link; refusing it." 5 }
    }
    $dir = P $st $id; Mkdir $dir
    foreach ($e in $zip.Entries) { if (-not $e.FullName.EndsWith('/')) { [System.IO.Compression.ZipFileExtensions]::ExtractToFile($e, (P $dir $e.Name), $true) } }
  } finally { $zip.Dispose() }
}

$work = $null
$installing = $false
$backup = $null
$created = @()
$script:StagedFiles = @()
$configCreated = $false
$pluginsCreated = $false
$exitCode = 0
$Plugins = @()
$pluginsDir = ''
$configDir = ''
$enabledFile = ''

try {
  if (-not $Editions.Contains($Edition)) { Stop-Install ("Unknown edition $Edition (known: " + (($Editions.Keys) -join ', ') + ').') }
  $info = $Editions[$Edition]
  $Repo = $info.Repo
  $Product = $info.Product
  $TagPrefix = $info.TagPrefix
  $Plugins = if (-not $Uninstall -and -not $WithNetwork -and $info.Contains('DefaultPlugins')) { $info.DefaultPlugins } else { $info.Plugins }
  $Refuses = @($info.Refuses)
  $OtherEdition = $info.Other
  $OtherProduct = $Editions[$OtherEdition].Product
  if ($Version -ne 'latest' -and $Version -notmatch '^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$') { Stop-Install 'The version must look like 0.1.0 or 0.1.0-dev.18, or be latest.' }
  if (-not $ApiBase.StartsWith('https://') -or -not $WebBase.StartsWith('https://')) { Stop-Install 'Only HTTPS addresses are allowed.' }
  if ($ApiBase -ne $ApiDefault -or $WebBase -ne $WebDefault) { Say "Orbit installer: using the release addresses $ApiBase and $WebBase (ORBIT_INSTALL_API, ORBIT_INSTALL_WEB)." }
  if (-not $Offline -and -not $Uninstall -and -not (Get-Command curl.exe -ErrorAction SilentlyContinue)) { Stop-Install 'curl.exe is required (it comes with Windows 10 1803 and later).' }

  $target = Select-Vault
  $vaultPath = $target.Path
  $configDir = P $vaultPath '.obsidian'
  $pluginsDir = P $configDir 'plugins'
  $enabledFile = P $configDir 'community-plugins.json'
  Assert-Vault
  $teamReason = Team-Reason $vaultPath
  if ($teamReason -and $Edition -ne 'team') { Stop-Install "This is a team vault ($teamReason): $Product is for one person's vault and is never mixed with Orbit in Obsidian Team. Nothing was changed." }
  foreach ($id in $Refuses) {
    if (Has (P $pluginsDir $id)) {
      $hint = if ($Edition -eq 'personal' -and $id -eq 'orbit-identity') { ' (orbit-identity is also the record service of Orbit Personal 0.0.1, whose own install.mjs updates such a vault)' } else { '' }
      Stop-Install (
        "This vault runs ${OtherProduct}: it has the plugin $id$hint. $Product is never installed beside $OtherProduct, " +
        "and removing it here would delete plugins that both editions share. Nothing was changed. " +
        "Keep $OtherProduct in this vault, or remove it first with its own installer (-Edition $OtherEdition -Uninstall) and run this one again."
      )
    }
  }
  if ($teamReason) {
    if ($Uninstall) {
      Stop-U (
        "This is a team vault ($teamReason): Orbit Sync shares its plugins with the whole team, " +
        "so the installer removes nothing here; a maintainer changes the team's plugins for everyone."
      )
    }
    if (-not $TeamVault) {
      Stop-Install (
        "This is a team vault ($teamReason): Orbit Sync brings the team's plugins and keeps every device on the team's build. " +
        "Nothing was changed. A maintainer who means to replace the team's builds here passes -TeamVault."
      )
    }
    Say "Orbit installer: team vault ($teamReason): installing because of -TeamVault; Orbit Sync will share these builds and the plugin list with the team."
  }
  $work = P ([System.IO.Path]::GetTempPath()) ('orbit-install-' + [guid]::NewGuid().ToString('N')); Mkdir $work; $backup = P $work 'backup'

  if ($Uninstall) {
    Say "${Product}: removing the program files of its plugins from $vaultPath"
    $removed = 0
    foreach ($id in $Plugins) { foreach ($n in $BuildFiles) { if (Has (P $pluginsDir $id $n) Leaf) { Say "  remove $id/$n"; $removed++ } } }
    if ($DryRun) { Say 'Dry run: nothing was changed.' }
    else {
      Wait-Obsidian $target; Assert-Vault
      if (Has $enabledFile) {
        $items = Read-Plugins $enabledFile; $kept = @($items | Where-Object { $Plugins -notcontains $_ })
        if ($kept.Count -ne $items.Count) { Write-Plugins $enabledFile $kept }
      }
      foreach ($id in $Plugins) { foreach ($n in $BuildFiles) { Rm-Quiet (P $pluginsDir $id $n) }; Rm-Empty (P $pluginsDir $id) }
      Say "Removed $removed files and disabled the plugins. Their settings (data.json) were kept."
    }
  } else {
    $sourceDir = P $work 'download'; Mkdir $sourceDir; $tag = ''; $script:Token = ''; $assets = @{}
    if ($Offline) {
      if (-not (Has $Offline Container)) { Stop-Install "The offline folder $Offline does not exist." }
      $sourceDir = Real-Dir $Offline
      if (-not (Has (P $sourceDir $Checksums) Leaf)) { Stop-U "$sourceDir has no $Checksums file." }
      $tag = 'offline'
    } else {
      $script:Token = Get-Token; $relFile = P $work 'release.json'
      if ($Version -ne 'latest') {
        $tag = "${TagPrefix}${Version}"
        if (-not (Fetch "$ApiBase/repos/$Repo/releases/tags/$tag" $relFile 'application/vnd.github+json')) { Stop-U "No release $Version of $Product in $Repo." 4 }
      } else {
        $best = $null
        for ($pg = 1; $pg -le 20; $pg++) {
          $pf = P $work "releases-$pg.json"
          if (-not (Fetch "$ApiBase/repos/$Repo/releases?per_page=100&page=$pg" $pf 'application/vnd.github+json')) {
            Stop-U "Cannot reach the releases of ${Repo}: no network, or a private repository without a token (set GITHUB_TOKEN or run gh auth login)." 4
          }
          $list = @(Read-Json $pf)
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
      if (-not $assets.ContainsKey($Checksums)) { Stop-U "Release $tag has no $Checksums file, so it cannot be verified." 4 }
    }
    $assetUrl = { param([string]$n); if ($script:Token) { "$ApiBase/repos/$Repo/releases/assets/$($assets[$n])" } else { "$WebBase/$Repo/releases/download/$tag/$n" } }
    if (-not $Offline -and -not (Fetch (& $assetUrl $Checksums) (P $sourceDir $Checksums) 'application/octet-stream')) { Stop-U "Cannot download $Checksums." 4 }
    $sums = @{}
    foreach ($line in [System.IO.File]::ReadAllLines((P $sourceDir $Checksums), $Utf8)) {
      $m = [regex]::Match($line, '^([0-9a-f]{64}) [ *]([0-9A-Za-z.+_-]+\.zip)$')
      if ($m.Success) { $sums[$m.Groups[2].Value] = $m.Groups[1].Value }
    }
    $stage = P $work 'stage'; Mkdir $stage; $plan = @()
    foreach ($id in $Plugins) {
      $names = @($sums.Keys | Where-Object { $_.StartsWith("$id-") -and $_.Substring($id.Length + 1) -match '^\d' })
      if ($names.Count -eq 0) { Stop-U "$Checksums names no archive of $id." 5 }
      if ($names.Count -gt 1) { Stop-U "$Checksums names more than one archive of $id." 5 }
      $arc = $names[0]; $file = P $sourceDir $arc
      if (-not $Offline) {
        if (-not $assets.ContainsKey($arc)) { Stop-U "Release $tag lists $arc in $Checksums but does not carry it." 4 }
        if (-not (Fetch (& $assetUrl $arc) $file 'application/octet-stream')) { Stop-U "Cannot download $arc." 4 }
      }
      if (-not (Has $file Leaf)) { Stop-U "$arc is missing." 5 }
      $actual = (Get-FileHash -Algorithm SHA256 -LiteralPath $file).Hash.ToLowerInvariant()
      if ($actual -ne $sums[$arc]) { Stop-U "$arc does not match its SHA-256 in $Checksums (expected $($sums[$arc]), got $actual)." 5 }
      Expand-Plugin $file $id $stage
      foreach ($n in $BuildFiles) { if (-not (Has (P $stage $id $n) Leaf)) { Stop-U "$arc lacks $n." 5 } }
      $man = Read-Json (P $stage $id 'manifest.json')
      if ([string]$man.id -ne $id) { Stop-U "$arc carries the manifest of $($man.id), not $id." 5 }
      $plan += [pscustomobject]@{ Id = $id; Version = [string]$man.version }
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
    Say "Every archive matches $Checksums. The checksums come from the same release as the archives: they show that the downloads are complete and undamaged, not who published them."
    if ($older.Count -gt 0 -and -not $Downgrade) { Stop-U ("The release is older than what the vault has (" + ($older -join ', ') + '). Pass -Downgrade to install it anyway.') }
    if ($DryRun) { Say 'Dry run: every archive was verified; nothing was changed.' }
    else {
      Wait-Obsidian $target; Assert-Vault; Mkdir $backup; $installing = $true
      if (-not (Has $configDir)) { Mkdir $configDir; $configCreated = $true }
      if (-not (Has $pluginsDir)) { Mkdir $pluginsDir; $pluginsCreated = $true }
      if (Has $enabledFile) { Copy-Item -LiteralPath $enabledFile -Destination (P $backup 'community-plugins.json') }
      else { [System.IO.File]::WriteAllText((P $backup '.no-community-plugins'), '', $Utf8) }
      foreach ($it in $plan) {
        $dir = P $pluginsDir $it.Id
        if (Has $dir) {
          $sv = P $backup $it.Id; Mkdir $sv
          foreach ($n in $BuildFiles) { if (Has (P $dir $n) Leaf) { Copy-Item -LiteralPath (P $dir $n) -Destination (P $sv $n) } }
        } else { Mkdir $dir; $created += $it.Id }
        foreach ($n in $BuildFiles) { Put-File (P $stage $it.Id $n) (P $dir $n) $it.Id }
      }
      $items = Read-Plugins $enabledFile; $added = @($Plugins | Where-Object { $items -notcontains $_ })
      if ($added.Count -gt 0 -or -not (Has $enabledFile)) { Write-Plugins $enabledFile (@($items) + $added) }
      $installing = $false
      Say "Installed $($plan.Count) plugins of $Product; $($added.Count) newly enabled. Settings already in the vault were kept."
      Say "Next: open the vault in Obsidian and, if it asks, trust the vault's plugins. The $Product guide then opens and takes you through the first steps."
    }
  }
} catch [InstallStop] {
  Write-Host ('Orbit installer: ' + $_.Exception.Message) -ForegroundColor Red; $exitCode = $_.Exception.Code
} catch {
  Write-Host ('Orbit installer: ' + $_.Exception.Message) -ForegroundColor Red; $exitCode = 1
} finally {
  if ($installing) {
    Write-Host 'Orbit installer: the installation failed; putting the vault back as it was.' -ForegroundColor Red
    foreach ($s in $script:StagedFiles) { Rm-Quiet $s }
    foreach ($id in $Plugins) {
      foreach ($n in $BuildFiles) {
        $sv = P $backup $id $n
        if (Has $sv) { Rm-Quiet (P $pluginsDir $id $n); Copy-Item -LiteralPath $sv -Destination (P $pluginsDir $id $n) -Force -ErrorAction SilentlyContinue }
        elseif ((Has (P $backup $id)) -or ($created -contains $id)) { Rm-Quiet (P $pluginsDir $id $n) }
      }
    }
    foreach ($id in $created) { Rm-Empty (P $pluginsDir $id) }
    if (Has (P $backup 'community-plugins.json')) { Rm-Quiet $enabledFile; Copy-Item -LiteralPath (P $backup 'community-plugins.json') -Destination $enabledFile -Force -ErrorAction SilentlyContinue }
    elseif (Has (P $backup '.no-community-plugins')) { Rm-Quiet $enabledFile }
    if ($pluginsCreated) { Rm-Empty $pluginsDir }; if ($configCreated) { Rm-Empty $configDir }
    if ($exitCode -eq 0) { $exitCode = 1 }
  }
  if ($work -and (Has $work)) { Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue }
}
exit $exitCode
