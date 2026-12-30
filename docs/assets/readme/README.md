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
| vault-care | trash, checking earlier plugins, maintenance and the preview of an archive |
| models-tools | accounts and cost limit, connected programs and one run in the log |
| layout | the split file list, a saved window layout and looks |
| first-steps | the guide page and a module guide in progress |
| first-window | the window that opens once on the very first start, on a computer and on a phone |

## Diagrams

The diagrams are 1200 px wide. Each SVG has four versions, ending in -en-light.svg, -en-dark.svg, -zh-light.svg and -zh-dark.svg. The page selects the reader’s colour scheme and falls back to the light version. Each diagram has its own opaque background so that labels and lines stay visible even on a black page or when opened separately.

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

## Front page marks

Orbit, AlphainO and Obsidian appear side by side above the title. The title and description are page text, so they follow the page colours and wrap on narrow screens.

- The gold O in `orbit-o.svg` comes from the Orbit Labs wordmark in the 2026-10-31 Orbit Brand kit (`orbit-labs-wordmark-night.svg`). The front pages and guides use the same transparent O on light and dark backgrounds, with its original shape and champagne gradient.
- Alphainfix, a founding member of Orbit, created the red panda Meimei for [AlphainO](https://github.com/Alphainfix/AlphainO). The mark alphaino-mark.svg comes from alphaino-panda-color in the icon source of AlphainO. Written consent for public redistribution remains on the release checklist.
- The artwork in obsidian-logo-gradient.svg comes from [Obsidian](https://obsidian.md/images/obsidian-logo-gradient.svg). Only line endings were normalised. The mark stands on its own and links to [Obsidian](https://obsidian.md/) as the [brand guidelines](https://obsidian.md/brand) ask. Orbit Labs develops Orbit independently of Obsidian, and Obsidian does not endorse it.

## Demonstration content

The vault, the people, the notes, the tasks, the comments, the answers and the figures in the screenshots and plates were written for demonstration. They follow the autumn survey of an intertidal station; the notes, plot counts, charts, names and numbers in them are invented and have nothing to do with a real station or real people. Only the two papers in the bibliography of references are real, and they are cited as they were published: Paine and Levin 1981, Guichard and others 2003. The answers shown from AlphainO were prepared for the same demonstration. The Chinese pictures show a Chinese Obsidian and the English pictures an English one, with the same vault, the same people and the same story.

## How the pictures are made again

Python scripts draw each diagram in four versions from one layout. Fill the entire canvas with the background for that colour scheme before drawing any shapes or text. Check for overlap, clipping and contrast on black and white backgrounds at 1200 px and at phone width.

The plates are captured from the development build in an isolated Obsidian profile with the synthetic vault. A Headless Chrome page then joins the windows at 2400 px, without scaling or cropping them. The screen text and the captions come from the same demonstration data. One command takes all of them again in about ten minutes: `node Obsidian/orbit/test/pictures/take.ts`, followed by `zh` or `en` and the names of single plates if only those are wanted. It needs a Mac with Obsidian, Google Chrome and about 5 GB of free memory, and puts the finished plates into `pictures-taken/plates`.

To change a picture, change its text or layout in the script, render the English and Chinese files in both colour schemes, and check them again at the width at which the page shows them.
