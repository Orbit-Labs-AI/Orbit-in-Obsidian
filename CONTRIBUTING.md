# Contributing to Orbit Tools

Thank you for helping improve Orbit Tools. The project collects small, independent utilities for AI-assisted work. Keep each change focused, preserve existing history, and make sure every tool has clear installation instructions and runnable tests.

## Reporting problems

Open a GitHub issue that describes what you expected, what happened and how to reproduce it. Include your operating system and the versions of Node.js and of the agent involved, for example the output of `pi --version` or `claude --version`. Do not paste credentials, personal configuration, private prompts or translation logs; describe or redact them instead.

## Development setup

Prompt Translate needs Node.js 22.19 or newer and has no npm dependencies to install. From the repository root:

```sh
cd Hooks/prompt-translate
npm run test:all
npm run test:coverage
bash -n install.sh
git diff --check
```

`npm run test:all` combines the Node tests, plugin validation and the Claude Code mod tests. Full verification needs both Pi and Claude Code installed in supported versions; tests for a missing agent are skipped and must be reported as skipped, not passed. The tests use local model fixtures and temporary configuration directories, never real paid completions or personal prompt history.

The tool's [testing guide](Hooks/prompt-translate/docs/testing.md) describes the coverage scope, the test matrix and what is not verified. Other tools must document their own checks in both READMEs.

## Language and documentation policy

English is the default for source identifiers, filenames, code comments, user-facing messages, technical documents, commit messages and project metadata.

The repository root, **every current and future tool**, and any adapter with its own README must include both:

| File | Language | Role |
|---|---|---|
| `README.md` | English | The default entry point on GitHub and locally |
| `README.zh-CN.md` | Simplified Chinese | A complete counterpart, not a summary or a redirect |

- Put reciprocal language links directly below the title. English READMEs show `English` followed by a link to `README.zh-CN.md`; Chinese READMEs link back to `README.md`. When a linked guide exists in the reader's language, link to that version.
- Architecture notes, test records and contribution documents remain English. In Chinese READMEs, mark links to English-only documents, for example with “（英文）”.
- Update both versions in the **same change** whenever behavior, commands, defaults, requirements, configuration, privacy, limitations or installation steps change. Technical identifiers, file paths and command syntax must match in both.
- Keep the tool tables in both root READMEs in sync as tools are added or renamed.

Chinese text that serves as translation input or output, literal-protection data, Unicode matching syntax or a regression fixture is intentional. Preserve its exact bytes and explain such examples in English where needed: replacing them with English would remove real translation coverage. This policy does not authorize rewriting private user data or old commits.

## Adding a tool

1. Put the tool in its own clearly named directory under a suitable category, following the `Hooks/prompt-translate/` example. Use English paths, and do not rename existing public entry points just for stylistic consistency.
2. Add `README.md` and `README.zh-CN.md` covering the same subjects:
   - purpose, supported hosts and concrete behavior;
   - dependencies, minimum versions, installation and a quick start;
   - commands, configuration fields, defaults and examples;
   - data locations, model and network access, privacy and failure behavior;
   - tests, what was actually verified, and explicit limitations;
   - uninstall and cleanup steps, and a relative link to the root MIT license.
3. Provide a working entry point, a safe example configuration, ignore rules for runtime data and a way to run the tests. Prefer isolated local fixtures over paid API calls, and never copy real credentials into tests.
4. List the tool in **both** root READMEs, linking to both language versions of its guide.
5. Keep metadata in English. Where applicable, include the SPDX license identifier `MIT`, the repository URL, a concise description and relevant keywords in the manifest.
6. Use accurate badges only. Static license, runtime or integration badges are fine; do not advertise a release, CI result or coverage figure without real evidence. Badges for a private repository must not require publishing access tokens.
7. Check every local documentation link and heading anchor. New adapter READMEs need a complete Chinese counterpart too.

## Before submitting

- Keep the change focused. Do not rewrite existing commits or discard unrelated local edits.
- Write descriptive English commit messages, such as `docs: add bilingual guides`, and refer to contributors by GitHub account rather than by personal name.
- Update both language versions, both root tool tables and any affected architecture or testing documents together.
- Review the diff for secrets, personal preferences, plain-text prompt or answer records, generated declarations and temporary files; these must stay local.
- Run the checks that apply and report the actual outcome, including skipped tests and untested external behavior.
- Leave existing installation links and local data alone: a documentation-only change should not reinstall a tool or alter anyone's configuration.

The [pull request template](.github/pull_request_template.md) repeats this checklist.

## License

Contributions to this repository are provided under its [MIT license](LICENSE). Keep copyright and permission notices intact, and do not add material that you are not permitted to distribute under these terms.
