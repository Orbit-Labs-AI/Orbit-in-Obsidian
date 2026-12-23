---
added: 2026-12-23
---

# Cards and diagrams

English | [简体中文](../../zh-CN/orbit-collab/cards-and-diagrams.md)

> [!CAUTION]
> An agent wrote this guide from the source code. The team has not reviewed it yet.

**Orbit Cards** shows a link that stands on a line of its own as a card. **Diagrams** gives diagrams the colours of your theme and draws heatmaps and folder maps. In the note, everything stays plain Markdown. The exact rules are in the [contract](../../../agent/orbit-collab/contract/cards-and-diagrams.md).

## Make a card

Copy an address and paste it on an empty line. Orbit Cards writes a short link with the title `card`, and the link shows as a card:

```markdown
[acme/widgets#3](https://github.com/acme/widgets/issues/3 "card")
```

- Pasted inside a sentence, the address becomes a short link, not a card.
- To turn a link that is already there into a card, put the cursor on its line and run **Toggle line card / link**. The link must stand alone on the line; a list mark, a task box or a quote mark may come first.
- An X post needs no title: its bare address on a line of its own is a card.
- To change the link of a card in Live Preview, click an empty part of the card. The cursor moves to the line, and you see the link.
- Cards also show in embeds, callouts, hover previews and canvases, but not in code, math, comments and the note's properties.

## What a card shows

| Link to | The card shows | New data after |
| --- | --- | --- |
| X post | Author, text, pictures, videos, quoted post, poll, article, Community Note, replies and likes | 12 hours, or as set in **Refresh interval** |
| GitHub issue or pull request | Title, number, state, author, date | 1 hour |
| GitHub repository | Name, description, language, stars | 24 hours |
| GitHub commit | First line of the message, author, date | 365 days |
| Any other `https` page | Site, title and description, no picture | 7 days |

A card shows what this device has kept until the new data arrives. **Refresh cards in this note** asks for it at once.

For a private repository you need **Orbit Projects**, connected to your GitHub account. What these cards show is not saved in the card cache.

## Size and menu

Move the pointer onto a card. A button for the menu appears at the top right, and a handle at the right edge; a centred card has a handle at both edges. A right-click also opens the menu.

- To change the width, drag the handle or choose **Wider** or **Narrower**. **Default width** or a double-click on the handle undoes it.
- The width is part of the link, as in `[acme/widgets#3|480](address "card")`, so everybody sees this card at 480 px. A card is never wider than the text.
- **Show as link** turns the card into a link again.
- From the keyboard, **Open line card menu** opens the menu of the card on the cursor's line in Live Preview.

Orbit Cards changes a note only when you paste, switch or resize, and only if you may edit the note. If you may not, the menu says who is in charge. It does not switch a link that has a title of its own, such as `[Manual](address "Read this first")`, because the title would be lost.

## When a card has no content

| The card says | Why | What you can do |
| --- | --- | --- |
| **Could not load post.** or **Could not load link.** | No answer came, or no usable one | Click **Retry**. After 1 minute or more the card also tries again when you open the note. With Orbit Projects connected, a GitHub card loads by itself once GitHub can be reached again, or once it allows you more requests |
| **Post unavailable.** or **Page unavailable.** | It is gone, or not public | Check the link. For a private repository, connect Orbit Projects |
| **Connect GitHub for details** | Orbit Projects is on but not connected, and GitHub gives nothing without an account | Connect Orbit Projects |
| **Blocked: private or reserved address (e.g. fake-IP DNS).** | The address leads into a private network. A proxy program with fake-IP DNS makes every web page look like that; X posts and GitHub still work | Open the page in the browser, or take the site out of fake-IP DNS in the proxy program |
| **Network requests are off.** | **Offline mode** is on, and this device has not kept the card | Switch **Offline mode** off |

**Offline mode** counts for this device only. Orbit Cards then asks for nothing and shows what is kept. Pictures and videos of X posts are the exception: Obsidian still loads them from X.

## Diagrams

Write a `mermaid` block as usual. Obsidian draws it, and Diagrams gives it the colours of your theme, light or dark. In a long note, a diagram is drawn when you scroll near it. If the text of a diagram has an error, you see the error in its place.

Move the pointer onto a diagram, and buttons appear at the top right:

- **Copy image** copies the diagram as a PNG.
- **Full size** opens it in a large window. Zoom with the wheel, two fingers, the buttons or the keys `+`, `-` and `0`, and drag to move. A double-click changes between the whole diagram and its actual size.

Diagrams also repairs the menu entry with which Obsidian copies an embedded picture: it now works for SVG, WebP, GIF, AVIF, BMP and TIFF, too.

From Obsidian 1.15 on, the boxes of a flowchart can take a colour by its meaning. `accent` is the accent colour of your theme, `ok` is green, `warn` yellow and `crit` red; `muted` is grey with a dashed outline:

```text
flowchart LR
  A[Request]:::accent --> B{Review}
  B -->|approved| C[Merge]:::ok
  B -->|changes| D[Revise]:::warn
```

## Heatmaps

A heatmap is a `mermaid` block that begins with `heatmap`:

````markdown
```mermaid
heatmap
  title Review load
  columns [Mon, Tue, Wed]
  row Anna [3, 5, 0]
  row Ben [1, -, 4]
  unit h
```
````

A `row` has a number for each column; `-` is a gap. Move the pointer onto a cell to see its row, column and number. The contract lists [every line](../../../agent/orbit-collab/contract/cards-and-diagrams.md#the-heatmap-block), for other colours and scales, too.

## Folder maps

An `orbit-folders` block draws folders as a tree, and draws them again when a folder changes:

````markdown
```orbit-folders
root: Projects
depth: 2
```
````

`root` is the folder to begin with, `depth` the number of levels. An empty block draws the whole vault, but of the agent folders only the top level; `agent: all` draws them completely. Files, hidden folders and the top folders `Archive` and `私有` never show. The contract lists [every option](../../../agent/orbit-collab/contract/cards-and-diagrams.md#the-folder-map-block).

## Notes that people also read on GitHub

- A card is an ordinary link there. A width stands at the end of its text.
- Heatmaps and folder maps need Diagrams. GitHub cannot draw them.
- Use common diagram types such as `flowchart` and `gantt`, put names in quotes as in `A["Orbit Sync"]`, and set no colours of your own: they rarely suit both light and dark.

## Commands

| Command | What it does |
| --- | --- |
| **Refresh cards in this note** | Asks for new data for the cards of the open note |
| **Toggle line card / link** | Shows the link on the cursor's line as a card, or the card as a link |
| **Open line card menu** | Opens the menu of the card on the cursor's line, in Live Preview |
| **Redraw diagrams** | Draws the open diagrams again |

## Settings

In a team vault the maintainers can set these for everybody. Such a setting carries the mark **Team**, and members cannot change it.

### Orbit Cards

| Setting | What it does | Default |
| --- | --- | --- |
| **Display** | | |
| **Live Preview** | Shows cards while you write | On |
| **Reading view** | Shows cards in Reading view, embeds, callouts, previews and canvases | On |
| **Named links** | Also shows a link with a text to an X post as a card, if it stands alone | Off |
| **Skip Archive** | No cards and no short links below a folder named `Archive` and in files that Obsidian excludes | On |
| **Short links on paste** | Turns a pasted address into a short link or a card | On |
| **Card width** | Width of cards without a width of their own, 320 to 800 px | 550 px |
| **Media max height** | Largest height of pictures and videos, 160 to 900 px; in quoted posts half of it | 440 px |
| **Alignment** | Left or centred | Left |
| **Colours** | As the theme, always light or always dark | As the theme |
| **Density** | Comfortable or compact | Comfortable |
| **Language** | Language of the cards. While Orbit Identity runs, its language counts | 简体中文 |
| **Date** | With or without the time | With the time |
| **Content** | What the card of an X post shows | |
| **Photos & videos** | Pictures and videos | On |
| **Play inline** | Plays videos in the card. When off, a click opens the post on X | On |
| **Blur sensitive** | Hides what X marks as sensitive until you click | On |
| **Quoted posts** | The quoted post | On |
| **Previews, polls & articles** | Link previews, polls and articles | On |
| **Community Notes** | Notes that readers added on X | On |
| **Reply context** | Whom the post answers | On |
| **Counts** | Number of replies and likes | On |
| **Data** | | |
| **Refresh interval** | Hours until an X post is asked for again, 1 to 168 | 12 |
| **Cached cards limit** | How many cards this device keeps, 0 to 1,000. With 0, none after a restart | 300 |
| **Offline mode** | Asks for nothing and shows only kept cards, on this device | Off |
| **Cached cards: 0** | The number of kept cards. **Clear** removes them | |
| **Reset settings** | **Reset** brings back all defaults | |

### Diagrams

| Setting | What it does | Default |
| --- | --- | --- |
| **Look** | | |
| **Orbit theme** | The colours of your theme and a quiet frame. When off, diagrams look as Obsidian draws them | On |
| **Full-size** | Shows the button for the large window | On |
| **Other** | | |
| **Language** | Language of the buttons. While Orbit Identity runs, its language counts | 简体中文 |
| **Reset** | Brings back all defaults | |

In Obsidian 1.14 there is also **Fit space**, which is on: a diagram shrinks to the space it has.
