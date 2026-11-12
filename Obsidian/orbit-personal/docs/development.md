# Orbit Personal: development

How the edition is built, changed, checked and released. The user guide is the [README](../README.md); the repository's [release workflow](../../../docs/releases.md) holds the version and publication rules.

## The idea

Orbit Personal is not a fork. The four plugins are built from the sources of the Orbit collaboration suite, which live on the `orbit-collab` branch, and the edition adds only what differs for one person:

| Part | Holds | Edited by hand |
| --- | --- | --- |
| `upstream/` | The upstream files the four plugins need, byte for byte from one commit of `orbit-collab` | Never |
| `upstream.json` | That commit, its build label and tag, and the SHA-256 of each file | Never (written by `vendor.mjs`) |
| `edition.mjs` | The plugins of the edition, their manifest overrides and extra stylesheets, and extra upstream files | Yes |
| `patches.mjs` | Every change to an upstream file: the file, the reason, the exact text and its replacement | Yes |
| `src/` | The edition's own modules and stylesheet | Yes |
| `suite.json`, `package.json` | The edition's version and date, and the upstream version of each plugin | Yes |

The snapshot is in this folder, not read from the sibling plugin folders, because `main` holds only released versions: the collaboration suite's folders there are those of its last release, while the edition is built from a newer development build. With the snapshot, `main` can build every Orbit Personal release by itself.

## The build

`node build.mjs` bundles each plugin like the upstream builder (one file of modules keyed by path) and writes `dist/<plugin id>/` with `main.js`, `manifest.json` and `styles.css`, plus `dist/agent.mjs` and `dist/suite.json`. `dist/` is not committed.

- A module of `upstream/` is patched before it is bundled. A patch applies only when its `find` text occurs exactly `count` times (default 1) in its file; otherwise the build stops and names the patch. A patch that changed no built file stops the build too.
- A patched upstream module reaches an edition module with `require("@personal/<name>")` (`src/<name>.js`); an edition module reaches an upstream module with `require("@upstream/<path below upstream/Obsidian>")`.
- A bundle that contains the text `child_process` is refused: Orbit Personal must not be able to start a process. Git is therefore out of reach as well, and a Mac without the command line tools never shows the install dialog of `/usr/bin/git`.
- A key of `src/locale.js` that no upstream file holds stops the build: the wording overrides work by the exact English text of the upstream call.
- `suite.json` must list each plugin's upstream version.

`node build.mjs --check` does all of this in memory. `npm run check` adds `vendor.mjs --check` and syntax checks.

## Rules for patches

- Keep `find` as short as it can be while it stays unique, and write the reason as a statement of what the edition does ("no mention picker when typing @"), not of what the code was.
- Prefer one patch that calls a module of `src/` over several patches that carry logic. Logic belongs in `src/`, where it can be read and checked.
- Remove a feature at its entry point (a registration, a tab list, a command) rather than deep inside it.
- When a difference could serve the collaboration suite too (for example the fix for the history folder's removal on Obsidian 1.15), report it for upstream; when upstream takes it, drop the patch at the next snapshot.
- Never edit a file in `upstream/`. `npm run check` fails when one differs from its recorded hash.

## Taking a newer upstream snapshot

1. Choose the commit of `orbit-collab` to build from: normally the commit of the newest development build that the team vault runs, which has a pre-release tag.
2. `node vendor.mjs --from <commit> --label <build label> --tag <tag>`. The script copies the closure of each bundled plugin's `src/plugin.js`, each plugin's `manifest.json` and `styles.css`, Split View's `main.js` and the extra files of `edition.mjs`, removes what is no longer needed, and rewrites `upstream.json`.
3. `node build.mjs --check`. For each patch that no longer applies, read the upstream change and write the patch again, or drop it when upstream made it unnecessary.
4. Read the upstream changelog between the two commits for new features that need a decision: a new tab, a new writer into notes, a new Git or network call, a new team-only surface.
5. Update the plugin versions in `suite.json`, the changelogs and the READMEs.

## Checking a build in Obsidian

A build is checked in an isolated Obsidian (its own HOME, profile and debug port) on a synthetic vault, never in a person's vault. The collaboration suite's harness on `orbit-collab` (`Obsidian/orbit-collab-core/e2e/host.mjs`) starts and stops such a host; its fixtures and scenarios assume Git and are not used.

- The vault must be outside any Git work tree and hold no real notes.
- Launch once to trust the vault and turn the plugins on, then launch again: only the second launch loads the plugins before the layout is ready, as a real start does.
- The harness replaces the notification class after it attaches. Plugins that loaded before that (every launch after the first) hold the real one, so Orbit Notify can show a real system banner from the test host. Reload Orbit Notify after attaching, or set `"enabled": false` in its `data.json` in the fixture.
- Confirm after each run that every process of the test profile exited.

## Releasing

Orbit Personal is its own tool: branch `orbit-personal`, tag `orbit-personal-v<version>`, a version-release pull request to `main` with a merge commit, as the [release workflow](../../../docs/releases.md) describes. A release raises the last number of the version in `package.json` and `suite.json` together and dates the changelog sections in both languages.

The GitHub Release attaches one archive, `orbit-personal-<version>.zip`, built from the tagged commit: `install.mjs`, both READMEs, the license and `dist/` with the four plugin folders, `agent.mjs` and `suite.json`.

```sh
node build.mjs
stage="$(mktemp -d)/orbit-personal-<version>"
mkdir -p "$stage" && cp -R dist install.mjs README.md README.zh-CN.md ../../LICENSE "$stage/"
(cd "$(dirname "$stage")" && zip -r -X "orbit-personal-<version>.zip" "orbit-personal-<version>")
```
