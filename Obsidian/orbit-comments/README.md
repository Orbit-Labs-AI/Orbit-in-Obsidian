# Orbit Comments

English | [简体中文](README.zh-CN.md)

> **Development acceptance is incomplete.** An isolated Obsidian 1.14.4 check on 2026-10-20 covered the current build: margin notes in Live Preview and Reading view, underline lanes, draft notes with the `@` picker, and the comment service handover to Identity. IME input, themes other than the default light theme, Windows, real two-device sync and large journals remain unverified. See the [verification record](../../docs/orbit-upgrade-verification.md).

Markdown document and selected-range discussions for desktop Obsidian, shown as sticky notes in a **margin beside the text** and listed in the **right sidebar**, with selection actions, member-colored stacked underlines, Like/Dislike reactions and centralized **Orbit Board → Posts** integration. Orbit Comments also owns the suite's comment service and renders every discussion thread: Board and Decisions show their task, mention and decision threads through it. **0.0.1 is an initial unreleased implementation**, not a Community Plugins listing. Install the current matching Identity build and update the other installed Orbit plugins together; older builds do not understand the additive comment fields or Identity's comment provider slot.

## Requirements and installation

- **Obsidian desktop 1.5.0+** and matching [Orbit Identity](../orbit-identity/README.md) API v1 with `api.registerCommentsProvider`. Comments registers its comment service there, so Identity's `api.comments` (version 1) exists only while both are enabled. Identity requires a local Git-root vault and GitHub noreply Git email for writes. This is attribution, not authentication. Mobile is unsupported.
- Board and Decisions are optional; Comments works without either. They need Comments for every comment control: without it, their cards and rows show no comment button, and task details, the decision dialog and Posts show "Enable Orbit Comments to read and write comments." All discussions share the same journal.
- Building/testing requires **Node.js 22.19+**, the sibling core/Identity/Board/Decisions sources and Bash for the installer. No package downloads, model calls or runtime dependency installation are needed. Editor integration requires Obsidian's own `@codemirror/view` and `@codemirror/state` modules as host externals, registered with `registerEditorExtension`; never install or bundle another CodeMirror copy.

From the repository root:

```sh
node Obsidian/orbit-collab-core/build.mjs
bash Obsidian/orbit-comments/install.sh /absolute/path/to/test-vault
```

Only install into an authorized vault. Close Obsidian or disable the plugin before replacement. The installer copies **`main.js`, `manifest.json`, `styles.css`** into the existing vault's `.obsidian/plugins/orbit-comments/`; it preserves other files, rejects linked source/configuration/plugin/target files, and neither enables plugins nor changes notes, Git or sync configuration. Existing regular distribution files are replaced; back them up yourself if rollback is needed. The three-file copy is not atomic.

An existing custom configuration folder is supported:

```sh
bash Obsidian/orbit-comments/install.sh /absolute/path/to/test-vault .custom-obsidian
```

Manual installation uses the same three files in `<vault>/<config>/plugins/orbit-comments/`. The source adapter or shared core alone is not installable. Preserve installation links and local configuration; prefer stable copied builds to a branch-switching checkout. Enable Identity first, then **Orbit Comments** in **Settings → Community plugins**. Installation does not grant publication/deployment authorization.

## Use

The suite defaults to Simplified Chinese; select English in Identity's local Language setting. Stored text, identifiers and paths do not change with locale. The controls below use English labels.

1. Review Identity's exclusions and shared watched folders before indexing. Safe Markdown is automatically monitored, including ordinary prose with no tasks or mentions.
2. Open a Markdown note. Its threads appear as sticky notes in the margin ([Margin notes](#margin-notes)). The margin header's **Open the comments list**, the **Comments (count)** bubble (shown while no margin is visible), the ribbon icon and **Open document comments** open the sidebar list. The sidebar follows opened documents; **All threads** lists every thread, including detached threads and other documents. The count is unresolved document threads, not individual replies.
3. In source mode or Live Preview, select text. **Comment on selection** appears immediately beside the selection without right-clicking or taking focus, including pointer selection and Shift+arrow selection. Activate it or use the suggested **Mod+Shift+M** shortcut (**Cmd+Shift+M** on macOS, **Ctrl+Shift+M** elsewhere); change conflicting bindings in Obsidian's Hotkeys settings. The original offsets/text/file are retained before toolbar focus and rechecked before capture. If the note has unsaved edits, capturing saves it and rescans first; if the file, the text or your identity changes during that wait, the capture is cancelled. Multiple disjoint selections are not supported. The editor context menu remains an alternative; an empty command selection captures the whole document. **Comment on active document** always captures the whole note.
4. In Reading view, selection also reveals the action immediately. Exact subranges are accepted only when the entire rendered section's text equals its saved source section. Transformed Markdown, math, embeds or uncertain DOM boundaries show **Use source mode for exact selection** and refuse capture; no phrase search or fuzzy offset guess occurs. **Comment on this passage** appears beside a rendered section while you hover or focus it (always on devices without hover) and deliberately captures its complete saved **source Markdown section**. Stale renders are rejected; sections over the range limit require narrower source selection.
5. With a visible margin, capturing opens a draft note beside the selection, with a short quotation. Type your comment and select **Post comment** or press **Mod+Enter**; the draft becomes the new thread's note. **Cancel** or **Escape** closes the draft and keeps your text for the next draft on this note. Without a visible margin (margin off, a narrow pane, or Reading view without a margin), capturing opens the right sidebar even when it is collapsed: review the captured path/quotation in its compose section, type your comment and select **Post document comment** or press **Mod+Enter**. **Escape** or **Cancel capture (keep text)** drops the capture and keeps your text. Capture is not a write. Typing `@` in a composer opens the member picker; its **@All** row (`@所有人` in Chinese) inserts `@all`, which mentions every member. The composer, replies and edits use **Obsidian's own Markdown editor in Live Preview**, so formulas, lists, code and links render as you type; hosts without that editor fall back to a text area with a live native preview. Saved comments use Obsidian's Markdown and LaTeX renderer; only the newest completed render is displayed, and superseded/closed renders unload their Component resources. Own edits/soft-deletion and **Resolve thread / Reopen thread** reuse the same discussion component as Board and Decisions. Only a root comment's author can resolve/reopen it; this never changes tasks, document properties or voting.
6. **Open source** opens only the proven document. A uniquely attached range opens at its source line; detached or ambiguous ranges never jump to a guessed occurrence. The native source editor remains the place to edit Markdown.
7. For an external rename/replacement or detached thread, capture the intended current document/range, select **All threads**, select the original thread, then explicitly use **Attach selected thread to this passage**. Only the thread author can reattach; its topic UUID, replies and old anchor history stay intact. Reattachment never rewrites source Markdown.

| Command | Behavior |
| --- | --- |
| `Open document comments` | Open/reuse the right-sidebar ItemView for the current note. |
| `Comment on active document` | Stage a whole-document anchor for review, without saving a comment. |
| `Comment on selected source text` | Suggested `Mod+Shift+M`; stage the original saved selection (or activate the current Reading selection action). |

The sidebar also lists the task, mention and decision threads of the note. Its kind filter, **All threads**, **Document threads**, **Tasks and mentions** or **Decision threads**, narrows the list, and **Open in Board** / **Open decision** jump to the record. Opening a thread that the filter hides switches it back to **All threads**.

Board's **Posts** aggregates document, task, mention/request and decision discussions from the same journal. Member filters include topic participants, comment authors and unambiguous textual mentions; text search includes topic/source labels and nondeleted, conflict-free comment text. Missing topics remain visible as unavailable discussions, except those whose source moved into the archive. **Open comment view** opens the thread in the Comments sidebar; **Open source** returns to the proven source. Board/Decisions do not need to open a second comment database.

### Margin notes

- In Live Preview, Source mode and Reading view, each unresolved thread on the note (resolved ones too with **Show resolved**) shows as a sticky note in the margin beside its passage: the author's avatar and alias in their member color, the relative time, the first comment rendered as Markdown and LaTeX (about four lines), the reply count, Like/Dislike totals and a resolved badge. Whole-document threads come first. Notes stack without overlapping. Detached and ambiguous threads get no note; the margin header counts them.
- Hover a note to highlight its underline, and hover an underline to highlight its note. Click a note, press Enter on it, or click its underline to expand the full thread in place: replies, your own edit and delete, resolve, reactions and the live composer. Escape or the fold button collapses it and keeps your draft until the plugin unloads.
- The margin header shows **Comments (count)**, **{count} need attention** for detached or ambiguous threads (opens the sidebar list), **Comment on the whole document**, **Open the comments list** and **Show resolved**. With the margin visible, the header replaces the floating **Comments (count)** bubble.
- **Width.** When the pane has room to the right of the text, for example with readable line length on, the margin uses it. Otherwise, in panes at least 640 px wide, the text column moves aside. In narrower panes, small count markers appear at the right edge; a marker opens its thread in the sidebar, and an open draft moves into the sidebar composer with its text.
- While you type unsaved edits, underlines and notes stay with their text: they follow the last proven ranges through each edit. This is display only; capture and writes still check the saved source.
- In Reading view, a note aligns with the rendered section that holds its passage, or exactly with the passage when the section's rendered text equals its source. Inside list items, headings, quotes or formatted text, the passage has no underline and its note aligns with the section (the exact-section rule of step 4).
- An expanded note currently shows the author line twice: in the note header and in the thread row.

### Settings

**Settings → Orbit Comments**, stored only in this device's `<config>/plugins/orbit-comments/data.json`. Keep that file out of shared sync. Changes apply at once.

| Setting | Default | Behavior |
| --- | --- | --- |
| **Comments in the margin** | On | Sticky notes beside the text in Live Preview, Source mode and Reading view. When off, the floating **Comments (count)** bubble and the sidebar remain. |
| **Margin width** | 280 px | From 220 to 400 px, in steps of 10. A narrower pane moves the text aside or shows small markers instead. |
| **Show resolved threads** | Off | Keep resolved threads as notes in the margin; the header's **Show resolved** toggles the same setting. The sidebar list always shows them. |

Missing or invalid values fall back to their defaults.

### Placement, underlines and reactions

- Task, mention, decision and Posts discussions open inline directly under their card, also inside task-detail and decision dialogs. Document and range threads expand in place in their margin note, or inline in the Comments sidebar. There is no popup, floating panel or backdrop; clicking the comment button again collapses a thread and keeps its unsent draft. Replies form an indented thread, and each comment shows avatar and alias in the member's color, relative time and an edited marker, with reply, edit, delete, resolve and reactions on hover.
- Attached unresolved document ranges use the same member color as avatars and mention pills. Each distinct nondeleted, conflict-free author in a thread (including replies) gets a lane. Overlapping ranges are partitioned and their lanes stacked, not overwritten. CM6 decorations cover source/Live Preview; Reading overlays require the exact section mapping above. Detached, ambiguous, stale, excluded and resolved ranges have no marks. Underlines do not rewrite Markdown. Whole-document threads have no text range to underline. Clicking an editor underline expands its margin note when the margin is visible, otherwise it opens and expands that thread in the sidebar; the caret stays in the note either way. Use the sidebar for other overlapping threads. Many lanes can increase editor line spacing.
- Every available, nondeleted, conflict-free comment offers **Like AND Dislike**. Choose one; choosing the active reaction again withdraws it to `neutral`. One actor-owned `reaction` record per comment/member holds the value. Reactions never edit the comment or anyone else's reaction. Counts include one conflict-free nonneutral reaction per member; duplicate events/records do not add votes. Concurrent identical choices converge; different choices are excluded until that actor explicitly resolves or withdraws after review. Comment, topic, source and own-reaction revisions are checked. Reactions are not decision ballots or notification acknowledgement.

## Scope and automatic indexing

Comments uses Identity's **existing** workspace scanner and `Agent/collaboration/settings.json`, not a new broader scope. New scopes use `watchedFolders: [""]` (the whole safe Markdown vault) and exclude `templates`, `attachments`, `tools`, `memory`, `guides`, `materials`, `collaboration`, `Agent/templates` and `Agent/attachments`. **Explicit existing include/exclude lists are unchanged.** Board can configure them. Managed task documents retain the existing inclusion rules; other collaboration storage is not arbitrary document input.

Hidden, traversal, private/archive names, protected physical paths, Identity local exclusions and available Obsidian ignore rules remain blocking. A thread whose document moved into the archive (an `Archive` segment or Obsidian's Excluded files) no longer shows in the sidebar, its counts or Posts; its journal entries stay. Archived notes offer no comment action. Invalid scope/local settings and journal/workspace diagnostics stop writes rather than restoring broad defaults. The scanner caps at **5,000 files, 1 MiB per source**, with its existing 10,000-item bound. It follows create/modify/delete/rename events; Identity owns journal polling at five seconds/focus. `api.comments.refresh({scan:true})` explicitly rescans. No synchronization transport is added.

Document metadata and bindings are in-memory derived data. Plain documents do not need a task or comment to be discovered, and **document commenting never adds an anchor/frontmatter marker to an arbitrary source**. Existing task/mention discussions retain their separately documented, explicit persistent-ID pinning behavior.

## Anchors, revisions and failures

- Each document thread has an immutable UUID equal to its root comment ID (`documentId`). Paths are locators, never thread identity. Parent/topic IDs cannot be changed by editing a reply.
- Root anchors record the source path, full raw SHA-256, normalized-text hash, optional **already-existing** `orbit_document_id`, and whole-document or range kind. Ranges use zero-based **UTF-16 offsets** in BOM-stripped, LF-normalized source, a quotation of at most **4,000 code units**, and up to **64 code units** of context on each side.
- An unchanged source hash proves the captured offsets. After changes, only a unique exact quotation with unchanged context is attached. Missing text/context is **detached**; duplicate quotations are **ambiguous**, never nearest-match. Whole-document threads remain attached only while document identity is proven.
- Within one session, bindings follow the **same actual TFile** through safe renames and edits. Deletion/replacement does not transfer identity by path reuse. After a reload or on another device, a thread binds to the page with its unique pre-existing `orbit_document_id` when it has one (duplicates are ambiguous), otherwise to the page at its captured path, even after that page changed, so replies keep working. This binds the page only: a range still attaches only to its unique exact quotation with unchanged context, otherwise it shows as detached or ambiguous. A rename that this device did not see (offline or on another device) can therefore require explicit owner reattachment. No whole-vault fuzzy/content-based rename guessing occurs.
- Writes recheck captured actor/provider, source object/path, current scope, source/editor hash, topic/parent revisions and own-comment heads before journal append. A selection capture saves and rescans newer editor text itself; for replies and edits, save newer editor text first. These are local guards, **not an atomic transaction with concurrent external filesystem/Git writes**.
- Resolved roots reject new replies until reopened. Editing/soft-deleting comments preserves historical text/replies. Conflict resolution retains every version; unsupported conflicts or a missing source stay read-only until reviewed. A lost host response may follow a successful append: query before retrying, since there is no request-ID deduplication.

Drafts live only in memory. Sidebar drafts survive refresh, collapse and filtering while that sidebar remains open; drafts of margin notes and draft notes survive collapsing and cancelling until the plugin unloads. Provider/actor changes block submitting an old capture until explicitly recaptured. Closing the view, disabling a plugin, restarting or reloading loses unsaved drafts. There is no draft recovery file. If the topic, source or your identity changes while you write a reply, a short notice with **Review latest topic (keep draft)** appears and posting waits until you review; your text is kept. A new document capture instead needs recapture.

Margin notes look like Word or PDF sticky notes, but this is **not Microsoft Word comments**, tracked changes or a `.docx` adapter. Margin notes, inline threads, a sidebar directory, source bubbles and proven-range underlines are the actual implementation. The embedded composer is detected at runtime from Obsidian's own editor; its text-area fallback offers a live preview but no editor extensions or Live Preview editing. Reading-view transformed sections require source selection for precise ranges. Host rendering/plugins govern Markdown links/embeds and any resource access.

## API and storage

This plugin owns the comment service (`CommentsService`) and registers it in Identity's provider slot, `api.registerCommentsProvider`, on load, when Identity loads or changes, and before its own API calls; it unregisters on unload. Identity serves it as `api.comments.query/capture/add/edit/resolve/reattach/open/revision/location/documents/react/reactions`. Without Orbit Comments, `api.comments` is `null` and `comment.*` requests answer "Enable Orbit Comments to use comments." Reacquire `app.plugins.plugins["orbit-identity"]?.api` for each operation. [CONTRACT.md](../orbit-collab-core/CONTRACT.md#document-comments-and-consumer-api) defines exact fields and required revisions.

This plugin's own `api` (version 1, a new object on every load) has thin proxies (`query`, `topics`, `capture`, `add`, `edit`, `resolve`, `reattach`, `react`, `reactions`), `renderDiscussion(parent, options)` and `openDiscussion(options)` for Board and Decisions, and `api.open({path?,topicId?,focus?})`. It triggers `orbit-comments:ready` once its service is registered and layout is ready, and `orbit-comments:unload` while unloading, so Board and Decisions render their threads again. A path-only call opens the sidebar directory; a `topicId` reveals the sidebar, selects that thread and expands it inline, returning a function that collapses it. A legacy `anchor` option is accepted and ignored. `comment.react` requires `id`, `value` (`like`, `dislike`, `neutral`), current own-reaction `expectedHeads` (`[]` initially), `expectedCommentHeads` and topic/source revisions; `comment.reactions` returns counts/own state. `comment.*` JSON requests use Identity's existing local Agent bridge. Do not cache the provider or fabricate hashes/heads.

All task, mention, decision and document replies use **`Agent/collaboration/events/`**, with the existing causal journal and legacy `.orbit-collab/events/` compatibility. Additive `documentId`, `anchor`, `resolved` fields and the actor-owned `reaction` kind leave old events byte-exact. Reaction IDs are `<comment UUID>--<login>` and their immutable events share the same journal capacities. No second comment store or source-comment projection is created for arbitrary documents; the only local file is the device-local settings file described under [Settings](#settings). Journal limits remain 64 KiB/event, 10,000 events, 1,000 events/entity. Old consumers fail closed on new fields: update installed consumers together.

The journal contains logins, comment versions, paths and quoted source/context. Existing workspace indexes/history can contain watched text too. Excluding/deleting a source, resolving/deleting a comment or uninstalling does not erase Git/history/backups. Configure exclusions **before** scanning and avoid sensitive text. No credentials, network transport, telemetry, model calls, avatar downloads or automatic Git operations are provided by Comments. Notifications are a separate consumer of these records, not delivery guaranteed by this plugin. Git identity and local ownership checks are not ACLs; repository editors can forge records.

## Development and verification

From the repository root, without installing dependencies or a live plugin:

```sh
node Obsidian/orbit-collab-core/build.mjs
node Obsidian/orbit-collab-core/build.mjs --check
npm --prefix Obsidian/orbit-comments run check
node --test Obsidian/orbit-collab-core/test/*.test.cjs Obsidian/orbit-identity/test/*.test.cjs
node --test scripts/release-policy.test.mjs
```

The package `check` script syntax-checks every adapter module, including `margin.js` and `settings.js`, and the installer. Offline fixtures cover safe scope/path exclusion, source drift and replacement races, duplicate/missing anchors, rename/reload proof, ownership/revision checks, reaction merge/withdrawal/counts, overlap lanes/colors, exact Reading mapping, pointer/keyboard selection, inline thread placement, native-render call/race cleanup, initial composition, all three topic types, drafts/lifecycle and Board aggregation. DOM and CM fixtures exercise contracts, not a real host, and use the text-area composer fallback rather than Obsidian's embedded editor; standalone focused checks are `node --test Obsidian/orbit-collab-core/test/comments.test.cjs Obsidian/orbit-collab-core/test/comment-ui.test.cjs`. They use synthetic vaults; existing installer tests use temporary fixtures only. Run against integrated current sources; no guide promises a fixed passing count. LSP in a syntax-only environment is not type checking. Margin layout, draft notes and the settings tab have no offline fixtures. An isolated Obsidian 1.14.4 session on 2026-10-20 checked margin notes in Live Preview (wide and reserve modes) and Reading view, stacked underline lanes, a draft note with the `@` picker and inline math, and the provider handover when Comments is disabled and enabled again; see the [verification record](../../docs/orbit-upgrade-verification.md). **IME input in notes and composers, themes other than the default light theme, Windows, the compact mode, multi-device sync and performance with large journals remain unverified.** Do not use private vaults or paid models for acceptance.

Release-policy registration and authorized publication remain separate gates; this initial version is unreleased.

## Uninstall and license

Save needed drafts, disable Comments and close Obsidian, then remove only `<config>/plugins/orbit-comments/` (only the link for a linked installation); its `data.json` holds only the local margin settings. Keep Identity/other consumers if needed, all source Markdown, `Agent/collaboration/` and legacy events. Without Comments, Identity's `api.comments` is `null` and Board and Decisions show no comment controls. Removing the plugin does not erase comments/history or change Git configuration. Shared-history cleanup requires separate coordinated authorization.

[MIT](../../LICENSE) © 2026 Orbit Labs contributors. See [CHANGELOG.md](CHANGELOG.md).
