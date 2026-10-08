# Orbit Tools

English | [简体中文](README.zh-CN.md)

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![npm](https://img.shields.io/npm/v/@orbit-labs-ai/translator?logo=npm&label=npm)](https://www.npmjs.com/package/@orbit-labs-ai/translator)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22.19-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![Integrations](https://img.shields.io/badge/integrations-Pi%20%7C%20Claude%20Code-8A2BE2)](Hooks/translator/README.md)
[![Documentation](https://img.shields.io/badge/docs-English%20%7C%20Simplified%20Chinese-blue)](CONTRIBUTING.md#language-and-documentation-policy)

**Small, practical tools for everyday work with AI agents.**

Orbit Tools is a collection of independent utilities from [Orbit Labs](https://github.com/Orbit-Labs-AI). Each one solves a concrete problem in agent workflows, such as smoother interaction with AI, extending an agent, or removing repetitive steps. Every tool lives in its own directory with its own installer, configuration, tests, and documentation in English and Simplified Chinese, so you can use one without adopting the rest.

## Tools

| Tool | What it does | Works with | Documentation |
|---|---|---|---|
| [Translator](Hooks/translator/) | Write prompts in Chinese and send English to the model; optionally read each answer in Chinese. Original prompts and display translations stay out of model context | Pi, Claude Code | [English](Hooks/translator/README.md) · [简体中文](Hooks/translator/README.zh-CN.md) |
| [WeChat Gateway](Gateways/wechat-gateway/) | Owner-only WeChat access to Pi, with durable parallel tasks, images, quoted follow-ups and schedules | Pi, WeChat ClawBot; macOS service | [English](Gateways/wechat-gateway/README.md) · [简体中文](Gateways/wechat-gateway/README.zh-CN.md) |

### Translator

You type in Chinese; your agent's model receives clear English. Answers stay in English for the model and, if you want, also appear in Chinese for you.

- **Translates before sending.** Chinese prose is translated in a separate, isolated request; English passes through untouched.
- **Keeps contexts apart.** Your original text and any Chinese answers are display-only records that the model never reads.
- **Protects code and data.** Code, math, URLs, emails and explicit paths are masked and restored byte for byte. Anything uncertain goes to the translator, and any Chinese it leaves behind is caught before the prompt is sent.
- **Shows both texts.** Your original Chinese stays visible beside the English the model received; in Claude Code it is drawn under the prompt and comes back when you resume a session.
- **Unified settings.** `/translator` opens a native five-option panel: input, instruction, output, translator model and thinking. Existing toggle rows and shortcuts stay synchronized; model and thinking changes affect only the translator.
- **Fails safe.** If a prompt cannot be translated, it is not sent; if an answer cannot be translated, the original stays as it is.
- **Reuses work.** An identical prompt reuses its earlier translation instead of calling a model again, even after changing the translator model.

Quick start:

```sh
git clone https://github.com/Orbit-Labs-AI/orbit-tools.git
cd orbit-tools/Hooks/translator
./install.sh
```

Then restart your agent and see the [Translator guide](Hooks/translator/README.md#quick-start) for commands and settings. The [changelog](Hooks/translator/CHANGELOG.md) lists what changed in each version.

> Isolated does not mean offline: the text being translated is sent to your configured model provider, and originals and translations are stored on your machine in plain text. See [Data and privacy](Hooks/translator/README.md#data-and-privacy).

### WeChat Gateway

An independent local Tencent iLink gateway with read-only tasks by default, explicit execution tasks, persistent queues, image/text input, quoted conversation continuation and user-created cron jobs. Requires Node.js 24+ and configured Pi 1.1.0+. Replies remain text-only; no public port or tunnel is needed. See its [setup, security and deployment guide](Gateways/wechat-gateway/README.md) before pairing. Keep credentials and sessions outside this repository.

## Repository layout

```text
orbit-tools/
├── README.md, README.zh-CN.md   # This overview, in English and Simplified Chinese
├── CONTRIBUTING.md              # How to contribute; documentation policy
├── AGENTS.md                    # Instructions for AI coding agents working in this repository
├── LICENSE                      # MIT license
├── Hooks/
│   └── translator/              # Translator: source, installer, documentation and tests
├── Gateways/
│   └── wechat-gateway/          # Independent WeChat gateway, tests and guides
├── scripts/                     # Release-policy validation and offline tests
└── docs/releases.md             # Isolated branches, patch releases and milestone approval
```

Each tool is self-contained; see a tool's own documentation for its internal layout, such as the [Translator architecture](Hooks/translator/docs/architecture.md). Runtime data, including personal configuration, translation history, session logs and generated type declarations, stays on your machine and is ignored by Git.

## Development

Translator needs Node.js 22.19 or newer and has no npm dependencies to install:

```sh
cd Hooks/translator
npm run test:all
```

The tests use local model fixtures and never make paid model calls. Integration tests run the real Pi and Claude Code installed on your machine; when one is missing, its tests are skipped and reported as skipped, not passed. The [testing guide](Hooks/translator/docs/testing.md) covers the full matrix and the results recorded for the current release.

WeChat Gateway's offline suite:

```sh
cd Gateways/wechat-gateway
npm ci --ignore-scripts
npm test
```

Repository release-policy tests: `node --test scripts/release-policy.test.mjs`.

## Branches and releases

Use separate long-lived branches: `translator`, `tweet-card`, and `wechat-gateway`. Tweet Card is still in its own development/release PR until merged; it is not silently bundled with another tool. Commit frequently within a tool branch. Only tested version-release PRs go to `main`, with merge commits followed by `<tool>-v<version>` tags and GitHub Releases. Agents increment **only the patch** by default; minor/major changes require explicit authorization for that exact version. See [release checks and approval](docs/releases.md). Never run a live service from a checkout whose branch is being switched.

## Contributing

Please read [CONTRIBUTING.md](CONTRIBUTING.md) before opening an issue or a pull request. In short: keep each tool self-contained, include runnable tests, keep personal data out of commits, and update the English and Simplified Chinese documentation together. Work in small pull requests made of focused commits, add each change to the tool's changelog, and release by raising only the last version number; see [Design and iteration guidelines](CONTRIBUTING.md#design-and-iteration-guidelines).

## License

[MIT](LICENSE) © 2026 Orbit Labs contributors.
