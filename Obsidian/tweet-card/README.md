# Tweet Card

English | [简体中文](README.zh-CN.md)

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](../../LICENSE)
[![Obsidian](https://img.shields.io/badge/Obsidian-%3E%3D1.5.0-7C3AED?logo=obsidian&logoColor=white)](#requirements)

**Paste an X post link on its own line and Obsidian shows the post as a card.**

Tweet Card is an Obsidian plugin. It turns links to X (Twitter) posts into cards that show the author, the text, photos, videos, quoted posts, link previews and polls, in both Live Preview and Reading view. It has no dependencies and no build step: `main.js` is the source.

- [What it does](#what-it-does)
- [Requirements](#requirements)
- [Installation](#installation)
- [Usage](#usage)
- [Commands and settings](#commands-and-settings)
- [Data and privacy](#data-and-privacy)
- [Development and tests](#development-and-tests)
- [Limitations](#limitations)
- [Uninstalling](#uninstalling)

## What it does

- **Cards for links that stand alone.** A bare post link on its own line becomes a card, also inside a list item, a task or a quote. Links inside a sentence, links with their own text such as `[text](url)`, and links in code blocks, inline code, math or comments stay ordinary links.
- **Live while you type.** In Live Preview the card appears as soon as the link is pasted. With the cursor on the line you see the link and can edit it; elsewhere only the card shows. Clicking an empty part of the card moves the cursor to its line.
- **The whole post.** Author, verified badge, text with links, mentions, hashtags and cashtags, photos, videos and GIFs (videos play inside the card), quoted posts, link previews, polls, "Replying to" and **Show more** for long posts.
- **Clear failure states.** A deleted or private post shows a notice; a post that fails to load offers **Retry**.
- **Fits your vault.** Colours follow the active Obsidian theme, light or dark, and the card's words follow Obsidian's language (English or Simplified Chinese).

Recognised links: `x.com`, `twitter.com` and their `www.` and `mobile.` hosts, plus `fxtwitter.com`, `vxtwitter.com`, `fixupx.com` and `fixvx.com`. Tracking parameters such as `?s=20` and suffixes such as `/photo/1` are ignored.

## Requirements

- Obsidian 1.5.0 or newer. The plugin is not desktop-only, but it has only been tested on desktop.
- Network access to X while a card loads for the first time.

## Installation

Copy `main.js`, `manifest.json` and `styles.css` into `<vault>/.obsidian/plugins/orbit-tweet-card/`, or let the script do it:

```sh
git clone https://github.com/Orbit-Labs-AI/orbit-tools.git
cd orbit-tools/Obsidian/tweet-card
./install.sh /path/to/vault
```

Then, in Obsidian, open **Settings → Community plugins**, reload the list of installed plugins (or restart Obsidian) and turn on **Tweet Card**. Updating works the same way; the script never touches the vault's `data.json`.

## Usage

Paste a post link on a line of its own:

```markdown
- Release notes
	- https://x.com/sample/status/2106822318479839280
```

The card replaces the link. Put the cursor on that line to see or change the link.

## Commands and settings

| Name | What it does | Default |
|---|---|---|
| Command: **Refresh tweet cards in this note** | Downloads the posts linked in the active note again, for example to update like counts | — |
| Setting: **Cards in Live Preview** | Shows cards while editing; Reading view always shows them | On |
| Setting: **Cached posts** → **Clear** | Empties this device's cache | — |

## Data and privacy

- Post data comes from `cdn.syndication.twimg.com`, the public endpoint that X's own embeds use. When it fails, the plugin falls back to X's oEmbed endpoint `publish.x.com`, which only gives text. No account, token or API key is involved.
- Showing a card requests the post and its images from X, the same as embedding a post in a web page. Nothing is sent anywhere else.
- Up to 300 posts are cached on the device in `.obsidian/plugins/orbit-tweet-card/data.json`, together with the settings, so their text shows offline. Notes only ever contain the link itself.
- When X's data cannot be read, the card says so and links to the post; the note is never changed.

## Development and tests

Tweet Card is developed on the `tweet-card` branch and reaches `main` only through release pull requests; see the [design and iteration guidelines](../../CONTRIBUTING.md#design-and-iteration-guidelines). Node.js 22.19 or newer runs the tests, which use synthetic fixtures and never contact X:

```sh
cd Obsidian/tweet-card
npm test
```

The tests cover link recognition, text entities, replies, polls, link previews, quoted posts, video selection, the fallback chain, the cache and request queue, and the release metadata. Rendering, Live Preview editing and real network access were checked by hand in Obsidian 1.14 on macOS, in light and dark themes and narrow panes; they are not automated.

## Limitations

- Media are cropped to fit two shapes: a single landscape item and every grid are 16:9, and a single square or portrait item is 1:1.
- X only returns the start of a long post; **Show more** opens the full post on X.
- The syndication endpoint is undocumented. If X changes it, cards fall back to text from oEmbed or show the failure notice.
- Mobile Obsidian is untested.

## Uninstalling

Turn the plugin off in **Settings → Community plugins** and delete `<vault>/.obsidian/plugins/orbit-tweet-card/`. That folder also holds the cache and settings (`data.json`); notes are not changed.

## License

[MIT](../../LICENSE)
