# Orbit Identity

English | [简体中文](README.zh-CN.md) · [Feature catalog](../../docs/human/en-US/orbit-collab/features.md) · [Identity & Sync guide](../../docs/human/en-US/orbit-collab/identity-and-sync.md) · [Protocol](../orbit-collab-core/CONTRACT.md) · [Changelog](CHANGELOG.md)

Local GitHub attribution, canonical seven-property document enforcement, folder ownership guardrails, document lifecycle management, onboarding tour, and central collaboration store host for **Orbit in Obsidian Team** (`0.1.0-dev.20`). This is local Git attribution, not an authentication server.

## Key capabilities

- **GitHub identity & aliases**: Reads the vault's `git config user.email` GitHub noreply address (`<id>+<login>@users.noreply.github.com`), self-registers member profiles with deterministic local avatars and colors, renames managed member/weekly folders safely on alias changes, and powers `@` completion and broadcast `@all` mentions.
- **Canonical seven properties (`OC-36 B`)**: Enforces the fixed seven-property model on Human pages (`added`, `updated`, `Author`, `Owner`, `Agent`, `Reviewer`, `Types`, plus optional user-set `editor-width`), silently tracks net authorship edits (rolling back on undo), and never writes `orbit_*` plugin metadata into Human frontmatter.
- **Folder owners & edit permissions**: Orbit Identity uses Orbit Sync’s verified maintainers even when Identity settings are local. Maintainers configure folder owners, editable scopes, and duties in `Tools/obsidian/access.json` with advisory banners or enforced read-only guards and per-folder Git edit history. A rules file that cannot be read opens nothing and is never written over. If the maintainer list cannot be read, the status names the file and Identity retries without locking unrelated notes. Identity checks the current text before treating a task note as an exception to folder rules, even between scans.
- **Page reviews**: A review follows its page through renames. A copy, or another page at the old name, needs its own review. Changing reviewers keeps the current round and the original requester. If the verdict is recorded while the page is busy, save your edits; Identity retries the banner update without another vote.
- **Document lifecycle & attachment manifest**: Scans 12 cross-plugin reference providers before archiving or deleting notes, restores records only with their pages (also when a returned page is renamed at once), tracks Git renames (`PathMoves`), and keeps vault attachment registries current automatically. The preview lists inline checkboxes and keeps attachments if a canvas cannot be checked. Document commands exclude hidden paths, archives and the shared store; a custom archive destination must be inside the archive.
- **Text width, onboarding & shared host**: Provides a device-local status-bar text-width slider, role-aware Getting Started checklist, live interactive tour, cache cleanup, sanitized diagnostics, and the `app.orbit.shared` runtime host + Agent Bridge router.

For `access.check`, give both the source and any destination as paths from the vault root, such as `Notes/Plan.md`. **Ask to edit** reports an error if Identity cannot create the task. When restoring Obsidian Git, Identity leaves an unreadable `device.json` untouched.

## Common commands

| Command under `Orbit Identity` | Action |
| --- | --- |
| `Open identity and collaboration status` | Inspect your recognized GitHub login, team roster, and diagnostics |
| `Edit my alias` | Update your display alias and safely rename managed folders |
| `Create attributed Markdown note` | Create a new note with canonical properties and chosen co-authors |
| `Normalize document properties` / `Normalize all document properties` | Normalize frontmatter order and format (vault-wide is maintainer-only) |
| `Owners and permissions of this note` | View or edit folder ownership rules and edit history. If a pull changes the rules during a save, the pulled rules stay and your change is saved with them. |
| `Set document priority and permission` | Review concurrent changes before retrying. Saving again keeps other members’ additions to and removals from the editor list. |
| `Archive this document with what belongs to it` / `Restore this archived document with what went with it` | Run transactional archive or restore with impact preview |
| `Make text wider` / `Make text narrower` / `Reset text width` | Adjust device-local note width |
| `Open the getting started guide` / `Show me around: a tour of the interface` | Reopen onboarding checklist or interactive UI tour |
| `Rebuild caches and clean up` | Clean stale local caches and rebuild indexes |

Other plugins ask Identity for the member folder and store compatibility. An edit request creates a task for an owner; it does not change permissions. Agents using `document.update` can send both `expectedHash` and `policyRevision` from `workspace.query` to avoid replacing newer page settings. A mixed update writes the note first. If the shared settings cannot be confirmed, read both again before retrying.

## Build and install

```sh
node Obsidian/orbit-collab-core/build.mjs
bash Obsidian/orbit-identity/install.sh "/path/to/your vault"
```

Keep **Orbit Identity** enabled alongside all other Team plugins. Full specification: [Identity & Sync Guide](../../docs/human/en-US/orbit-collab/identity-and-sync.md) and [CONTRACT.md](../orbit-collab-core/CONTRACT.md).
