# Orbit Tools repository instructions

These instructions apply to this repository and all tools added to it. Keep
changes scoped to the requested work; preserve existing commits and unrelated
working-tree changes. The parent Orbit Labs directory is a container, not a Git
repository.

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

## Verification and safety

- Run the affected tool's documented tests. For Prompt Translate:
  `cd Hooks/prompt-translate && npm run test:all`.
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
