import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";

import { installerText } from "../../installer/package-release.mjs";
import { INSTALL, LABEL, PS1, TEAM, createInstaller, installerDir, run, shellInstaller, supported, teamInstaller, tree } from "./helpers/one-step-installer.mjs";

shellInstaller(() => {
  it("installs every plugin of the edition from verified archives, keeps the plugins already enabled and the settings already there, and enables its own after them", async t => {
    const { install, release, vault } = teamInstaller(t);
    const target = vault("Team Vault 团队", { plugins: ["other-plugin", "orbit-board"], files: { "plugins/orbit-board/main.js": "// old\n", "plugins/orbit-board/manifest.json": "{\"id\":\"orbit-board\",\"version\":\"0.0.1\"}", "plugins/orbit-board/data.json": "{\"keep\":true}\n" } });
    const result = await install(["--offline", release, "--vault", target, "--yes"]);
    assert.equal(result.code, 0, result.out);
    const enabled = JSON.parse(readFileSync(path.join(target, ".obsidian", "community-plugins.json"), "utf8"));
    assert.deepEqual(enabled, ["other-plugin", "orbit-board", ...TEAM.plugins.filter(id => id !== "orbit-board")]);
    for (const id of TEAM.plugins) assert.equal(readFileSync(path.join(target, ".obsidian", "plugins", id, "main.js"), "utf8"), `// ${id} 0.2.0\n`);
    assert.equal(readFileSync(path.join(target, ".obsidian", "plugins", "orbit-board", "data.json"), "utf8"), "{\"keep\":true}\n");
    assert.match(result.out, /update {2}orbit-board 0\.0\.1 -> 0\.2\.0/);
    assert.match(result.out, /The checksums come from the same release as the archives: they show that the downloads are complete and undamaged, not who published them\./);
    const again = await install(["--offline", release, "--vault", target, "--yes"]);
    assert.equal(again.code, 0, again.out);
    assert.match(again.out, /0 newly enabled/);
    assert.deepEqual(JSON.parse(readFileSync(path.join(target, ".obsidian", "community-plugins.json"), "utf8")), enabled, "running twice changes nothing more");
  });

  it("a dry run verifies everything and writes nothing; uninstall removes only the program files and keeps the settings", async t => {
    const { install, release, vault } = teamInstaller(t);
    const target = vault("Dry And Back", { files: { "plugins/orbit-board/data.json": "{\"keep\":1}\n" } });
    const before = tree(target);
    const dry = await install(["--offline", release, "--vault", target, "--dry-run"]);
    assert.equal(dry.code, 0, dry.out);
    assert.match(dry.out, /Dry run: every archive was verified/);
    assert.deepEqual(tree(target), before);
    assert.equal((await install(["--offline", release, "--vault", target, "--yes"])).code, 0);
    const removed = await install(["--vault", target, "--uninstall", "--yes"]);
    assert.equal(removed.code, 0, removed.out);
    assert.deepEqual(JSON.parse(readFileSync(path.join(target, ".obsidian", "community-plugins.json"), "utf8")), ["other-plugin"]);
    assert.deepEqual(tree(path.join(target, ".obsidian", "plugins")), { "orbit-board": { "data.json": "{\"keep\":1}\n" } });
  });
});

describe("one-step installer for Windows", () => {
  const text = readFileSync(PS1, "utf8");
  it("the double-click wrapper starts Windows PowerShell by its full path, never a powershell.exe from the current folder", () => {
    const cmd = readFileSync(path.join(installerDir, "Install-Orbit.cmd"), "utf8");
    assert.match(cmd, /"%SystemRoot%\\System32\\WindowsPowerShell\\v1\.0\\powershell\.exe" -NoProfile -ExecutionPolicy Bypass -File "%~dp0install\.ps1" %\*/);
    assert.doesNotMatch(cmd.replace(/"%SystemRoot%[^"]*powershell\.exe"/i, ""), /powershell/i);
  });
  it("Windows PowerShell 5.1 counts each release, not the whole JSON page as one release", () => {
    assert.deepEqual(text.split(/\r?\n/).filter(line => /@\(\s*Read-Json\b/i.test(line)), []);
  });
  it("the installer of a development build carries the name of its release and takes it unless -Pre, -Version or another edition says otherwise", () => {
    const own = TEAM.tagPrefix + LABEL;
    assert.ok(installerText("install.ps1", "team", own).includes(`\r\n$PinnedRelease = '${own}'\r\n`));
    assert.ok(text.includes("if (-not $Pre -and -not $PSBoundParameters.ContainsKey('Version') -and $PinnedRelease.StartsWith($TagPrefix)) { $Version = "));
  });
  it("the team-vault gate refuses non-interactively, prompts only in a terminal, defaults to No, and keeps -TeamVault working", () => {
    assert.ok(text.includes("if ($teamReason -and $Edition -eq 'personal') { Stop-Install \"This is a team vault ($teamReason): $Product is for one person's vault and is never mixed with Orbit in Obsidian Team. Nothing was changed.\" }"));
    const block = text.slice(text.indexOf("if ($teamReason) {"), text.indexOf("$script:SharedList = Test-OldSharedList"));
    assert.ok(block, "the team-vault gate exists");
    assert.ok(block.indexOf("if ($Uninstall)") < block.indexOf("if (-not $TeamVault)"), "uninstall is refused before any prompt");
    assert.match(block, /if \(-not \(Is-Interactive\)\) \{\s*Stop-Install \(\s*"This is a team vault \(\$teamReason\): changing plugins here may affect other members\. " \+\s*"Nothing was changed\. A maintainer can pass -TeamVault to proceed\."\s*\)\s*\}/);
    assert.match(block, /Read-Host -Prompt "This is a team vault \(\$teamReason\): changing plugins here may affect other members\. Install anyway\? \[y\/N\]"/);
    assert.match(block, /if \(\$answer\.Trim\(\) -notmatch '\^\(y\|yes\)\$'\) \{\s*Stop-Install 'Nothing was changed\. A maintainer can pass -TeamVault to proceed\.'\s*\}/);
    assert.match(block, /Say "Orbit installer: team vault \(\$teamReason\): installing after confirmation\. Check the plugin versions on every device\."/);
    assert.match(block, /Say "Orbit installer: team vault \(\$teamReason\): installing because of -TeamVault\. Check the plugin versions on every device\."/);
  });
  it("mirrors the shell installer's guards: new temporary files only, team vaults, downgrades, the token's host, checked asset fields, the checksum's limit", () => {
    assert.doesNotMatch(text, /\.orbit-new"/, "no fixed staged name");
    assert.match(text, /\[System\.IO\.FileMode\]::CreateNew/);
    assert.match(text, /\[System\.IO\.File\]::Copy\(\$Source, \$staged, \$false\)/);
    assert.match(text, /\[switch\]\$TeamVault/);
    assert.match(text, /\[switch\]\$Downgrade/);
    assert.match(text, /this is a team vault/i);
    assert.match(text, /removes nothing here/);
    assert.match(text, /ORBIT_INSTALL_SEND_TOKEN/);
    assert.match(text, /'\^\\d\+\$'/);
    assert.match(text, /not who published them/);
    assert.doesNotMatch(text, /New-Item -ItemType Directory/, "folders are created with .NET, without wildcard paths");
  });
  it("only Windows Cloud Files tags can pass the reparse-point guard", () => {
    const guard = text.slice(text.indexOf("function Assert-Path"), text.indexOf("function Get-Token"));
    assert.match(guard, /ReparsePoint\) \{\s*try \{ \$cloud = \[OrbitInstallFiles\]::IsCloudPlaceholder\(\$it\.FullName\) \}/);
    assert.match(guard, /catch \{ Stop-FileError \$p \$_\.Exception \}\s*if \(-not \$cloud\) \{ Stop-U/);
    const check = text.slice(text.indexOf("public static bool IsCloudPlaceholder"), text.indexOf("public static string DirectoryPath"));
    assert.match(check, /CreateFile\(name, 0, 7, IntPtr.Zero, 3, 0x02000000 \| 0x00200000, IntPtr.Zero\)/);
    assert.match(check, /!GetFileInformationByHandleEx\(file, 9, out info,/);
    const rule = check.match(/return \(info\.ReparseTag & ~(0x[\dA-F]+)u\) == (0x[\dA-F]+)u;/);
    assert.ok(rule, "a failed or unrecognised tag must never be accepted as a placeholder");
    const cloud = tag => ((tag & ~Number(rule[1])) >>> 0) === Number(rule[2]);
    for (let variant = 0; variant < 16; variant++) assert.ok(cloud(0x9000001a + (variant << 12)));
    for (const other of [0, 0xa0000003, 0xa000000c, 0x9000001b, 0xb000001a]) assert.ok(!cloud(other));
  });

  it("the Windows installer accepts cloud folders and files but stops if their tag is unreadable", { skip: supported && "Windows only" }, async t => {
    const { root, vault } = createInstaller(t);
    const target = vault("Cloud"), before = tree(target);
    const shell = path.join(process.env.SystemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
    const command = [
      "Add-Type 'public static class OrbitInstallFiles { public static string DirectoryPath(string path) { return path; } public static bool IsCloudPlaceholder(string path) { if (path == System.Environment.GetEnvironmentVariable(\"UNREADABLE\")) throw new System.IO.IOException(); return true; } }'",
      'function Get-Item([string]$LiteralPath, [switch]$Force) {',
      '  $item = Microsoft.PowerShell.Management\\Get-Item -LiteralPath $LiteralPath -Force',
      '  if ($LiteralPath -eq $env:TARGET) { return $item }',
      '  [pscustomobject]@{ FullName = $item.FullName; PSIsContainer = $item.PSIsContainer; Attributes = [IO.FileAttributes]::ReparsePoint }',
      '}',
      '& $env:INSTALLER -Vault $env:TARGET -Uninstall -DryRun -Yes; exit $LASTEXITCODE',
    ].join("\n");
    const env = { ...process.env, APPDATA: root, TEMP: root, TMP: root, INSTALLER: PS1, TARGET: target };
    const check = UNREADABLE => run(shell, ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", command], { env: { ...env, UNREADABLE } });
    assert.match((await check("")).stdout, /Dry run/);
    await assert.rejects(check(path.join(target, ".obsidian", "community-plugins.json")), e => e.code === 1 && /Cannot access .*community-plugins\.json.*Nothing was changed/.test(e.stdout));
    assert.deepEqual(tree(target), before);
  });

  it("backups precede changes, failed removals abort, and recovery is verified before cleanup", () => {
    assert.ok(text.includes("function Restore-Changes"), "an explicit rollback covers removals too");
    const save = text.indexOf("Save-Original $enabledFile");
    assert.ok(save >= 0 && save < text.indexOf("$script:Installing = $true"));
    assert.ok(text.includes("if (-not $restored)"), "failure retains the backup");
    assert.ok(text.includes("Assert-SameFile"));
    assert.ok(!text.includes("Rm-Quiet (P $pluginsDir"));
    assert.ok(!text.includes("Rm-Quiet $enabledFile"));
  });

  it("keeps Windows roots absolute, resolves junctions and cleans up staged files even on failed replacement", () => {
    assert.ok(text.includes("GetFinalPathNameByHandle"));
    assert.ok(text.includes("Path.GetPathRoot("));
    assert.ok(!text.includes("$m[0].Open"));
    assert.ok(text.includes(".Open = $true"));
    assert.ok(text.includes("MoveFileEx"));
    assert.ok(!text.includes("[System.IO.File]::Replace("));
    assert.match(text, /finally \{\s*if \(Has \$staged\) \{ Remove-Item -LiteralPath \$staged/);
  });

  it("a volume without final paths falls back to its absolute name, including the drive root", () => {
    const real = text.slice(text.indexOf("function Real-Dir"), text.indexOf("function Read-Json"));
    assert.match(real, /\$full = \(Get-Item -LiteralPath \$p -Force\)\.FullName/);
    assert.match(real, /try \{ \[OrbitInstallFiles\]::DirectoryPath\(\$full\) \}\s*catch \{/);
    assert.match(real, /GetPathRoot\(\$full\)[\s\S]*return \$full/);
  });

  it("a listed vault without a final path does not block another Windows vault or lose its open flag", { skip: supported && "Windows only" }, async t => {
    const { root, vault } = createInstaller(t);
    const other = vault("Virtual disk"), target = vault("Local disk");
    const registry = path.join(root, "virtual-home", "obsidian");
    mkdirSync(registry, { recursive: true });
    writeFileSync(path.join(registry, "obsidian.json"), JSON.stringify({ vaults: { virtual: { path: other, open: true } } }));
    const shell = path.join(process.env.SystemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
    const command = [
      "Add-Type 'public static class OrbitInstallFiles { public static string DirectoryPath(string path) { if (path == System.Environment.GetEnvironmentVariable(\"VIRTUAL\")) throw new System.ComponentModel.Win32Exception(50); return path; } }'",
      'function Get-Process { return $true }',
      '& $env:INSTALLER -Vault $env:TARGET -Uninstall -Yes; exit $LASTEXITCODE',
    ].join("\n");
    const env = { ...process.env, APPDATA: path.dirname(registry), TEMP: root, TMP: root, INSTALLER: PS1, VIRTUAL: other };
    const select = TARGET => run(shell, ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", command], { env: { ...env, TARGET } });
    assert.match((await select(target)).stdout, /Removed 0 files/);
    await assert.rejects(select(other), e => e.code === 3 && /Obsidian is running/.test(e.stdout));
  });

  it("an open Windows junction cannot be hidden by an earlier closed entry", { skip: supported && "Windows only" }, async t => {
    const { root, vault } = createInstaller(t);
    const target = vault("Open on Windows", { plugins: ["orbit-identity"] });
    const alias = path.join(root, "Windows junction");
    symlinkSync(target, alias, "junction");
    const registry = path.join(root, "win-home", "obsidian");
    mkdirSync(registry, { recursive: true });
    writeFileSync(path.join(registry, "obsidian.json"), JSON.stringify({ vaults: { first: { path: target }, second: { path: alias, open: true } } }));
    const before = tree(target);
    const shell = path.join(process.env.SystemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
    const command = 'function Get-Process { return $true }; & $env:INSTALLER -Vault $env:TARGET -Uninstall -Yes; exit $LASTEXITCODE';
    const env = { ...process.env, APPDATA: path.dirname(registry), TEMP: root, TMP: root, INSTALLER: PS1, TARGET: target };
    await assert.rejects(run(shell, ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", command], { env }), e => e.code === 3 && /Obsidian is running/.test(e.stdout));
    assert.deepEqual(tree(target), before);
  });

  it("a Windows file error identifies the blocked file and tells the member how to retry", () => {
    assert.ok(text.includes("Close Obsidian and run the installer again."));
    assert.ok(text.includes("GetBaseException().Message"));
  });

  it("a locked build or enabled list rolls back a Windows uninstall, including read-only files, and says how to retry", { skip: supported && "Windows only" }, async t => {
    const { root, vault } = createInstaller(t);
    const { chmodSync, statSync } = await import("node:fs");
    const target = vault("Locked on Windows", { plugins: ["orbit-identity", "orbit-board", "other"], files: {
      "plugins/orbit-identity/main.js": "old",
      "plugins/orbit-identity/data.json": "{}",
      "plugins/orbit-board/styles.css": "locked",
    } });
    const before = tree(target);
    const shell = path.join(process.env.SystemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
    const command = [
      '$lock = [IO.File]::Open($env:LOCKED, "Open", "Read", "Read")',
      'try { & $env:SHELL_EXE -NoProfile -ExecutionPolicy Bypass -File $env:INSTALLER -Edition team -Vault $env:TARGET -Uninstall -Yes; exit $LASTEXITCODE } finally { $lock.Dispose() }',
    ].join("\n");
    const program = path.join(target, ".obsidian", "plugins", "orbit-identity", "main.js");
    chmodSync(program, 0o444);
    for (const name of ["plugins/orbit-identity/main.js", "plugins/orbit-board/styles.css", "community-plugins.json"]) {
      const locked = path.join(target, ".obsidian", name);
      const env = { ...process.env, APPDATA: root, TEMP: root, TMP: root, LOCKED: locked, SHELL_EXE: shell, INSTALLER: PS1, TARGET: target };
      await assert.rejects(run(shell, ["-NoProfile", "-Command", command], { env }), e => {
        const out = e.stdout + e.stderr;
        assert.ok(out.includes(locked), out);
        assert.match(out, /Close Obsidian and run the installer again\./);
        return /restored/i.test(out);
      });
      assert.deepEqual(tree(target), before);
      assert.equal(statSync(program).mode & 0o200, 0, "the original is still read-only");
    }
  });

  it("lists the same edition as the shared table", () => {
    assert.match(text, new RegExp(`Repo = '${TEAM.repository}'`));
    assert.match(text, new RegExp(`Product = '${TEAM.product}'`));
    assert.match(text, new RegExp(`TagPrefix = '${TEAM.tagPrefix}'`));
    assert.match(text, new RegExp(`Plugins = @\\(${TEAM.plugins.map(id => `'${id}'`).join(", ")}\\)`));
    assert.match(text, new RegExp(`Refuses = @\\(${TEAM.refuses.map(id => `'${id}'`).join(", ")}\\)\\s+Other = '${TEAM.other}'`));
    assert.match(text, /Stop-Install "This vault runs \$\{OtherProduct\}: it has the plugin \$id\$hint\./);
    assert.match(text, /\(-Edition \$OtherEdition -Uninstall\)/);
  });
  it("runs strict, never elevates, never evaluates downloaded text and talks only HTTPS", () => {
    assert.match(text, /Set-StrictMode -Version Latest/);
    assert.match(text, /\$ErrorActionPreference = 'Stop'/);
    assert.doesNotMatch(text, /Invoke-Expression|\biex\b|RunAs|Start-Process|-Verb/i);
    assert.deepEqual([...text.matchAll(/'(https?:[^']*)'/g)].map(match => match[1]).filter(url => !url.startsWith("https://")), []);
    assert.match(text, /--proto', '=https', '--proto-redir', '=https'/);
  });
});

describe("one-step installer table", () => {
  it("the shell installer lists the same edition as the shared table", () => {
    const text = readFileSync(INSTALL, "utf8");
    assert.match(text, new RegExp(`edition_repo_team="${TEAM.repository}"`));
    assert.match(text, new RegExp(`edition_name_team="${TEAM.product}"`));
    assert.match(text, new RegExp(`edition_tag_team="${TEAM.tagPrefix}"`));
    assert.match(text, new RegExp(`edition_plugins_team="${TEAM.plugins.join(" ")}"`));
    assert.match(text, new RegExp(`edition_refuses_team="${TEAM.refuses.join(" ")}"`));
    assert.match(text, new RegExp(`edition_other_team="${TEAM.other}"`));
  });
});
