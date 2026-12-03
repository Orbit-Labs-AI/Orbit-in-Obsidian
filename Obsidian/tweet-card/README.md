# Orbit Cards

English | [简体中文](README.zh-CN.md) · [Product guide](../../docs/human/en-US/orbit-collab/navigation-and-content.md) · [Agent specifications](../../docs/agent/orbit-collab/README.md)

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](../../LICENSE)
[![Obsidian](https://img.shields.io/badge/Obsidian-%3E%3D1.5.0-7C3AED?logo=obsidian&logoColor=white)](#requirements)

**Paste a link on its own line and Obsidian shows it as a card.**

Orbit Cards (formerly Tweet Card; the plugin ID stays `orbit-tweet-card`) is an Obsidian plugin. It shows links as cards in both Live Preview and Reading view: X (Twitter) posts with the author, the text, photos, videos, quoted posts, link previews, polls, X Articles and Community Notes, and, for links you mark, GitHub issues, pull requests, repositories and commits, and other web pages. Pasting a URL inserts a short link. It has no external dependencies; its sources are the modules in `src/`, which `Obsidian/orbit-collab-core/build.mjs` bundles into `main.js`; `styles.css` holds the plugin's own rules. It carries no module of the suite's UI kit: it reads the kit's motion values where they exist and falls back to its own. It is part of the Team edition of Orbit in Obsidian, [Orbit in Obsidian Team](../orbit-collab-core/README.md); it also works on its own.

- [What it does](#what-it-does)
- [Requirements](#requirements)
- [Installation](#installation)
- [Usage](#usage)
- [Settings and commands](#settings-and-commands)
- [Data and privacy](#data-and-privacy)
- [Development and tests](#development-and-tests)
- [Limitations](#limitations)
- [Uninstalling](#uninstalling)

## What it does

- **Two kinds of card links, nothing else.** An X post link alone on its line becomes a card, as it always did: bare, or as `[text](post link)` when the team turns on named links. Any link with the title `card`, `[text](url "card")`, alone on its line becomes a card too. A link titled `nocard` never does, and a link inside a sentence, in code, math or a comment always stays a link. So no existing note changes its look, and no reader's device contacts a site because of a link someone wrote in passing.
- **Short links on paste.** Paste one URL with nothing selected: on an empty line (or after only a list marker or quote marker) you get `[short text](url "card")`, which shows as a card; inside a line you get `[short text](url)`. The short text comes from the URL alone, without a request: `owner/repo#123`, `owner/repo@abc1234`, `owner/repo`, `X @handle`, otherwise the site and the last part of the path. One undo removes the whole link. In code, math, front matter or an existing link, Obsidian pastes as usual.
- **Switch any card.** Each card has a small menu button (on hover) and a context menu: **Show as link**, **Wider**, **Narrower**, **Default width**, **Copy link**, **Open in browser**. **Show as link** writes the line back as a plain link (it removes `"card"` and the card's width, or adds `"nocard"` to an X post link that would otherwise stay a card). The command **Show the link on this line as a card / link** switches the cursor's line either way. These, resizing and pasting are the only edits the plugin makes to notes, and only when you act.
- **Resize a card like an image.** With the pointer over a card, a slim handle shows inside its right edge (on both edges of a centred card). Drag it: the card's width follows the pointer and its content reflows; releasing saves the width. A double click on the handle returns the card to the default width, and the card's menu offers **Wider**, **Narrower** and **Default width** for the keyboard (in Live Preview the command **Open the menu of the card on this line** opens it). A card is never wider than the note's text column, and never narrower than 280 px (X posts) or 240 px (GitHub and web cards). The width lives in the note, as in Obsidian's image syntax `![alt|480](url)`: `[acme/widgets#3|480](url "card")`, so every member and device sees the same size. A bare X link becomes `[X @handle|480](url "card")` on its first resize. In Live Preview the save is one undo step and the card is not redrawn; in Reading view it is written through the vault, only to the line that still holds that link at the width the view shows. While the team enforces Orbit Identity's folder owners' rules, a member who may not edit a note gets no handles there, the menu's **Show as link** and width items are off, and the menu and any attempt name who is in charge; nothing is written.
- **GitHub cards.** Issues and pull requests show the title, the number, the state (open, closed, merged, draft), the author and the date; repositories their description, language and stars; commits their first message line, author and date.
- **Web page cards.** The site name, the page title and its description, from the page's Open Graph tags or its `<title>`. No images.
- **Live while you type.** In Live Preview a card appears once the link has settled. With the cursor on the line you see the link and can edit it; elsewhere only the card shows. Clicking an empty part of the card moves the cursor to its line.
- **X posts in full.** Author and verified badge; text with links, mentions, hashtags and cashtags; photos, videos and GIFs (videos play inside the card), shown whole and never cropped; quoted posts; link previews; polls; X Articles; Community Notes; "Replying to"; **Show more** for long posts; an *Edited* mark and a link to the newest version.
- **Light on the editor.** Live Preview reads only lines that can hold a card link, and moving the cursor redraws nothing unless it enters or leaves a card's line. In Live Preview a card that is not cached is requested as soon as the note opens; only the line you are editing waits half a second. In Reading view a card loads when it comes within 600 px of the view. Cards remember their height on the device, also across restarts, so a long note's scrollbar does not jump while they load. A change of what cards show re-mounts the cards only, not whole notes; switching windows, a refresh of Orbit Projects' lists or a change of the team's editing rules redraws no card (a rules change updates only the resize handles). Loading placeholders pulse gently while the other Orbit plugins run and stay still without them. The cache is saved when the app is idle.
- **Clear failure states.** A deleted or private post or page shows a notice; one that fails to load offers **Retry**, and failures are retried after one minute, then two and four, and then every five minutes. A card's request ends within 20 seconds, so a stalled DNS lookup or a server that never answers shows the failure with **Retry** and never holds back the cards behind it. A web page whose address is in a private or reserved network says that it was not loaded, and why.
- **Fits your vault.** Colours follow the active Obsidian theme unless you choose always light or always dark. Cards and settings default to Simplified Chinese.

Recognised X links: `x.com`, `twitter.com` and their `www.` and `mobile.` hosts, plus `fxtwitter.com`, `vxtwitter.com`, `fixupx.com` and `fixvx.com`. Recognised GitHub links: `github.com/<owner>/<repo>`, `/issues/<n>`, `/pull/<n>` and `/commit/<sha>`; other GitHub pages are shown as web pages.

## Requirements

- Obsidian 1.5.0 or newer. The plugin is not desktop-only, but it has only been tested on desktop.
- Network access to X, GitHub or the page while a card loads for the first time.
- For private GitHub repositories: Orbit Projects, connected to GitHub.

## Installation

In a team vault that runs the Team edition of Orbit in Obsidian, such as TeamHub, the suite installs Orbit Cards: it is installed and updated with the other suite plugins ([build, install and distribution](../orbit-collab-core/README.md#build-install-and-distribution)), and Orbit Sync shares its build with every member. In other vaults, install it on its own.

Build `main.js` (`node Obsidian/orbit-collab-core/build.mjs` in a checkout), then copy `main.js`, `manifest.json` and `styles.css` into `<vault>/.obsidian/plugins/orbit-tweet-card/`, or let the script do it:

```sh
git clone https://github.com/Orbit-Labs-AI/orbit-tools.git
cd orbit-tools
node Obsidian/orbit-collab-core/build.mjs
./Obsidian/tweet-card/install.sh /path/to/vault
```

Then, in Obsidian, open **Settings → Community plugins**, reload the list of installed plugins (or restart Obsidian) and turn on **Orbit Cards**. Updating works the same way; the script never touches the vault's `data.json` or `cache.json`.

## Usage

Paste a link on a line of its own:

```markdown
- Release notes
	- https://x.com/sample/status/2106822318479839280
	- [acme/widgets#3](https://github.com/acme/widgets/issues/3 "card")
```

The card replaces the link. Put the cursor on that line to see or change the link, or use the card's menu to show it as a link again.

## Settings and commands

**Settings → Orbit Cards** starts with a sample card that shows the effect of every change at once. Changes apply to open notes straight away.

| Setting | What it does | Default |
| --- | --- | --- |
| **Display** | | |
| Cards in Live Preview | Show cards while editing | On |
| Cards in Reading view | Show cards in Reading view, embeds, callouts and hover previews | On |
| Cards for named links | Also turn `[text](post link)` into a card when it is alone on a line (X posts) | Off |
| Skip archived notes | No cards, no short links on paste and no network requests in a folder named `Archive` (any depth, any case) or in Obsidian's **Files and links → Excluded files** | On |
| Short links on paste | Pasting one URL inserts `[short text](url)`, with the title `"card"` on an empty line | On |
| Default card width | The width of cards without a width of their own, 320–800 px; drag a card's edge to give it one. Narrow panes shrink cards further | 550 |
| Media height limit | Tallest photo or video box, 160–900 px; taller media are scaled down whole, never cropped. Quoted posts use half | 440 |
| Alignment | Left, or centred in the note | Left |
| Colours | Follow the theme, always light, or always dark | Follow the theme |
| Density | Comfortable, or compact with less padding and smaller type | Comfortable |
| Language | Follow Obsidian, English or Simplified Chinese; while Orbit Identity runs, the suite's language | Simplified Chinese |
| Date | Date and time, or date only | Date and time |
| **Content** (X posts) | | |
| Photos and videos | Show media | On |
| Play videos in the card | When off, clicking a video opens it on X | On |
| Blur sensitive media | Blur media that X marks as sensitive until clicked | On |
| Quoted posts | Show the quoted post; when off, its link stays in the text | On |
| Link previews, polls and articles | Show link previews, polls and X Article cards; when off, their links stay in the text | On |
| Community Notes | Show "Readers added context" notes | On |
| Reply context | Show "Replying to @…" | On |
| Reply and like counts | Show the counts in the footer | On |
| **Data** | | |
| Refresh counts after | Hours before a cached X post is downloaded again when its card is shown, 1–168 | 12 |
| Cards kept on this device | How many cards `cache.json` keeps, 0–1000; 0 keeps nothing between sessions | 300 |
| No network requests on this device | Cards show only what is cached; nothing is fetched. Kept in this device's local storage, never shared | Off |
| Cached cards → **Clear** | Remove every cached card from this device | — |
| Reset settings → **Reset** | Restore every setting to its default | — |

Commands: **Refresh cards in this note** asks again for the cards of the active note, for example to update the counts, and keeps them on screen meanwhile. **Show the link on this line as a card / link** switches the link alone on the cursor's line. **Open the menu of the card on this line** opens the card's menu from the keyboard in Live Preview, where the editor keeps the focus.

The size, alignment, colour and density settings apply to every card at once, including cards in hover previews and canvases. To go beyond the slider limits, a CSS snippet can set the variables on the cards, for example `.tweet-card-host { --tweet-card-width: 600px; }` or `--tweet-card-media-height`; a snippet takes precedence over the settings, and a card's own width takes precedence over both.

**In the Team edition of Orbit in Obsidian.** Orbit Cards works on its own and adapts when the other Orbit plugins run: the language of cards and settings follows Orbit Identity's (and changes live; the setting here then says so and is disabled), and where Orbit Sync shares this plugin's settings with the team, as in TeamHub, they are team settings. The settings page says who manages them and marks each one with **Team**; on a member's device they cannot be changed there, and new team values apply at once, without reloading the plugin. The card cache and the switch for network requests always stay on each device. TeamHub also keeps **Refresh counts after** and **Cards kept on this device** per device. With Orbit Projects enabled, GitHub cards come from it (see below). While the team enforces its editing rules, a card in a note you may not edit cannot be switched or resized, and the message names who is in charge; while the rules are still loading, or while Orbit Identity does not know your GitHub account yet, it asks you to try again in a moment. Agents can switch, resize and refresh cards through the suite's agent bridge (`cards.switch`, `cards.resize`, `cards.refresh`; [agent interface](../orbit-collab-core/CONTRACT.md#agent-querywrite-interface)).

## Data and privacy

- **When requests happen.** Only when a card is about to be shown (near the view), only for the two kinds of card links, never at paste time, and never while **No network requests on this device** is on. Archived and excluded notes make none.
- **X.** Post data comes from `cdn.syndication.twimg.com`, the public endpoint that X's own embeds use, with X's oEmbed endpoint `publish.x.com` as a text-only fallback; images load from X's image hosts. No account or key is involved. A text-only fallback never replaces a fuller cached post. These requests, and those to GitHub's public API, go through Obsidian's own request function to these fixed hosts only, so a proxy or a fake-IP DNS setup (Surge, Clash and the like) applies to them as to Obsidian; one post has 15 seconds, its fallback included.
- **GitHub.** With Orbit Projects enabled, GitHub cards come from it: first from its device cache, then through one request with its connection, so only Orbit Projects holds a GitHub token. While Orbit Projects is enabled but not loaded or not connected, the card asks GitHub's public API; when that cannot show the item, the card shows the short text and **Connect GitHub to show details**, nothing is cached, and the card asks again after 10 minutes. Without Orbit Projects, the public `api.github.com` answers without a token, for public repositories only; at GitHub's rate limit (60 requests an hour per address) the cards wait until it resets.
- **Web pages.** The page itself is requested, with no cookies, and read up to 512 KB within 15 seconds; scripts never run and images are never loaded. A page is requested only over `https`, without a user name or password in the URL, on the default port, and never for a local or private address: `localhost`, `*.local`, `*.lan`, `*.internal`, `*.home.arpa`, single-label names, and private, loopback, link-local, carrier-grade (`100.64.0.0/10`, which Tailscale uses) and multicast addresses. On the desktop every address that the name resolves to is checked, the connection goes to the checked address, and each redirect (five at most) is checked again; an address in a private or reserved range, including `198.18.0.0/15`, which fake-IP DNS uses, leaves the card "not loaded" with the reason and **Retry**. Behind a fake-IP proxy, web cards therefore stay not loaded while X and GitHub cards work. On mobile only the link as written is checked.
- **On the device.** Settings are in `.obsidian/plugins/orbit-tweet-card/data.json`; cached cards (up to the configured number, and about 2 MB) and the heights of recently drawn cards are in `cache.json` next to it, so cards show offline. `cache.json` is written only when it changed, at an idle moment and when the plugin unloads. On the first start of this version, the post cache that `data.json` held is moved to `cache.json`. Where Orbit Sync shares the settings, it syncs their values (the `settings` part of `data.json`) with the team, apart from those kept per device; the cache never leaves the device. Orbit Cards writes no Orbit collaboration records.
- **Notes.** The plugin changes a note only when you paste a URL, switch a card or resize one, and then only that link.

## Development and tests

Orbit Cards is developed on the `orbit-collab` branch and released with Orbit in Obsidian Team under the tag `orbit-collab-v<suite version>`, following the suite's [development conventions](../orbit-collab-core/docs/development.md) and the [release workflow](../../docs/releases.md). The sources are in `src/`: `plugin.js` (lifecycle), `settings.js`, `strings.js`, `links.js` (which lines are cards, the switch), `policy.js` (`fetchable`), `fetch.js`, `store.js` (`CardStore`, `cache.json`), `registry.js`, `providers/x.js`, `providers/github.js`, `providers/web.js`, `render.js` (also a card's width), `live-preview.js`, `reading-view.js`, `paste.js`, `menu.js` (the card menu and the edits behind it) and `controls.js` (the menu button, the resize handles and their one set of listeners per window). `orbit-collab-core/build.mjs` bundles them into `main.js`; do not edit `main.js`. Node.js 22.19 or newer runs the tests, which load the source modules, use synthetic fixtures and never contact a network:

```sh
cd Obsidian/tweet-card
npm test
```

The tests cover X link recognition (including named links), a card's width in its link text and the edits that write it, text entities, replies, polls, link and video previews, X Articles, Community Notes, quoted and unavailable quoted posts, edits, video selection, the media layout, settings validation, the fallback chain, the card cache and request queue, and the release metadata. The e2e scenario `orbit-collab-core/e2e/scenarios/21-cards.mjs` checks a GitHub card through a stubbed Orbit Projects, switching it to a link, pasting, the request policy, and resizing with real mouse input: every card kind at its minimum, default and full width, a drag, its undo, a reload and a double click in Live Preview, and a drag in Reading view, without the internet. The scenario also sends the three agent requests through the bridge and checks that a web card whose name resolves to a fake-IP address (`198.18.0.0/15`) stays not loaded. The [test record](docs/testing.md) lists what was checked for each release, and the [development record](docs/development.md) explains how each version came about.

## Limitations

- Very tall or very wide images are shown whole, so a long screenshot can be narrow and a panorama short; click it to open the full image on X.
- X only returns the start of a long post; **Show more** opens the full post on X.
- The X syndication endpoint is undocumented. If X changes it, cards fall back to text from oEmbed or show the failure notice.
- A card that loads a page title does not rewrite the link's text in the note.
- Other editors and GitHub show a card's width as part of the link's text (`acme/widgets#3|480`). Orbit Cards before 0.1.0-dev.6 shows such a card at its default width.
- Mobile Obsidian is untested.

## Uninstalling

Turn the plugin off in **Settings → Community plugins** and delete `<vault>/.obsidian/plugins/orbit-tweet-card/`. That folder also holds the settings (`data.json`) and the cache (`cache.json`). Notes keep their links; a `"card"` or `"nocard"` title stays in the Markdown as an ordinary link title, and a card's width (`|480`) stays at the end of the link's text.

## License

[MIT](../../LICENSE)
