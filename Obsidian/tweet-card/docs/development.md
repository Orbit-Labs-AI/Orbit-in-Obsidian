# Tweet Card development record

How Tweet Card came about and how it changed, newest first: what was asked, what was decided and why, what went wrong and what is still open. Release notes for users are in the [changelog](../CHANGELOG.md); the [test record](testing.md) lists what was checked for the current release.

## Process

- Tweet Card is developed on the long-lived `tweet-card` branch, apart from the branches of other tools. `main` receives it only through release pull requests, merged with a merge commit; the merge commit is tagged `tweet-card-v<version>`.
- A routine release raises only the last number, for example 0.0.1 → 0.0.2, and may happen often. Raising the middle number (0.x.0) is a periodic milestone that needs `yhyfhgs`'s explicit approval; 1.0.0 is never released on anyone's initiative.
- The Orbit Labs team vault (`team-hub`) carries a copy of each released version in `.obsidian/plugins/orbit-tweet-card/`, byte for byte the tagged files, and team members receive it through their Git sync.

## Versions

| Version | Date | Pull request | Tag | Summary |
|---|---|---|---|---|
| 0.0.4 | 2026-10-22 | [#65](https://github.com/Orbit-Labs-AI/orbit-tools/pull/65) | `tweet-card-v0.0.4` | Skip archived notes; Simplified Chinese by default |
| 0.0.3 | 2026-10-14 | [#33](https://github.com/Orbit-Labs-AI/orbit-tools/pull/33) | `tweet-card-v0.0.3` | Simpler code, the same cards; letter avatars get their accent background |
| 0.0.2 | 2026-10-09 | [#7](https://github.com/Orbit-Labs-AI/orbit-tools/pull/7) | `tweet-card-v0.0.2` | Uncropped media, more post types, a settings page |
| 0.0.1 | 2026-10-09 | [#6](https://github.com/Orbit-Labs-AI/orbit-tools/pull/6) | `tweet-card-v0.0.1` | First version; first copied into `team-hub` (`collab` c38af17) under the provisional label 1.0.0 |

## 0.0.4 — 2026-10-22

**Request.** Keep cards, and their requests to X, out of notes that the team vault treats as history: its `Archive/` folders and Obsidian's excluded files. Use Simplified Chinese by default. The change was made in the Orbit-Tools checkout around 2026-10-19/20, run in the team vault from there, and saved to the `tweet-card` branch on 2026-10-22 (b931153).

**Decisions.**

- *A switch, on by default.* `skipArchive` joins the display switches. When it is on, a note is skipped if any folder in its path is named `Archive`, in any letter case, or if `metadataCache.isUserIgnored` reports it as excluded under **Files and links → Excluded files**. Live Preview checks the editor's file through `editorInfoField`; Reading view checks the post processor's `sourcePath`. A skipped note keeps its links as they are, and nothing is fetched for it.
- *Chinese as the default, not a forced language.* `DEFAULTS.language` is now `zh`. `sanitizeSettings` keeps any saved valid choice, so installs whose `data.json` already holds a language, including `auto`, keep it; new installs and **Reset settings** get Chinese.

**Verification.** `npm test`: 41 passed (the settings test now also checks the default language and that saved `en` and `auto` survive). The path check was exercised directly outside Obsidian; see the [test record](testing.md#skip-archived-notes-004).

**Open.** 0.0.4 was not loaded in an isolated Obsidian for this release (the team vault already runs the build from the checkout); Obsidian mobile is still untested.

## 0.0.3 — 2026-10-14

**Request (`yhyfhgs`).** Clean up redundant code, dead code and outdated implementations in each of the four Orbit Tools plugins while keeping all their current functionality; modernize their design for simplicity, readability and maintainability; then release them.

**Decisions.**

- *Same file, same behaviour.* Obsidian loads only `main.js`, so the cleanup stays inside it, and the names the tests load (`prunePost`, `PostStore` and the others) keep their names.
- *One helper per repeated idea.* `statusUrl` and `profileUrl` build every x.com post and profile link, `unwrap` opens X's visibility envelope for posts and quoted posts, `badge` draws the verified badge, and `splitAtMarks` splits post text and Community Notes into links, which had two copies of the same loop. `applyStyle` walks one table of body variables and classes, both to apply and to remove them.
- *Defaults defined once.* The four slider descriptions are built from `DEFAULTS`, so a "Default 550" can no longer drift from the real default.
- *Remove what nothing uses.* The `data-count` attribute left over from 0.0.1's grid CSS; `CardWidget.ignoreEvent`, which repeated CodeMirror's default; the settings helper's unused `apply` argument; a guard for a `video.play()` that returns no Promise; and the `try` around the compact number formatter, whose locale `setLanguage` has already checked.
- *Modern syntax where it reads better.* Optional chaining and `??` replace `a && a.b` chains. The last text segment is still found by index: `at(-1)` throws on iOS 15.0 to 15.3, which Obsidian mobile supports (1.13 raised its minimum to iOS 15), so the review below had it reverted.
- *CSS.* Six declarations that repeated a broader rule, or always lost to the link reset `.tweet-card-host .tweet-card a { color: inherit }`, were removed. The colours they named are the inherited ones, so nothing looks different.

**Found while cleaning.** The letter avatar, shown for posts without a profile picture (the settings preview and oEmbed fallback cards), never got its accent background: `.tweet-card__avatar-img.is-initial` (specificity 0,2,0) lost to `.tweet-card-host .tweet-card .tweet-card__avatar-img` (0,3,0), so the initial was drawn in the accent text colour, usually white, on the light placeholder. The selector now has the higher specificity. This is the release's one visible change.

**Review.** A separate, read-only analysis of the 0.0.2 code found most of the items above, including the avatar selector. An independent review of the finished change fuzzed post normalisation and the link splitter against 0.0.2 and compared the computed styles of both versions in headless Chrome over Obsidian 1.14.4's own stylesheet. It found the `at(-1)` problem and two wording issues, all fixed before release, and three harmless differences: a `settings` value of `false` or `0` in `data.json` now yields the defaults (0.0.2 turned every switch off or set every number to its minimum), a poll without `counts_are_final` caches `final: false` instead of omitting it, and refreshing open notes no longer fails when a view's `getViewData()` returns `null`.

**Verification.** `npm test`: 41 passed, including a test that normalises posts with `Array.prototype.at` removed. Every test fixture, in English and Chinese with three option sets, plus the loading and status cards, the sample post, the settings page and the body styles, was rendered through the 0.0.2 and 0.0.3 `main.js` with a minimal DOM stand-in: 85 renders, identical apart from the removed attribute. The avatar fix was checked in Chromium with the stylesheet and light-theme colours. See the [test record](testing.md).

**Open.** Obsidian mobile is still untested, and 0.0.3 was not loaded in Obsidian itself.

## 0.0.2 — 2026-10-09

**Request (`yhyfhgs`).** Keep the rendered size reasonable; show images completely, without strange truncation or cropping; display every kind of post properly; offer more settings. Move the source into this repository on its own branch, sync to `main` only at releases, renumber 1.0.0 as 0.0.1, and keep the development traceable.

**Problem.** 0.0.1 put every media box into one of two shapes, 16:9 or 1:1, with `object-fit: cover`. In a real note four charts were cut: a 3641×4096 chart to a square, a 1932×1302 chart to 16:9 and a 2716×2308 image to a square.

**Decisions.**

- *Media keep their aspect ratio.* For one to four items, every ordered split into rows is scored by how far each row's height is from 0.45 of the box width on a log scale, plus a penalty when the box must shrink below the height limit and a small one per extra row; the cheapest split wins. A row's items share one height and keep their ratios. A box taller than the media height limit (440 px by default, nominally 0.85 of a 518 px box) is scaled down as a whole and stays left-aligned. Rejected: fixed shapes (they crop), `object-fit: contain` in fixed grids (letterboxing), measuring in JavaScript (layout shifts).
- *Quoted media* use half the height limit so a card with a quote stays compact.
- *More post types from the same response.* X Articles (`article`), Community Notes (`birdwatch_pivot`), edit state (`isEdited`, `isStaleEdit`, `edit_control`) and unavailable quotes come from the syndication data; their shapes were taken from live responses on 2026-10-09. Community Note link ranges are accepted whether X counts them in UTF-16 units or in code points.
- *Settings without re-rendering where possible.* Width, media height, alignment, colours and density are CSS variables and classes on each card's host element, so changing them only restyles cards; changes to what a card contains re-render open notes. Saved settings are validated, clamped and stripped of unknown keys, and the cache format moved to schema 2.

**Issues found while testing, fixed before release.**

- Flex items whose grow factors add up to less than 1 leave part of their box empty. Portrait items therefore filled only part of their box, and a 208×370 screenshot was squeezed and cut. Grow factors are now scaled by 10 000.
- A settings-tab method named `update()` replaced Obsidian's own `SettingTab.update()`, which Obsidian calls while registering the tab, so the plugin failed to load. It is now `change()`.

**Independent review.** No automated reviewer responds in this repository, so an agent with no part in writing the code reviewed the 0.0.2 diff. It ran the tests, rendered every fixture through a DOM shim, fuzzed post normalisation and rendering with 2,436 variants that drop or null fields, simulated the media sizing for 1,554 combinations, and read the installed Obsidian 1.14.4 bundle. Its findings, all fixed in this release:

- Turning off previews or quoted posts also removed their link from the text, because the link was dropped when the post was cached. The link is now kept, tagged with its block, and dropped only when the block is shown.
- Size, colour and density changes did not reach Reading view sections that Obsidian keeps detached, Reset did not restyle at all, and CSS snippets needed `!important`. These settings now live on each window's `body`.
- `object-fit: cover` still trimmed up to about 2% of some images, because the 2px gaps and the 1px border are not part of the ratio, and much more of an image without dimensions; small preview thumbnails were cut. Images are now fitted with `contain`.
- A Community Note link could be drawn one character early when its range counted code points after an emoji. A reading is now accepted only between word boundaries.
- Hardening: quoted posts wrapped in `TweetWithVisibilityResults` are unwrapped.

Clean in the review: no nested links or buttons, every URL validated, text never inserted as HTML, all interface strings present in both languages, CSS specificity, settings persistence and the layout cost function.

**Open.** Obsidian mobile is untested.

## 0.0.1 — 2026-10-09

**Request (`yhyfhgs`).** An Obsidian plugin, based on the Tweet Card project, that turns X post links pasted into notes into tweet cards in real time; uniform, adaptive and good-looking sizes; lightweight; shared through `team-hub` so that teammates can install and use it after a Git sync.

**Decisions.**

- One CommonJS file with no build step and no dependencies, so the source is exactly what Obsidian runs and what the vault distributes.
- Cards only for links that stand alone on a line. Live Preview uses a CodeMirror view plugin that decorates the visible lines and hides the link text away from the cursor line; Reading view uses a Markdown post-processor.
- Data from X's syndication endpoint, the one X's own embeds use, with the token derived as X's embed script does; X's oEmbed as a text-only fallback; a per-device cache in `data.json`; at most four requests at a time.
- The plugin ID `orbit-tweet-card` cannot collide with a community plugin, so Obsidian never offers to "update" it from the community store.

**Correction.** The first copy in `team-hub` was labelled 1.0.0. Versions start at 0.0.1 and milestone numbers need the maintainer's approval, so it was renumbered 0.0.1 without code changes.
