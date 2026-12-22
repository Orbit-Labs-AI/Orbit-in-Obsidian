# Repository history

Orbit in Obsidian was developed in `Orbit-Labs-AI/Orbit-Tools`, a repository of several independent tools, until it moved into this repository on 2026-12-04. The move kept the history as it was:

- The branches `main`, `orbit-collab` (the Team edition) and `orbit-personal` (the Personal edition) were brought over with every commit, so every commit hash is unchanged: `main` at `c4f1907f06f1b386684ff9dcc98d4a55ee0017de`, `orbit-collab` at `a18651af3f91b2acc26981d3696d1d2a400021bd` and `orbit-personal` at `7fedda30c8d1049d9c31219b4dc667277d77a157`. Changelogs, release notes and the team's records that cite a commit keep pointing at the same commit. On 2026-12-08 `Orbit-Labs-AI/Orbit-Tools` deleted its copies of `orbit-collab` and `orbit-personal`; these commits now live only here.
- The product's tags came over unchanged: `orbit-collab-v*`, `orbit-personal-v*` and the tags of three plugins from before they joined the Team edition, `split-explorer-v*`, `diagrams-v*` and `tweet-card-v*` (35 tags). The tags of the other tools stay in `Orbit-Labs-AI/Orbit-Tools`.
- On each branch, one ordinary commit then removed what does not belong to the product (the other tools' folders and their release configuration), and one gave the repository its own README, AGENTS.md, CONTRIBUTING.md, templates, documentation index and release policy.

Because the history is shared, it also contains the commits of the other tools up to the move; their current sources live in `Orbit-Labs-AI/Orbit-Tools`. Pull request numbers in older commit messages (`Merge pull request #91 …`) and in older documents refer to pull requests of `Orbit-Labs-AI/Orbit-Tools`: open them there, for example `https://github.com/Orbit-Labs-AI/Orbit-Tools/pull/91`. The GitHub Releases published before the move, up to `orbit-collab-v0.0.9` and `orbit-personal-v0.0.8`, stay on that repository's releases page.

The one-step installers take the releases from one repository (`Obsidian/installer/editions.mjs`, copied into `install.sh` and `install.ps1`): from the move on it is this repository, so an installer of a release published before the move installs from `Orbit-Labs-AI/Orbit-Tools`.

`Pi/pi-notify/shared/notification.js` is the one file kept from another tool: the build generates the native notification modules of both editions from it. It is shared with the pi-notify tool in `Orbit-Labs-AI/Orbit-Tools` by origin only; changes here do not flow there.
