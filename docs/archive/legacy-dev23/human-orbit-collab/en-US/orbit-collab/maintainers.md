---
added: 2026-12-23
---

# For maintainers

English | [简体中文](../../zh-CN/orbit-collab/maintainers.md) · [Contract](../../../agent/orbit-collab/contract/team-files.md)

> [!CAUTION]
> An agent wrote this guide from the source code. No person has reviewed it yet.

As a maintainer you decide for the whole team which plugins, settings and rules everybody gets, and which files only maintainers change. You do this in your own Obsidian and with a few files in `Tools/obsidian/`. Orbit Sync takes your changes to every device. The same changes by anybody else do not count.

## Set up a team vault

1. Keep the vault in a Git repository with a branch on GitHub. In the folder of the vault, tell Git who you are: `git config user.email "<id>+<login>@users.noreply.github.com"`.
2. [Install Orbit](index.md) in the vault and open it in Obsidian.
3. Create `Tools/obsidian/sync.json` with your own GitHub login:

```json
{
  "schema": 1,
  "maintainers": ["alice"],
  "plugins": {
    "orbit-board": { "policy": "shared" },
    "orbit-comments": { "policy": "shared" }
  }
}
```

4. Choose **Sync now**. The settings of Orbit Sync now say **You maintain the team settings: changes on this device are shared.** `.gitignore` has a new block, which lets only the shared files of Obsidian's folder through.
5. Share this folder once by hand, because Orbit Sync never adds a new hidden folder: `git add .obsidian`, `git commit -m "Share the Obsidian settings"`, `git push`.
6. [Protect](#protect-files-and-folders) what only maintainers should change.

A new member clones the repository, sets their own `user.email`, opens the folder in Obsidian and allows its plugins. Plugins and settings are already there.

## Share settings

What you change in your own Obsidian goes to everybody with the next sync:

| You change | The others |
| --- | --- |
| Obsidian's settings, the theme, the snippets that are on | Get it. Members can still give their own device another look |
| Which plugins are on | Get the same list. Every plugin that is not on it is turned off |
| The sidebars and the order of the ribbon | Get it at the next start of Obsidian, or at once with **Apply team layout** |
| The settings of a plugin | Get them if `sync.json` names the plugin |
| Hotkeys, open tabs, the width of a sidebar | Keep their own |

In `sync.json`, `policy` says how much of a plugin's settings you share:

| `policy` | The team shares |
| --- | --- |
| `shared` | Everything except what stands under `local`, such as `"local": ["layout.width"]` |
| `keys` | Only what stands under `keys` |
| `local` | Nothing |

- In the settings of such a plugin members read **Team settings · managed by {maintainers}**. A shared setting that they change goes back.
- Passwords, tokens and paths on your computer are not shared. The settings of Orbit Sync name them.
- **Share this device's plugin settings now** in the settings of Orbit Sync writes all of them at once. **Apply team settings now** brings the team's settings to this device again.
- To open a view whenever Obsidian starts, add for example `"startup": [{ "view": "orbit-notify-inbox", "place": "right" }]`.

## Protect files and folders

Create `Tools/obsidian/protection.json`:

```json
{
  "schema": 1,
  "paths": ["AGENTS.md", "Guides/", "Memory/", "Tools/"],
  "allow": ["Memory/Members/{login}/"],
  "topLevel": true,
  "gitHook": false,
  "privateFolder": "私有"
}
```

| Entry | What it does |
| --- | --- |
| `paths` | Only maintainers change these files and folders. A folder ends in `/` |
| `allow` | Exceptions. `{login}` stands for the member's own login |
| `topLevel` | With `true`, only maintainers add or remove files and folders at the top of the vault |
| `gitHook` | With `true`, Git itself refuses a member's `git commit` of such a change |
| `privateFolder` | A folder that never leaves a device |

- Always protect `Tools/`. A member's change there does not count anyway, but some of these files would keep it, and nobody could tell what is in force.
- When a member changes a protected file, Orbit Sync saves their version in `.git/orbit-sync/kept/`, brings yours back and tells them whom to ask.
- Put the private folder into `.gitignore` as well. Then Orbit Sync moves files that Git ignores into it, so that they do not stay behind when the team moves a folder.
- If the file has a mistake, the version before stays in force, and every device names the file until you repair it.

## Say who looks after a folder

1. Right-click the folder in Orbit Split View and choose **Owners and permissions…**. For the note in front, run **Owners and permissions of this note**.
2. Choose the **Owners** and who may edit: **Every member**, **Owners only** or **Chosen people**. Then choose **Save rule**.
3. At first these rules are only shown. Turn on **Enforce the rules** in the settings of Orbit Identity when the team knows them. From then on, a note is read-only for members who may not edit it.

- If a member changes such a file all the same, for example with another program, the change stays on their device. With **Ask to edit** they send the owner a task.
- This protects against mistakes, not against reading: every device holds the whole vault.
- People who use Git by hand, or an old build of Orbit, can still commit such a change. The status of Orbit Sync then shows you **Commits that crossed the edit rules**. Nothing is taken back; you decide what to do.

## Release a plugin

The team gets the plugin files that lie in your vault.

1. Put the new files there. For Orbit, follow the order of [the day of the update](../../../releases.md#the-day-of-the-update): otherwise a computer of yours that still runs the old version can take the new one back for the whole team. Close Obsidian and run the installer with `--team-vault`, on Windows with `-TeamVault`. Any other plugin you update in Obsidian.
2. If `Tools/obsidian/collaboration-plugins.json` or `Tools/obsidian/team-plugins.json` names the plugin, enter the new checksums. Until they fit, the new files wait on your device.
3. The files and the list go out with the next sync. Each device loads the new build when its member pauses.

The two lists make sure that every device runs exactly the build you approved. List at least the plugins of Orbit:

```json
{
  "schema": 1,
  "plugins": {
    "orbit-board": {
      "assets": { "main.js": "<sha256>", "manifest.json": "<sha256>", "styles.css": "<sha256>" }
    }
  }
}
```

The checksums come from `shasum -a 256 .obsidian/plugins/orbit-board/main.js` and the same for the two other files, on Windows from `Get-FileHash`.

- To go back to an older build, put its files in place and change the list with them. Without the list, Orbit Sync brings the newer build back.
- If a build does not start on a device, this device goes on with the one before. The others are not affected.
- **Members' Orbit builds** in the settings of Orbit Identity shows the build of each device.

## Sign your changes

Anybody who can push could write your name into a commit. If this matters to your team, sign: then a change of the team's files counts only with your key. Members need no key.

1. On each of your devices, create a key and tell Git about it, in the folder of the vault:

```bash
ssh-keygen -t ed25519 -f ~/.ssh/orbit_signing
git config gpg.format ssh
git config user.signingkey ~/.ssh/orbit_signing.pub
git config commit.gpgsign true
ssh-keygen -lf ~/.ssh/orbit_signing.pub
```

2. The last line shows the fingerprint, `SHA256:…`. Give it to every member in person or in another way outside the vault. They enter it in the settings of Orbit Sync under **Pin a fingerprint in advance**.
3. Create `Tools/obsidian/allowed_signers` with one line for each key: your login, then `namespaces="git"`, then the content of the `.pub` file, as in `alice namespaces="git" ssh-ed25519 AAAA…`.
4. Orbit Sync signs this file and sends it. From now on a change without your signature does not count, not even one that you make on github.com. Make it again in the vault, and change something else with it, such as an empty line: a text that is the same as on GitHub gives your device nothing to sign, and it goes back.
5. On another device, look under **Maintainer key** whether your fingerprint stands there.

- If a device cannot tell which key is yours, it says so and takes no change of the team's files. Its member compares the fingerprints and chooses **Trust this key** at the right one. Notes sync all the time.
- If somebody else has added a line, it does not count, and the status names the key. Your own change of the file then waits on your device: remove the line, or choose **Trust this key** in the settings of Orbit Sync if you know the key.
- If somebody without a valid key changed the file at the same time as you, your version stays, and a conflict card shows you theirs.
- For a second device or maintainer, add a line. For a new key, add its line, give Git the new key, then remove the old line.
- Have at least two keys. If the only one is lost, every member has to trust a new one by hand, and you have to commit the team's files again.
- A key with a passphrase must be in `ssh-agent`. If Git cannot sign, your changes of the team's files wait on your device, and your notes go on syncing. The changes stay in use there, also when somebody else changes the same file meanwhile, and go out by themselves once Git can sign again.

## Change the maintainers

Add a login to `maintainers` in `sync.json`, or take one off. What a former maintainer wrote stays valid.

- Have at least two maintainers, so that the team can go on when one is away.
- Change the list on one device only, and let it sync before you change it again. If two devices change it at the same time, all that was added and removed counts, and whoever was removed stays off.
- Whoever is a maintainer can take somebody on until their own removal has reached their device. Check the list after you take somebody off.
- The last maintainer cannot leave: name somebody else first. If two take each other off, both stay.
- When the file names other people than those in charge, the status shows who they are. Write exactly these names into the file and save it, then change the list as you like.
- If you sign, the new maintainer's key needs a line in `allowed_signers` first.

## Move the store

Only a vault that began with a build of 0.0 needs this: its shared records still lie in `Agent/collaboration/`. The team's tie-breaker chooses **Move the store** in the settings of Orbit Identity. The list there shows whose devices still run an old build; wait for them. If the move stops half way, **Finish the move** ends it. The [contract](../../../agent/orbit-collab/contract/store.md#moving-the-store) says what happens then.

## Clean up

- **Rebuild caches and clean up** first lists what it would do. The part **Shared files (maintainers)** is yours: it removes what early builds and devices that were silent for 180 days left in the store.
- **Clean up Orbit Sync's files on this device** removes versions that were kept aside more than 30 days ago, among other things. It only concerns your device.

## When something is wrong

| You read | What to do |
| --- | --- |
| **{path} is invalid ({detail}); team settings are not applied until it is fixed.** | Repair the file. The maintainers stay the same meanwhile |
| **{plugin} was updated on this device but does not match the team manifest; update the manifest before sharing the build.** | Enter the new checksums |
| **{plugin} keeps changing {keys} back, so these values stay on this device; a maintainer can list device settings under local in sync.json.** | Add these settings under `local` |
| **Another device keeps rewriting Orbit Sync's block in .gitignore; update Orbit Sync on every maintainer device.** | Update Orbit on your other devices |
| **The team requires signed maintainer commits and Git on this device has no SSH signing key, so changes to the team settings and plugins stay here until one is configured.** | Do step 1 of [Sign your changes](#sign-your-changes) here, and add the key |
| **Git cannot sign with the key {key} on this device, so changes that need a signature wait here and all others go out without one. Unlock the key, start the SSH agent or password manager that holds it, or correct Git's signing settings; the waiting changes then go out by themselves.** | Add the key to `ssh-agent` with `ssh-add`, or open the password manager that keeps it. If its file was moved, give Git the new place, as in step 1 of [Sign your changes](#sign-your-changes) |
| **The list of maintainers in {path} does not match the people in charge ({maintainers}). One of them has to save the file with exactly these names; after that, the list can be changed again.** | Write exactly these names into the file and save it. If they are there already, change something else as well, such as an empty line |
| **Two changes by maintainers contradict each other in {path} ({settings}); one of them is in use. Save the file again if the other one should count.** | Two maintainers, or two of your devices, changed this setting at the same time. Write the value that should count into the file and save it. All other changes of both are in use |
| **This device cannot verify the first maintainer list in this history. The previous list is unchanged; ask a maintainer to check the vault history.** | If somebody committed the first `sync.json` who is not in it, change something in the file and save it, such as an empty line. Do the same with `protection.json` and `access.json` if the vault has them. Otherwise find out who replaced the history or merged another vault into it |
| **No maintainer has saved {path} yet, so it can only protect more, not less. What it holds back stays on this device and is not lost. One of the maintainers ({maintainers}) has to change something in the file, such as an empty line, and save it.** | Read the file first: somebody else wrote it, and your save approves all of it. Correct what is wrong, or add an empty line, and save it. After that, the members' waiting notes sync as the file allows |
| **The remote history was rewritten. Orbit Sync does not merge the old history back; ask a maintainer how to move this device to the new history.** | Put the old history back on GitHub. If you cannot, everybody saves what is not pushed yet and clones the vault again |
| **The upstream branch is missing, so your changes stay here until a maintainer checks the remote.** | Restore the branch on GitHub |
| **Sync stopped: {names} differ only in letter case or form. A maintainer removes one of the two names with Git; this device then syncs again by itself.** | Delete one of the two files on github.com. If somebody has just changed only the letter case of a folder, and this device still runs an older version: give the folder its old name again until the device is up to date |
| **a .gitattributes file in the repository would change this binary file; it stays on this device until .gitattributes is fixed** | Add a line such as `*.png binary` to `.gitattributes` |
