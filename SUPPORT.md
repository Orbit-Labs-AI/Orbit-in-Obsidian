# Support

English | [简体中文](SUPPORT.zh-CN.md)

Orbit in Obsidian is one Obsidian plugin (plugin ID `orbit`) for personal and team workspaces. This page lists support channels, platform status, diagnostic report export, and response targets. Bug reports and questions in English or Simplified Chinese are both welcome.

## Where to go

| You want to | Go to |
| --- | --- |
| Learn how to install, migrate, or use Orbit | [Documentation index](docs/README.md), [Documentation Wiki](docs/wiki/README.md), and [Module reference](docs/reference/README.md) |
| Report a reproducible defect | [Bug report form](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/new?template=bug_report.yml) |
| Suggest a feature or workflow change | [Feature request form](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/new?template=feature_request.yml) |
| Report a security flaw, credential leak, or private-data exposure | [Security policy](.github/SECURITY.md) and [GitHub Security](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/security) (private only) |
| Request a private non-security channel | [Private contact form](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/new?template=contact.yml) |
| Contribute code or documentation | [CONTRIBUTING.md](CONTRIBUTING.md) and [GOVERNANCE.md](GOVERNANCE.md) |
| Check release status and known issues | [Release notes](docs/release-notes/0.1.0-dev.24.md) and [FAQ](docs/faq.md) |

Blank GitHub issues are disabled so each report collects reproducible context. The private contact form opens a public issue: keep its default title and include no details, names, email addresses, or attachments in it; a maintainer will reply with a private channel.

## Platform status

The minimum Obsidian version is `1.15.0` (`Obsidian/orbit/manifest.json`), and the manifest declares `isDesktopOnly` as false. `npm run typecheck` also runs `Obsidian/orbit/scripts/mobile.ts` for mobile type checking. Platform status below separates declared compatibility from what has actually been observed running. For feature-by-feature platform behavior generated from `src/modules/*/features.ts`, see [What works where](docs/reference/platforms.md) and [Verification status](docs/release-notes/0.1.0-dev.24.md#verification-status).

| Platform | Status | Verified scope and current limits |
| --- | --- | --- |
| macOS | Primary desktop target | Main development and local Obsidian app-test host. Tasks, comments, review, export, settings, and isolated test vaults are exercised on macOS. Installation from a final checksum-verified release package is not yet recorded. |
| Windows | Supported desktop target; verification incomplete | Desktop bundle and Windows-specific path, process, and atomic-write handling exist in `src/platform/desktop/`, and `.github/workflows/windows-app.yml` defines a Windows Obsidian app check. Hosted workflow runs inspected on 2026-12-30 were skipped, and full manual testing of a release package on Windows hardware is not complete. |
| Linux | Desktop build runs; manual verification incomplete | The same plugin bundle and Linux installer launcher (`install.sh`) are provided. Linux has been used for automated build and test runs, but a complete manual walkthrough with a packaged release is still required. For PDF exports on Windows or Linux, select a CJK font under **Chinese, Japanese, Korean** if needed. |
| iOS (iPhone) | Not verified on a physical device with a release package | Mobile type checking passes in `npm run typecheck`, and the UI adapts to phone drawers and sheets. Git child processes, local model servers, vector semantic search, and external agent programs run on a computer instead; phones use keyword search and web model APIs. PDF export on mobile relies on Obsidian native printing on Obsidian `1.16` or later and has platform limits. |
| iPadOS (iPad) | Not verified on a physical device with a release package | Touch layouts, Obsidian Sync for personal vaults, Word and Markdown export, and web AlphainO calls are declared for tablets. Git sync, local model servers, and vector search models remain computer work, and PDF export uses native printing on Obsidian `1.16` or later without CSS headers and footers. Physical iPad verification with a release package is still pending. |
| Android | Paused | Active Android development and emulator testing were paused by the project owner. Nothing in the current release plan depends on Android validation, and Android support is not claimed until testing resumes. |

For team workspaces, Git on a computer and a shared Git remote are required (`sync.git`); Obsidian Sync is used for personal vaults. In a personal vault you can choose Obsidian Sync, Git sync, Git live backup beside Obsidian Sync, or no sync; see [Keep your computers in step](docs/guide/devices.md).

## Diagnostic report export

Orbit keeps up to 500 recent diagnostic entries on this device in `system.device-log`. Entries contain only registered step identifiers, entry kinds, counts, durations, and times: kinds are `error`, `warning`, `refused`, `slow`, `info`, and `resolved`. Note text, file paths, web addresses, tokens, and personal details are not recorded in these entries.

1. Open Obsidian **Settings** and choose Orbit in Obsidian in the sidebar, then open **Maintenance**.
2. If Orbit shows an unreadable-record or newer-record warning, press **Review problem**; otherwise expand the advanced tools under **Maintenance** and press **Open log** beside **Device log**.
3. Read and filter entries with **Search the device log** (filterable by step, level, module, and time through operation `system.recent`) to confirm the relevant period.
4. Press **Copy for a report** (operation `system.copy-report`, which only a person's press can run). Orbit copies JSON containing `version` and up to 500 `entries` with UTC ISO timestamps to the clipboard and sends nothing by itself. Paste the text manually into your issue or private security report after reading it once.

Agents and maintainers can also read the same redacted log in JSON with `system.recent` and summarize counts with `system.stats`. When local indexes appear stale, **Rebuild caches** under **Maintenance** rebuilds indexes without touching notes, drafts, settings, or unsynced changes. Never edit or delete `Orbit-Ob/` by hand while diagnosing a problem.

## Before opening a bug report

1. Reproduce the problem in a synthetic test vault, never in a personal vault or a shared vault holding real work.
2. Record your Orbit version, Obsidian version, operating system and version, workspace kind (personal or team), and sync mode (none, Obsidian Sync, Git sync, or Obsidian Sync with Git live backup).
3. Describe the exact steps, expected behavior, and observed behavior, and attach the reviewed output of **Copy for a report**.
4. Remove API keys, tokens, passwords, real note content, and private folder names from anything you post publicly. If the defect involves privacy, rights, or data loss, use [Security](.github/SECURITY.md) instead of a public issue.

## Response expectations

Orbit in Obsidian is maintained by a small team. The current active repository maintainer roster is in [MAINTAINERS.md](MAINTAINERS.md).

- Routine bug reports, feature suggestions, and review requests: target initial triage or response within 7 days.
- Security reports: target acknowledgment within 3 business days and triage with an initial plan within 7 days.
- Critical or high-severity security fixes: target private preparation and coordinated disclosure within 30 days where feasible; complex data or sync fixes may require an agreed extension.

These are best-effort targets, not a commercial service-level agreement.
