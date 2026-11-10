# Orbit Cards test record

What was tested for the current release, 0.0.4, and how; the development builds of Orbit Cards are listed under [Unreleased](#unreleased-orbit-cards-010-dev5). Automated tests run with `npm test`. 0.0.4 adds the *Skip archived notes* switch and changes the default language; the path check was exercised outside Obsidian, as described below. The rendering comparison shows that 0.0.3 draws the same cards as 0.0.2, apart from the letter avatar's background; 0.0.2 was checked by hand in Obsidian. The [development record](development.md) explains the decisions behind the behaviour tested here.

## Unreleased: Orbit Cards (0.1.0-dev.5)

`npm test` now runs the tests in `test/` on the source modules in `src/` (through `orbit-collab-core/test/load.cjs`), not on `main.js`, which the suite's build generates; the build's `--check` covers the bundle. `store.test.mjs` tests `CardStore`: entries keyed `x:<id>`, the saved shape `{ v, entries }`, and a stale entry reported by `peek` instead of fetched by it. Result on 2026-11-11: 41 passed, 0 failed (Node.js 26.12 on macOS). The e2e scenario `orbit-collab-core/e2e/scenarios/21-cards.mjs` (TeamHub fixture, device `maint`, no internet) was written and not run in this round; see the [development record](development.md) for the throwaway checks and what is not verified.

## Automated

Up to 0.0.5, `npm test` ran `node --check main.js` and the tests in `test/` with Node.js's built-in runner. They loaded `main.js` the way Obsidian does, with Obsidian and CodeMirror replaced by stubs, used synthetic fixtures shaped like X's responses, and made no network requests.

| File | Covers |
|---|---|
| `links.test.mjs` | Post URL recognition, look-alike hosts and non-ASCII digits, which lines become cards, URL safety, the syndication token |
| `posts.test.mjs` | Text entities, replies, link and video previews, polls, quoted posts, video selection, long posts, X Articles, Community Notes in both index conventions and next to emoji and punctuation, unavailable and wrapped quotes, edits, links that return when their block is hidden, fetch outcomes, formatting, normalisation without `Array.prototype.at` (iOS 15.0 to 15.3) |
| `layout.test.mjs` | Every row arrangement is considered; single items keep their ratio; familiar arrangements for common mixes; the box's aspect ratio |
| `settings.test.mjs` | Defaults (including Simplified Chinese as the default language, with saved `en` and `auto` kept), unknown keys, clamping, valid choices, named links |
| `store.test.mjs` | Shared requests, at most four at once, failure expiry, reload, cache schema and size, background refresh |
| `release.test.mjs` | `manifest.json` and `package.json` agree, the version stays below 1.0.0, and both changelogs describe it |

Result for 0.0.4 on 2026-10-22: 41 passed, 0 failed, 0 skipped (Node.js 26.12 on macOS). Result for 0.0.3 on 2026-10-14: 41 passed, 0 failed (Node.js 26.8 on macOS). An independent review of 0.0.3 also fuzzed post normalisation and the link splitter against 0.0.2 and compared computed styles in headless Chrome; see the [development record](development.md#003--2026-10-14). For 0.0.2, an independent review also fuzzed post normalisation and rendering and simulated the media sizing; see the [development record](development.md#002--2026-10-09).

## Skip archived notes (0.0.4)

The plugin's `skips(path)` check was called directly on the plugin class loaded with the same stubs, outside the test suite. With the switch on: `Archive/a.md`, `x/archive/y/b.md` and `ARCHIVE/c.md` are skipped, as is a path that Obsidian's `metadataCache.isUserIgnored` reports as excluded; `Archived/d.md`, `notes/Archive.md`, an ordinary note and a missing or empty path are not. With the switch off nothing is skipped, and without a `metadataCache` only the `Archive` folder rule applies. The switch is on by default.

Not verified for 0.0.4: the switch, the default language and the settings page inside Obsidian, embeds and hover previews of archived notes, and Obsidian mobile.

## Rendering comparison, 0.0.2 against 0.0.3

0.0.3 changes how `main.js` is written, not what it draws. To show that, the cards were rendered through both versions with a minimal stand-in for Obsidian's DOM helpers, and the resulting markup was compared:

| Rendered | Result |
|---|---|
| Every test fixture, in English and Chinese, each with the default settings, every switch inverted, and date-only with inline playback off | Identical, apart from the `data-count` attribute 0.0.3 no longer writes |
| The loading card, both status cards, the settings preview's sample post | Identical |
| The settings page: each row's name, description and control values | Identical |
| The body classes and variables for three settings combinations, and their removal | Identical |

The one visible change, the letter avatar's accent background, was checked in Chromium by loading the sample card with each version's `styles.css` and light-theme colours: with 0.0.2 the initial is white on `rgb(246, 246, 246)`, with 0.0.3 white on the accent colour.

## Manual, in Obsidian (0.0.2)

These checks were made for 0.0.2 and not repeated for 0.0.3, which renders the same markup. Obsidian 1.14.4 on macOS (Electron 43, Chromium 150) with the Things theme. The Obsidian window was in a fullscreen Space that was not on screen, so it did not repaint: cards were rendered through Obsidian's own Markdown renderer and Live Preview editor, measured in the DOM, and photographed by loading the rendered cards with the theme's colour variables in headless Chrome.

| Check | Result |
|---|---|
| 20 real public posts: portrait and landscape charts, tall screenshots, square and tall videos, a GIF, four-photo grids, quoted posts, a poll, a link preview, two X Articles, Community Notes on a post and on a quoted post, an outdated edit, a deleted post, text only | All render. Every photo and video cell matches its image's aspect ratio within 1%; the remainder is the 2 px gap between grid cells |
| Light and dark themes, card columns from 300 to 620 px | Layouts hold; the footer stays on one line at 300 px |
| Settings page | 25 rows render; width, colours, density and counts update the preview and the cards in open notes at once; size, colour and density are set on `<body>` and reach a card without touching it; switching the language rebuilds the page in Chinese; Reset restores every default |
| Hidden blocks | With link previews off, the link to the preview, and the links of two X Article posts, show in the text; with previews on they are replaced by the preview and article cards |
| Live Preview | Cards appear when a link is typed or pasted; the link text hides off the cursor line; clicking the card body moves the cursor to the line, clicking media does not; no cards in Source mode or in code, math and comments; named links become cards only when enabled |
| Network | Real syndication responses, the oEmbed fallback, and 404 for a missing post |

Not verified: Obsidian mobile, pixel screenshots of the Live Preview editor itself, and 0.0.3 and 0.0.4 inside Obsidian.
