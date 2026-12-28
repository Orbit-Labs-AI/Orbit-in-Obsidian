# Orbit in Obsidian repository instructions

English | [简体中文](AGENTS.zh-CN.md)

These instructions apply to this repository: the two editions of Orbit in Obsidian, the Team edition (`orbit-collab`) and the Personal edition (`orbit-personal`). Keep changes scoped to the requested work; preserve existing commits and unrelated working-tree changes. Several sessions may share a checkout and switch its branch: commit or preserve your work before a switch, and commit only your own paths.

## Language and documentation

- Use English for source identifiers, filenames, user-facing message keys, commit messages, pull request titles and project metadata. Interface text has English keys and Simplified Chinese catalogs (`Obsidian/orbit-core/locales/`); Orbit Split View, Diagrams and Orbit Cards also keep pairs of both texts beside their code. The interface is Chinese by default.
- Code below `Obsidian/` holds no comments; a rule becomes a test title, a static check or a runtime guard.
- Write every pull request, changelog entry, release note and active document in English first, then translate it completely into Simplified Chinese: the same headings, items, numbers and links, in the same commit. Documents are pairs, `<name>.md` and `<name>.zh-CN.md`; the members' guides are the same path under `docs/human/en-US/` and `docs/human/zh-CN/`; a pull request and a release note hold the Chinese below the English ([template](.github/pull_request_template.md), [policy](CONTRIBUTING.md#language-and-documentation-policy)). The repository root and every package below `Obsidian/` have such a README pair. `docs/archive/` is neither translated nor updated.
- Every feature, behaviour, interface surface, command, setting, plugin API or agent bridge change updates the repository documentation (`docs/agent/`, `docs/human/en-US/`, `docs/human/zh-CN/`, the affected package READMEs) in the same round. [CONTRIBUTING.md](CONTRIBUTING.md#which-page-changes-with-what) says which page changes with what, and [docs/README.md](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/blob/orbit-collab/docs/README.md) lists every page.
- Preserve non-English fixtures, Unicode matching syntax and user data where exact text is required.
- Read [CONTRIBUTING.md](CONTRIBUTING.md) before changing documentation or adding a package.

## Branches, changes and releases

- Long-lived branches: `main` (released versions only), `orbit-collab` (the Team edition: `Obsidian/orbit-core`, `Obsidian/orbit-collab-core` and 10 plugins) and `orbit-personal` (the Personal edition, `Obsidian/orbit-personal`). Both lines share the single-source `Obsidian/orbit-core/` through `scripts/sync-orbit-core.mjs`; the Personal edition keeps its own storage and product contract. Use these lines for fixes to existing builds. For the unified plugin, start topic branches from the integration branch `next` and target `next` in every pull request. Link an issue from the [development milestone](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/milestone/1). Delete a topic branch once it is merged.
- Develop by [the development conventions](Obsidian/orbit-collab-core/docs/development.md) (Team) and [the Personal development guide](Obsidian/orbit-personal/docs/development.md), each as it stands on its own branch: rounds with evidence first, contracts before parallel work, isolated end-to-end tests that never touch a real vault, then installation and the bilingual records.
- Commit focused improvements often with explicit pathspecs, as `<type>(<line>): <summary>` with the trailer `Assisted-by: <agent>:<model>`. Never rebase, reset, force-push or amend a pushed commit; keep merge commits.
- Record every member-visible change once in the edition's changelog, under `## Unreleased`, as [the changelog structure](docs/releases.md#changelogs) describes.
- A release raises only the last version number, in the manifests that [the release workflow](docs/releases.md) names; never raise the middle or first number without the maintainer's explicit approval for the exact edition and version. Run `node --test scripts/release-policy.test.mjs` and validate the release with `scripts/release-policy.mjs`. Run `node scripts/ci.mjs origin/next` on topic branches for `next`. Record the actual release checks separately in the release pull request.
- After the release pull request merges, tag its merge commit `orbit-collab-v<version>` or `orbit-personal-v<version>` by hand and publish the GitHub Release with bilingual notes. Development builds may be published as pre-releases tagged on the installed commit. Never move or recreate a tag.
- Plugin IDs, folder and package names and record file names stay as they are; installed devices update without migration. A build that every device needs before it is used says so first in its changelog's Major changes.

## Verification and safety

- Team edition: `node Obsidian/orbit-collab-core/build.mjs`, `node Obsidian/orbit-collab-core/build.mjs --check` and `node Obsidian/orbit-collab-core/test/run-suites.mjs` (every test folder of the edition). End-to-end scenarios run only in the isolated harness ([testing guide](Obsidian/orbit-collab-core/docs/testing.md)).
- Personal edition: `cd Obsidian/orbit-personal && npm run check && npm test`. Read [its design](Obsidian/orbit-personal/docs/design.md) on `orbit-personal` first: one person, no people fields, no `@`, one store folder. A fix that both editions need is made in both, each on its own branch.
- Never test in a shared or personal vault, never open `obsidian://` URLs against a real vault, and never install into a vault unless the task calls for it.
- Report real results, including skipped and unverified checks (for example Windows). Run `git diff --check` before committing.
- Do not commit credentials, personal configuration, prompt or answer history, session logs or test artifacts. Retain the MIT license and notices; keep package license and repository metadata accurate.
- GitHub repository: `Orbit-Labs-AI/Orbit-in-Obsidian`; canonical checkout folder name: `Orbit in Obsidian` (Orbit Labs names local folders with spaces; GitHub names keep their hyphens). Do not change its visibility unless explicitly asked.
