# Contributing to Orbit Tools

Thank you for helping improve Orbit Tools. The project collects small, independent utilities for AI-assisted work. Keep each change focused, preserve existing history, and make sure every tool has clear installation instructions and runnable tests.

## Reporting problems

Open a GitHub issue that describes what you expected, what happened and how to reproduce it. Include your operating system and the versions of Node.js and of the agent involved, for example the output of `pi --version` or `claude --version`. Do not paste credentials, personal configuration, private prompts or translation logs; describe or redact them instead.

## Development setup

Translator needs Node.js 22.19 or newer and has no npm dependencies to install. From the repository root:

```sh
cd Hooks/translator
npm run test:all
npm run test:coverage
bash -n install.sh
git diff --check
```

Agents on your machine load Translator from wherever it is installed, and whatever that copy holds is live in every running Pi and Claude Code session. A checkout that switches between this repository's tool branches is therefore not a stable install: run agents from the released npm package (or another release snapshot outside Git), and load your checkout only for testing, with `claude --plugin-dir` or `pi -e`.

`npm run test:all` combines the Node tests, plugin validation and the Claude Code mod tests. Full verification needs both Pi and Claude Code installed in supported versions; tests for a missing agent are skipped and must be reported as skipped, not passed. The tests use local model fixtures and temporary configuration directories, never real paid completions or personal prompt history.

The tool's [testing guide](Hooks/translator/docs/testing.md) describes the coverage scope, the test matrix and what is not verified. Other tools must document their own checks in both READMEs.

Tweet Card, an Obsidian plugin, has no dependencies or build step either. From suite 0.0.6 on it is part of the Orbit collaboration suite: develop it on the `orbit-collab` branch (its former `tweet-card` branch was deleted on 2026-10-29), release it with the suite, and follow the suite's [development conventions](Obsidian/orbit-collab-core/docs/development.md). Its own checks are:

```sh
cd Obsidian/tweet-card
npm test
bash -n install.sh
git diff --check
```

Its tests use synthetic fixtures and never contact X; rendering inside Obsidian is checked by hand, as its [README](Obsidian/tweet-card/README.md#development-and-tests) records.

Diagrams, an Obsidian plugin that themes and fits Obsidian's own Mermaid diagrams, has no dependencies or build step either. From suite 0.0.5 on it is part of the Orbit collaboration suite: develop it on the `orbit-collab` branch (its former `diagrams` branch was deleted on 2026-10-29), release it with the suite, and follow the suite's [development conventions](Obsidian/orbit-collab-core/docs/development.md). Its own checks are:

```sh
cd Obsidian/diagrams
npm test
git diff --check
```

`npm test` checks the syntax of `main.js` and `install.sh`. Rendering is checked by hand in an isolated test vault, never in a shared vault, as its [development guide](Obsidian/diagrams/docs/development.md#checking-a-change) describes.

Split Explorer, another Obsidian plugin, also has no dependencies or build step. From suite 0.0.3 on it is part of the Orbit collaboration suite: develop it on the `orbit-collab` branch (its former `split-explorer` branch was deleted on 2026-10-29), release it with the suite, and follow the suite's [development conventions](Obsidian/orbit-collab-core/docs/development.md). Its own checks are:

```sh
cd Obsidian/split-explorer
npm test
bash -n install.sh
git diff --check
```

Its tests use stub vaults; behaviour inside Obsidian is checked in a separate test vault, as its [test record](Obsidian/split-explorer/docs/testing.md) describes, and together with the other suite plugins in the suite's isolated end-to-end harness ([testing guide](Obsidian/orbit-collab-core/docs/testing.md)), never in a shared vault.

Pi Metrics is a Pi extension with no runtime dependencies to install or build step:

```sh
npm --prefix Pi/pi-metrics test
npm --prefix Pi/pi-metrics run typecheck
```

Core tests use synthetic events; host tests use an isolated local provider fixture, never paid model calls. Real CLI install/uninstall and terminal checks also run under `npm --prefix Pi/pi-metrics run test:cli`; terminal checks require tmux on macOS/Linux and use isolated profiles and servers. Type checking needs the installed Pi SDK and TypeScript compiler; see its [test instructions](Pi/pi-metrics/README.md#development-and-tests) for path overrides and host/terminal-test skips.

Rich Markdown is a display-only renderer that checks Pi's runtime APIs and hook ownership, not version numbers. Test Pi 1.5.0 and available older regression hosts; future releases are accepted unless actual incompatibilities or conflicts are detected. Install its locked dependencies without lifecycle scripts or duplicate Pi peers, then run the mandatory macOS/Linux suite:

```sh
cd Pi/rich-markdown
npm ci --ignore-scripts --legacy-peer-deps
npm run check
npm test
npm audit --omit=dev
```

Its [guide](Pi/rich-markdown/README.md#verification) covers runtime Pi API/conflict checks, `PI_SDK_PATH`, the repository Translator card fixture, standalone overrides and visual-test limitations. Required host tests fail clearly when their dependencies are unavailable; they do not silently skip. Keep a live installation outside this branch-switching checkout.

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

Chinese text that serves as translation input or output, literal-protection data, Unicode matching syntax or a regression fixture is intentional. Preserve its exact bytes and explain such examples in English where needed: replacing them with English would remove real translation coverage. This policy does not authorize rewriting private user data or old commits. WeChat Gateway's imported Chinese commands, messages and channel instructions are intentional existing product behavior; preserve them rather than changing the live UI during integration. New engineering documents, comments and identifiers use English.

## Adding a tool

1. Put the tool in its own clearly named directory under a suitable category, following the `Hooks/translator/` example. Use English paths, and do not rename existing public entry points just for stylistic consistency.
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

## Design and iteration guidelines

### Design

- **One core, thin adapters.** Shared behavior lives in one host-neutral module. Each host adapter only registers events, draws its interface and stores its records. Translator keeps this split in `shared/`, `pi/` and `claude-code/`.
- **One source of truth.** Names, wording, defaults and limits are defined once. A host that cannot import the shared file gets a generated copy that the tests check, never a second hand-written version.
- **Fail closed, and keep display apart from context.** When a tool cannot do its job safely, it stops and says why instead of quietly falling back. Text shown only to the person never enters a model's context.
- **Certain over clever.** Act locally only on what is certainly right, leave anything uncertain to the model, then check the result.
- **No hidden costs.** Add no runtime dependency without a clear need. Tests use local fixtures and never make paid model calls.

### Iteration and releases

- **Independent branches, many commits.** Use long-lived `translator`, `wechat-gateway`, `pi-metrics`, `pi-notify`, `rich-markdown`, `orbit-personal` and `orbit-collab` branches (`orbit-personal` holds Orbit Personal, which has its own sources since 0.0.2 and no longer follows the collaboration suite; `orbit-collab` holds the Orbit collaboration suite, Split Explorer included from suite 0.0.3 on, Diagrams from suite 0.0.5 on and Tweet Card from suite 0.0.6 on; their former `split-explorer`, `diagrams` and `tweet-card` branches were deleted on 2026-10-29). Topic branches start from and merge back into their own tool branch, and are deleted once merged. Commit complete improvements frequently without requiring a version bump for each commit. Never mix unpublished tool changes. Only coherent version-release PRs enter `main`, with one tool per PR plus necessary shared rules. Merge with a merge commit rather than squash/rebase so all commits remain. Keep the long-lived tool branches and merge released main back into each after publication. See [release workflow and checks](docs/releases.md).
- **A changelog entry with every change.** Every pull request that changes behavior, commands, configuration or documentation adds an entry to the tool's `CHANGELOG.md` and `CHANGELOG.zh-CN.md`, under `## Unreleased` at the top. Write for users: what changed, and what they need to do.
- **Release often, in small steps.** A routine release raises only the last version number, for example `0.6.1` → `0.6.2`. Change the version in all of that tool's manifests together: package plus Claude plugin, Obsidian manifest or lockfile as applicable. Turn `## Unreleased` into `## x.y.z — YYYY-MM-DD` in both changelogs. Never reset an existing `0.2.x` or `0.6.x` series to `0.0.x`.
- **Milestones need approval.** Raising the middle or first number (`0.6.x` → `0.7.0`, or `1.0.0`) is a milestone release: a periodic summary of many small releases. Make one only with explicit approval from the user/maintainer, `yhyfhgs`, for the specific tool and target version, never on your own initiative or merely because a feature was added. The publishing agent checks the PR for an exact maintainer approval comment; agents must not manufacture it.
- **Tag merged releases by hand.** There is no CI; GitHub Actions is disabled. After the release pull request is merged, the agent doing the release tags the merge commit on `main` as `<tool>-v<version>`, for example `translator-v0.6.1`, and publishes the GitHub Release with a title and bilingual notes it writes, as described in [publishing a release by hand](docs/releases.md#publishing-a-release-by-hand). Never tag or publish from a development branch. Run `node --test scripts/release-policy.test.mjs` and the policy validator before requesting a release, and record the results in the PR. Current private-repository plan restrictions prevent required rulesets; these checks do not prohibit an administrator bypass. Publishing to npm is a separate step that also needs explicit approval.

## Before submitting

- Keep the change focused. Do not rewrite existing commits or discard unrelated local edits.
- Write descriptive English commit messages, such as `docs: add bilingual guides`, and refer to contributors by GitHub account rather than by personal name.
- Update both language versions, both root tool tables and any affected architecture or testing documents together.
- Add the change to the tool's changelog in both languages. A release raises only the last version number unless a milestone release was approved.
- Review the diff for secrets, personal preferences, plain-text prompt or answer records, generated declarations and temporary files; these must stay local.
- Run the checks that apply and report the actual outcome, including skipped tests and untested external behavior.
- Leave existing installation links and local data alone: a documentation-only change should not reinstall a tool or alter anyone's configuration.

The [pull request template](.github/pull_request_template.md) repeats this checklist.

## License

Contributions to this repository are provided under its [MIT license](LICENSE). Keep copyright and permission notices intact, and do not add material that you are not permitted to distribute under these terms.
