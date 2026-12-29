# Frequently asked questions

English | [简体中文](faq.zh-CN.md)

## What happened to the Team and Personal editions?

They are replaced by one plugin: Orbit in Obsidian (`orbit`). When you use it in a vault by yourself, team UI does not appear. When a vault holds team records, team features activate in the same package. See [Update and migrate](update.md) for how older plugin IDs are handled.

## Are my notes locked in a proprietary format?

No. Your notes remain ordinary Markdown files in your vault. Orbit stores its structured records (tasks, comments, decisions, reviews, settings) in the `Orbit-Ob/` folder inside the vault, separate from your note text.

## Can I install the current preview in my main vault today?

No. [Install Orbit](install.md) only in a new, empty test vault. To try importing earlier records, use a disposable copy with made-up data and check the [migration limits](release-notes/0.1.0-dev.24.md#known-issues-and-what-is-not-ready-yet).

## Is Orbit open source, and what does it cost?

Orbit in Obsidian is free to use under the [MIT License](../LICENSE). A model provider may charge for requests. Check which account pays before you agree to send anything.

## Can I use a Claude, ChatGPT, or Google AI Ultra subscription for AlphainO?

No. For AlphainO, use an API key or, on a computer, an OpenAI-compatible local or self-hosted model server. If the server does not require a key, leave it out. You still need to agree before Orbit sends content. On a computer you can separately [connect a Pi subscription](guide/models.md) for `@Pi` using ChatGPT (Codex), GitHub Copilot or Google AI Ultra. Signing in to Pi does not sign AlphainO in.

## Does Orbit work offline?

Yes. Network requests and external processes stay off by default (`host.offline-default`). Tasks, comments, decisions, diagrams, and PDF/Word exports run locally without a network connection until you turn on an online feature.

## Should I use Obsidian Sync or Git?

Team spaces require Git on a computer. For a [personal vault](guide/devices.md), use Git, Obsidian Sync or neither. If Obsidian Sync carries your changes, use Git only for history and backup. Do not run two-way sync with both.

## Which platforms are supported today?

See [Tested build](release-notes/0.1.0-dev.24.md#verification-status) for the systems and Obsidian versions tried with this package. An installer for a platform does not mean the plugin was tested there.

## Does Orbit send usage data?

The community build has no sender. A direct build made with `--usage` includes one, but reporting is off by default. Orbit starts counting only after it shows the first-run disclosure and you turn on **Send usage data**. See [what the summaries contain and how to stop sending](privacy.md#usage-data).

## Where are the guides for the former plugins?

Superseded documentation from the earlier multi-plugin releases, including member guides and design documents, is archived under `docs/archive/legacy-dev23/` and `docs/archive/`. Active guides for using Orbit live under `docs/guide/` and [docs/README.md](README.md).

## How do I uninstall Orbit completely?

First remove any connected API keys in Settings → Orbit in Obsidian → Agent so they leave the keychain. Then disable Orbit in Obsidian in Settings → Community plugins, quit Obsidian, and delete `<vault>/.obsidian/plugins/orbit/`. If you used a disposable test vault, delete that vault folder as well. Your other vaults are never modified.
