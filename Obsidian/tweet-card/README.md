# Tweet Card

English | [简体中文](README.zh-CN.md)

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](../../LICENSE)
[![Obsidian](https://img.shields.io/badge/Obsidian-%3E%3D1.5.0-7C3AED?logo=obsidian&logoColor=white)](#requirements)

**Paste an X post link on its own line and Obsidian shows the post as a card.**

Tweet Card is an Obsidian plugin. It turns links to X (Twitter) posts into cards that show the author, the text, photos, videos, quoted posts, link previews, polls, X Articles and Community Notes, in both Live Preview and Reading view. Images are never cropped. It has no dependencies and no build step: `main.js` is the source. From suite 0.0.6 on it is part of the Orbit collaboration suite, [Orbit Collab](../orbit-collab-core/README.md); it also works on its own.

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

- **Cards for links that stand alone.** A bare post link on its own line becomes a card, also inside a list item, a task or a quote. Links inside a sentence and links in code blocks, inline code, math or comments stay ordinary links. Links with their own text, such as `[text](url)`, become cards only if you turn that on.
- **Live while you type.** In Live Preview the card appears as soon as the link is pasted. With the cursor on the line you see the link and can edit it; elsewhere only the card shows. Clicking an empty part of the card moves the cursor to its line.
- **Images shown whole.** Photos, videos and GIFs keep their own proportions and are never cropped. Two to four items share rows of equal height, arranged to suit their shapes. Anything taller than the media height limit is scaled down as a whole, so a tall screenshot becomes narrower rather than cut. Link previews and article covers keep their proportions too.
- **Every kind of post.** Author and verified badge; text with links, mentions, hashtags and cashtags; photos, videos and GIFs (videos play inside the card); quoted posts; link previews, including video previews; polls, with choice images when a poll has them; X Articles with their cover, title and opening lines; Community Notes, also on quoted posts; "Replying to"; **Show more** for long posts; an *Edited* mark, and a link to the newest version when a post was edited later.
- **Light on the editor.** Live Preview reads only lines that hold a post link, and moving the cursor redraws nothing unless it enters or leaves a card's line. In Reading view a post that is not cached yet loads when its card comes within 600 px of view. The cache is saved when the app is idle.
- **Clear failure states.** A deleted or private post, or an unavailable quoted post, shows a notice; a post that fails to load offers **Retry**.
- **Fits your vault.** Colours follow the active Obsidian theme unless you choose always light or always dark. The card and settings default to Simplified Chinese. English and Follow Obsidian remain available; existing explicit language choices are preserved.

Recognised links: `x.com`, `twitter.com` and their `www.` and `mobile.` hosts, plus `fxtwitter.com`, `vxtwitter.com`, `fixupx.com` and `fixvx.com`. Tracking parameters such as `?s=20` and suffixes such as `/photo/1` are ignored.

## Requirements

- Obsidian 1.5.0 or newer. The plugin is not desktop-only, but it has only been tested on desktop.
- Network access to X while a card loads for the first time.

## Installation

In a team vault that runs the Orbit collaboration suite, such as TeamHub, the suite installs Tweet Card: it is installed and updated with the other suite plugins ([build, install and distribution](../orbit-collab-core/README.md#build-install-and-distribution)), and Orbit Sync shares its build with every member. In other vaults, install it on its own.

Copy `main.js`, `manifest.json` and `styles.css` into `<vault>/.obsidian/plugins/orbit-tweet-card/`, or let the script do it:

```sh
git clone https://github.com/Orbit-Labs-AI/orbit-tools.git
cd orbit-tools/Obsidian/tweet-card
./install.sh /path/to/vault
```

Then, in Obsidian, open **Settings → Community plugins**, reload the list of installed plugins (or restart Obsidian) and turn on **Tweet Card**. Updating works the same way; the script never touches the vault's `data.json`. Restart Obsidian, or turn the plugin off and on, to load a new version.

## Usage

Paste a post link on a line of its own:

```markdown
- Release notes
	- https://x.com/sample/status/2106822318479839280
```

The card replaces the link. Put the cursor on that line to see or change the link.

## Settings and commands

**Settings → Tweet Card** starts with a sample card that shows the effect of every change at once. Changes apply to open notes straight away.

| Setting | What it does | Default |
|---|---|---|
| **Display** | | |
| Cards in Live Preview | Show cards while editing | On |
| Cards in Reading view | Show cards in Reading view, embeds, callouts and hover previews | On |
| Cards for named links | Also turn `[text](post link)` into a card when it is alone on a line | Off |
| Skip archived notes | No cards and no network requests in a folder named `Archive` (any depth, any case) or in Obsidian's **Files and links → Excluded files** | On |
| Card width | Largest card width, 320–800 px; narrow panes shrink cards further | 550 |
| Media height limit | Tallest photo or video box, 160–900 px; taller media are scaled down whole, never cropped. Quoted posts use half | 440 |
| Alignment | Left, or centred in the note | Left |
| Colours | Follow the theme, always light, or always dark | Follow the theme |
| Density | Comfortable, or compact with less padding and smaller type | Comfortable |
| Language | Follow Obsidian, English or Simplified Chinese; while Orbit Identity runs, the suite's language | Simplified Chinese |
| Date | Date and time, or date only | Date and time |
| **Content** | | |
| Photos and videos | Show media | On |
| Play videos in the card | When off, clicking a video opens it on X | On |
| Blur sensitive media | Blur media that X marks as sensitive until clicked | On |
| Quoted posts | Show the quoted post; when off, its link stays in the text | On |
| Link previews, polls and articles | Show link previews, polls and X Article cards; when off, their links stay in the text | On |
| Community Notes | Show "Readers added context" notes | On |
| Reply context | Show "Replying to @…" | On |
| Reply and like counts | Show the counts in the footer | On |
| **Data** | | |
| Refresh counts after | Hours before a cached post is downloaded again in the background, 1–168 | 12 |
| Posts kept on this device | How many posts `data.json` keeps, 0–1000; 0 keeps nothing between sessions | 300 |
| Cached posts → **Clear** | Remove every cached post from this device | — |
| Reset settings → **Reset** | Restore every setting to its default | — |

Command: **Refresh tweet cards in this note** downloads the posts linked in the active note again, for example to update the counts.

The size, alignment, colour and density settings apply to every card at once, including cards in hover previews and canvases. To go beyond the slider limits, a CSS snippet can set the variables on the cards, for example `.tweet-card-host { --tweet-card-width: 600px; }` or `--tweet-card-media-height`; a snippet takes precedence over the settings.

**In the Orbit collaboration suite.** Tweet Card works on its own and adapts when the other Orbit plugins run: the language of cards and settings follows Orbit Identity's (and changes live; the setting here then says so and is disabled), and where Orbit Sync shares this plugin's settings with the team, as in TeamHub, they are team settings. The settings page says who manages them and marks each one with **Team**; on a member's device they cannot be changed there, and new team values apply at once, without reloading the plugin. The post cache always stays on each device: **Clear** only empties this device's cache. TeamHub also keeps **Refresh counts after** and **Posts kept on this device** per device, so each member sets them on their own device.

## Data and privacy

- Post data comes from `cdn.syndication.twimg.com`, the public endpoint that X's own embeds use. When it fails, the plugin falls back to X's oEmbed endpoint `publish.x.com`, which only gives text. No account, token or API key is involved.
- Showing a card requests the post and its images from X, the same as embedding a post in a web page. Nothing is sent anywhere else.
- Settings and up to the configured number of posts (300 by default) are stored on the device in `.obsidian/plugins/orbit-tweet-card/data.json`, so the text of cached posts shows offline. Where Orbit Sync shares the settings, it syncs their values (the `settings` part of that file) with the team, apart from those kept per device (in TeamHub, the refresh interval and the number of posts kept); the cached posts never leave the device. Tweet Card writes no Orbit collaboration records. Notes only ever contain the link itself.
- When X's data cannot be read, the card says so and links to the post; the note is never changed.

## Development and tests

From suite 0.0.6 on, Tweet Card is developed on the `orbit-collab` branch and released with Orbit Collab under the tag `orbit-collab-v<suite version>`, following the suite's [development conventions](../orbit-collab-core/docs/development.md) and the [release workflow](../../docs/releases.md). The `tweet-card` branch, which carried it up to `tweet-card-v0.0.4`, was deleted on 2026-10-29; see the [design and iteration guidelines](../../CONTRIBUTING.md#design-and-iteration-guidelines). Node.js 22.19 or newer runs the tests, which use synthetic fixtures and never contact X:

```sh
cd Obsidian/tweet-card
npm test
```

The tests cover link recognition (including named links), text entities, replies, polls, link and video previews, X Articles, Community Notes, quoted and unavailable quoted posts, edits, video selection, the media layout, settings validation, the fallback chain, the cache and request queue, and the release metadata. Rendering, the settings page, Live Preview editing and real network access were checked by hand in Obsidian 1.14 on macOS, in light and dark themes and narrow panes, including that every photo and video cell matches its image's proportions; they are not automated. The [test record](docs/testing.md) lists what was checked for the current release, and the [development record](docs/development.md) explains how each version came about.

## Limitations

- Very tall or very wide images are shown whole, so a long screenshot can be narrow and a panorama short; click it to open the full image on X.
- X only returns the start of a long post; **Show more** opens the full post on X. X Articles show their opening lines.
- The syndication endpoint is undocumented. If X changes it, cards fall back to text from oEmbed or show the failure notice.
- Changing the language renames the command after Obsidian restarts.
- Mobile Obsidian is untested.

## Uninstalling

Turn the plugin off in **Settings → Community plugins** and delete `<vault>/.obsidian/plugins/orbit-tweet-card/`. That folder also holds the cache and settings (`data.json`); notes are not changed.

## License

[MIT](../../LICENSE)
