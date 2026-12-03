# Orbit Cards development record

How Orbit Cards (Tweet Card up to 0.0.5) came about and how it changed, newest first: what was asked, what was decided and why, what went wrong and what is still open. Release notes for users are in the [changelog](../CHANGELOG.md); the [test record](testing.md) lists what was checked for the current release.

## Process

- From suite 0.0.6 on, Tweet Card is a plugin of the Team edition of Orbit in Obsidian, Orbit in Obsidian Team. It is developed on the `orbit-collab` branch by the suite's [development conventions](../../orbit-collab-core/docs/development.md) and released with the suite (tag `orbit-collab-v<suite version>`); its own version rises by one patch in a suite release whose shipped files changed ([Orbit in Obsidian Team versions](../../../docs/releases.md#orbit-collab-versions)). Up to `tweet-card-v0.0.4` it was developed on the long-lived `tweet-card` branch and released on its own; that branch was deleted on 2026-10-29, and no new `tweet-card-v*` tags are made.
- A routine release raises only the last number, for example 0.0.4 → 0.0.5. Raising the middle number (0.x.0) is a periodic milestone that needs `yhyfhgs`'s explicit approval; 1.0.0 is never released on anyone's initiative.
- The Orbit Labs team vault (TeamHub) carries the build in `.obsidian/plugins/orbit-tweet-card/`; the suite installs and updates it with the other suite plugins, and Orbit Sync shares the build with every member.

## Versions

| Version | Date | Pull request | Tag | Summary |
| --- | --- | --- | --- | --- |
| 0.0.4 | 2026-10-22 | [#65](https://github.com/Orbit-Labs-AI/orbit-tools/pull/65) | `tweet-card-v0.0.4` | Skip archived notes; Simplified Chinese by default |
| 0.0.3 | 2026-10-14 | [#33](https://github.com/Orbit-Labs-AI/orbit-tools/pull/33) | `tweet-card-v0.0.3` | Simpler code, the same cards; letter avatars get their accent background |
| 0.0.2 | 2026-10-09 | [#7](https://github.com/Orbit-Labs-AI/orbit-tools/pull/7) | `tweet-card-v0.0.2` | Uncropped media, more post types, a settings page |
| 0.0.1 | 2026-10-09 | [#6](https://github.com/Orbit-Labs-AI/orbit-tools/pull/6) | `tweet-card-v0.0.1` | First version; first copied into `team-hub` (`collab` c38af17) under the provisional label 1.0.0 |

## Unreleased — 2026-11-22: requests that end, a start that does not wait, agent requests, Feature 16 (0.1.0-dev.12)

**Request (`yhyfhgs`).** Feature 16: every indicator ends, nothing a view shows waits for IO before its first paint, `onload` only registers, and every plugin answers the agents that the bridge routes to it.

**Decisions.**

- *Start.* `onload` registers only: the commands, the editor extension, the post-processor, the paste handler, the settings tab, the event listeners and `api.request`. The settings and `cache.json` are read behind `plugin.ready`; a card drawn before then waits for it, and so do the agent requests. Nothing at start reads the network.
- *Network.* X's syndication and oEmbed endpoints and GitHub's public API are fixed hosts (`FIXED_API_HOSTS` in `fetch.js`) and go through Obsidian's `requestUrl`, so proxies, PAC files and TUN devices apply to them as to Obsidian; through Node's `https`, a fake-IP DNS answer (`198.18.0.0/15`) made those cards fail behind Surge or Clash. A web card, whose host the member chose, still goes through Node's `https` on the desktop: every DNS answer is checked, the checked address is pinned for the connection, every redirect (five at most) is checked again, and a private or reserved address ends in the state `refused`, drawn as "not loaded" with the reason and Retry. The maintainer's default (round contracts, section 12) keeps refusing reserved ranges, so a web card behind a fake-IP proxy stays not loaded. On mobile Node's modules are missing, and a web card goes through `requestUrl` with only the written link checked; this stays a documented limit until `yhyfhgs` decides it.
- *Deadlines.* A card's request ends within `FETCH_JOB_DEADLINE_MS` (20 s), DNS included, so a request that never answers frees its place in the queue of four. One X post has 15 s, its oEmbed fallback included.
- *Less drawing.* `orbit-projects:changed` is read by its `reason`: `connection` draws the GitHub cards again, `cards` with `keys` only the named cards whose answer changed. `orbit-access:changed` updates the controls (handles, menu items) and never draws a card. The near-view observer is one per window and leaves with a closed pop-out window. Card heights are kept (`heights` in `cache.json`, at most 500), so a card takes its place before it loads.
- *Cache writes.* `cache.json` is written only when its text changed: 2 s after a change at an idle moment, 5 s at the latest, and at unload; never at start unless it holds more entries than the setting. It stays under about 2 MB.
- *Edit rules.* The refusal comes from Identity's `api.access.editRefusal(path)` when it is offered, else from `api.access.can("edit", path)` through the core leaf `orbit-core/collab/edit-refusal.js`, the one table that Board, Projects and Notify read too. A pending refusal (rules loading, or an account that Identity does not know where rules apply) asks the member to try again; in a vault without rules nothing is refused.
- *No kit module.* Orbit Cards bundles no module of the UI kit. Its stylesheet reads the kit's motion tokens with fallbacks and pulses its skeleton with the kit's `orbit-ui-pulse` keyframes, which exist only while a kit plugin runs; on its own the skeleton stays still.
- *Agent requests.* `cards.switch`, `cards.resize` and `cards.refresh`, routed by the bridge to `orbit-tweet-card` ([agent interface](../../orbit-collab-core/CONTRACT.md#agent-querywrite-interface)). They write through `vault.process` on the one named line, after the same edit-rule check as the menu.
- *Mounted cards.* `host.orbitCard` is `{ ref, where, width, onChange, shown }`; `shown` is the answer on screen, which a forced refresh keeps until the new answer arrives.

**Verification.** See the [test record](testing.md#unreleased-feature-16-010-dev12).

## Unreleased — 2026-11-11: resizable cards, Feature 12 (0.1.0-dev.6)

**Request (`yhyfhgs`).** Keep improving how link cards render: a card must be as easy to resize as an image.

**Decisions.**

- *The width lives in the link text.* `[text|480](url "card")`, as Obsidian sizes an external image (`![alt|480](url)`). The round's plan put it in the title (`"card|480"`), but 0.1.0-dev.5 takes a link as a card only when its title is exactly `card` (`isCard` in Live Preview, the anchor's `title` or `aria-label` in Reading view), so a dev.5 device would have shown such a link as a plain link: GitHub and web links always, X links unless named links are on. With the width in the text, dev.5 shows the card at its default width, and every rule about which links are cards stays as it was. The cost: other editors and GitHub show `|480` in the link text. Only a `|` followed by two to four digits at the very end counts; an escaped `\|` is text, and pasted short texts now escape `|`. A bare X link becomes `[X @handle|480](url "card")` in one edit. Show as link drops the width; a link switched to a card keeps one it already has.
- *Limits.* At most the note's text column (the host keeps `width: 100%`; the card's width is its `max-width`, through `--tweet-card-width` inline), at least 280 px for X posts (header, footer and a media grid; X's own embeds stop at 250 px) and 240 px for GitHub and web cards; a stored width below the minimum shows at the minimum. Link-card titles clamp to three lines.
- *Live Preview.* The widget carries the width: `eq` compares it and `updateDOM` gives the existing element the new width, so a resize, its undo or another device's edit never rebuilds the card. The save is one transaction on the widget's line that changes only the link text (`userEvent: 'input'`, which CodeMirror's history does not join with typing). Card lines whose link is hidden get the line class `tweet-card-line`, which hides Obsidian's external-link icon: it is a widget of Obsidian's own that outranks the hidden range, and it pushed cards on named links 14 px off the column's edge (also in dev.5).
- *Reading view.* `vault.process` changes the one line of the card's section that holds a card link to its URL at the width the view showed, while the note is still the text the view rendered (`getSectionInfo().text`); otherwise it searches the whole note, where that line must be the only match. The first version refused every write once the texts differed; the e2e run showed that a view's text can trail the file after an undo, so it falls back to the unique match instead. Handles show only in Markdown notes, not in canvases.
- *Controls by delegation.* The menu button, the context menu, the handles (pointer down, double click) and Live Preview's click on a card's body are one set of capture listeners per window document (`controls.js`, registered for each window as it opens); cards carry plain elements only, and nothing runs until a card is pressed. A drag reads the range once, writes `--tweet-card-width` in animation frames, captures the pointer, ignores moves under 3 px (so a double click saves nothing first) and is cancelled by Escape; a centred card counts the movement twice so its edge stays under the pointer.
- *Edit rules (audit follow-up).* Before any write the card asks Orbit Identity, `api.access.can("edit", path)`, as Identity's editor lock and Orbit Projects' `editRefusal` read it: refused when the answer is not ok, the rules are enforced and the reason is not `unknown`. Refused: no handles are drawn (and a handle drawn before starts no drag), the menu's writing items are off under a first line that names the owners, the switch, the resize, the toggle command and the paste write nothing, and an attempt shows 「你没有这个页面的编辑权限，不能改动卡片。负责人：@login。」. `orbit-access:changed` renders the cards again, so handles follow the rules. Without Identity, or while the rules are not enforced, nothing changes.
- *Keyboard.* The card menu adds Wider and Narrower (80 px steps within the limits) and Default width; the command "Open the menu of the card on this line" (`line-card-menu`) opens it in Live Preview, where the editor keeps the focus, and a menu opened by the keyboard shows below the card's menu button.
- *Default width.* No new device setting: the team setting `width` already is the width of cards without their own (now labelled "Default card width"); a device setting beside it would have duplicated it.
- *Centred cards and floats.* Orbit Comments floats its passage button (`float: inline-end`) at the end of every Reading-view section, and the float reaches into the next paragraph, where the card host, its own formatting context through `container-type`, steps aside from it. Left-aligned cards keep their place; centred cards clear the float, which adds a gap above them in notes Orbit Comments tracks. Clearing it for every card would have added that gap above all cards.

**Verification.** See the [test record](testing.md#unreleased-resizable-cards-010-dev6).

## Unreleased — 2026-11-11: Orbit Cards, Feature 11 (0.1.0-dev.5)

**Request (`yhyfhgs`).** After a link is pasted, a short link is made automatically and the link renders as a card; every card can be switched on or off by hand. The plan review fixed the scope in the round's design contract; the audit of Tweet Card (map, defects 1, 2, 4 and 5, performance) supplied the fixes carried over.

**Decisions.**

- *Same plugin, new name.* The manifest name becomes Orbit Cards. The ID `orbit-tweet-card`, the folder, the settings keys and the `tweet-card*` CSS classes stay, so the team's sync policy, its settings file and the installed folder keep working; link cards use the same box with `link-card*` parts.
- *Into the build.* The code moved from the hand-written `main.js` into modules under `src/` first, with no change in behaviour and the 41 tests green; `orbit-collab-core/build.mjs` bundles `src/plugin.js` into `main.js` from now on. The tests load the source modules through the core's `test/load.cjs` (`test/load-plugin.mjs` appends one export of all modules to `src/plugin.js`, so the modules share one instance), and `npm test` no longer reads `main.js`.
- *Exactly two kinds of card links.* X post links as before, and links titled `card`. A link titled `nocard` never is a card; a link inside a sentence never is. Any other title follows the X rule in both views (Live Preview did not accept titled X links before; Reading view did, since it never saw the title). Reading view reads the title from `title` or, where Obsidian moved it there for its tooltips, `aria-label`.
- *Paste.* `editor-paste` with the team setting `pasteLinks` (default on). One URL, nothing selected, not in code, math, front matter or a link: `[short](url "card")` when the line holds nothing else before and after the cursor (a list or quote marker is allowed), `[short](url)` otherwise, inserted with `replaceSelection`, so one undo removes it. Fenced code, display math and front matter are found from the text above the cursor, because the syntax tree does not mark their empty lines; the cost is one scan per paste of a URL, never per keystroke. Short text from the URL alone: GitHub `owner/repo#n`, `owner/repo@sha7`, `owner/repo`; X `X @handle`; else `host › last segment`. No request at paste time and no background rewrite of the text.
- *Switching.* The card's menu (a button shown on hover, and the context menu) offers Show as link, Copy link and Open in browser. Show as link removes `"card"`, or writes `"nocard"` where the link would stay a card without a title (an X post). In Live Preview it is one editor transaction on the line the widget sits on; in Reading view `vault.process` changes the one line of the section (`ctx.getSectionInfo`, else the whole note) that holds a card link to that URL, and a notice says when there is not exactly one. A card needs no Show as card item; the command switches the cursor's line either way.
- *Providers.* `x` (unchanged), `github`, `web`; no note cards in this round. GitHub asks `app.plugins.plugins["orbit-projects"].api`: `lookup(url)` without a request, at mount time, so such a card renders at once; then `fetchCard(url)` through the store. While Projects is enabled but not loaded or not connected the card shows the short text and asks to connect, and nothing is cached, not even a failure; `orbit-projects:changed` re-mounts GitHub cards. Without Projects the public API answers without a token, with `If-None-Match` from the stored ETag, and a 403 or 429 with `x-ratelimit-remaining: 0` or `retry-after` pauses the provider until the reset. Web pages: https only through `fetchable`, at most 512 KB decoded with the header's or the `<meta>` charset, parsed up to `</head>` with `DOMParser`, Open Graph or `<title>`, no images, kept 7 days.
- *Request policy.* `fetchable` applies to the web provider only: X and GitHub request fixed API hosts, and X links written with `http:` must keep working. It refuses other schemes, credentials, non-default ports, local names (`localhost`, `.local`, `.lan`, `.internal`, `.home.arpa`, single labels), private, loopback, link-local, carrier-grade and multicast IPv4 (the URL parser normalises every IPv4 spelling) and every IPv6 literal outside 2000::/3. Redirects are not followed by hand; the README says so.
- *CardStore.* Keyed `<provider>:<key>` in `cache.json` (`{ v: 3, entries }`), bounded by `cacheSize`. Failures back off from one minute, doubling to an hour; a stale entry is not refreshed while a failure lasts and only through the lazy loader (Live Preview after its 500 ms settle, Reading view near view); `gone` deletes the entry; a partial answer (oEmbed) never replaces a full entry; failures past their retry time are dropped, at most 500 are kept. The old `data.json` cache (`{ id: { post, fetched, used } }`, schema 2) is converted to `x:<id>` entries on the first start without `cache.json`, written there, and only then dropped from `data.json`. Settings saves write `{ settings }` only, which fixes defect 4. The previous build ignores `cache.json` and starts with an empty cache if a device goes back.
- *Offline switch on the device.* Kept with `app.saveLocalStorage` instead of `data.json`, so no team policy can share it and TeamHub's `sync.json` needs no change for it; the toggle is hidden where the app lacks local storage.
- *Live Preview.* The `ViewPlugin` stays. A parse step rebuilds the decorations only while a card line lay beyond the parsed length of the tree. Widgets compare the card's ID and an epoch per provider, so a refresh of one provider re-creates only its widgets.
- *Refreshing.* `refreshViews('detect')` re-renders notes only for the four settings that decide which links are cards (`livePreview`, `readingView`, `namedLinks`, `skipArchive`); every other change re-mounts the Reading-view hosts the plugin tracks (swept once a minute when disconnected for 10 minutes) and raises the epochs. A `window-close` handler releases a closed window's observer and hosts (defect 5).

**Verification.** `npm test`: 41 passed after the move and again at the end (the store tests now use `CardStore`; the background-refresh test checks that `peek` reports a stale entry instead of fetching it). Throwaway checks outside Obsidian exercised the card rule, the switch, short texts, the registry, the store's failure policy and migration, the GitHub rate-limit pause, Orbit Projects answers, the paste rules and a full onload, mount, switch, paste and unload with a fake app and DOM. A copy of the build's bundling logic produced a bundle that evaluates to the plugin class. Not run: the build, the e2e scenario `21-cards.mjs`, Obsidian itself, and real requests to X, GitHub or a web page.

## Unreleased — 2026-11-09: less work while typing and scrolling (0.1.0-dev.4)

**Scope.** Part of the performance work of Orbit Collab 0.1.0-dev.4 (commit 464401c): less work in the editor and while scrolling, and reports to the suite's diagnostics.

**Decisions.**

- *Candidates first.* Live Preview skips lines without `/status` before the link pattern runs and reads the syntax tree only for candidate lines; a cursor move keeps the decorations unless it enters or leaves a card line (`editingKey`).
- *Measured heights.* Card widgets report their last measured height, so CodeMirror places cards out of view without measuring them.
- *Fetch near the view.* In Reading view an uncached post is fetched only when its card comes within 600 px of view (`whenNear`); cached cards are never fetched again on a new render.
- *Idle cache writes.* The cache is written in an idle callback (`whenIdle`), at most 5 s late, and at once on unload.
- *Diagnostics.* When `app.orbitDiagnostics` exists, `report` pushes `tweet-card.fetch-error` (warning: the error name and only a fixed message such as `timeout` or `syndication HTTP <code>`) and `tweet-card.fetch` (perf, fetches of 3 s or more; `PostStore.timed`).

**Verification.** Live Preview settled in 13–14 ms instead of 22–28 ms with 30 cached links (isolated Obsidian 1.15).

## Unreleased — joining Orbit in Obsidian Team

**Request (`yhyfhgs`, 2026-10-29).** Add Tweet Card to the Team edition, as Diagrams joined it in suite 0.0.5.

**Decisions.**

- *The same integration as Diagrams.* While Orbit Identity runs, `api.preferences().language` decides the words on cards and in the settings (live on `orbit-identity:preferences`, `orbit-language:changed`, `orbit-identity:loaded` and `orbit-identity:changed`), and the plugin's own language setting is disabled with a note. While Orbit Sync runs, `api.teamSettings("orbit-tweet-card")` and `orbit-sync:team-settings` decide which settings are the team's; the settings page says who manages them, marks them **Team** and, on a member's device, disables them. `main.js` stays its own source and shares no core module.
- *Settings and cache in one file.* `data.json` holds `{ settings, cache }`. A policy therefore names the settings as `settings` or `settings.<key>`; `local: ["cache"]` keeps each device's posts on that device (the e2e fixture uses `{ policy: "shared", local: ["cache"] }`). A `keys` policy is honoured as well.
- *Live team values.* `onExternalSettingsChange()` reads `data.json` again and applies changed settings at once (styles, open notes and the settings page), keeping the in-memory cache; without a change it does nothing. Orbit Sync therefore no longer needs to reload the plugin when the device is idle.

**Verification.** `npm test`: 41 passed. The team-settings mapping and the language choice were exercised with stubs outside Obsidian. Not loaded in Obsidian for this change.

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
