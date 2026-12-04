[CmdletBinding()]
param(
  [string]$Vault = '',
  [string]$Version = 'latest',
  [switch]$Pre,
  [string]$Edition = 'team',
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
    Plugins = @('orbit-personal', 'orbit-board', 'orbit-notify', 'orbit-split-explorer', 'orbit-pdf')
    Refuses = @('orbit-identity', 'orbit-sync', 'orbit-decisions', 'orbit-comments', 'orbit-projects')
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
  InstallStop([string]$message, [int]$code) : base($message) { $this.Code = $code }
}

function Stop-Install([string]$Message, [int]$Code = 1) { throw [InstallStop]::new($Message, $Code) }
function Say([string]$Text) { Write-Host $Text }

function Test-Interactive {
  if ($Yes) { return $false }
  try { return [Environment]::UserInteractive -and -not [Console]::IsInputRedirected } catch { return $false }
}

function Read-Answer([string]$Prompt) {
  if (-not (Test-Interactive)) { return $null }
  return Read-Host -Prompt $Prompt
}

function Get-VersionKey([string]$Text) {
  $match = [regex]::Match($Text, '^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$')
  if (-not $match.Success) { return $null }
  $pre = @()
  if ($match.Groups[4].Success) { $pre = $match.Groups[4].Value.Split('.') }
  return [pscustomobject]@{ Core = @([int]$match.Groups[1].Value, [int]$match.Groups[2].Value, [int]$match.Groups[3].Value); Pre = $pre }
}

function Compare-VersionKey($A, $B) {
  for ($i = 0; $i -lt 3; $i++) { if ($A.Core[$i] -ne $B.Core[$i]) { return $A.Core[$i] - $B.Core[$i] } }
  if ($A.Pre.Count -eq 0 -or $B.Pre.Count -eq 0) { return [int]($A.Pre.Count -eq 0) - [int]($B.Pre.Count -eq 0) }
  $length = [Math]::Max($A.Pre.Count, $B.Pre.Count)
  for ($i = 0; $i -lt $length; $i++) {
    if ($i -ge $A.Pre.Count) { return -1 }
    if ($i -ge $B.Pre.Count) { return 1 }
    $x = $A.Pre[$i]; $y = $B.Pre[$i]
    $nx = $x -match '^\d+$'; $ny = $y -match '^\d+$'
    if ($nx -and $ny -and [long]$x -ne [long]$y) { return [Math]::Sign([long]$x - [long]$y) }
    if ($nx -ne $ny) { if ($nx) { return -1 } else { return 1 } }
    $order = [string]::CompareOrdinal($x, $y)
    if ($order -ne 0) { return $order }
  }
  return 0
}

function Read-Json([string]$Path) {
  $text = [System.IO.File]::ReadAllText($Path, $Utf8)
  return ConvertFrom-Json -InputObject $text
}

function Read-PluginList([string]$Path) {
  if (-not (Test-Path -LiteralPath $Path)) { return ,@() }
  $text = [System.IO.File]::ReadAllText($Path, $Utf8).Trim()
  if (-not $text.StartsWith('[')) { Stop-Install "$Path is not a list of plugin IDs; fix or remove it. Nothing was changed." }
  $value = ConvertFrom-Json -InputObject $text
  $items = @()
  if ($null -ne $value) { $items = @($value) }
  foreach ($item in $items) { if ($item -isnot [string]) { Stop-Install "$Path is not a list of plugin IDs; fix or remove it. Nothing was changed." } }
  return ,$items
}

function New-StagedName([string]$Folder) { return (Join-Path $Folder ('.orbit-new.' + [guid]::NewGuid().ToString('N'))) }

function Write-PluginList([string]$Path, [string[]]$Items) {
  $json = ConvertTo-Json -InputObject @($Items)
  if ($Items.Count -eq 0) { $json = '[]' }
  $staged = New-StagedName (Split-Path -Parent $Path)
  $bytes = $Utf8.GetBytes($json + [char]10)
  $stream = [System.IO.File]::Open($staged, [System.IO.FileMode]::CreateNew, [System.IO.FileAccess]::Write)
  try { $stream.Write($bytes, 0, $bytes.Length) } finally { $stream.Dispose() }
  if (Test-Path -LiteralPath $Path) { [System.IO.File]::Replace($staged, $Path, $null) } else { [System.IO.File]::Move($staged, $Path) }
}

function Get-Sha256([string]$Path) { return (Get-FileHash -Algorithm SHA256 -LiteralPath $Path).Hash.ToLowerInvariant() }

function Assert-Folder([string]$Path) {
  if (-not (Test-Path -LiteralPath $Path)) { return }
  $item = Get-Item -LiteralPath $Path -Force
  if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { Stop-Install "$Path is a link; refusing to write through it. Nothing was changed." }
  if (-not $item.PSIsContainer) { Stop-Install "$Path is not a folder. Nothing was changed." }
}

function Assert-File([string]$Path) {
  if (-not (Test-Path -LiteralPath $Path)) { return }
  $item = Get-Item -LiteralPath $Path -Force
  if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { Stop-Install "$Path is a link; refusing to write through it. Nothing was changed." }
  if ($item.PSIsContainer) { Stop-Install "$Path is not a regular file. Nothing was changed." }
}

function Get-Token {
  if ($ApiBase -ne $ApiDefault -and $env:ORBIT_INSTALL_SEND_TOKEN -ne '1') {
    Write-Host "Orbit installer: no token is sent to $ApiBase; it is not api.github.com."
    return ''
  }
  if ($env:GITHUB_TOKEN) { return $env:GITHUB_TOKEN }
  if ($env:GH_TOKEN) { return $env:GH_TOKEN }
  if (Get-Command gh -ErrorAction SilentlyContinue) {
    try {
      $token = (& gh auth token 2>$null | Out-String).Trim()
      if ($LASTEXITCODE -eq 0 -and $token) { return $token }
    } catch { return '' }
  }
  return ''
}

function Invoke-Fetch([string]$Url, [string]$OutFile, [string]$Accept = '') {
  if (-not $Url.StartsWith('https://')) { Stop-Install 'Refusing a non-HTTPS address.' }
  $curlArgs = @('--fail', '--silent', '--show-error', '--location', '--proto', '=https', '--proto-redir', '=https', '--tlsv1.2', '--connect-timeout', '20', '--max-time', '600', '--output', $OutFile, '--header', 'User-Agent: orbit-installer')
  if ($Accept) { $curlArgs += @('--header', "Accept: $Accept") }
  if (Test-Path -LiteralPath $OutFile) { Remove-Item -LiteralPath $OutFile -Force }
  if ($script:Token -and $Url.StartsWith("$ApiBase/")) {
    $config = 'header = "Authorization: Bearer ' + $script:Token + '"'
    $config | & curl.exe --config - @curlArgs $Url
  } else {
    & curl.exe @curlArgs $Url
  }
  return ($LASTEXITCODE -eq 0 -and (Test-Path -LiteralPath $OutFile -PathType Leaf))
}

function Get-RealFolder([string]$Path) { return (Get-Item -LiteralPath $Path -Force).FullName.TrimEnd('\') }

function Get-TeamVaultReason([string]$VaultPath) {
  foreach ($spelling in @('Tools', 'tools')) {
    foreach ($name in @('sync.json', 'collaboration-plugins.json')) {
      $candidate = Join-Path (Join-Path (Join-Path $VaultPath $spelling) 'obsidian') $name
      if (Test-Path -LiteralPath $candidate) { return "$spelling/obsidian/$name" }
    }
  }
  if (Test-Path -LiteralPath (Join-Path (Join-Path $VaultPath '.git') 'orbit-sync') -PathType Container) { return '.git/orbit-sync' }
  return ''
}

function Assert-VaultPaths {
  Assert-Folder $configDir
  Assert-Folder $pluginsDir
  Assert-File $enabledFile
  $null = Read-PluginList $enabledFile
  foreach ($id in $Plugins) {
    Assert-Folder (Join-Path $pluginsDir $id)
    foreach ($name in ($BuildFiles + 'data.json')) { Assert-File (Join-Path (Join-Path $pluginsDir $id) $name) }
  }
}

function Put-File([string]$Source, [string]$Target, [string]$Id) {
  $folder = Split-Path -Parent $Target
  Assert-Folder $folder
  Assert-File $Target
  $staged = New-StagedName $folder
  $script:StagedFiles += $staged
  try {
    [System.IO.File]::Copy($Source, $staged, $false)
    Move-Item -LiteralPath $staged -Destination $Target -Force
  } catch [System.IO.IOException], [System.UnauthorizedAccessException] {
    Stop-Install "A file of $Id is in use or cannot be written ($($_.Exception.Message)). Close Obsidian and run the installer again."
  }
  $item = Get-Item -LiteralPath $Target -Force
  if (($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $item.PSIsContainer) { Stop-Install "$Target is not a regular file after the copy; refusing it." }
}

function Select-Vault {
  $config = Join-Path $env:APPDATA 'obsidian\obsidian.json'
  $known = @()
  if (Test-Path -LiteralPath $config) {
    $registry = Read-Json $config
    if ($null -ne $registry -and $registry.PSObject.Properties['vaults']) {
      foreach ($property in $registry.vaults.PSObject.Properties) {
        $entry = $property.Value
        if ($null -eq $entry -or -not $entry.PSObject.Properties['path']) { continue }
        $path = [string]$entry.path
        if (-not $path -or -not (Test-Path -LiteralPath $path -PathType Container)) { continue }
        $open = [bool]($entry.PSObject.Properties['open'] -and $entry.open)
        $known += [pscustomobject]@{ Path = (Get-RealFolder $path); Open = $open }
      }
    }
  }
  if ($Vault) {
    if (-not (Test-Path -LiteralPath $Vault -PathType Container)) { Stop-Install "The vault folder $Vault does not exist." }
    $real = Get-RealFolder $Vault
    $match = @($known | Where-Object { $_.Path -eq $real })
    return [pscustomobject]@{ Path = $real; Open = ($match.Count -gt 0 -and $match[0].Open) }
  }
  if (-not (Test-Path -LiteralPath $config)) { Stop-Install 'Obsidian has no vault on this computer yet. Open or create a vault in Obsidian once, or pass -Vault <folder>.' }
  if ($known.Count -eq 0) { Stop-Install 'None of the vaults that Obsidian lists exists on this computer. Pass -Vault <folder>.' }
  Say 'Vaults that Obsidian knows on this computer:'
  for ($i = 0; $i -lt $known.Count; $i++) { Say ('  {0}) {1}' -f ($i + 1), $known[$i].Path) }
  if ($known.Count -eq 1) {
    if (Test-Interactive) {
      $answer = Read-Answer 'Install into this vault? [Y/n]'
      if ($answer -and $answer -notmatch '^[Yy]') { Stop-Install 'Nothing was changed.' }
    } elseif (-not $Yes) {
      Stop-Install 'Pass -Vault <folder>, or -Yes to take this vault without a question.'
    }
    return $known[0]
  }
  if (-not (Test-Interactive)) { Stop-Install 'Several vaults found: pass -Vault <folder>.' }
  $pick = Read-Answer 'Number of the vault to install into'
  $number = 0
  if (-not [int]::TryParse([string]$pick, [ref]$number) -or $number -lt 1 -or $number -gt $known.Count) { Stop-Install 'No vault chosen; nothing was changed.' }
  return $known[$number - 1]
}

function Test-ObsidianRunning { return [bool](Get-Process -Name 'Obsidian' -ErrorAction SilentlyContinue) }

function Wait-Obsidian($Target) {
  if (-not $Target.Open) { return }
  while (Test-ObsidianRunning) {
    if (-not (Test-Interactive)) { Stop-Install 'Obsidian is running with this vault open. Quit Obsidian and run the installer again; nothing was changed.' 3 }
    $answer = Read-Answer 'Obsidian is running with this vault open. Quit Obsidian, then press Enter (q stops)'
    if ($answer -eq 'q') { Stop-Install 'Nothing was changed.' 3 }
  }
}

function Expand-Plugin([string]$Archive, [string]$Id, [string]$Stage) {
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  $allowed = @("$Id/", "$Id/main.js", "$Id/manifest.json", "$Id/styles.css")
  $leaf = Split-Path -Leaf $Archive
  $zip = $null
  try { $zip = [System.IO.Compression.ZipFile]::OpenRead($Archive) } catch { Stop-Install "$leaf is not a readable zip archive. Nothing was changed." 5 }
  try {
    foreach ($entry in $zip.Entries) {
      if ($allowed -notcontains $entry.FullName) { Stop-Install "$leaf holds an unexpected entry ($($entry.FullName)); refusing it. Nothing was changed." 5 }
      if ($entry.PSObject.Properties['ExternalAttributes'] -and ((($entry.ExternalAttributes -shr 16) -band 0xF000) -eq 0xA000)) { Stop-Install "$leaf holds a symbolic link; refusing it. Nothing was changed." 5 }
    }
    $folder = Join-Path $Stage $Id
    [System.IO.Directory]::CreateDirectory($folder) | Out-Null
    foreach ($entry in $zip.Entries) {
      if ($entry.FullName.EndsWith('/')) { continue }
      [System.IO.Compression.ZipFileExtensions]::ExtractToFile($entry, (Join-Path $folder $entry.Name), $true)
    }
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
  $Repo = $info.Repo; $Product = $info.Product; $TagPrefix = $info.TagPrefix; $Plugins = $info.Plugins; $Refuses = @($info.Refuses); $OtherEdition = $info.Other; $OtherProduct = $Editions[$OtherEdition].Product
  if ($Version -ne 'latest' -and $Version -notmatch '^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$') { Stop-Install 'The version must look like 0.1.0 or 0.1.0-dev.18, or be latest.' }
  if (-not $ApiBase.StartsWith('https://') -or -not $WebBase.StartsWith('https://')) { Stop-Install 'Only HTTPS addresses are allowed.' }
  if ($ApiBase -ne $ApiDefault -or $WebBase -ne $WebDefault) { Write-Host "Orbit installer: using the release addresses $ApiBase and $WebBase (ORBIT_INSTALL_API, ORBIT_INSTALL_WEB)." }
  if (-not $Offline -and -not $Uninstall -and -not (Get-Command curl.exe -ErrorAction SilentlyContinue)) { Stop-Install 'curl.exe is required (it comes with Windows 10 1803 and later).' }

  $target = Select-Vault
  $vaultPath = $target.Path
  $configDir = Join-Path $vaultPath '.obsidian'
  $pluginsDir = Join-Path $configDir 'plugins'
  $enabledFile = Join-Path $configDir 'community-plugins.json'
  Assert-VaultPaths
  $teamReason = Get-TeamVaultReason $vaultPath
  if ($teamReason -and $Edition -ne 'team') { Stop-Install "This is a team vault ($teamReason): $Product is for one person's vault and is never mixed with Orbit in Obsidian Team. Nothing was changed." }
  foreach ($id in $Refuses) {
    if (Test-Path -LiteralPath (Join-Path $pluginsDir $id)) {
      $hint = ''
      if ($Edition -eq 'personal' -and $id -eq 'orbit-identity') { $hint = ' (orbit-identity is also the record service of Orbit Personal 0.0.1, whose own install.mjs updates such a vault)' }
      Stop-Install "This vault runs ${OtherProduct}: it has the plugin $id$hint. $Product is never installed beside $OtherProduct, and removing it here would delete plugins that both editions share. Nothing was changed. Keep $OtherProduct in this vault, or remove it first with its own installer (-Edition $OtherEdition -Uninstall) and run this one again."
    }
  }
  if ($teamReason) {
    if ($Uninstall) { Stop-Install "This is a team vault ($teamReason): Orbit Sync shares its plugins with the whole team, so the installer removes nothing here; a maintainer changes the team's plugins for everyone. Nothing was changed." }
    if (-not $TeamVault) { Stop-Install "This is a team vault ($teamReason): Orbit Sync brings the team's plugins and keeps every device on the team's build. Nothing was changed. A maintainer who means to replace the team's builds here passes -TeamVault." }
    Write-Host "Orbit installer: team vault ($teamReason): installing because of -TeamVault; Orbit Sync will share these builds and the plugin list with the team."
  }
  $work = Join-Path ([System.IO.Path]::GetTempPath()) ('orbit-install-' + [guid]::NewGuid().ToString('N'))
  [System.IO.Directory]::CreateDirectory($work) | Out-Null
  $backup = Join-Path $work 'backup'

  if ($Uninstall) {
    Say "${Product}: removing the program files of its plugins from $vaultPath"
    $removed = 0
    foreach ($id in $Plugins) { foreach ($name in $BuildFiles) { if (Test-Path -LiteralPath (Join-Path (Join-Path $pluginsDir $id) $name) -PathType Leaf) { Say "  remove $id/$name"; $removed++ } } }
    if ($DryRun) { Say 'Dry run: nothing was changed.' }
    else {
      Wait-Obsidian $target
      Assert-VaultPaths
      if (Test-Path -LiteralPath $enabledFile) {
        $items = Read-PluginList $enabledFile
        $kept = @($items | Where-Object { $Plugins -notcontains $_ })
        if ($kept.Count -ne $items.Count) { Write-PluginList $enabledFile $kept }
      }
      foreach ($id in $Plugins) {
        $folder = Join-Path $pluginsDir $id
        foreach ($name in $BuildFiles) { $file = Join-Path $folder $name; if (Test-Path -LiteralPath $file -PathType Leaf) { Remove-Item -LiteralPath $file -Force } }
        if ((Test-Path -LiteralPath $folder) -and -not (Get-ChildItem -LiteralPath $folder -Force)) { Remove-Item -LiteralPath $folder -Force }
      }
      Say "Removed $removed files and disabled the plugins. Their settings (data.json) were kept."
    }
  } else {
    $sourceDir = Join-Path $work 'download'
    [System.IO.Directory]::CreateDirectory($sourceDir) | Out-Null
    $tag = ''
    $script:Token = ''
    $assets = @{}
    if ($Offline) {
      if (-not (Test-Path -LiteralPath $Offline -PathType Container)) { Stop-Install "The offline folder $Offline does not exist." }
      $sourceDir = Get-RealFolder $Offline
      if (-not (Test-Path -LiteralPath (Join-Path $sourceDir $Checksums) -PathType Leaf)) { Stop-Install "$sourceDir has no $Checksums file. Nothing was changed." }
      $tag = 'offline'
    } else {
      $script:Token = Get-Token
      $releasesFile = Join-Path $work 'releases.json'
      if (-not (Invoke-Fetch "$ApiBase/repos/$Repo/releases?per_page=100" $releasesFile 'application/vnd.github+json')) { Stop-Install "Cannot reach the releases of ${Repo}: no network, or a private repository without a token (set GITHUB_TOKEN or run gh auth login). Nothing was changed." 4 }
      $best = $null
      foreach ($release in @(Read-Json $releasesFile)) {
        $name = [string]$release.tag_name
        if (-not $name.StartsWith($TagPrefix) -or $release.draft) { continue }
        $number = $name.Substring($TagPrefix.Length)
        $key = Get-VersionKey $number
        if ($null -eq $key) { continue }
        if ($Version -ne 'latest') { if ($number -eq $Version) { $best = @{ Key = $key; Tag = $name } }; continue }
        if ($release.prerelease -and -not $Pre) { continue }
        if ($null -eq $best -or (Compare-VersionKey $key $best.Key) -gt 0) { $best = @{ Key = $key; Tag = $name } }
      }
      if ($null -eq $best) {
        $hint = ''
        if (-not $Pre -and $Version -eq 'latest') { $hint = ' (pass -Pre to include development builds)' }
        Stop-Install "No release $Version of $Product in $Repo$hint. Nothing was changed." 4
      }
      $tag = $best.Tag
      $releaseFile = Join-Path $work 'release.json'
      if (-not (Invoke-Fetch "$ApiBase/repos/$Repo/releases/tags/$tag" $releaseFile 'application/vnd.github+json')) { Stop-Install "Cannot read release $tag. Nothing was changed." 4 }
      foreach ($asset in @((Read-Json $releaseFile).assets)) {
        if ($null -eq $asset -or -not $asset.PSObject.Properties['id'] -or -not $asset.PSObject.Properties['name']) { continue }
        if ($asset.id -is [bool]) { continue }
        $assetId = [string]$asset.id; $assetName = [string]$asset.name
        if ($assetId -notmatch '^\d+$' -or $assetName -notmatch '^[0-9A-Za-z.+_-]+$') { continue }
        if (-not $assets.ContainsKey($assetName)) { $assets[$assetName] = $assetId }
      }
      if (-not $assets.ContainsKey($Checksums)) { Stop-Install "Release $tag has no $Checksums file, so it cannot be verified. Nothing was changed." 4 }
    }

    $assetUrl = {
      param([string]$Name)
      if ($script:Token) { return "$ApiBase/repos/$Repo/releases/assets/$($assets[$Name])" }
      return "$WebBase/$Repo/releases/download/$tag/$Name"
    }

    if (-not $Offline) {
      if (-not (Invoke-Fetch (& $assetUrl $Checksums) (Join-Path $sourceDir $Checksums) 'application/octet-stream')) { Stop-Install "Cannot download $Checksums. Nothing was changed." 4 }
    }
    $sums = @{}
    foreach ($line in [System.IO.File]::ReadAllLines((Join-Path $sourceDir $Checksums), $Utf8)) {
      $match = [regex]::Match($line, '^([0-9a-f]{64}) [ *]([0-9A-Za-z.+_-]+\.zip)$')
      if ($match.Success) { $sums[$match.Groups[2].Value] = $match.Groups[1].Value }
    }

    $stage = Join-Path $work 'stage'
    [System.IO.Directory]::CreateDirectory($stage) | Out-Null
    $plan = @()
    foreach ($id in $Plugins) {
      $names = @($sums.Keys | Where-Object { $_.StartsWith("$id-") -and $_.Substring($id.Length + 1) -match '^\d' })
      if ($names.Count -eq 0) { Stop-Install "$Checksums names no archive of $id. Nothing was changed." 5 }
      if ($names.Count -gt 1) { Stop-Install "$Checksums names more than one archive of $id. Nothing was changed." 5 }
      $archive = $names[0]
      $file = Join-Path $sourceDir $archive
      if (-not $Offline) {
        if (-not $assets.ContainsKey($archive)) { Stop-Install "Release $tag lists $archive in $Checksums but does not carry it. Nothing was changed." 4 }
        if (-not (Invoke-Fetch (& $assetUrl $archive) $file 'application/octet-stream')) { Stop-Install "Cannot download $archive. Nothing was changed." 4 }
      }
      if (-not (Test-Path -LiteralPath $file -PathType Leaf)) { Stop-Install "$archive is missing. Nothing was changed." 5 }
      $actual = Get-Sha256 $file
      if ($actual -ne $sums[$archive]) { Stop-Install "$archive does not match its SHA-256 in $Checksums (expected $($sums[$archive]), got $actual). Nothing was changed." 5 }
      Expand-Plugin $file $id $stage
      foreach ($name in $BuildFiles) { if (-not (Test-Path -LiteralPath (Join-Path (Join-Path $stage $id) $name) -PathType Leaf)) { Stop-Install "$archive lacks $name. Nothing was changed." 5 } }
      $manifest = Read-Json (Join-Path (Join-Path $stage $id) 'manifest.json')
      if ([string]$manifest.id -ne $id) { Stop-Install "$archive carries the manifest of $($manifest.id), not $id. Nothing was changed." 5 }
      $plan += [pscustomobject]@{ Id = $id; Version = [string]$manifest.version }
    }

    Say "$Product ($tag) into ${vaultPath}:"
    $older = @()
    foreach ($item in $plan) {
      $installed = Join-Path (Join-Path $pluginsDir $item.Id) 'manifest.json'
      if (Test-Path -LiteralPath $installed -PathType Leaf) {
        $old = '?'
        try { $old = [string](Read-Json $installed).version } catch { $old = '?' }
        $newKey = Get-VersionKey $item.Version; $oldKey = Get-VersionKey $old
        if ($null -ne $newKey -and $null -ne $oldKey -and (Compare-VersionKey $newKey $oldKey) -lt 0) {
          Say "  downgrade $($item.Id) $old -> $($item.Version)"
          $older += "$($item.Id) $old -> $($item.Version)"
        } else {
          Say "  update  $($item.Id) $old -> $($item.Version)"
        }
      } else {
        Say "  install $($item.Id) $($item.Version)"
      }
    }
    Say "Every archive matches $Checksums. The checksums come from the same release as the archives: they show that the downloads are complete and undamaged, not who published them."
    if ($older.Count -gt 0 -and -not $Downgrade) { Stop-Install ("The release is older than what the vault has (" + ($older -join ', ') + "). Pass -Downgrade to install it anyway. Nothing was changed.") }
    if ($DryRun) { Say 'Dry run: every archive was verified; nothing was changed.' }
    else {
      Wait-Obsidian $target
      Assert-VaultPaths
      [System.IO.Directory]::CreateDirectory($backup) | Out-Null
      $installing = $true
      if (-not (Test-Path -LiteralPath $configDir)) { [System.IO.Directory]::CreateDirectory($configDir) | Out-Null; $configCreated = $true }
      if (-not (Test-Path -LiteralPath $pluginsDir)) { [System.IO.Directory]::CreateDirectory($pluginsDir) | Out-Null; $pluginsCreated = $true }
      if (Test-Path -LiteralPath $enabledFile) { Copy-Item -LiteralPath $enabledFile -Destination (Join-Path $backup 'community-plugins.json') } else { [System.IO.File]::WriteAllText((Join-Path $backup '.no-community-plugins'), '', $Utf8) }
      foreach ($item in $plan) {
        $folder = Join-Path $pluginsDir $item.Id
        if (Test-Path -LiteralPath $folder) {
          $saved = Join-Path $backup $item.Id
          [System.IO.Directory]::CreateDirectory($saved) | Out-Null
          foreach ($name in $BuildFiles) { $file = Join-Path $folder $name; if (Test-Path -LiteralPath $file -PathType Leaf) { Copy-Item -LiteralPath $file -Destination (Join-Path $saved $name) } }
        } else {
          [System.IO.Directory]::CreateDirectory($folder) | Out-Null
          $created += $item.Id
        }
        foreach ($name in $BuildFiles) { Put-File (Join-Path (Join-Path $stage $item.Id) $name) (Join-Path $folder $name) $item.Id }
      }
      $items = Read-PluginList $enabledFile
      $added = @($Plugins | Where-Object { $items -notcontains $_ })
      if ($added.Count -gt 0 -or -not (Test-Path -LiteralPath $enabledFile)) { Write-PluginList $enabledFile (@($items) + $added) }
      $installing = $false
      Say "Installed $($plan.Count) plugins of $Product; $($added.Count) newly enabled. Settings already in the vault were kept."
      Say "Next: open the vault in Obsidian and, if it asks, trust the vault's plugins. The $Product guide then opens and takes you through the first steps."
    }
  }
} catch [InstallStop] {
  Write-Host ('Orbit installer: ' + $_.Exception.Message) -ForegroundColor Red
  $exitCode = $_.Exception.Code
} catch {
  Write-Host ('Orbit installer: ' + $_.Exception.Message) -ForegroundColor Red
  $exitCode = 1
} finally {
  if ($installing) {
    Write-Host 'Orbit installer: the installation failed; putting the vault back as it was.' -ForegroundColor Red
    foreach ($staged in $script:StagedFiles) { if (Test-Path -LiteralPath $staged) { Remove-Item -LiteralPath $staged -Force -ErrorAction SilentlyContinue } }
    foreach ($id in $Plugins) {
      $folder = Join-Path $pluginsDir $id
      foreach ($name in $BuildFiles) {
        $saved = Join-Path (Join-Path $backup $id) $name
        if (Test-Path -LiteralPath $saved) {
          Remove-Item -LiteralPath (Join-Path $folder $name) -Force -ErrorAction SilentlyContinue
          Copy-Item -LiteralPath $saved -Destination (Join-Path $folder $name) -Force -ErrorAction SilentlyContinue
        }
        elseif ((Test-Path -LiteralPath (Join-Path $backup $id)) -or ($created -contains $id)) { Remove-Item -LiteralPath (Join-Path $folder $name) -Force -ErrorAction SilentlyContinue }
      }
    }
    foreach ($id in $created) {
      $folder = Join-Path $pluginsDir $id
      if ((Test-Path -LiteralPath $folder) -and -not (Get-ChildItem -LiteralPath $folder -Force)) { Remove-Item -LiteralPath $folder -Force -ErrorAction SilentlyContinue }
    }
    if (Test-Path -LiteralPath (Join-Path $backup 'community-plugins.json')) {
      Remove-Item -LiteralPath $enabledFile -Force -ErrorAction SilentlyContinue
      Copy-Item -LiteralPath (Join-Path $backup 'community-plugins.json') -Destination $enabledFile -Force -ErrorAction SilentlyContinue
    }
    elseif (Test-Path -LiteralPath (Join-Path $backup '.no-community-plugins')) { Remove-Item -LiteralPath $enabledFile -Force -ErrorAction SilentlyContinue }
    if ($pluginsCreated -and (Test-Path -LiteralPath $pluginsDir) -and -not (Get-ChildItem -LiteralPath $pluginsDir -Force)) { Remove-Item -LiteralPath $pluginsDir -Force -ErrorAction SilentlyContinue }
    if ($configCreated -and (Test-Path -LiteralPath $configDir) -and -not (Get-ChildItem -LiteralPath $configDir -Force)) { Remove-Item -LiteralPath $configDir -Force -ErrorAction SilentlyContinue }
    if ($exitCode -eq 0) { $exitCode = 1 }
  }
  if ($work -and (Test-Path -LiteralPath $work)) { Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue }
}
exit $exitCode
