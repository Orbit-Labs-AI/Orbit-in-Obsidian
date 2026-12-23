---
added: 2026-12-23
---

# Architecture

English | [简体中文](architecture.zh-CN.md)

How the Team edition is built: its packages, how the 10 plugins reach each other, what happens while Obsidian starts, how a change reaches the views, how a plugin becomes one file, and why it is so. What is stored and who may change it stands on the contract pages, for example [store](contract/store.md) and [journal](contract/journal.md). Facts about Obsidian, Electron, Git and GitHub that the code relies on stand in the [platform notes](platform-notes.md).

Source: `Obsidian/orbit-collab-core/suite.json`, `Obsidian/orbit-collab-core/build.mjs`, `Obsidian/orbit-core/build/bundler.mjs`, `Obsidian/orbit-core/runtime/capabilities.js`, `Obsidian/orbit-core/runtime/router.js`, `Obsidian/orbit-core/runtime/shared.js`, `Obsidian/orbit-core/runtime/startup.js`, `Obsidian/orbit-core/runtime/change-bus.js`, `Obsidian/orbit-core/runtime/frame.js`, `Obsidian/orbit-core/runtime/visibility.js`, `Obsidian/orbit-core/ui/load-state.js`, `Obsidian/orbit-core/ui/kit-styles-runtime.js`

## Packages

| Folder in `Obsidian/` | What it holds |
| --- | --- |
| `orbit-core` | What both editions share: start, timing and language, files and Git, the text of a note, the UI kit, statistics, the journal, comments, projects and the file explorer |
| `orbit-collab-core` | What only the Team edition needs: its services, the build, the command line for agents and the tests |
| The 10 plugins, below | Their commands, views and settings |
| `orbit-testkit` | Stand-ins for Obsidian, disks, clocks and Git; only tests load it |
| `installer` | The one-step installer for members |

1. Imports go one way. A plugin imports from `orbit-collab-core` and `orbit-core`, never from another plugin; `orbit-collab-core` imports from `orbit-core`, and `orbit-core` from neither. The test `rule-core-boundaries` refuses anything else. The folders inside `orbit-core` have an order of their own: [Structure of the code](../../../Obsidian/orbit-collab-core/docs/development.md#structure-of-the-code).
2. Orbit in Obsidian Personal, on the branch `orbit-personal`, uses the same `orbit-core`. `scripts/sync-orbit-core.mjs` copies it there from `orbit-collab`, together with `orbit-testkit`, which its tests load. The folder `orbit-personal` that lies on `orbit-collab` is not worked on there: the release check refuses a Team release that changes it.
3. While they run, the plugins need only what Obsidian and Node bring along, and no npm package.
4. Every plugin has its own version in `manifest.json`, and `suite.json` lists them all. The version of the suite is that of Orbit Identity. The build stops when a manifest and `suite.json` differ.

| Plugin | Folder | ID | Its part |
| --- | --- | --- | --- |
| Orbit Identity | `orbit-identity` | `orbit-identity` | Who the member is and who may edit what. It runs the shared services: journal, tasks, page records, reviews, reminders, renames, archiving and deleting |
| Orbit Sync | `orbit-sync` | `orbit-sync` | Commits, pulls, merges and pushes, and updates settings and plugins |
| Orbit Split View | `split-explorer` | `orbit-split-explorer` | The file explorer with its sections |
| Orbit Board | `orbit-board` | `orbit-board` | Tasks and the message board |
| Orbit Comments | `orbit-comments` | `orbit-comments` | Comments in the margin, and what changed in a note |
| Orbit Decisions | `orbit-decisions` | `orbit-decisions` | Decisions and votes |
| Orbit Notify | `orbit-notify` | `orbit-notify` | Inbox, to-dos and banners, team activity and statistics |
| Orbit Projects | `orbit-projects` | `orbit-projects` | Folders that belong to a GitHub repository |
| Orbit Cards | `tweet-card` | `orbit-tweet-card` | Links drawn as cards |
| Diagrams | `diagrams` | `orbit-diagrams` | Colours of diagrams, heatmaps and folder maps |

## How plugins reach each other

1. What a plugin offers to others is its `api`, read as `app.plugins.plugins["orbit-identity"]?.api`. Most have a `version`, which says how to use them. Apart from the `api`, only `manifest`, `onExternalSettingsChange` and `hasUnsavedWork` are open to others; everything else can change in any build, and `rule-plugin-interfaces` refuses new code that reads it. The `api` appears while the plugin loads and goes when it unloads, so read it at each use and keep no copy. Without it, leave out what needs it, or say which plugin is missing.
2. Orbit Identity also registers its `api` and parts of it by name: `getCapability(app, "access")` of `capabilities.js` gives such a part, or `null` while Identity is off. The names are `identity`, `access`, `reviews`, `properties`, `documentLifecycle`, `moves`, `references`, `changes` and `shared`. A name that one plugin holds cannot be taken by another.
3. A router opens something in another plugin: `getRouter(app).open(route, payload)` of `router.js`. The app has one router, and no plugin makes its own. Orbit Board registers `board.openTask` and `board.openDecision`; Orbit Decisions and Orbit Notify open them. `open()` answers `false` when no plugin has the route or its plugin declines, and passes on an error. While an update runs, the routes of an earlier Orbit Board may be missing: without `has(route)`, use the Board's `api`. Add a route only together with the code that opens it.
4. An event on `app.workspace`, such as `orbit-workspace:changed`, tells the others what happened. The contract pages name the events of their subject. `rule-event-senders` finds code that waits for an event nobody sends.
5. Every plugin is one bundle with its own copy of each module, so two plugins never share a module's variables. What must exist once for the app or the window, such as the scheduler, the change bus or the kit's stylesheet, hangs there under a key such as `Symbol.for("orbit.startup.v1")`, and every bundle uses the same one. One module owns each key; `rule-registry-keys` checks it.
6. Agents reach the plugins through the [agent bridge](agent-bridge-reference.md).

## Start

1. Obsidian loads plugins one after another. A plugin's `onload` therefore registers its views, commands and ribbon items before its first `await`, and then waits only for files of this device, such as its settings. The tests `rule-startup` and `startup-budget` hold this.
2. Work for after Obsidian's layout is ready goes to the scheduler, `startupScheduler(app).schedule(task, options)` of `startup.js`, and not to `onLayoutReady`. The scheduler starts the tasks by `priority`: `visible`, `user`, `background`, and `idle` last.
3. A task can wait for milestones, named in `after`. A milestone says that the first try is over, also when it failed. A task that has waited 60 seconds, or its own `waitMs`, runs anyway and learns from `missed` what is not there.
4. Until the milestone `idle`, `gitSlot()` gives out at most 2 places for Git work. Whoever wants to run Git early waits for one and gives it back.
5. A plugin that unloads takes its milestones back. After an update, the others wait for the new ones.

| Milestone | Signalled by | Comes when |
| --- | --- | --- |
| `layout` | The scheduler | Obsidian's layout is ready |
| `identity:actor` | Orbit Identity | The member's login was read from Git |
| `identity:journal` | Orbit Identity | The journal was read |
| `identity:workspace` | Orbit Identity | The tasks in the notes were read |
| `identity:reminders` | Orbit Identity | The reminders run |
| `sync:first-cycle` | Orbit Sync | The first sync is over, or this device does not sync |
| `idle` | The scheduler | No task before `idle` runs or can start; at the latest 30 seconds after `layout` |

## How a change reaches the views

1. `changeBus(app)` of `change-bus.js` passes on what changed. A listener names the kinds it wants and, for paths, the folders: `subscribe(kinds, listener, { paths })`. What happens between two frames of the main window is put together and passed on in the next one.
2. A list that is `null` means that anything may have changed: the listener reads everything again. The same holds for an event on `app.workspace` that comes without details.
3. While nobody listens, the bus keeps nothing.

| Kind | Published by | Details |
| --- | --- | --- |
| `store.records` | Orbit Identity | `keys` and `places` of the records that changed |
| `vault.content` | Orbit Identity | `paths` of the notes whose tasks or mentions changed |
| `vault.metadata` | Orbit Identity | `paths` of the notes it reads for tasks whose text or properties changed |
| `identity.actor` | Orbit Identity | Nothing: the member, the maintainers, the roster or a problem of Identity changed, so ask it again |
| `git.head` | Orbit Sync; when another program moves the branch, the plugin that watches the repository | `before`, `after`, `own` for a commit of Orbit Sync, and the lists `added`, `modified` and `deleted` |
| `sync.state` | Orbit Sync | `state` |
| `sync.delivery` | Orbit Sync | `paths`, and `state`: `committed` or `pushed` |
| `settings` | The plugin whose settings changed | `plugin` |

## Frames and loading

1. `frameScheduler(window)` of `frame.js` gives each window one scheduler; `rule-frame-timing` refuses code that asks for frames by itself. In each frame every `read` runs before every `write`, so that the page is laid out once. A `task` runs after the frame, and `sliceWork` cuts long work into pieces of 8 ms.
2. A hidden window draws no frames; the work then runs without one. What only a visible view needs waits with `whenVisible`.
3. A view's `onOpen` never waits for data; `rule-startup` checks it. The view first shows what this device saved last, or a skeleton, and loads its data through a load state, which always comes to an end: [Loading](ui-kit.md#loading).

## Bundles and stylesheets

1. `build.mjs` makes one `main.js` of each plugin's `src/plugin.js` and all the modules it requires. It takes the comments out, writes other than ASCII characters as escapes, and checks that the code is otherwise the same. It stops at a `require` whose path is computed, and at any module that neither Obsidian nor Node brings along.
2. Each bundle carries a build stamp, `<suite version>+<BUILD>`. `BUILD` stands in `orbit-identity/src/plugin.js`.
3. The kit's stylesheet travels as text inside the bundles. A plugin's `styles.css` holds only the plugin's own rules, and the build stops when it repeats one of the kit.
4. Each window has at most one `<style>` element for each layer of the kit. The first part that needs a layer adds it. When two builds meet, the text of the newer one stays. The last plugin that uses the kit takes them away when it unloads.
5. The build also writes copies of single files (`GENERATED_MIRRORS` in `Obsidian/orbit-core/build/outputs.mjs`). `native-notification.js` of both editions comes from `Pi/pi-notify/shared/notification.js`, outside `Obsidian/`; `orbit-comments/styles.css` comes from `orbit-core/comments/styles.css`. Change the source, never the copy.

## What is kept where

What the team shares lies in the vault and travels through Git: records in `Collaboration/`, team settings in `Tools/obsidian/`. What belongs to one device stays out of Git: settings and caches in the plugins' folders, what Orbit Sync remembers in `.git/orbit-sync/`, drafts and views in Obsidian's local storage, tokens in its secret storage. What all devices of a member must agree on, such as what was read, lies in `Collaboration/` with one file for each device. The page [store](contract/store.md) names every place, who writes it, and when it goes.

## Why it is so

1. The shared services run in one plugin. Two copies of the journal or of the tasks would read the same files twice and write at the same time.
2. A missing plugin gives nothing, not a stand-in. A stand-in that says yes would let a plugin write where nobody checked the right. In a vault with a team, a write without an answer is refused.
3. There is one scheduler with milestones. Without it, 10 plugins would each start Git and read files while Obsidian opens, and each would guess with timers when the others are ready.
4. When Orbit Identity cannot read the journal, the team's scope or the tasks, the rest starts anyway, and the failed step is tried again at the next change. One bad file does not switch off the suite until a restart.
5. What two plugins share lies outside the bundles, because Orbit Sync updates one plugin at a time, when the member pauses. Until all are updated, bundles of two builds run side by side and must work with the same scheduler, change bus and stylesheet.
6. The change bus passes changes on once per frame. A pull can change hundreds of files at once; a view then draws once, not once for each file.
7. Every plugin that uses the kit carries the kit's styles, so it looks right also when the others are switched off.
8. Settings, caches and views of one device stay out of Git. Orbit Sync commits a change within seconds and every member gets it, so they would only bring conflicts and traffic.
