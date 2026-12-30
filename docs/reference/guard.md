# Protection (`guard`)

English | [简体中文](guard.zh-CN.md) | [Reference index](README.md)

Keep files private and check unexpected deletions.

| Property | Value |
| --- | --- |
| Module | `guard` |
| Needs | `host`, [`ops`](ops.md) |
| Availability | Always on |
| Platforms | 8 all, 10 different ([details](platforms.md)) |

## Settings

### Mass-deletion limit (`guard.deletion-limit`)

Pauses sync and asks for confirmation when more than this many files are deleted or reverted within 10 minutes, from 0 to 100. Where several rules apply, the lowest limit counts.

| Property | Value |
| --- | --- |
| Normal | `100` |
| Type and limits | `integer (0..100)` |
| Who may set it | Person (all devices) |
| Level | Advanced |

| Value | Sentence |
| --- | --- |
| `100` | Ask before deleting more than 100 files in ten minutes. |

### Additional private folder (`guard.private-folder`)

Enter one folder name. Matching folders at any depth stay private, along with the built-in English and Chinese private folder names and Git-ignored files. Sending pauses until a maintainer confirms the additional private folder or selects none, or while team choices conflict or a legacy protection file cannot be read.

| Property | Value |
| --- | --- |
| Normal | `""` |
| Type and limits | `string (<= 201) \| null` |
| Who may set it | Person (all devices) |
| Level | Advanced |
| When | Team space; Maintainer |

| Value | Sentence |
| --- | --- |
| `null` | The additional private folder is not confirmed, so sending is paused until it is confirmed. |
| `""` | No additional private folders. |
| Text | Folders named … also stay private. |

### Sort Git-ignored files (`guard.private-sort`)

During sync, move stray Git-ignored files into the private folder under the same relative path, skipping open files, keys and environment folders.

| Property | Value |
| --- | --- |
| Normal | `true` |
| Type and limits | `boolean` |
| Who may set it | This device only |
| Level | Advanced |
| When | Team space; Computer only; Git |

| Value | Sentence |
| --- | --- |
| `true` | Sync on this device automatically moves stray Git-ignored files into the private folder. |
| `false` | Sync on this device leaves stray Git-ignored files where they are. |

## Operations

### Approve or remove team plugin build digests (`guard.approve-build`)

Maintainers record or remove approved build digests for team plugins; pulled builds that do not match are set aside.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person only; Team space; Maintainer |
| Feature | `guard.unapproved-plugins` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `pluginId` | `string (<= 100)` | Yes | — |
| `assets` | `record<string, string (<= 128)>` | No | — |
| `remove` | `boolean` | No | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `pluginId` | `string (<= 100)` | Yes | — |
| `approved` | `boolean` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `invalid-digest` | Build digests must be 64-character lowercase hex digests. |
| `unverified` | This device has not verified maintainer authority yet. |

### Start team setup (`guard.begin-team`)

I will become this team's first super administrator, able to appoint maintainers, and confirm the additional private folder below.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person only; Team space; uses `host.team-origin` |
| Feature | `guard.hand-over-maintainers` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `folder` | `string (<= 201)` | Yes | Additional private folder, blank for none |
| `yieldTo` | `string (<= 120)` | No | Person ID or confirmed GitHub login |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `existing` | A maintainer list exists or could not be ruled out. Ask the team's administrator or previous maintainers to check the roster and Git history. |

### Copy invitation link (`guard.copy-invite`)

Builds the team invitation link and copies it to the clipboard for a person.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent; Team space; uses `clipboard` |
| Feature | `guard.found-team` |

#### Input

No input.

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `address` | `string (<= 4096)` | Yes | — |

### Confirm deletions or restore files (`guard.deletions`)

Applies only to the versions you checked. If the files change, check them again.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person only |
| Feature | `guard.mass-deletion` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `batch` | `string (<= 160)` | Yes | ID of the deletion batch just reviewed |
| `action` | `enum: confirm \| restore` | Yes | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `requested` | `integer (>= 0)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `stale` | The waiting deletions changed. Check them again. |

#### Example

```json
{
  "input": {
    "batch": "reviewed",
    "action": "restore"
  }
}
```

### Clear reviewed file holds (`guard.forget-held-config`)

Remove local holds after verification or replacement.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person only |
| Feature | `guard.hold-unverified-config` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `entries` | `array<key(held-config)> (<= 500)` | Yes | — |

#### Answer

No output.

### Set up a team workspace (`guard.found-team`)

Turns this vault into a team workspace, with you under this name as its first super administrator.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person only; Personal space; Computer only; uses `host.team-found` |
| Feature | `guard.found-team` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `name` | `string (<= 80)` | Yes | Team name |
| `called` | `string (<= 80)` | Yes | My name |
| `folder` | `string (<= 201)` | Yes | Additional private folder, blank for none |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `already-team` | This Git repository already is a team workspace. Clone it and choose “Somebody new” when you open it. |
| `no-git` | A team workspace needs a Git remote, and this vault has none yet. Create a Git repository and connect a remote first. |
| `private-in-git` | Git already holds private files, and everybody who joins would get them. Remove them from Git and its history first, or start with a new, empty repository. |
| `shallow` | This computer has only part of the Git history, so it cannot be checked. Fetch all of it first. |
| `unchecked` | The Git history could not be checked, so no team workspace was set up. Try again later. |
| `unreachable` | The Git remote could not be reached. Check your connection and sign-in, then try again. |

### Check whether a team workspace can be set up (`guard.found-team-status`)

Checks the Git remote, its history and the private folders, and writes nothing.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent; Personal space; Computer only; uses `host.team-found` |
| Feature | `guard.found-team` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `folder` | `string (<= 201)` | No | Additional private folder, blank for none |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `why` | `enum: no-git \| unreachable \| shallow \| already-team \| private-in-git \| unchecked \| null` | Yes | — |
| `remote` | `string (<= 1000) \| null` | Yes | — |
| `syncOn` | `boolean` | Yes | — |
| `privateFiles` | `integer (>= 0)` | Yes | — |

### Hand over or update maintainers (`guard.hand-over-maintainers`)

Only the super administrator can appoint or remove maintainers or transfer authority to one of them. Keep at least one maintainer.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person only; Team space; Maintainer |
| Feature | `guard.hand-over-maintainers` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `add` | `array<string (<= 120)> (<= 100)` | No | — |
| `remove` | `array<string (<= 120)> (<= 100)` | No | — |
| `successor` | `string (<= 120)` | No | Next super administrator |
| `confirmDiverged` | `boolean` | No | Confirm saving the resolved maintainer list as canonical |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `maintainers` | `array<string (<= 120)> (<= 100)` | Yes | — |
| `diverged` | `boolean` | Yes | — |
| `keptAdministrator` | `boolean` | No | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `denied` | Only the verified super administrator can appoint or remove maintainers. |
| `empty` | The maintainer list cannot be empty. Keep at least one maintainer. |
| `successor` | Choose one of the remaining maintainers as super administrator. |
| `unknown-person` | One or more people in this list are not recognized yet. |
| `unverified` | This device has not verified the current maintainers yet. |

### Import from an older store: Approved team plugin builds (`guard.import-approved-builds`)

Keep the old source, author and date without editing the original.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person only; Team space; Maintainer |
| Feature | `guard.unapproved-plugins` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `key` | `string (<= 200)` | Yes | — |
| `private` | `boolean` | No | — |
| `hold` | `boolean` | No | — |
| `sum` | `string (<= 20)` | No | — |
| `record` | `object` | Yes | — |

#### Answer

`enum (9) | object`

### Import into this personal vault: Approved team plugin builds (`guard.import-approved-builds-solo`)

Keep the old source, author and date without editing the original.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person only; Personal space |
| Feature | `guard.unapproved-plugins` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `key` | `string (<= 200)` | Yes | — |
| `private` | `boolean` | No | — |
| `hold` | `boolean` | No | — |
| `sum` | `string (<= 20)` | No | — |
| `record` | `object` | Yes | — |

#### Answer

`enum (9) | object`

### Import from an older store: Team maintainer list (`guard.import-maintainers`)

Keep the old source, author and date without editing the original.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person only; Team space; Maintainer |
| Feature | `guard.hand-over-maintainers` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `key` | `string (<= 200)` | Yes | — |
| `private` | `boolean` | No | — |
| `hold` | `boolean` | No | — |
| `sum` | `string (<= 20)` | No | — |
| `record` | `object` | Yes | — |

#### Answer

`enum (9) | object`

### Import into this personal vault: Team maintainer list (`guard.import-maintainers-solo`)

Keep the old source, author and date without editing the original.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person only; Personal space |
| Feature | `guard.hand-over-maintainers` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `key` | `string (<= 200)` | Yes | — |
| `private` | `boolean` | No | — |
| `hold` | `boolean` | No | — |
| `sum` | `string (<= 20)` | No | — |
| `record` | `object` | Yes | — |

#### Answer

`enum (9) | object`

### Import from an older store: Protected path rules (`guard.import-protected`)

Keep the old source, author and date without editing the original.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person only; Team space; Maintainer |
| Feature | `guard.protected-paths` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `key` | `string (<= 200)` | Yes | — |
| `private` | `boolean` | No | — |
| `hold` | `boolean` | No | — |
| `sum` | `string (<= 20)` | No | — |
| `record` | `object` | Yes | — |

#### Answer

`enum (9) | object`

### Import into this personal vault: Protected path rules (`guard.import-protected-solo`)

Keep the old source, author and date without editing the original.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person only; Personal space |
| Feature | `guard.protected-paths` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `key` | `string (<= 200)` | Yes | — |
| `private` | `boolean` | No | — |
| `hold` | `boolean` | No | — |
| `sum` | `string (<= 20)` | No | — |
| `record` | `object` | Yes | — |

#### Answer

`enum (9) | object`

### Import from an older store: Maintainer signing keys (`guard.import-signers`)

Keep the old source, author and date without editing the original.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person only; Team space; Maintainer |
| Feature | `guard.maintainer-signatures` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `key` | `string (<= 200)` | Yes | — |
| `private` | `boolean` | No | — |
| `hold` | `boolean` | No | — |
| `sum` | `string (<= 20)` | No | — |
| `record` | `object` | Yes | — |

#### Answer

`enum (9) | object`

### Import into this personal vault: Maintainer signing keys (`guard.import-signers-solo`)

Keep the old source, author and date without editing the original.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person only; Personal space |
| Feature | `guard.maintainer-signatures` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `key` | `string (<= 200)` | Yes | — |
| `private` | `boolean` | No | — |
| `hold` | `boolean` | No | — |
| `sum` | `string (<= 20)` | No | — |
| `record` | `object` | Yes | — |

#### Answer

`enum (9) | object`

### Run vault install preflight check (`guard.install-preflight`)

Check personal/team vault markers, folder identity, settings and build files before installing or uninstalling.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent; Computer only; uses `host.install-preflight` |
| Feature | `guard.install-personal-preflight` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `mode` | `enum: install \| uninstall` | No | — |
| `teamVaultOverride` | `boolean` | No | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `ok` | `boolean` | Yes | — |
| `kind` | `enum: solo \| team` | Yes | — |
| `teamMarkers` | `array<string (<= 1000)> (<= 32)` | Yes | — |
| `issues` | `array<object> (<= 50)` | Yes | — |

#### Example

```json
{
  "input": {
    "mode": "install"
  }
}
```

### Keep accepted shared erases (`guard.keep-erases`)

Called by Orbit itself: a present maintainer signs previously accepted shared erases when a signing key is removed.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent; Team space; Maintainer |
| Feature | `guard.hand-over-maintainers` |

#### Input

No input.

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `count` | `integer (>= 0)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `denied` | Only a verified maintainer can sign accepted erases. |

### List kept versions (`guard.list-versions`)

List up to 100 versions kept on this device for 30 days and see how much space they use.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person only; uses `host.versions` |
| Feature | `guard.kept-versions` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `offset` | `integer (>= 0)` | No | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `versions` | `array<object> (<= 100)` | Yes | — |
| `count` | `integer (>= 0)` | Yes | — |
| `used` | `integer (>= 0)` | Yes | — |
| `limit` | `integer (>= 0)` | Yes | — |

#### Example

```json
{
  "input": {}
}
```

### Trust or pin maintainer signing keys (`guard.pin-signers`)

Trust maintainer signing keys from the team's own signed records, or choose which candidate root version to trust when ambiguous.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person only; Team space; Computer only; Git; uses `host.guard-git` |
| Feature | `guard.maintainer-signatures` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `action` | `enum: trust \| pin \| clear` | Yes | — |
| `commit` | `string (<= 80)` | No | Git object ID |
| `fingerprint` | `string (<= 120)` | No | SSH key fingerprint (SHA256:...) |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `state` | `enum: off \| pinned \| ambiguous \| unmatched \| missing \| untrusted` | Yes | — |
| `fingerprints` | `array<string (<= 120)> (<= 100)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `invalid-fingerprint` | Invalid SSH key fingerprint format; expected SHA256:... |
| `missing-target` | Specify the candidate commit to trust or a key fingerprint from the team's records. |
| `unknown-candidate` | That candidate key version was not found. Refresh and try again. |

### Keep a local protection result (`guard.remember-git`)

Remember a verified key or a completed private move on this device.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person only |
| Feature | `guard.maintainer-signatures` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `receipt` | `string (<= 64)` | Yes | — |

#### Answer

No output.

### Restore a kept version (`guard.restore-version`)

Keep the current file first, then put the chosen version back at its original path.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person only; uses `host.versions` |
| Feature | `guard.kept-versions` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `id` | `string (<= 100)` | Yes | ID of the kept version |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `id` | `string (<= 100)` | Yes | ID of the kept version |
| `path` | `string (<= 4096)` | Yes | — |
| `bytes` | `integer (>= 0)` | Yes | — |
| `at` | `date-time` | Yes | — |
| `reason` | `enum: carrier \| takeover \| module \| merge \| restore \| deletion` | Yes | — |

### Show a kept version (`guard.show-version`)

Read up to 49152 bytes from the given offset as Base64, with a text preview when available.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person only; uses `host.versions` |
| Feature | `guard.kept-versions` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `id` | `string (<= 100)` | Yes | ID of the kept version |
| `offset` | `integer (>= 0)` | No | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `info` | `object` | Yes | — |
| `offset` | `integer (>= 0)` | Yes | — |
| `base64` | `string (<= 65536)` | Yes | — |
| `text` | `string (<= 49152) \| null` | Yes | — |

### Inspect maintainer signing keys (`guard.signer-status`)

Inspect the pinned key fingerprints on this device, candidate versions awaiting trust, untrusted tip keys and Git signing status.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent; Team space; Computer only; Git; uses `host.guard-git` |
| Feature | `guard.maintainer-signatures` |

#### Input

No input.

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `state` | `enum: off \| pinned \| ambiguous \| unmatched \| missing \| untrusted` | Yes | — |
| `required` | `boolean \| null` | Yes | — |
| `pinned` | `object \| null` | Yes | — |
| `candidates` | `array<object> (<= 50)` | Yes | — |
| `untrustedKeys` | `array<object> (<= 50)` | Yes | — |
| `signing` | `object` | Yes | — |

#### Example

```json
{
  "input": {}
}
```

### Move Git-ignored files into the private folder (`guard.sort-private`)

Scan stray Git-ignored files and move them into the private folder under the same relative path; use dryRun to preview.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent; Team space; Computer only; Git; uses `host.guard-git` |
| Feature | `guard.private-sort` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `dryRun` | `boolean` | No | Preview without moving files |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `dryRun` | `boolean` | Yes | — |
| `moved` | `array<object> (<= 200)` | Yes | — |
| `removed` | `array<string (<= 1000)> (<= 200)` | Yes | — |
| `secrets` | `integer (>= 0)` | Yes | — |
| `waiting` | `integer (>= 0)` | Yes | — |
| `failed` | `integer (>= 0)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `folder-unset` | The private folder is not confirmed yet. Set it in settings first. |

### Check sync protection and pending deletions (`guard.status`)

See which transfers Orbit can stop, which files are waiting, since when and where the change began. Agents see counts by reason instead of file details.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `guard.private-folder` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `offset` | `integer (>= 0)` | No | Number of files to skip in each direction |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `limit` | `integer (>= 0)` | Yes | — |
| `git` | `object` | Yes | — |
| `obsidianSync` | `object` | Yes | — |
| `none` | `object` | Yes | — |
| `held` | `array<object> (<= 200)` | Yes | — |
| `counts` | `array<object> (<= 17)` | Yes | — |
| `founderDevice` | `object` | No | — |
| `setup` | `object \| null` | Yes | — |
| `waiting` | `array<object> (<= 2)` | Yes | — |

#### Example

```json
{
  "input": {}
}
```

### Check protection and verification status (`guard.team-status`)

Inspect active maintainers, device verification state, protected paths, signer key pin status and held team settings or builds.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent; Team space |
| Feature | `guard.hand-over-maintainers` |

#### Input

No input.

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `verified` | `boolean \| null` | Yes | — |
| `administrator` | `string (<= 120) \| null` | Yes | Person ID or confirmed GitHub login |
| `canBegin` | `boolean` | No | — |
| `earlierMaintainers` | `array<string (<= 80)> (<= 100)` | No | — |
| `founderDevice` | `object` | No | — |
| `waitingForRoster` | `enum: team \| takeover` | No | — |
| `founders` | `array<string (<= 120)> (<= 100)` | No | — |
| `maintains` | `boolean \| null` | Yes | — |
| `maintainers` | `array<string (<= 120)> (<= 100)` | Yes | — |
| `diverged` | `boolean` | Yes | — |
| `fallbackActive` | `boolean` | Yes | — |
| `protection` | `object` | Yes | — |
| `signerState` | `enum: off \| pinned \| ambiguous \| unmatched \| missing \| untrusted` | Yes | — |
| `signingUnavailable` | `boolean` | Yes | — |
| `refusedWrites` | `array<object> (<= 20)` | No | — |
| `heldConfigCount` | `integer (>= 0)` | Yes | — |
| `heldConfig` | `array<object> (<= 100)` | Yes | — |
| `hookStatus` | `enum: installed \| removed \| skipped \| off \| unavailable` | Yes | — |
| `lastPrivateSort` | `object \| null` | Yes | — |
| `hasAcceptedErases` | `boolean` | No | — |

#### Example

```json
{
  "input": {}
}
```

### Update protected paths and top-level folder rules (`guard.update-protection`)

Configure paths reserved for maintainers, exception patterns, top-level folder restrictions and the optional Git pre-commit hook.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person only; Team space; Maintainer |
| Feature | `guard.protected-paths` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `paths` | `array<string (<= 200)> (<= 200)` | No | — |
| `allow` | `array<string (<= 200)> (<= 200)` | No | — |
| `topLevel` | `boolean` | No | — |
| `gitHook` | `boolean` | No | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `paths` | `array<string (<= 200)> (<= 200)` | Yes | — |
| `allow` | `array<string (<= 200)> (<= 200)` | Yes | — |
| `topLevel` | `boolean` | Yes | — |
| `gitHook` | `boolean` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `invalid-path` | Invalid path entry: use vault-relative paths without backslashes, control characters or .. |
| `unverified` | This device has not verified maintainer authority yet. |

## Plain features

| Feature | Name | Declarations | Description |
| --- | --- | --- | --- |
| `guard.protected-paths` | Keep chosen paths from being changed | `guard.import-protected`, `guard.import-protected-solo`, `guard.update-protection` | Keep the old source, author and date without editing the original. Keep the old source, author and date without editing the original. Configure paths reserved for maintainers, exception patterns, top-level folder restrictions and the optional Git pre-commit hook. |
