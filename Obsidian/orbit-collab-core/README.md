---
added: 2026-10-20
updated: 2026-12-23
---

# Orbit Collab Core

English | [简体中文](README.zh-CN.md)

> Archived — Superseded by [`Obsidian/orbit/`](../orbit/README.md) (0.1.0-dev.24).
> This retired multi-plugin package is kept for historical reference only. Active documentation: [Obsidian/orbit/README.md](../orbit/README.md), the documentation wiki `docs/wiki/`, and the [documentation index](../../docs/README.md).

This package builds and tests the 10 plugins of Orbit in Obsidian Team. It is not an Obsidian plugin. Install the plugins, not this folder.

Orbit Identity uses the shared services here for the workspace (`workspace.js`), page reviews (`review.js`) and reminders (`reminders.js`). Code that both editions use belongs in [Orbit Core](../orbit-core/README.md).

## Build, install and distribution

Use Node.js 22.19 or newer. From the repository root:

```sh
node Obsidian/orbit-collab-core/build.mjs
node Obsidian/orbit-collab-core/build.mjs --check
node Obsidian/orbit-collab-core/test/run-suites.mjs
node --test scripts/release-policy.test.mjs
```

`plugins.mjs` maps plugin IDs to source folders. `suite.json` records the suite and plugin versions. Edit the sources and rebuild rather than editing `main.js`. Follow the [development guide](docs/development.md) to set the build stamp and [install the checked build](docs/development.md#installing-a-build) with `install.mjs`.

## Where to look

- [Testing](docs/testing.md): select offline tests, reproduce a failure and run isolated Obsidian instances.
- [Test kit](../orbit-testkit/README.md): runnable examples for clocks, disks, Git and plugin hosts.
- [Changelog](CHANGELOG.md) and [release workflow](../../docs/releases.md).
