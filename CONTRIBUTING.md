# Contributing to Orbit in Obsidian

Thank you for helping improve Orbit in Obsidian. Keep each change focused, preserve existing history, and make sure every package has clear installation instructions and runnable tests. AI coding agents also follow [AGENTS.md](AGENTS.md).

## Reporting problems

Open a GitHub issue with the [bug report](.github/ISSUE_TEMPLATE/bug_report.md) or [feature request](.github/ISSUE_TEMPLATE/feature_request.md) form: what you expected, what happened and how to reproduce it, the edition and its version (Obsidian shows each plugin's version under **Settings → Community plugins**), your operating system and Obsidian's version. Do not paste credentials, note contents of a private vault or personal configuration; describe or redact them instead.

## Development setup

Node.js 22.19 or newer; there are no npm dependencies to install and no network access in the tests. From the repository root, on the `orbit-collab` branch:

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

Behaviour inside Obsidian is checked only in the isolated end-to-end harness, which starts its own Obsidian instances with synthetic vaults ([testing guide](Obsidian/orbit-collab-core/docs/testing.md)); never in a shared or personal vault. The [development conventions](Obsidian/orbit-collab-core/docs/development.md) describe compatibility between devices that update at different times, the rules that tests enforce and the budgets.

## Language and documentation policy

English is the default for source identifiers, filenames, technical documents, commit messages and project metadata. Interface text has English keys and Simplified Chinese catalogs; the interface is Chinese by default.

The repository root and every package with a README include both:

| File | Language | Role |
| --- | --- | --- |
| `README.md` | English | The default entry point on GitHub and locally |
| `README.zh-CN.md` | Simplified Chinese | A complete counterpart, not a summary or a redirect |

- Put reciprocal language links directly below the title. In Chinese documents, mark links to English-only documents with “（英文）”.
- Update both versions in the same change whenever behaviour, commands, defaults, requirements, configuration, privacy, limitations or installation steps change.
- Guides for people live in `docs/human/en-US/` and `docs/human/zh-CN/` with matching sections; specifications for agents and developers live in `docs/agent/` in English ([documentation maintenance](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/blob/orbit-collab/docs/agent/orbit-collab/documentation-maintenance.md)).

Chinese text that is a regression fixture or matching data is intentional; preserve its exact bytes.

## Design and iteration guidelines

### Design

- **One core, thin plugins.** Shared behaviour lives once in `Obsidian/orbit-core` (both editions) or `Obsidian/orbit-collab-core` (Team); a plugin registers its views, draws its interface and stores its records. A file that the other edition needs is synchronized, never copied by hand.
- **One source of truth.** Names, wording, defaults and limits are defined once; a generated copy is checked by a test.
- **Compatible across devices.** Members update at different times: every build reads the previous build's records, a new format is ignored by older builds without errors, and shared state that several devices write lives in one file per device. An exception needs the maintainer's decision, and the changelog's Major changes say so first, as 0.1.0-dev.18 does for comments.
- **Fail closed.** When a plugin cannot do its job safely, it stops and says why instead of quietly falling back.
- **No hidden costs.** No runtime dependency without a clear need; tests use local fixtures and never make paid model calls.

### Iteration and releases

- **Long-lived lines, many commits.** `orbit-collab` and `orbit-personal` are the two long-lived development branches; topic branches start from their line and merge back into it, and are deleted once merged. Commit complete improvements often; a version bump is not needed for each commit. Only tested version-release pull requests enter `main`, one edition per pull request, merged with a merge commit. Merge the released `main` back into the line after publication. See [the release workflow](docs/releases.md).
- **A changelog entry with every change.** Every pull request that changes behaviour, commands, configuration or documentation adds its entry to the edition's changelog in both languages, under `## Unreleased`, once, with the plugin in bold ([changelog structure](docs/releases.md#changelogs)).
- **Release often, in small steps.** A routine release raises only the last version number. The Team edition has a suite version and one version per plugin ([versions](docs/releases.md#orbit-collab-versions)); the Personal edition has one version.
- **Milestones need approval.** Raising the middle or first number is a milestone release, made only with explicit approval from the maintainer, `yhyfhgs`, for the exact edition and version; the approval is an exact comment on the pull request, never written by an agent.
- **Tag merged releases by hand.** There is no CI. After the release pull request merges, the publishing agent tags the merge commit (`orbit-collab-v<version>` or `orbit-personal-v<version>`) and publishes the GitHub Release with bilingual notes, as [publishing a release by hand](docs/releases.md#publishing-a-release-by-hand) describes.

## Before submitting

- Keep the change focused; do not rewrite existing commits or discard others' local edits.
- Write descriptive English commit messages and refer to contributors by GitHub account.
- Update both language versions and the affected guides and specifications together, and add the changelog entry.
- Review the diff for secrets, personal data and temporary files.
- Run the checks that apply and report the actual outcome, including skipped and unverified behaviour.

The [pull request template](.github/pull_request_template.md) repeats this checklist.

## License

Contributions are provided under the repository's [MIT license](LICENSE). Keep copyright and permission notices intact, and do not add material that you are not permitted to distribute under these terms.
