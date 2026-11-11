# Changelog

English | [简体中文](CHANGELOG.zh-CN.md)

## Unreleased
Toward Orbit Collab 0.1.0 (not released; first shipped in development build 0.1.0-dev.5; the changes below are part of the development builds, the newest being 0.1.0-dev.6).

- **New plugin (0.1.0-dev.5).** Orbit Projects binds project folders of the team vault to GitHub repositories (`Tools/obsidian/projects.json`, written by maintainers in the settings tab or through `projects.set`); renaming a bound folder on a maintainer's device keeps its binding.
- **Connect GitHub (0.1.0-dev.5).** Each member connects with a pasted token (kept in Obsidian's secret storage for the API address it was pasted for), the GitHub CLI or the Git credential that syncs the vault; a token of another account is refused, and the token never reaches a file, a log or an error message.
- **The projects view (0.1.0-dev.5).** Pull requests, Issues and Published tabs with Related to me (which keeps a pull request you reviewed), Open, Closed, All and a filter, review and checks chips, Create a task and Copy link; lists load only while the view is open and reuse GitHub's ETags.
- **Read and review in Obsidian (0.1.0-dev.5).** An issue or pull request opens with its body, comments and reviews from GitHub's HTML reduced to text elements (no scripts, images or vault embeds), a pull request's checks and files, and Comment, Approve and Request changes after one confirmation.
- **Publish to the repository (0.1.0-dev.5).** A page in a bound folder goes to the repository as a pull request, on a new `docs/` branch or added to one of your open docs pull requests, without the suite's front matter, comments and vault links; the page records `orbit_published`.
- **Nothing from GitHub in the vault (0.1.0-dev.5).** Lists and items live in a cache on each device (`cache.json`, at most 300 answers and 3 MiB), which **Clear the GitHub cache** deletes.
- **Repository and commit cards (0.1.0-dev.6).** Orbit Cards' cards for a repository, a commit and a pull request's sub-page such as `/pull/12/files` now show their details through your GitHub connection (description, stars and language; message, author and date) instead of "暂时无法加载此链接。"; one request per address and hour, then from this device's cache, which keeps a commit without its changed files.
- **Where a page is published (0.1.0-dev.6).** Without a folder in the binding, the proposed path is `docs/human/zh-CN/` for a page mostly in Chinese and `docs/human/en-US/` otherwise, as the team keeps pages for people; you can still edit it.
- **Publishing respects the owners' rules (0.1.0-dev.6).** While the team enforces the folder owners' rules, a page you may not edit is not published: the notice names who is in charge, and nothing is sent to GitHub.
- **Card widths (0.1.0-dev.6).** Publishing removes a card's width (`|480` at the end of the link text) together with its `"card"` title; other links keep their text.
- **Controls on the suite's UI kit (0.1.0-dev.6).** The tabs, Related to me / Everyone and the state choice are the kit's segmented controls (the arrow keys move between options), the filter is the kit's search field (Escape clears it), and every button of the view, an item, **Connect GitHub**, **Publish to the repository** and the settings is the kit's (an item's **Back to the list** now starts with an arrow); the publish dialog puts Cancel, then Publish, on the right, and Connect and Publish show a spinner while they work. In the settings, the fields of **Bind a folder** wrap below its name.
- **State names (0.1.0-dev.6).** In Chinese an issue's or pull request's state reads 未关闭 or 已关闭; it read 打开, a verb, and 已结束, the word for a vote.
