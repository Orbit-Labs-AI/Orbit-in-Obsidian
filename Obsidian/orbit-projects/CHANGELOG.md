# Changelog

English | [简体中文](CHANGELOG.zh-CN.md)

## Unreleased
Toward Orbit Collab 0.1.0 (not released; first shipped in development build 0.1.0-dev.5).

- **New plugin (0.1.0-dev.5).** Orbit Projects binds project folders of the team vault to GitHub repositories (`Tools/obsidian/projects.json`, written by maintainers in the settings tab or through `projects.set`); renaming a bound folder on a maintainer's device keeps its binding.
- **Connect GitHub (0.1.0-dev.5).** Each member connects with a pasted token (kept in Obsidian's secret storage for the API address it was pasted for), the GitHub CLI or the Git credential that syncs the vault; a token of another account is refused, and the token never reaches a file, a log or an error message.
- **The projects view (0.1.0-dev.5).** Pull requests, Issues and Published tabs with Related to me (which keeps a pull request you reviewed), Open, Closed, All and a filter, review and checks chips, Create a task and Copy link; lists load only while the view is open and reuse GitHub's ETags.
- **Read and review in Obsidian (0.1.0-dev.5).** An issue or pull request opens with its body, comments and reviews from GitHub's HTML reduced to text elements (no scripts, images or vault embeds), a pull request's checks and files, and Comment, Approve and Request changes after one confirmation.
- **Publish to the repository (0.1.0-dev.5).** A page in a bound folder goes to the repository as a pull request, on a new `docs/` branch or added to one of your open docs pull requests, without the suite's front matter, comments and vault links; the page records `orbit_published`.
- **Nothing from GitHub in the vault (0.1.0-dev.5).** Lists and items live in a cache on each device (`cache.json`, at most 300 answers and 3 MiB), which **Clear the GitHub cache** deletes.
