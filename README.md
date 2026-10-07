# Orbit Tools

English | [简体中文](README.zh-CN.md)

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22.19-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![Integrations](https://img.shields.io/badge/integrations-Pi%20%7C%20Claude%20Code-8A2BE2)](Hooks/prompt-translate/README.md)
[![Documentation](https://img.shields.io/badge/docs-English%20%7C%20Simplified%20Chinese-blue)](CONTRIBUTING.md#language-and-documentation-policy)

**Practical AI tools, maintained together, for smoother everyday agent workflows.**

Orbit Tools is a collection of small, reusable AI tools by [Orbit Labs](https://github.com/Orbit-Labs-AI). Each tool addresses a concrete workflow: improving interactions with AI, extending agents, reducing repetitive work, or connecting development environments.

Every tool has its own directory, English and Simplified Chinese READMEs, installation instructions, configuration reference, and tests. Use only the tools you need; there is no requirement to install the entire collection.

Currently includes **one tool**: a bidirectional translation hook for Pi and Claude Code.

## Get the repository

Repository: [Orbit-Labs-AI/orbit-tools](https://github.com/Orbit-Labs-AI/orbit-tools). Access requires the appropriate GitHub repository permissions.

Recommended checkout location, as an independent repository inside the Orbit Labs workspace:

```sh
mkdir -p "$HOME/Projects/Orbit Labs"
git clone https://github.com/Orbit-Labs-AI/orbit-tools.git "$HOME/Projects/Orbit Labs/Orbit Tools"
cd "$HOME/Projects/Orbit Labs/Orbit Tools"
```

`Orbit Labs/` is only a container directory; do not initialize Git at that level. The installation examples use the checkout location above.

## Tool directory

| Tool | Type | Hosts | Purpose | Documentation |
|---|---|---|---|---|
| **Prompt Translate** | Translation hook / agent extension | Pi, Claude Code, and clients needing pre-submission translation | Write prompts in Chinese, submit English, reuse translations, and optionally read Chinese answers without adding display translations to model context | [English](Hooks/prompt-translate/README.md) · [简体中文](Hooks/prompt-translate/README.zh-CN.md) |

### Prompt Translate: bidirectional translation without mixing conversation context

Source: [`Hooks/prompt-translate/`](Hooks/prompt-translate/)

For users who want to **write requests in Chinese, send English prompts to the main model, and conveniently read Chinese results**. Rather than appending a translation to the conversation, it distinguishes the original input, the submitted prompt, and display-only translations.

Features:

- **Automatic input translation:** Detects Chinese prose and translates it through an isolated request. English input and Chinese appearing only in protected literals can bypass the model locally.
- **Original input history:** Does not rewrite editor history. Repeating an identical original prompt can reuse a successful translation instead of calling the translation model again.
- **Code and data protection:** Masks code blocks, inline code, URLs, and explicit paths; validates and restores them byte-for-byte after translation.
- **Three independent controls:** Toggle input translation, an optional English-reasoning / Chinese-final-answer instruction, and output translation separately, using session commands or shortcuts.
- **Display-only Chinese answers:** Keeps the main model's original answer and shows a separate translation. Display translations are not added as user or assistant messages in model context.
- **Local bilingual records:** Saves the original, translation, and submitted text separately, including diagnostic traces for failed input when possible.
- **Explicit failure behavior:** Input translation failure blocks submission instead of silently sending the original. Output translation failure retains the original answer.
- **Shared logic across hosts:** Pi and Claude Code Mods share translation rules and the successful-input cache. Each host can use its own model independently; Claude does not require Pi. A standalone JSON / text CLI uses the Pi backend.
- **One-command installation:** Detects installed agents, selects the only available host automatically, asks when both are present, and refuses installation when neither is found. Supports dry runs, legacy-path migration, backups, and rollback.
- **Offline verification:** Local fixtures test actual main-model requests, session resume, caching, controls, and context isolation without paid model calls.

**Defaults:** Input translation and history reuse are on; the language instruction and output translation are off. Read the [installation guide](Hooks/prompt-translate/README.md#installation) before running:

```sh
cd "Hooks/prompt-translate"
./install.sh
# ./install.sh --agent pi|claude|both
# ./install.sh --agent both --dry-run
```

After installation, optionally enable these features in your agent:

```text
/translate-language on
/translate-output on
```

> “Not included in the main model's context” does not mean “never sent to any model.” The current text is sent to the configured translation service, and originals and translations are stored locally in plaintext. See the [privacy guide](Hooks/prompt-translate/README.md#data-storage-and-privacy) for boundaries, locations, and cleanup.

## Repository layout

```text
Orbit Tools/
├── README.md                         # English overview and tool directory
├── README.zh-CN.md                   # Simplified Chinese counterpart
├── LICENSE                          # MIT license
├── CONTRIBUTING.md                  # Contribution and bilingual documentation policy
├── AGENTS.md                        # Repository instructions for coding agents
├── .gitignore                       # Local-file exclusions
└── Hooks/
    └── prompt-translate/
        ├── README.md                # English user guide and configuration reference
        ├── README.zh-CN.md          # Simplified Chinese counterpart
        ├── config.example.json      # Safe, versioned configuration example
        ├── install.sh               # One-command installer entry point
        ├── scripts/install.mjs      # Detection, selection, planning, rollback
        ├── shared/                  # Translation rules, literals, cache, modes, previews
        ├── pi/                      # Pi integration and bilingual READMEs
        │   └── index.ts             # Pi extension entry point
        ├── claude-code/             # Claude integration and bilingual READMEs
        │   ├── bridge.mjs           # JSON worker
        │   └── hooks/register.js    # Mods event entry point
        ├── cli.mjs                  # Standalone translation CLI
        ├── control.mjs              # agent-translate configuration command
        ├── import-history.mjs       # Legacy-record importer
        ├── docs/                    # Architecture, test matrix, and verification records
        └── test/                    # Unit, installer, and real-host integration tests
```

Host-specific Pi and Claude code lives in sibling directories; the shared layer does not register host hooks. See [architecture.md](Hooks/prompt-translate/docs/architecture.md) for the full layout and dependency rules.

`config.json`, prompt history, session traces, and generated Claude type declarations are local runtime data and **are not committed**. Source lives in this repository; agent configuration directories can reference it through symlinks rather than maintaining duplicate copies.

## Choose and use a tool

1. Find a tool in the directory above.
2. Read its README for host versions, dependencies, and data-handling requirements.
3. Install only the integrations you need, such as Pi alone or Claude alone.
4. Start with the defaults and enable additional features as needed.

The repository README provides the project overview and tool directory. Detailed commands, parameters, compatibility limits, and uninstall instructions belong in each tool's READMEs to avoid conflicting documentation.

## Development and verification

The current translation hook requires **Node.js >=22.19** and has no npm dependencies to install:

```sh
cd "Hooks/prompt-translate"
npm run test:all
npm run test:coverage
```

- `npm test`: Shared logic, all host-detection combinations, migration/rollback, Pi integration, and actual Claude requests with native and optional Pi backends. Host-dependent tests explicitly skip when a required host is missing; a skip is not verification.
- `npm run test:claude`: Plugin validation and native Claude Mods tests; requires a Mods-capable Claude Code installation.
- `npm run test:all`: Runs both suites; complete verification requires both hosts. `npm run test:coverage` reports coverage for the configured Node implementation modules.
- Tests use no paid model calls and do not modify personal prompt history. See [testing.md](Hooks/prompt-translate/docs/testing.md) for results and unverified boundaries.

## Contributing and documentation

English is the default language for source code, comments, user-facing messages, technical documents, and project metadata. The repository, **every current and future tool**, and any adapter with its own README must provide both:

- `README.md` — English, the default entry point.
- `README.zh-CN.md` — complete Simplified Chinese documentation, not just a link or summary.

Keep both versions in sync in the same change, include reciprocal language links, and update both repository tool directories when adding a tool. Chinese translation samples, test fixtures, and language-matching syntax are intentional functional data and must not be translated away.

Follow [CONTRIBUTING.md](CONTRIBUTING.md) for the full checklist. Keep each tool self-contained with runnable verification. Example configurations may be committed; credentials, personal settings, caches, and session content must stay local.

## License

[MIT](LICENSE) © 2026 Orbit Labs contributors.
