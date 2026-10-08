# Tweet Card test record

What was tested for the current release, 0.0.2, and how. Automated tests run with `npm test`; the rest was checked by hand in Obsidian. The [development record](development.md) explains the decisions behind the behaviour tested here.

## Automated

`npm test` runs `node --check main.js` and the tests in `test/` with Node.js's built-in runner. They load `main.js` the way Obsidian does, with Obsidian and CodeMirror replaced by stubs, use synthetic fixtures shaped like X's responses, and make no network requests.

| File | Covers |
|---|---|
| `links.test.mjs` | Post URL recognition, look-alike hosts and non-ASCII digits, which lines become cards, URL safety, the syndication token |
| `posts.test.mjs` | Text entities, replies, link and video previews, polls, quoted posts, video selection, long posts, X Articles, Community Notes in both index conventions and next to emoji and punctuation, unavailable and wrapped quotes, edits, links that return when their block is hidden, fetch outcomes, formatting |
| `layout.test.mjs` | Every row arrangement is considered; single items keep their ratio; familiar arrangements for common mixes; the box's aspect ratio |
| `settings.test.mjs` | Defaults, unknown keys, clamping, valid choices, named links |
| `store.test.mjs` | Shared requests, at most four at once, failure expiry, reload, cache schema and size, background refresh |
| `release.test.mjs` | `manifest.json` and `package.json` agree, the version stays below 1.0.0, and both changelogs describe it |

Result for 0.0.2 on 2026-10-09: 40 passed, 0 failed (Node.js 26.8 on macOS). An independent review also fuzzed post normalisation and rendering and simulated the media sizing; see the [development record](development.md#002--2026-10-09).

## Manual, in Obsidian

Obsidian 1.14.4 on macOS (Electron 43, Chromium 150) with the Things theme. The Obsidian window was in a fullscreen Space that was not on screen, so it did not repaint: cards were rendered through Obsidian's own Markdown renderer and Live Preview editor, measured in the DOM, and photographed by loading the rendered cards with the theme's colour variables in headless Chrome.

| Check | Result |
|---|---|
| 20 real public posts: portrait and landscape charts, tall screenshots, square and tall videos, a GIF, four-photo grids, quoted posts, a poll, a link preview, two X Articles, Community Notes on a post and on a quoted post, an outdated edit, a deleted post, text only | All render. Every photo and video cell matches its image's aspect ratio within 1%; the remainder is the 2 px gap between grid cells |
| Light and dark themes, card columns from 300 to 620 px | Layouts hold; the footer stays on one line at 300 px |
| Settings page | 25 rows render; width, colours, density and counts update the preview and the cards in open notes at once; size, colour and density are set on `<body>` and reach a card without touching it; switching the language rebuilds the page in Chinese; Reset restores every default |
| Hidden blocks | With link previews off, the link to the preview, and the links of two X Article posts, show in the text; with previews on they are replaced by the preview and article cards |
| Live Preview | Cards appear when a link is typed or pasted; the link text hides off the cursor line; clicking the card body moves the cursor to the line, clicking media does not; no cards in Source mode or in code, math and comments; named links become cards only when enabled |
| Network | Real syndication responses, the oEmbed fallback, and 404 for a missing post |

Not verified: Obsidian mobile, and pixel screenshots of the Live Preview editor itself.
