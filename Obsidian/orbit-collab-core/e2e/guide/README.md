# Guide screenshots

The members' guide in TeamHub (`知识与指南/TeamHub 工作指南/新手指南.md`) shows each feature in a screenshot whose steps
are marked with numbered badges. `e2e/guide.mjs` makes these pictures in the isolated end-to-end environment and
writes them with a manifest, `guide.json`, from which the page's blocks are written. This page is for agents who add a
shot, update the pictures after a build, or change the page.

## Running

From `Obsidian/orbit-collab-core`, with a free block of ten debug ports:

```sh
ORBIT_E2E_PORT_BASE=9760 node e2e/guide.mjs --list                      # shots in page order: id, area, device, title
ORBIT_E2E_PORT_BASE=9760 node e2e/guide.mjs --out <folder>              # every shot
ORBIT_E2E_PORT_BASE=9760 node e2e/guide.mjs --out <folder> --only a,b   # just these shots; the manifest keeps the rest
ORBIT_E2E_PORT_BASE=9760 node e2e/guide.mjs --out <folder> --theme dark # Obsidian's dark theme
node e2e/guide.mjs --markdown --out <folder> [--only a,b]               # the page's blocks from the manifest
```

A run builds this checkout with `build.mjs --out` (through `env.mjs`, fixture `teamhub`), starts two isolated
Obsidian instances (`maint`, the maintainer 林知远, and `bob1`, the member 周小满), seeds the team, takes the chosen
shots and removes everything again; it takes about two minutes. Without `--out` the pictures go to a new temporary
folder that the run prints. A folder inside a vault (any parent holding `.obsidian`) or inside the TeamHub checkout is
refused, so the pictures never land in a vault by accident; the coordinating agent copies them into TeamHub. The
teardown lines must say `gone=true portClosed=true` for both devices; the exit code is 1 when a shot failed or
teardown could not be verified. After a run, check that no Obsidian process with your port base is left:
`ps -axo command= | grep "remote-debugging-port=<base>"`.

The harness rules of `docs/testing.md` apply: the instances never touch the user's Obsidian, banners are recorded, the
clipboard is stubbed, and Orbit Projects talks only to `mock-github.mjs` on `127.0.0.1` with a token that exists only
there.

## What the environment holds

- `vault.mjs`: an invented team (轻舟, a shared calendar app) in TeamHub's folder shape: a requirements note, weekly
  meeting notes, a release checklist with a GitHub link card, a sprint log and an agent research page that wait for
  bob's review, and pages in every function folder. Its Git history is three weeks of saves by both members, dated
  from the day of the run, so dates in the pictures are always current. It also sets Obsidian's theme, the core
  plugins and Identity's member root (`团队/`), so no first start writes a team file.
- `seed.mjs`: what members do with the plugins, through their own APIs on the device of the member who does it:
  display names, folder owners, thirteen tasks with priorities, due dates and a parent with subtasks, a vote with three
  options in the meeting note, the two review requests, a comment thread with two replies, the project binding and
  bob's connection to the stand-in, whiteboard positions, and then, after bob's last visit, a mention and two edits by
  the maintainer. It returns the IDs and paths that shots use (`seed.tasks`, `seed.pages`, `seed.thread`, …).
- Obsidian runs in Chinese (`ui.mjs` `useLanguage`), as members' devices do; the Orbit plugins follow Identity's
  language setting, Chinese by default.

## A shot

Each area file in `shots/` exports a list of shots, in page order (`shots/index.mjs` lists the areas):

```js
{
  id: 'task-new', title: '新建任务和关系', device: 'bob1',
  prepare: async ctx => { /* open what the picture shows, as a member would */ },
  cleanup: async ctx => { /* optional: put back what prepare changed */ },
  steps: [ { target: S.title, text: '写任务标题，下面可以写说明。' }, … ],   // two to five
  clip: S.dialog,                                                          // the region of the picture
  hide: ['.status-bar'],                                                   // optional: taken out while capturing
}
```

The areas are the page's topics, in its order: `start` (first-run guide, display name, status bar), `panes`,
`mentions`, `comments`, `votes`, `tasks` (Board, task dialogs, the task to-do, whiteboard), `notify`, `activity`,
`changes`, `sync`, `access` (folder owners), `projects` and `cards`. A build that changes one feature regenerates the
shots of its area.

- `ctx` holds `host` (the device), `hosts`, `env`, `seed` and `cal` (the run's dates). `ui.mjs` drives the window
  with real input: `click`, `rightClick`, `hover`, `drag`, `press`, `type`, `command`, `openNote`, `editorAfter`,
  `editorSelect`, `layout` (which sidebars are open), `waitFor`, and `holdSync` with `noteText` / `putNoteText` for a
  shot that types into a note and must leave it as it was. A shot sets up everything it needs itself, so that
  `--only` gives the same picture as a full run.
- A target is a CSS selector, a function `$ => element | [elements] | rect` that runs in the page with the helpers
  of `page.mjs` (`$.q`, `$.text`, `$.label`, `$.viewEl`, `$.pane`, `$.modal`, `$.menu`, `$.menuItem`, `$.row`,
  `$.field`, `$.passage`, `$.textRect`, `$.rect`), or `byText(selector, text)` from `ui.mjs`. Functions are
  serialized: they see only their argument and page globals.
- Keep every selector of a file in its `S` object at the top. Prefer what survives a redesign: a command ID, a view
  type, an `aria-label`, a `data-` attribute, or the visible name of a control (which the step text quotes anyway).
  Use a class name only where nothing else names the element, and say so in the comment above `S`.
- `clip` is a target, `'window'`, a fixed `{ x, y, width, height }`, or `{ target, extend }`; `extend` adds pixels on
  each side (a number or `{ top, right, bottom, left }`, negative to trim). `{ extend }` alone grows the steps' own
  union. The picture also grows to hold every ring and badge.
- `hide` lists selectors of things that are not what the picture teaches and would lie over it, such as Obsidian's
  floating status bar over the end of a short note or a passing notice; they are taken out (`display: none`) only
  while the picture is taken. Tooltips and notices are always hidden then.
- A step's `text` is the Chinese sentence of the page. Quote names exactly as the interface shows them: take them
  from `locales/*.js` or the plugin's string table, and look at the picture. `badge` may force a side (`left`,
  `right`, `top`, `bottom`, the four corners, or `inside-…`); without it the badge goes to the first corner or side
  that is inside the picture, off text and icons, and clear of every other target and badge.

When a target is missing, the shot fails with `shot <id>, step <n> (<text>): target not found: <target>` and a picture
of the whole window in `<out>/.failed/`; the previous image and its manifest entry stay. Nothing is written for a
failed shot.

## Updating after a build

1. `--list` shows each shot's area. Run the shots of the areas the build changed with `--only` into the folder that
   holds the current pictures (or a copy of it), so the manifest keeps the other shots.
2. A failure names the step whose target moved: fix the selector at the top of that shot file, not the page.
3. Look at every new picture (the Read tool shows a PNG) before it replaces the old one:
   - the badges are numbered in the order of the steps and each sits next to the control its step names, not on it,
     not on another badge and not on the text that the step is about;
   - the ring encloses that control and nothing else, and nothing that the picture needs is clipped at its edge;
   - the content is the team's (no test data, no `127.0.0.1`, no English where members see Chinese), and no dialog,
     menu or tooltip of another shot is left over;
   - the step texts still match what the picture shows (names, order, what a click does);
   - the PNG stays small: crop to the feature (`clip`, `extend`), not the whole window.
4. Check the badges in the other theme once in a while (`--theme dark` into another folder).

## From the manifest to the page

`guide.json` lists every shot in page order: `id`, `area`, `title`, `file`, `width`, `height` (pixels), `bytes`,
`dpr`, `device`, `theme` and the ordered `steps`. The guide page has one section per topic; each shot of the topic
appears there as one block: a sentence of the page's own, then the image, linked relatively as
`![<title>](../../Attachments/知识与指南/新手指南/<id>.png)`, then the steps as a numbered list in the manifest's order,
so step *n* is badge *n*. `--markdown` prints these blocks. A shot's block is found in the page by its image file
name. When the steps of a shot change, replace the numbered list under its image; when a shot is added, add its block
to the section of its area. The coordinating agent copies the PNG files into TeamHub's
`Attachments/知识与指南/新手指南/` and registers them in the attachment manifest.

## Iterating on a shot

`--watch` keeps the environment after the shots and serves requests from `<out>/.requests/`: a file
`<name>.json` holding `{ "shots": ["id", …] }` imports the shot files and `page.mjs` again and retakes those shots,
`{ "probe": "/abs/path/probe.mjs" }` runs the module's default export with `{ hosts, env, seed, out, sleep, install }`
(useful to read the DOM of a surface), and `{ "quit": true }` tears down. The answer appears as
`<name>.answer.json`. Changes to `ui.mjs`, `annotate.mjs`, `seed.mjs` or `vault.mjs` need a new run. End a watch run
with `quit` and check the teardown lines. A signal (Ctrl-C) still stops the instances (host.mjs) but leaves the
environment folder that the run printed; remove it with `node e2e/env.mjs destroy <root>`.
