# Orbit Collab Core

English | [简体中文](README.zh-CN.md) · [Feature catalog](../../docs/human/en-US/orbit-collab/features.md) · [Overview](../../docs/human/en-US/orbit-collab/index.md) · [Protocol](CONTRACT.md) · [Changelog](CHANGELOG.md)

Build coordinator, shared Team collaboration services, suite manifest (`suite.json`), and local Agent Bridge contract for **Orbit in Obsidian Team** (`0.1.0-dev.20` in development; plugin manifests remain at `0.0.9` until `0.1.0` releases). This package is build and domain support—not an installable Obsidian plugin.

## What it provides

- **Suite manifest and bundler (`suite.json`, `build.mjs`, `install.mjs`)**: Compiles all ten Team plugins from `src/` into pure-ASCII, zero-comment CommonJS bundles (`main.js`, `styles.css`) over [`Obsidian/orbit-core`](../orbit-core/README.md) and installs them into an authorized vault.
- **Unified central collaboration store (`Collaboration/`)**: Coordinates Layout 2's five top-level groups (`team/`, `records/`, `log/`, `state/`, `reports/`), including the priority and permission of pages (`records/tasks-db/`; tasks stay in the members' notes), publication records (`OC-36 B`), and 1:1 Board/Notify section alignment (`OC-38 B`).
- **Whiteboard saves**: Workspace checks each supplied starting position against the team layout and returns the changed cards separately. Older device files stay readable.
- **Document lifecycle, reviews, and reminders**: Houses the 12-provider reference graph, transactional archive/delete/restore, automatic attachment manifest updates, multi-round agent page reviews, cross-device reminder receipts, and Git history sources. Archive and deletion receipts load from both the original flat store and monthly folders. Retrying a deletion preserves the permissions and priority of pages already restored, and an interrupted restore goes on at the next start. Registry repairs wait for Obsidian to index pulled files. If a device’s receipts cannot be read, Orbit retries automatically. A busy file from another device does not stop you acknowledging a reminder here.
- **Review checks**: Before publishing, await Identity's `api.reviews.check(path)`. A copied banner is not an approval, and a recorded verdict can precede its banner update.
- **Local Agent Bridge**: Routes validated JSON operations from [`Obsidian/orbit-core/node/agent.mjs`](../orbit-core/README.md) to `orbit-identity` and peer plugins. See [CONTRACT.md](CONTRACT.md) and the [Agent Bridge Reference](../../docs/agent/orbit-collab/agent-bridge-reference.md).
- **Task history**: A retry can show the readable files while one is busy. Compaction keeps status reversals and removes only consecutive duplicate observations of each item. See the [history rules](CONTRACT.md#index-snapshots-and-observation-history).

## Build, install and distribution

Requirements: **Node.js 22.19+** (no npm runtime dependencies) and **Obsidian Desktop 1.5.0+** (`1.14.0+` for Diagrams and Orbit Split View).

```sh
node Obsidian/orbit-collab-core/build.mjs
node Obsidian/orbit-collab-core/install.mjs "/path/to/your vault" --enable
```

End users install packaged releases via the one-step installers in `Obsidian/installer/`. If a Windows drive cannot report a vault's final path, the installer uses the full folder path and still lists the other vaults. Update all installed Team plugins together.

## Verification and release status

```sh
node Obsidian/orbit-collab-core/build.mjs --check
node Obsidian/orbit-collab-core/test/run-suites.mjs
node --test scripts/release-policy.test.mjs
```

For local work, [select affected tests, isolate files or replay a shuffled run](docs/testing.md#offline-suites). Keep the commands above unfiltered for releases.

See [docs/development.md](docs/development.md), [docs/testing.md](docs/testing.md), and the [Release Policy](../../docs/releases.md).
