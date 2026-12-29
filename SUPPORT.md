# Support

English | [简体中文](SUPPORT.zh-CN.md)

Use this page to find the right place to ask for help, report a problem, or check which platforms Orbit in Obsidian supports. Both English and Simplified Chinese are welcome.

## Where to go

| You want to | Go to |
| --- | --- |
| Learn how to install or use Orbit | [Documentation index](docs/README.md) and [Start with Orbit](docs/guide/start.md) |
| Report a reproducible bug | [Bug report form](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/new?template=bug_report.yml) |
| Suggest a feature or workflow change | [Feature request form](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/new?template=feature_request.yml) |
| Report a security problem or data exposure | [Security policy](.github/SECURITY.md) (private only) |
| Ask for a private channel (conduct or general) | [Private contact form](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/new?template=contact.yml) |
| Contribute code or documentation | [CONTRIBUTING.md](CONTRIBUTING.md) |

Blank GitHub issues are disabled so every report collects the context maintainers need.

## Before opening a bug report

1. Reproduce the issue in a synthetic vault, never a personal or shared vault containing private notes.
2. Include your Orbit version (under Settings → Community plugins), Obsidian version (minimum 1.15.0 per `Obsidian/orbit/manifest.json`), operating system, and vault sync method (Git, Obsidian Sync, both, or neither).
3. Remove credentials, API keys, private note contents, real paths, and unredacted logs before posting.

## Platform status

- Desktop (primary focus): macOS is checked in Obsidian desktop builds. Windows has an automated Obsidian app check workflow (`.github/workflows/windows-app.yml`), while full manual testing across Windows and Linux continues to expand.
- iPhone and iPad: Planned next; mobile type checking runs in CI (`Obsidian/orbit/tsconfig.mobile.json`), but on-device validation is not yet complete.
- Android: Paused for now.

## Response expectations

This repository is maintained by a small team. Our target is an initial triage response to bug reports and questions within 7 days. For private security reports, see the separate targets in [.github/SECURITY.md](.github/SECURITY.md). These are best-effort targets, not a commercial SLA.
