---
added: 2026-12-23
---

# Cards and diagrams

English | [简体中文](cards-and-diagrams.zh-CN.md)

Orbit Cards draws links that stand alone on a line as cards, and asks the network for what a card shows. Diagrams colours the diagrams that Obsidian draws, and adds heatmaps and folder maps; it uses no network and never changes a note. Neither writes a shared record. Members have a [guide](../../../human/en-US/orbit-collab/cards-and-diagrams.md).

Source: `Obsidian/tweet-card/src/`, `Obsidian/diagrams/src/`, `Obsidian/orbit-core/ui/image-clipboard.js`

## Records

| Record | Place | Written by | Goes |
| --- | --- | --- | --- |
| Card cache | `<config>/plugins/orbit-tweet-card/cache.json` | Orbit Cards | At **Clear** in the settings, or with the plugin |
| **Offline mode** | Obsidian's local storage, `orbit-tweet-card-offline` | The member, for this device | When it is switched off |

```json
{
  "v": 3,
  "entries": { "github:issue:acme/widgets#3": { "data": {}, "public": true, "fetched": 1766400000000, "used": 1766400000000 } },
  "heights": { "x:2061747648764530968|480": 312 }
}
```

- The cache stays on the device: of a plugin's folder Orbit Sync shares only the 3 files of its build.
- It keeps the cards used last, at most `cacheSize` (300 unless set) and about 2,000,000 characters, and 500 heights. A file with another `v` counts as empty.
- A GitHub entry is kept only with `public`: GitHub answered without an account. What Orbit Projects answers is never written here.
- In the team's `sync.json`, a setting of Orbit Cards is named `settings.<name>`, one of Diagrams by its name alone. **Offline mode** cannot be shared.

## Which links are cards

1. The link stands alone on its line. Only an indent, quote marks, a list mark or a task box may come first.
2. The bare address of an X post is a card. With a text, `[text](address)`, it is one only while `namedLinks` is on.
3. Every other link needs the title `card`: `[text](address "card")`.
4. A link with the title `nocard` is never a card. Any other title makes no difference.
5. In code, math, comments and properties no link is a card. A note that begins with `---` and never closes it has no properties. With `skipArchive`, neither is one below a folder named `Archive` or in a file that Obsidian excludes.

| Card | Address | Asked again after |
| --- | --- | --- |
| X post | `/status/<number>` on `x.com`, `twitter.com`, `fxtwitter.com`, `vxtwitter.com`, `fixupx.com`, `fixvx.com` | `refreshHours`, 12 hours unless set |
| GitHub | `github.com/<owner>/<repo>`, alone or with `/issues/<number>`, `/pull/<number>` or `/commit/<hash>` | 1 hour; a repository 24 hours, a commit 365 days |
| Web page | Any other `https` page | 7 days |

## Width

1. A card's own width stands at the end of the link's text: `|` and 2 to 4 digits, as in `[text|480](address "card")`. After a backslash, `|` is text; a callout in Live Preview and an embed show both alike, so there such a text counts as the width until the card is resized.
2. Without one, a card takes the setting `width`: 320 to 800 px, 550 unless set.
3. A card is never wider than the text column. A stored width below 280 px (X post) or 240 px (others) counts as that minimum.

## When a note changes

1. Orbit Cards changes a note only when a member pastes an address, uses a card's menu or edge or the command **Toggle line card / link**, or when an agent sends `cards.switch` or `cards.resize`. What a card loads never changes the note.
2. With `pasteLinks`, a pasted address becomes a link if the clipboard holds nothing else, nothing is selected, and the cursor is neither in a link nor where rule 5 above allows no card. On an empty line it gets the title `card`, inside a line none.
3. Before each change Orbit Cards asks Orbit Identity whether the member may edit the note, and once more inside a write to the file. While the answer is not known, or a team vault gives none, nothing changes. A text box without a file, such as a new comment, needs no answer. The rights are on the page [rights](rights.md).
4. A switch to a card writes the title `card`. A switch to a link takes away the title and the width; an X post that would still be a card gets `nocard`.
5. A link with a title of its own keeps it: it can get a width, but not be switched.
6. In Live Preview a change is 1 step in the editor. Elsewhere Orbit Cards saves what is typed in open panes, then changes the only line of the file that fits: in the card's section, or in the whole note if it is no longer as it was drawn. If no line fits, or more than 1, nothing changes.
7. A card changes only the text it stands in. In a comment, a task description, a vote or a canvas it has no edges to drag, and a switch changes nothing and says so.

## What a card asks the network

1. Only a card about to be seen asks: within 600 px of the visible part; in Live Preview when the editor draws its line, but 0.5 seconds later while the cursor is on it.
2. Nothing is asked at a paste, for a link that is no card, or in **Offline mode**. Switching it on also drops requests that wait and answers on their way.
3. At most 4 cards ask at the same time. Each gives up after 20 seconds at the latest, the name lookup included.
4. X posts are asked from `cdn.syndication.twimg.com`; when that fails, their text alone from `publish.x.com`. Without Orbit Projects, GitHub cards are asked from `api.github.com`, without a token. Both go through Obsidian's `requestUrl`, so the computer's proxy applies.
5. When Orbit Projects is connected, it answers for GitHub, first from the device, then with the member's account; Orbit Cards never sees a token. When it is on but not connected, or works with another server than `github.com`, the public address is asked.
6. A web page is read up to `</head>`, at most 512 KB. Orbit Cards sends no cookies, runs no script and loads no picture.
7. A web page is asked only over `https`, on the default port, without a user name or password in the address, and never at a private or reserved address. This holds for the link, the answer of the name lookup and each redirect, at most 5; the connection goes to the address that was checked. On mobile only the link is checked.
8. The pictures of an X post come from `pbs.twimg.com` and `abs.twimg.com`, a video that is played from `video.twimg.com`. Obsidian's window loads them itself. In **Offline mode** a stored post shows neither: it has the author's initial instead of the picture, and a link to the post for its media.

| State | The card says | Asks again, at the earliest |
| --- | --- | --- |
| `error` | **Could not load post.** or **Could not load link.** | After 1 minute, then 2, 4 and 5 |
| `refused` | **Blocked: private or reserved address (e.g. fake-IP DNS).** | The same |
| `gone` | **Post unavailable.** or **Page unavailable.** | After 1 hour |
| `connect` | **Connect GitHub for details** | After 10 minutes |

- **Retry** and **Refresh cards in this note** ask at once.
- An older answer stays on screen while a card asks and when it fails. Only `gone` replaces it, and removes it from the cache. Text alone never replaces a full X post.
- At GitHub's limit the public address is not asked until the time GitHub names.
- GitHub cards without an answer ask by themselves when GitHub answers Orbit Projects again and enough requests are left, and all of them when its account or connection changes. Nothing of the former account stays on screen.

## Who draws a diagram

1. Obsidian draws every `mermaid` block: with Pele from Obsidian 1.15, with Mermaid in 1.14.
2. With Pele, Diagrams puts an object with its own `mount` and `render` in the place of the global `pele` and reads the rest from the original. With Mermaid, it replaces `mermaid.render` and sets Mermaid's colours.
3. When Diagrams is switched off, the original comes back, unless another plugin has replaced it since.
4. Obsidian's start never waits for a renderer. Pele loads with the first diagram or check.
5. In a note's pane a diagram is drawn when it comes within 300 px of the visible part, the nearest first. Hover previews, canvases and prints draw at once. A diagram that fails shows its error and holds back no other.
6. **Copy image** makes a PNG of a diagram with its background, 2 or 3 times its size, at most 4,096 px a side. Obsidian's own menu entry also makes a PNG, of an embedded `svg`, `webp`, `gif`, `avif`, `bmp`, `tif` or `tiff`.

## The heatmap block

A `mermaid` block that begins with `heatmap`, or with front matter that holds its title. `%%` starts a comment.

| Line | Meaning | Without it |
| --- | --- | --- |
| `columns [Mon, "Tue, late"]` | The columns. A name with a comma needs quotes | Error |
| `row Name [1, -]` | A row with a number for each column; `-` or nothing is a gap. A name with brackets needs quotes | Error |
| `title Text`, `unit h` | The title; the unit in the legend and in a cell's details | None |
| `colors risk` | `sequential`, `diverging` or `risk` | `sequential` |
| `scale 0 --> 8` | The values at both ends of the colours | The smallest and the largest value; from 0 if all are above 0, but not with `diverging` |
| `center 2` | The middle of `diverging` | 0, if the scale crosses it, otherwise its middle |
| `values off` | `on` or `off`: numbers in the cells | On, up to 16 columns and with cells of 30 px or more |
| `accTitle: Text`, `accDescr: Text` | Title and description for screen readers | The title |

An error names the line, as `L4: colour red`. `Row Name` means too few or too many numbers in that row.

## The folder map block

A block in the language `orbit-folders` with a `key: value` on each line. A line that begins with `#` or `%%` is a comment.

| Option | Value | Without it |
| --- | --- | --- |
| `root` | A folder; letter case does not count | The whole vault |
| `depth` | 1 to 20, or `all` | `all` |
| `agent` | `top`: agent folders, but not what is in them; `all`; `none` | `top` |

1. A map shows no files, no folder whose name begins with a dot, and no `Archive` or `私有` at the top of the vault. A `root` there, or one that does not exist, becomes a box with a question mark.
2. Orbit Split View says which folders are agent folders; without it their names decide (`AGENT_FOLDERS`). Below a `root` that is one, `top` draws 1 level.
3. While Orbit Split View shows its panes, a map of the whole vault has a group for each: **Upper**, **Middle** and **Lower (Agent)**. Folders of logs or agent docs get a dashed outline.
4. A map is drawn again 0.4 seconds after a folder was made, renamed or deleted, and when the panes or the language change. The old one stays until it is ready.
5. A note passes over a line that it cannot read; the check reports it.

## Errors

| The member reads | When |
| --- | --- |
| **Editing rules are not ready, so the note stays unchanged.** or **Orbit Identity has not identified your GitHub account.** | It is not known yet whether the member may edit |
| "Cannot edit this page." and who is in charge | The member may not edit |
| **This link already has a title, so the note is unchanged.** | The link has a title of its own |
| **Cards could not identify a single matching link, so the note is unchanged.** | No line fits, or more than 1 |
| **This note changed a moment ago. Try again in a moment.** | Open panes and the file differ |
| **Cards could not save the change; check the note before trying again.** | The write failed; the note may have changed |
| **The folder map could not be drawn; the note is unchanged.** | Drawing failed; the next change of a folder tries again |

Diagnostics begin with `tweet-card.` or `diagrams.` and never hold an address or a title.

## Interface

| Name | Gives |
| --- | --- |
| `api.request` of Orbit Cards | `cards.switch`, `cards.resize` and `cards.refresh`, see the [bridge reference](../agent-bridge-reference.md) |
| `api.check(pathOrText)` of Diagrams | Draws the diagrams and folder maps of a note, or a diagram given as text. Answers `{ status, runId, path, engine, blocks, failed, results }`; a result has `line`, `ok` and `type`, or `error` and, with Pele, `errorLine` and `errorColumn` |
| `window.orbitDiagramsCheck` | The newest check: `status` is `running`, then `done`, or `cancelled` if Diagrams was switched off |
| `orbit-projects:changed` | By its `reason`, Orbit Cards asks again for all GitHub cards (`connection`) or those in `keys` (`status`), or draws what changed (`cards`, `items`, `lists`) |
| `orbit-access:changed`, `orbit-split-view:changed` | Orbit Cards shows or hides the edges to drag; Diagrams draws folder maps again |

## Older builds

- An older build also writes what Orbit Projects answered into `cache.json`. This build removes it at its first start.
- An older build deletes a link's own title when it switches the link.
