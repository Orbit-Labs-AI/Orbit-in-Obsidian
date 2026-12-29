# Frequently asked questions

English | [简体中文](faq.zh-CN.md)

## What happened to the Team and Personal editions?

They are replaced by one plugin: Orbit in Obsidian (`orbit`). When you use it in a vault by yourself, team UI does not appear. When a vault holds team records, team features activate in the same package. See [Update and migrate](update.md) for how older plugin IDs are handled.

## Are my notes locked in a proprietary format?

No. Your notes remain ordinary Markdown files in your vault. Orbit stores its structured records (tasks, comments, decisions, reviews, settings) in the `Orbit/` folder inside the vault, separate from your note text.

## Can I install the current preview in my main vault today?

No. The current preview (`b845c33c1`, version in `Obsidian/orbit/manifest.json`) is unfinished, does not yet import records from earlier Orbit plugins, and is meant only for a new, empty test vault. See [Install Orbit in Obsidian](install.md).

## Is Orbit open source, and what does it cost?

Orbit in Obsidian is licensed under the [MIT License](../LICENSE). Using the plugin itself carries no fee. If you enable AlphainO, API requests are billed directly by your chosen provider (Anthropic, OpenAI, or Google) under your own API key.

## Can I use a Claude, ChatGPT, or Google AI Ultra subscription for AlphainO?

Not in the current build (`Obsidian/orbit/src/modules/auth/providers.ts`): today only API keys are connected, because Anthropic does not permit third-party apps to sign in with Claude subscriptions and Orbit is not yet registered for OpenAI or Google subscription OAuth flows. Planned support for multiple local subscription and API profiles per person via Pi Durable and supported Pi model/login integrations is tracked in [ROADMAP.md](../ROADMAP.md).

## Does Orbit work offline?

Yes. Network requests and external processes stay off by default (`host.offline-default`). Tasks, comments, decisions, diagrams, and PDF/Word exports run locally without a network connection until you turn on an online feature.

## Should I use Obsidian Sync or Git?

Team spaces require Git on desktop; Obsidian Sync is for personal vaults only. If you work alone, you can use Obsidian Sync (turn on Sync all other types on every device to sync across desktop and mobile), Git sync and backup on desktop, both (with Git as history and backup), or neither. Note that Git sync and GitHub pages are not yet part of preview `b845c33c1`.

## Which platforms are supported today?

Desktop macOS (`1.16.2`) and core Windows (`1.16.2`) paths have been walked in real Obsidian. Linux has automated checks only. Physical iPhone and iPad devices have not been walked end to end yet. Active Android development and testing are currently deferred; prior Android checks were emulator-only and left open UI overlap defects. See the [platform status table](install.md#platform-status-at-a-glance).

## Does Orbit send usage data?

Community builds (`npm run build`, default) contain no usage-data code, settings, or upload URL. Direct builds compiled with `--usage` send only bucketed operational summaries once a receiver server is opened, never note content or keys; as of 2026-12-29, that server is not open publicly yet. Details and exact schema fields stand in [Privacy and data](privacy.md#usage-data).

## Where are the guides for the former plugins?

Older multi-plugin member guides stay under `docs/human/` while legacy code remains in the repository, and superseded design documents sit in `docs/archive/`. Active guides for using Orbit alone live under [docs/README.md](README.md).

## How do I uninstall Orbit completely?

First remove any connected API keys in Settings → Orbit in Obsidian → Agent so they leave the keychain. Then disable Orbit in Obsidian in Settings → Community plugins, quit Obsidian, and delete `<vault>/.obsidian/plugins/orbit/`. If you used a disposable test vault, delete that vault folder as well. Your other vaults are never modified.
