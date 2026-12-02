# Changelog

English | [简体中文](CHANGELOG.zh-CN.md)

All notable changes to Orbit Cards (Tweet Card up to 0.0.5), newest first. A routine release raises only the last version number; see the [design and iteration guidelines](../../CONTRIBUTING.md#design-and-iteration-guidelines).

## Unreleased

Toward Orbit Collab 0.1.0 (not released; the changes below are part of its development builds, the newest being 0.1.0-dev.12). Tweet Card becomes Orbit Cards: links to GitHub and web pages can be cards, a pasted URL becomes a short link, and every card can be switched to a link. Cards cost less while you type and scroll.

### Development build 0.1.0-dev.12

#### Fixed

- In Reading view, cards that are not cached yet load as they come near the view instead of keeping their placeholder forever, and outdated cached cards refresh.
- Behind a proxy or fake-IP DNS (such as Surge or Clash), X posts and GitHub cards load: they now go through Obsidian's own network requests, to fixed hosts only.
- A web card whose address resolves into a private or reserved network (`198.18.0.0/15`, which fake-IP DNS uses, included) says why it was not loaded and offers Retry, instead of a generic failure.
- When DNS stalls or a request never answers, a card shows its failure with Retry after 20 seconds at most, and the cards behind it no longer wait.
- Orbit Cards' diagnostics reach the team's diagnostics log again (any sink of version 1 or later), with fixed texts only.
- Closed pop-out windows are no longer kept in memory by Orbit Cards.
- While the team's editing rules are still loading, or while Orbit Identity does not know your GitHub account yet, changing a card asks you to try again in a moment (or to set your Git email to your GitHub noreply address) instead of saying you lack the right.
- In a vault without the team's editing rules, an account that Orbit Identity does not know yet can switch and resize cards.
- The message that you cannot change a card names each person in charge once.

#### Improved

- Switching windows, an Orbit Projects list refresh or a change of the team's editing rules no longer redraws cards; a rules change updates only the resize handles.
- Obsidian no longer waits for Orbit Cards to read its settings and cache at startup.
- In Live Preview, uncached cards are requested as soon as the note opens; only the line being edited waits half a second.
- Cards remember their heights, also across restarts, so the scrollbar of a long note no longer jumps.
- Reading view of a long note no longer reprocesses the whole note for every section without a link.
- Loading placeholders pulse gently instead of repainting every frame; when Orbit Cards runs without the other Orbit plugins they stay still.
- Refresh cards in this note asks again for those cards and keeps them on screen meanwhile.
- A GitHub card that needs a GitHub connection asks GitHub's public API again after 10 minutes, not at every redraw.
- The cards' command names follow a change of the interface language.
- The card cache file stays under about 2 MB and is written only when it changes.

#### For agents and developers

- Orbit Cards answers the agent requests `cards.switch` (show a line's link as a card or a link), `cards.resize` (set a card's width) and `cards.refresh` (ask again for a note's cards); the bridge routes `cards.*` to Orbit Cards ([agent interface](../orbit-collab-core/CONTRACT.md#agent-querywrite-interface)).
- `orbit-projects:changed` is read by its `reason`: `connection` draws the GitHub cards again, `cards` with `keys` only the named cards whose answer changed, other reasons nothing. `cache.json` gains `heights`; earlier builds ignore it.

### Earlier development builds

- **7.3x faster Live Preview scanning, merged PR badges, Projects refresh, and sanitization fixes (0.1.0-dev.9).** Added per-`doc` `WeakMap` line caches for CodeMirror 6 Live Preview scanning (7.3x benchmark speedup on 5,000-line notes), fixed merged GitHub PR badge state, refreshed GitHub cards automatically on `orbit-projects:changed`, sanitized X handles and bidirectional control characters, and kept card digests synchronized across consecutive handle resizes.

- **Resize cards like images (0.1.0-dev.6).** With the pointer over a card, drag the slim handle on its edge (both edges when cards are centred): the width follows the pointer and is saved in the link's text, `[text|480](url "card")`, as Obsidian sizes images, so every device shows the same width. A double click on the handle returns the card to the default width. Cards stay within the note's column and at least 280 px (X posts) or 240 px (GitHub and web cards) wide. In Live Preview a resize is one undo step and the card is not redrawn; in Reading view it is written to the one line that still holds the link at the width shown. Orbit Cards 0.1.0-dev.5 shows such a card at its default width.
- **Edit rules (0.1.0-dev.6).** While the team enforces Orbit Identity's folder owners' rules, a member who may not edit a note gets no resize handles there; the card menu's Show as link and width items are off and say who is in charge, and nothing is written.
- **Width from the keyboard (0.1.0-dev.6).** The card menu adds Wider, Narrower and Default width, and the command "Open the menu of the card on this line" opens it in Live Preview. Show as link also removes the card's width.
- **Default card width (0.1.0-dev.6).** The setting "Card width" is now "Default card width", the width of cards without a width of their own.
- **Long titles (0.1.0-dev.6).** Titles of GitHub and web cards wrap to three lines at most, so narrow cards stay short.
- **Aligned in Live Preview (0.1.0-dev.6).** A card on a named link no longer starts after Obsidian's external-link icon; it starts at the column's edge like the text.
- **One set of listeners (0.1.0-dev.6).** The menu button, the context menu and the resize handles are handled once per window instead of once per card.
- **Orbit Cards (0.1.0-dev.5).** The plugin is now called Orbit Cards; its ID, settings and X cards stay as they were.
- **Cards for links titled "card" (0.1.0-dev.5).** `[text](url "card")` alone on its line shows as a card: GitHub issues, pull requests, repositories and commits (title, number, state, author, date), and other `https` pages (site, title, description, no images). X post links stay cards as before; a link titled `nocard` and any link inside a sentence stay links.
- **Short links on paste (0.1.0-dev.5).** Pasting one URL with nothing selected inserts `[short text](url)`, such as `owner/repo#123`; on an empty line with the title `"card"`, so it shows as a card. No request at paste time; one undo removes the link. A team setting turns it off.
- **Switch a card to a link (0.1.0-dev.5).** A menu on each card (a button on hover, and the context menu) offers Show as link, Copy link and Open in browser; a command switches the link on the cursor's line either way.
- **GitHub through Orbit Projects (0.1.0-dev.5).** With Orbit Projects enabled, GitHub cards come from its cache and connection; until it is connected they ask to connect. Without it, public repositories load from GitHub's public API, which pauses at its rate limit.
- **Safe requests (0.1.0-dev.5).** Pages are requested only over https on the default port, never for local or private addresses (including Tailscale's 100.64.0.0/10), and only when a card is about to be shown. A new device-only switch stops all requests.
- **Own cache file (0.1.0-dev.5).** Cached cards are kept in `cache.json` instead of `data.json`, so a cache write can no longer undo a team-settings update from Orbit Sync. The old post cache moves there on the first start.
- **Fewer repeated fetches (0.1.0-dev.5).** A text-only fallback no longer replaces a fuller cached post; a card that fails waits one minute, then longer up to an hour, before it tries again; a deleted post leaves the cache; stale cards refresh only when they come near view.
- **Less redrawing (0.1.0-dev.5).** Live Preview no longer rebuilds its cards on every parser step, and a change of what cards show re-mounts only the cards instead of re-rendering whole notes, so diagrams are not drawn again. Closed pop-out windows release their observers.

- **Less work in Live Preview (0.1.0-dev.4).** Lines without `/status` are skipped before the link pattern runs, and the syntax tree is read only for candidate lines. Moving the cursor keeps the cards unless it enters or leaves a card line. Cards give their last measured height, so cards out of view are placed without measuring. With 30 cached links, Live Preview settled in 13–14 ms instead of 22–28 ms.
- **Fetched when near the view (0.1.0-dev.4).** In Reading view a post that is not cached is fetched only when its card comes within 600 px of the visible part. Cached cards are never fetched again on a new render.
- **The cache is written when idle (0.1.0-dev.4)**, at most 5 s late, and at once when the plugin unloads.
- **Diagnostics (0.1.0-dev.4).** While Orbit Collab provides the suite's diagnostics, failed fetches and fetches that take 3 s or more are reported.

## 0.0.5 — 2026-10-29

Tweet Card joins the Orbit collaboration suite.

- **Part of Orbit Collab.** Tweet Card is part of the Orbit collaboration suite, Orbit Collab, from suite 0.0.6 on, and is installed and updated with it; it still works on its own.
- **Suite language.** While Orbit Identity runs, cards and settings use the suite's language and change live; the language setting here then says so and is disabled.
- **Team settings.** Where Orbit Sync shares this plugin's settings with the team, the settings page says who manages them and marks each team setting with **Team**. On a member's device those settings cannot be changed there, and new team values apply at once without reloading the plugin. The post cache always stays on each device.

## 0.0.4 — 2026-10-22

Cards stay out of archived notes, and new installs use Simplified Chinese.

### Added

- **Skip archived notes**, a new switch that is on by default. Notes in a folder named `Archive` (at any depth, in any letter case) or in Obsidian's **Files and links → Excluded files** get no cards and send no network requests, in Live Preview and Reading view; their post links stay ordinary links.

### Changed

- **Simplified Chinese by default.** New installs and **Reset settings** show the cards and the settings page in Simplified Chinese. English and Follow Obsidian remain available. Existing explicit language choices and cached posts are preserved.

## 0.0.3 — 2026-10-14

A cleanup release: the same cards from simpler code, and letter avatars get the accent background they were designed with.

### Changed

- Cleaned up the plugin's code. Optional values are read with optional chaining; x.com links, verified badges and X's visibility envelope each come from one helper; post text and Community Notes are split into links by the same function; and the descriptions of the four sliders take their "Default" values from the settings' defaults. Leftovers are gone: an unused `data-count` attribute, an event override that repeated CodeMirror's default, an unused parameter, a fallback that could never run, and six CSS declarations that repeated or always lost to other rules. Cards, settings and the post cache work as before.

### Fixed

- **Letter avatars get their accent background.** When a post has no profile picture (the settings preview, or a card loaded through the oEmbed fallback), its initial now sits on the theme's accent colour, as the stylesheet has intended since 0.0.1. A more specific rule had kept the plain placeholder background, which in light themes could leave the letter hard to see.

## 0.0.2 — 2026-10-09

Images are never cropped, more kinds of posts display properly, and a settings page lets you shape the cards.

### Changed

- **Photos, videos and GIFs are shown whole.** Each keeps its own proportions. Two to four items share rows of equal height, arranged to suit their shapes, and anything taller than the media height limit (440 px by default) is scaled down as a whole instead of being cropped. In 0.0.1 a single item was cut to 16:9 or 1:1 and grids to 16:9.
- Link previews and article covers keep their proportions.
- The cache format changed, so posts cached by 0.0.1 are downloaded again once.

### Added

- **X Articles** show their cover, title and opening lines, linked to the article.
- **Community Notes** appear under the post and under quoted posts, with their links.
- **Edited posts** are marked next to the date; an outdated version links to the newest one.
- **Unavailable quoted posts** show a notice instead of disappearing.
- Video link previews show a play badge, and poll choices show their images when they have them.
- **A settings page with a live preview card:**
  - *Display:* cards in Live Preview, cards in Reading view, cards for named links `[text](post link)`, card width, media height limit, alignment, colours (follow the theme, always light or always dark), density, language and date format.
  - *Content:* photos and videos, playing videos in the card, blurring sensitive media, quoted posts, link previews with polls and articles, Community Notes, reply context, and reply and like counts. When a preview, article or quoted post is turned off, its link stays in the text.
  - *Data:* how often counts refresh, how many posts the device keeps, clearing the cache, and resetting every setting.
  - Size, alignment, colour and density apply to every card at once, including hover previews and canvases; a CSS snippet that sets `--tweet-card-width` or `--tweet-card-media-height` on `.tweet-card-host` takes precedence.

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
