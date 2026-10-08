# Changelog

English | [简体中文](CHANGELOG.zh-CN.md)

All notable changes to Tweet Card, newest first. A routine release raises only the last version number; see the [design and iteration guidelines](../../CONTRIBUTING.md#design-and-iteration-guidelines).

## 0.0.1 — 2026-10-09

The first version: links to X posts become cards in Obsidian.

### Added

- **Cards for post links that stand alone on a line**, in Live Preview and Reading view, including inside list items, tasks and quotes. Inline links, links with their own text, and links in code, math or comments stay ordinary links.
- **Editing in Live Preview.** The card appears as soon as a link is pasted; the link text shows while the cursor is on the line, and clicking an empty part of the card moves the cursor there.
- **Post content:** author and verified badge, text with links, mentions, hashtags and cashtags, photos, videos and GIFs that play inside the card, quoted posts, link previews, polls, "Replying to" and **Show more** for long posts.
- **Failure states:** a notice for deleted or private posts and **Retry** for posts that fail to load.
- **Data from X without an account:** the public syndication endpoint, with X's oEmbed as a text-only fallback; a per-device cache of up to 300 posts in `data.json`.
- **Command and settings:** *Refresh tweet cards in this note*; *Cards in Live Preview*; clearing the cache.
- English and Simplified Chinese interface, following Obsidian's language.

### Notes

- This version was first copied into the Orbit Labs team vault under the provisional label 1.0.0. It is renumbered 0.0.1 because versions start at 0.0.1 and milestone numbers need the maintainer's approval. The code is unchanged.
