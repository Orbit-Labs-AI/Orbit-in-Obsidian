# Orbit Tools repository instructions

These instructions apply to this repository and all tools added to it. Keep
changes scoped to the requested work; preserve existing commits and unrelated
working-tree changes.

## Language and documentation

- Use English for source identifiers, filenames, comments, user-facing messages,
  technical documents, commit messages, and project metadata.
- The repository root and every current or future tool must have an English
  `README.md` and a complete Simplified Chinese `README.zh-CN.md`.
- Any adapter/subdirectory that has its own README must use the same pair.
- Update both language versions in the same change. Keep features, requirements,
  commands, defaults, configuration, privacy, limitations, and uninstall steps
  equivalent; a translation cannot be just a summary or redirect.
- Put reciprocal language links near the top. Link to the matching language when
  a counterpart exists. Add new tools to both root README directories.
- Preserve non-English translation examples, regression fixtures, Unicode
  matching syntax, and user data where exact text is functionally required.
  Do not change translation behavior to make files appear English-only.
- Read [CONTRIBUTING.md](CONTRIBUTING.md) before adding a tool or changing its
  documentation. Supporting technical documents remain English by default.

## Changes and releases

- Follow the [design and iteration guidelines](CONTRIBUTING.md#design-and-iteration-guidelines):
  small pull requests made of focused commits, merged with merge commits.
- Record every user-visible change in the tool's `CHANGELOG.md` and
  `CHANGELOG.zh-CN.md`, under `## Unreleased`.
- Develop each tool on its own long-lived branch named after the tool, such as
  `tweet-card`, apart from other tools' work. Never maintain a tool directly on
  `main`: it receives a tool only through that tool's release pull requests.
- Release by raising only the last version number (`0.6.1` → `0.6.2`), in every
  version field of the tool together (Translator: `package.json` and the Claude
  Code `plugin.json`; Tweet Card: `package.json` and `manifest.json`). Never raise the
  middle or first number (`0.7.0`, `1.0.0`) without the maintainer's explicit
  approval: those are periodic milestone releases.
- Tag a merged release on `main` as `<tool>-v<version>`, for example
  `translator-v0.6.1`.

## Verification and safety

- Run the affected tool's documented tests. For Translator:
  `cd Hooks/translator && npm run test:all`. For Tweet Card:
  `cd Obsidian/tweet-card && npm test`.
- Verify README language links, local links/anchors, and example commands after
  documentation changes. Run `git diff --check` before committing.
- Host-dependent tests may explicitly skip when the host is unavailable; report
  skips rather than claiming complete verification. Never use paid model calls
  merely to validate documentation.
- Do not commit credentials, personal configuration, prompt/answer history,
  session logs, generated host declarations, or test artifacts.
- Preserve local installation links and ignored runtime data. Do not run the
  installer against a user's configuration unless the task calls for it.
- Retain the MIT license and notices. Keep package license/repository metadata
  and README badges accurate; do not invent build, release, or coverage claims.
- GitHub repository: `Orbit-Labs-AI/orbit-tools`. Do not change its visibility
  unless explicitly requested.
