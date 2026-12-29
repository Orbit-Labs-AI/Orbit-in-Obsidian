# What works where

English | [简体中文](platforms.zh-CN.md) | [Reference index](README.md)

Generated from the `platforms` field in `src/modules/*/features.ts` and bilingual platform sentences in contracts. Features whose row omits `platforms` are counted as not stated and are never claimed to work.

## Summary by module

| Module | Features | All platforms | Differences | Not stated |
| --- | ---: | ---: | ---: | ---: |
| [`agent`](agent.md) | 17 | 0 | 0 | 17 |
| [`alphaino`](alphaino.md) | 13 | 0 | 0 | 13 |
| [`anchor`](anchor.md) | 11 | 10 | 1 | 0 |
| [`auth`](auth.md) | 4 | 0 | 0 | 4 |
| [`board`](board.md) | 41 | 0 | 0 | 41 |
| [`calendar`](calendar.md) | 13 | 11 | 2 | 0 |
| [`comment`](comment.md) | 25 | 23 | 2 | 0 |
| `component` | 10 | 0 | 0 | 10 |
| [`config`](config.md) | 16 | 0 | 0 | 16 |
| [`decision`](decision.md) | 37 | 0 | 0 | 37 |
| `delivery` | 7 | 0 | 0 | 7 |
| [`detail`](detail.md) | 13 | 0 | 0 | 13 |
| [`diagram`](diagram.md) | 19 | 0 | 0 | 19 |
| [`docmodel`](docmodel.md) | 13 | 0 | 0 | 13 |
| [`document`](document.md) | 10 | 0 | 0 | 10 |
| [`editor`](editor.md) | 10 | 0 | 0 | 10 |
| `events` | 2 | 0 | 0 | 2 |
| [`export`](export.md) | 18 | 0 | 0 | 18 |
| `genui` | 9 | 0 | 0 | 9 |
| [`git`](git.md) | 24 | 0 | 0 | 24 |
| [`graph`](graph.md) | 15 | 13 | 2 | 0 |
| [`guard`](guard.md) | 17 | 0 | 0 | 17 |
| [`history`](history.md) | 7 | 0 | 0 | 7 |
| `host` | 7 | 0 | 0 | 7 |
| [`identity`](identity.md) | 20 | 0 | 0 | 20 |
| [`inbox`](inbox.md) | 29 | 0 | 0 | 29 |
| `jobs` | 4 | 0 | 0 | 4 |
| [`layout`](layout.md) | 8 | 0 | 0 | 8 |
| [`lifecycle`](lifecycle.md) | 11 | 0 | 0 | 11 |
| [`mention`](mention.md) | 17 | 0 | 0 | 17 |
| [`message`](message.md) | 20 | 0 | 0 | 20 |
| [`metrics`](metrics.md) | 40 | 37 | 3 | 0 |
| [`model`](model.md) | 10 | 0 | 0 | 10 |
| [`obsidian-sync`](obsidian-sync.md) | 4 | 0 | 0 | 4 |
| [`ops`](ops.md) | 9 | 0 | 0 | 9 |
| [`project`](project.md) | 11 | 11 | 0 | 0 |
| [`review`](review.md) | 28 | 26 | 2 | 0 |
| [`runtime`](runtime.md) | 9 | 0 | 0 | 9 |
| [`split`](split.md) | 26 | 0 | 0 | 26 |
| [`store`](store.md) | 30 | 0 | 0 | 30 |
| [`sync`](sync.md) | 32 | 0 | 0 | 32 |
| [`system`](system.md) | 29 | 0 | 0 | 29 |
| [`task`](task.md) | 51 | 0 | 0 | 51 |
| [`telemetry`](telemetry.md) | 3 | 0 | 0 | 3 |
| `transfer` | 12 | 0 | 0 | 12 |
| [`ui`](ui.md) | 16 | 0 | 0 | 16 |
| Total | 777 | 131 | 12 | 634 |

## Differences by module

### Anchors (`anchor`)

| Feature | Name | Platforms | Support | How or why |
| --- | --- | --- | --- | --- |
| `anchor.follow-versions` | Follow the passage through the edit history | Tablet, Phone | Another way | through Obsidian Sync, File recovery and the versions that Orbit keeps, because a phone or tablet has no Git |

### Calendar and reminders (`calendar`)

| Feature | Name | Platforms | Support | How or why |
| --- | --- | --- | --- | --- |
| `calendar.dialog` | My reminders: a number in the status bar and a dialog | Tablet, Phone | Another way | there is no status bar; the command opens the dialog |
| `calendar.file` | Save the calendar as an .ics file | Tablet, Phone | Another way | the file is put into the vault and shared from there |

### Comments (`comment`)

| Feature | Name | Platforms | Support | How or why |
| --- | --- | --- | --- | --- |
| `comment.margin` | Comments beside the text | Phone | Another way | a press on the marked words or on the small mark beside them opens the thread as a sheet, and the right drawer lists all threads of the note |
| `comment.write` | Comment on a passage, note or item | Tablet, Phone | Another way | a button at the words that a long press has marked; the shortcuts need a hardware keyboard |

### Relations (`graph`)

| Feature | Name | Platforms | Support | How or why |
| --- | --- | --- | --- | --- |
| `graph.connect-by-line` | Draw a line to relate | Phone | Another way | at a chosen task, Wait for… opens a list of tasks to choose from; there is no room to draw a line |
| `graph.map` | Dependency graph | Phone | Another way | upright, the way to a goal stands as rows step by step; across, the map itself |

### Statistics (`metrics`)

| Feature | Name | Platforms | Support | How or why |
| --- | --- | --- | --- | --- |
| `metrics.commits` | Count note commits and active days | Tablet, Phone | Another way | a computer of the same person reads Git and the numbers arrive with the other records |
| `metrics.git-word-delta` | Count visible word changes from Git history | Tablet, Phone | Another way | a computer of the same person reads Git and the numbers arrive with the other records |
| `metrics.incremental` | Incremental statistics cache and rule invalidation | Tablet, Phone | Another way | counts what changes here; what comes from Git is counted by a computer of the same person |

### Reviews (`review`)

| Feature | Name | Platforms | Support | How or why |
| --- | --- | --- | --- | --- |
| `review.explorer-list` | In-pane review list with badge count | Phone | Another way | the Inbox lists the same notes |
| `review.trajectory` | Inspect versions, comments and verdicts on one timeline | Tablet, Phone | Another way | versions from Obsidian Sync and kept copies, because phones and tablets have no Git |
