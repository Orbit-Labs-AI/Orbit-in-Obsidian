# Contributing to Orbit Tools

Orbit Tools collects small, independently usable utilities for AI-assisted
workflows. Keep changes focused, preserve existing history, and give every tool
clear installation instructions and runnable verification.

## Language and documentation policy

English is the default for source identifiers, filenames, code comments,
user-facing messages, technical documents, commit messages, and project metadata.

The repository root, **every current and future tool**, and any adapter with its
own README must include both:

| File | Language | Role |
|---|---|---|
| `README.md` | English | Default GitHub and local documentation entry point |
| `README.zh-CN.md` | Simplified Chinese | Complete counterpart, not a summary or redirect |

Place reciprocal language links directly below the title. English READMEs use
`English` followed by a link to `README.zh-CN.md`; Chinese READMEs link back to
`README.md`. Link to the same-language guide when a counterpart exists. Detailed
architecture, test records, and contribution documents remain English; label
English-only references appropriately in Chinese READMEs.

Update both versions in the **same change** when behavior, commands, defaults,
requirements, configuration, privacy, limitations, or installation steps change.
Technical identifiers, file paths, and command syntax must match in both versions.
Keep both root tool directories synchronized as tools are added or renamed.

Chinese text that serves as translation input/output, literal-protection data,
Unicode matching syntax, or a regression fixture is intentional. Preserve its
exact bytes and explain examples in English where needed; replacing such data
with English would remove meaningful translation coverage. This policy does not
authorize rewriting private user data or old commits.

## Adding a tool

1. Put the tool in a self-contained, clearly named directory under an appropriate
   category, following the existing `Hooks/prompt-translate/` pattern. Use English
   paths; do not rename existing public entry points just for stylistic consistency.
2. Add `README.md` and `README.zh-CN.md` covering the same subjects:
   - Purpose, supported hosts, and concrete behavior.
   - Dependencies, minimum versions, installation, and a quick start.
   - Commands, configuration fields, defaults, and examples.
   - Data locations, model/network access, privacy, and failure behavior.
   - Tests, what was actually verified, and explicit limitations.
   - Uninstall/cleanup instructions and a relative link to the root MIT license.
3. Add a working entry point, safe example configuration, ignore rules for runtime
   data, and an executable verification method. Prefer isolated local fixtures
   over paid API calls and never copy real credentials into tests.
4. List the tool in **both** root READMEs, including links to both language guides.
5. Keep metadata in English. Where applicable, include the SPDX license `MIT`,
   repository URL, a concise description, and relevant keywords in the manifest.
6. Use accurate badges only. A static license/runtime/integration badge is fine;
   do not advertise a release, CI result, or coverage value without real evidence.
   Badges for private repositories must not require publishing access tokens.
7. Check all local documentation links and heading anchors. New adapter READMEs
   must also have a complete Chinese counterpart.

## Development and verification

Prompt Translate currently requires Node.js >=22.19, with no npm dependencies to
install. From the repository root:

```sh
cd Hooks/prompt-translate
npm run test:all
npm run test:coverage
bash -n install.sh
git diff --check
```

`npm run test:all` combines Node tests, plugin validation, and native Claude Mods
tests. Complete host-integration verification requires installed Pi and Claude
Code versions supported by the tool. Missing-host skips must be reported as skips,
not passes. Tests use local model fixtures and temporary configuration directories,
not real paid completions or personal prompt history.

See the tool's [testing guide](Hooks/prompt-translate/docs/testing.md) for the
coverage scope, matrix, and unverified boundaries. Other tools must document their
own verification commands in both READMEs.

## Before submitting

- Keep the change focused; do not rewrite existing commits or discard unrelated
  local edits.
- Use descriptive English commit messages, such as `docs: add bilingual guides`.
  Identify contributors by GitHub account rather than personal names.
- Update both language versions, the root tool directories, and any affected
  architecture/verification documents together.
- Review the diff for secrets, personal preferences, plaintext prompt/answer
  records, generated declarations, and temporary artifacts. These must stay local.
- Run the applicable checks and report the actual outcome, including skips and
  untested external behavior.
- Preserve existing installation links and local data; a documentation-only
  change should not reinstall a tool or alter user configuration.

## License

Contributions to this repository are provided under its [MIT license](LICENSE).
Keep copyright and permission notices intact. Do not add material that you lack
permission to distribute under these terms.
