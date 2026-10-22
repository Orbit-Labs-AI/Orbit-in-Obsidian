# Changelog

English | [简体中文](CHANGELOG.zh-CN.md)

## Unreleased

### Round 4 (2026-10-22)

- **New plugin: Orbit Sync (R6).** One commit, fetch, merge and push cycle replaces Obsidian Git's automatic sync on desktop. Push races ("cannot lock ref", "fetch first") retry by fetching and merging again instead of showing an error popup.
- **Simultaneous edits merge.** Merges are computed in Git's object database and reach the files as a finished commit, so notes never show conflict markers. Different words of the same paragraph (Chinese included) both stay; front matter, lists, JSON and Canvas merge by structure; where both changed the same words, your text stays and a conflict record keeps the other version for the resolver and for Notify's to-dos.
- **Quiet status bar and panel**, **Pause sync** / **Resume sync** (also `.git/orbit-sync.pause` and `sync.*` agent requests), files that Windows cannot create or over 50 MB listed instead of committed.
- Wires the team settings sync (its own entry).
