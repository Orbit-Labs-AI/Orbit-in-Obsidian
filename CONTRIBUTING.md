# Contributing to Orbit in Obsidian

English | [简体中文](CONTRIBUTING.zh-CN.md)

Thank you for helping improve Orbit in Obsidian. Keep each change focused, preserve existing history, and make sure every package has clear installation instructions and runnable tests. AI coding agents also follow [AGENTS.md](AGENTS.md).

## Reporting problems

Open a GitHub issue with the [bug report](.github/ISSUE_TEMPLATE/bug_report.md) or [feature request](.github/ISSUE_TEMPLATE/feature_request.md) form, in English or in Chinese. A bug report says what you expected, what happened and how to reproduce it, and names the edition and its version (Obsidian shows each plugin's version under Settings → Community plugins), your operating system and Obsidian's version. Do not paste credentials, note contents of a private vault or personal configuration; describe or redact them instead.

## Development setup

You need Node.js 22.19 or newer. There are no npm dependencies to install, and the tests need no network. From the repository root, on the `orbit-collab` branch:

```sh
node Obsidian/orbit-collab-core/build.mjs
node Obsidian/orbit-collab-core/build.mjs --check
node Obsidian/orbit-collab-core/test/run-suites.mjs
node --test scripts/release-policy.test.mjs
git diff --check
```

On the `orbit-personal` branch:

```sh
cd Obsidian/orbit-personal
npm run check
npm test
```

Behaviour inside Obsidian is checked only in the isolated end-to-end harness, which starts its own Obsidian instances with synthetic vaults ([testing guide](Obsidian/orbit-collab-core/docs/testing.md)), never in a shared or personal vault. The [development conventions](Obsidian/orbit-collab-core/docs/development.md) describe compatibility between devices that update at different times, the rules that tests enforce, and the budgets.

## Language and documentation policy

English is the source language: identifiers, file names, branch names, commit messages, pull request titles and project metadata are in English only. The interface has both languages and is Chinese by default.

Everything else that people read in this repository exists in English and in Simplified Chinese, and both say the same:

| What | English | Chinese |
| --- | --- | --- |
| Documents and READMEs | `<name>.md` | `<name>.zh-CN.md` beside it |
| Guides for members | `docs/human/en-US/` | The same path under `docs/human/zh-CN/` |
| Changelogs | `CHANGELOG.md` | `CHANGELOG.zh-CN.md` |
| Pull requests, release notes and the templates in `.github/` | First | Below it, in the same text |

- Finish the English first, then translate all of it into Simplified Chinese: the same headings, list items, table rows, numbers, links and code blocks, in the same order. A summary is not a translation.
- Change both languages in the same commit. A pull request whose Chinese is missing or says less is not ready for review.
- Chinese text calls commands, settings and buttons what the Chinese interface calls them (`Obsidian/orbit-core/locales/`). Code, paths and file names stay as they are.
- Put the link to the other language directly below the title. A Chinese page links to the Chinese version of another page; where there is none, it marks the link with “（英文）”.
- Say each thing in one place. A page says what holds today, and other pages link to it. What changed and when stands in the changelog.
- `docs/archive/` keeps documents that no longer hold. Nobody translates or updates them, and no other page relies on them.
- Update a page in the same change as the behaviour, command, default, requirement, setting or limit it describes ([documentation maintenance](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/blob/orbit-collab/docs/agent/orbit-collab/documentation-maintenance.md)).

Chinese text that is a regression fixture or matching data is intentional; preserve its exact bytes.

## Design and iteration guidelines

### Design

- One core, thin plugins: shared behaviour lives once, in `Obsidian/orbit-core` (both editions) or `Obsidian/orbit-collab-core` (Team edition). A plugin registers its views, draws its interface and stores its records. A file that the other edition needs is synchronized, never copied by hand.
- One source of truth: names, wording, defaults and limits are defined once, and a check compares every generated copy with its source.
- Compatible across devices: members update at different times. Every build reads the previous build's records, older builds ignore a new format without errors, and what several devices of one member write lives in one file per device. An exception needs the maintainer's decision, and the changelog names it first under Major changes.
- Fail closed: when a plugin cannot do its job safely, it stops and says why instead of quietly falling back.
- No hidden costs: no runtime dependency without a clear need; tests use local fixtures and never make paid model calls.

### Iteration and releases

- `orbit-collab` and `orbit-personal` are the two long-lived development branches. Start a topic branch from the line you change, commit complete improvements often, and merge back into that line; delete the branch once it is merged.
- Every pull request that changes behaviour, commands, configuration or documentation adds its entry to the edition's changelog, once, under `## Unreleased`, in both languages ([structure of the changelogs](docs/releases.md#changelogs)).
- Only tested version-release pull requests enter `main`, one edition at a time. [The release workflow](docs/releases.md) describes the version numbers, the maintainer's approval of a milestone, the checks, the tags and the release notes.

## Before submitting

- Keep the change focused; do not rewrite existing commits or discard others' local edits.
- Write descriptive English commit messages and refer to contributors by GitHub account.
- Write the pull request in English first, then the complete Chinese translation below it, as the template shows. Update the affected pages and the changelog in both languages in the same commit.
- Review the diff for secrets, personal data and temporary files.
- Run the checks that apply and report the actual outcome, including skipped and unverified behaviour.

The [pull request template](.github/pull_request_template.md) repeats this checklist.

## License

Contributions are provided under the repository's [MIT license](LICENSE). Keep copyright and permission notices intact, and do not add material that you are not permitted to distribute under these terms.
