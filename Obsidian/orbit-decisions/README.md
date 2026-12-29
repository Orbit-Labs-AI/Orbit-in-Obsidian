---
added: 2026-10-20
updated: 2026-12-23
---

# Orbit Decisions

English | [简体中文](README.zh-CN.md)

> Archived — Superseded by [`Obsidian/orbit/`](../orbit/README.md) (0.1.0-dev.24).
> This retired multi-plugin package is kept for historical reference only. Active documentation: [Obsidian/orbit/README.md](../orbit/README.md), the documentation wiki `docs/wiki/`, and the [documentation index](../../docs/README.md).

Orbit Decisions lets a team vote in its pages. A question and its options stand as a card in the page where they are discussed, and everybody can see who chose what. Each device computes the result from the same shared records, so nobody has to count and no server is needed. The votes behind page reviews open here as well.

It is one of the 10 plugins of Orbit in Obsidian Team. It needs Orbit Identity, and Orbit Comments for the discussion of a vote.

## Where to look

- [Guide for members](../../docs/archive/legacy-dev23/human-orbit-collab/en-US/orbit-collab/decisions.md): vote, start and end a vote, review a page.
- [Contract on decisions](../../docs/archive/legacy-dev23/agent-orbit-collab/contract/decisions.md): records, which votes count, when a vote ends, ties, the block in a page.
- [Contract on page reviews](../../docs/archive/legacy-dev23/agent-orbit-collab/contract/reviews.md): states, steps, and to which page a review belongs.
- [Changelog](CHANGELOG.md).

The plugin is in `src/`. The files that count votes and name their states, `decisions-tally.js` and `vote-status.js`, are in `collab/` of [Orbit Core](../orbit-core/README.md), because the Board and Orbit Notify use them too. The steps of a page review are in `review.js` of [Orbit Collab Core](../orbit-collab-core/README.md).

## Build, test, install

From the repository root:

```sh
node Obsidian/orbit-collab-core/build.mjs
node Obsidian/orbit-collab-core/test/run-suites.mjs orbit-decisions
bash Obsidian/orbit-decisions/install.sh "/path/to/your vault"
```

The installer copies `main.js`, `manifest.json` and `styles.css`. Enable the plugin in Obsidian afterwards.
