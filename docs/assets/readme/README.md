# Picture notes

English | [简体中文](README.zh-CN.md)

The [English](../../../README.md) and [Simplified Chinese](../../../README.zh-CN.md) front pages, the installation page and the wiki chapters use the pictures in this folder. The [MIT License](../../../LICENSE) covers the project’s code and documentation; it does not grant trademark rights. See the [trademark policy](../../../TRADEMARKS.md) and [attributions](../../../NOTICE.md).

## Plates

A plate joins several screens of the same demonstration on one PNG 2400 px wide, with equal outer edges and one corner radius, hairline, shadow and gap throughout. Every plate exists twice: the file ending in -en.png shows English screens and the file ending in -zh.png shows Chinese screens. The windows keep their real size: on a page 1200 px wide, their text is as large as in Obsidian.

| Plate | What it shows |
| --- | --- |
| overview | a note with a marked passage, AlphainO answering with its sources, the task list and a comment in the margin |
| tasks | the board in columns, one task open with its subtasks and the dependency graph of a goal |
| writing | a note with a chart, numbers, a link card and a citation |
| discuss | margin threads, the review bar and a decision with its options |
| assistant | an answer with sources, what will be sent, search by meaning and memory |
| everywhere | settings search, a first-entry guide card and the phone |
| board-layouts | today, list and table of the same tasks |
| decide-review | a decision with reasons and a reviewed note compared with the approved text |
| calendar-project | month, project page and statistics |
| blocks | a form, a button, a heat map and a Mermaid diagram |
| references | link cards, the citation picker, a bibliography and the note check |
| export | the export dialog for PDF and for Markdown, with the list of what stays in the vault |
| inbox-messages | the inbox, the message board and the list of mentions |
| sync | the sync page, a conflict card and the edit history |
| people-access | members and folder rules |
| vault-care | trash and archive, checking earlier plugins and diagnostics |
| models-tools | accounts and cost limit, connected programs and logs |
| layout | the split file list, a saved window layout and looks |
| first-steps | the guide page and a module guide in progress |
| first-window | the window that opens once on the very first start, on a computer and on a phone |

## Diagrams

The diagrams are SVGs 1200 px wide. Each name has four files: one for each language and one for each colour scheme, with -en-light.svg, -en-dark.svg, -zh-light.svg and -zh-dark.svg at the end of the name. A light page shows the light file and a dark page shows the dark one.

| Diagram | What it shows |
| --- | --- |
| architecture-overview | how a request reaches storage: the callers, one road and four gates |
| store-merge | two devices change the same task while apart and merge field by field when they meet |
| sync-privacy-boundary | how far notes, shared records, private records, the search index and keys travel |
| task-lifecycle | the states of a task and who may move them; only a person accepts work |
| export-gate | what leaves the vault in an export to PDF, Word or Markdown, and what stays |
| anchor-follow | a comment after four kinds of edits to its sentence |
| agent-collaboration-flow | a question from a selected sentence to an answer with sources |
| search-pipeline | search by words and by meaning, running on this device |
| onboarding-trigger-flow | a guide card appears the first time a place is opened |

## Banner, golden O and marks

The opening banner of each front page is hero-banner-en-light.svg, hero-banner-en-dark.svg, hero-banner-zh-light.svg or hero-banner-zh-dark.svg. It carries the golden O, the name, the one-line description and the marks of AlphainO and Obsidian on a transparent ground, without a ring, halo or card. The golden O alone is orbit-o-gold.svg on a light ground and orbit-o-gold-dark.svg on a dark ground. It keeps the exact path of the app icon in Orbit Brand, with the tile removed and the viewBox cropped so the ground and the centre stay transparent.

- Orbit Labs supplied the Orbit marks: orbit-o-icon.svg and orbit-o-icon-night.svg from the app icon set in Orbit Brand, orbit-mark-ink.svg and orbit-mark-paper.svg from its mark set, and orbit-mark-product.svg from the Orbit in Obsidian product icon. The O keeps slate fill on a light ground and the champagne gradient on a dark one.
- Alphainfix, a founding member of Orbit, created the red panda Meimei for [AlphainO](https://github.com/Alphainfix/AlphainO). The mark alphaino-mark.svg comes from alphaino-panda-color in the icon source of AlphainO. Written consent for public redistribution remains on the release checklist.
- The Obsidian mark obsidian-logo-gradient.svg is the original file from [Obsidian](https://obsidian.md/images/obsidian-logo-gradient.svg), unmodified, shown on its own next to a link to [Obsidian](https://obsidian.md/) as the [brand guidelines](https://obsidian.md/brand) ask. Orbit Labs develops Orbit independently of Obsidian, and Obsidian does not endorse it.

## Demonstration content

The vault, the people, the notes, the tasks, the comments, the answers and the figures in the screenshots and plates were written for demonstration. They follow the autumn survey of an intertidal station; the notes, plot counts, charts, names and numbers in them are invented and have nothing to do with a real station or real people. Only the two papers in the bibliography of references are real, and they are cited as they were published: Paine and Levin 1981, Guichard and others 2003. The answers shown from AlphainO were prepared for the same demonstration. The Chinese pictures show a Chinese Obsidian and the English pictures an English one, with the same vault, the same people and the same story.

## How the pictures are made again

The diagrams come from small Python drawing scripts, with one layout for all four files of a name. They are checked on GitHub’s light and dark grounds at 1200 px for overlap, clipping and contrast before they go in. The banner and the golden O are drawn from the Orbit Brand path with the letters turned into shapes, so every system shows the same shapes.

The plates are captured from the development build in an isolated Obsidian profile with the synthetic vault. A Headless Chrome page then joins the windows at 2400 px, without scaling or cropping them. The screen text and the captions come from the same demonstration data. One command takes all of them again in about ten minutes: `node Obsidian/orbit/test/pictures/take.ts`, followed by `zh` or `en` and the names of single plates if only those are wanted. It needs a Mac with Obsidian, Google Chrome and about 5 GB of free memory, and puts the finished plates into `pictures-taken/plates`.

To change a picture, change its text or layout in the script, render the English and Chinese files in both colour schemes, and check them again at the width at which the page shows them.
