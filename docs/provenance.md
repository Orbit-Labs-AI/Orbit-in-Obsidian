# AlphainO, Skills, and PR 23 Provenance & Reuse Boundary

English | [简体中文](provenance.zh-CN.md)

Survey `ag-origin`, 2026-12-29. Governing rules: `PLAN.md` §5 & §6, `USER.md` (2026-12-28 16:49 addition), `library/decisions.md` (00:50).
Companion file-by-file manifest: [`provenance-manifest.csv`](provenance-manifest.csv) (**496 rows**: all **454** tracked files of `Alphainfix/AlphainO@0.0.4` and all **42** changed files of PR 23).

## Executive Verdict

1. **`@beaver/*` and `@alphainz/*` are NOT npm packages** — they are esbuild/TypeScript/Vitest path aliases (`plugin/esbuild.config.mjs:203-206`, `plugin/tsconfig.json:22-25`) pointing into `plugin/shared/`, which is copied from [`Alphainfix/AlphainZ`](https://github.com/Alphainfix/AlphainZ), a direct git fork of [`jlegewie/beaver-zotero`](https://github.com/jlegewie/beaver-zotero) (AGPL-3.0-or-later, **7,456** commits by Joscha Legewie up to fork point `eed144cd`).
2. **173 files inside `plugin/shared/` MUST STAY OUT permanently** (141 byte-for-byte identical git blobs from `beaver-zotero@eed144cd`, 28 modified Beaver files at the same paths, 3 Beaver settings components relocated from `react/components/` with 50%–82% verbatim line overlap, and `src/i18n/zh-CN.ts` translating Beaver UI strings). Alphainfix cannot relicense Joscha Legewie's third-party AGPL-3.0 code under MIT.
3. **42 remaining code files in `plugin/shared/`** (26 in `packages/agent-llm/`, 15 in `packages/agent-ui/`, 1 in `packages/agent-core/src/i18n/translate.ts`) were added by Alphainfix after the Beaver fork inside an AGPL-3.0 repo; **11 of them still import third-party Beaver files** and `TextareaComposer.tsx` shares 17 interface/handler lines with Beaver's `LexicalEditorInput.tsx`. Because Orbit builds on `@earendil-works/pi-durable` and its own UI kit, **all of `plugin/shared/` stays out** unless a file receives both founder clean-room attestation and written MIT consent plus full Beaver decoupling.
4. **No AlphainO release artifact (`main.js`, `styles.css`) may ever be bundled, shipped, or loaded at runtime.** Every GitHub Release (`0.0.1`–`0.0.4`) bundles the 172 Beaver AGPL-3.0 code/CSS files into `main.js` (~1.43 MB) and `styles.css` (~201 KB).
5. **104 self-contained first-party files** in `AlphainO@0.0.4` (`44` in `plugin/src/` outside `comments/`, `20` in `plugin/src/comments/`, `1` `plugin/styles/comments.css`, `39` in `plugin/tests/`) and **71 Beaver/AlphainZ-coupled first-party files** (`50` in `plugin/src/` outside `comments/`, `2` in `plugin/src/comments/`, `2` in `plugin/styles/`, `17` in `plugin/tests/`) were authored by founder `Alphainfix` (co-authored with user `ZyphingFHGS` on 8 of them) and published under `AGPL-3.0-or-later`. Per `PLAN.md` §5, founder-written files (after stripping any Beaver/AlphainZ imports) may be forked on the private `dev.24` branch **only if logged in §7 below**, and **written MIT relicensing consent from Alphainfix is a hard release gate before the repository becomes public or ships a release**.
6. **9 of 10 files in `plugin/skills/` (and the identical 9 files in PR 23)** are byte-for-byte SHA-256 verified copies of `obsidianmd/obsidian-skills@9c9560a8` (v1.2.3, MIT, Copyright (c) 2026 Steph Ango) and are **reusable immediately under MIT** — prefer fetching directly from upstream `obsidianmd/obsidian-skills` (currently v1.2.4, `43d0e1fa`) and preserving `LICENSE`. Exclude the 10th file (`README.md`), which is AlphainO-specific AGPL documentation.
7. **Only `@yhyfhgs` decides whether to close or merge PR #23** (`268481163`, 42 files). The PR as a whole is not cleared for reuse: `assistant-build.mjs` shares 48/97 normalized lines with the AGPL build script, and `assistant-host.js` loads the AGPL and Beaver bundle via `new Function`. The contributor’s written MIT consent covers three named helpers only (§6.1). Two adaptations are recorded in §7. Obtain the nine MIT skill files from upstream (§4.1).

---

## 1. Sources Distinguished: Checkout vs. Upstream Repo vs. Release vs. Skills vs. PR 23

| Source | Exact Ref / Path | Date | Authors | Licence / Composition | Verdict |
| --- | --- | --- | --- | --- | --- |
| **Local checkout** | Local maintainer checkout (archived prior to `0.0.4`) — `HEAD` on `feat/obsidian-skills` (`9e8663f2`); local `main` & `origin/main` at `ae673f90` (`0.0.3`) | 2026-11-27 (`HEAD`), 2026-12-05 (`main`) | `Alphainfix`, `ZyphingFHGS` | `AGPL-3.0-or-later`; working tree is **3 releases stale** (`0.0.1` + PR #1 skills; 111 files / +27,451 lines behind `0.0.4`), and local `main` is 1 release behind `0.0.4`. Clean except `.DS_Store`. | **Do not use as source of truth.** Always cite upstream `0.0.4` (`0b90227d`). Never modify this checkout. |
| **Upstream repository** | `https://github.com/Alphainfix/AlphainO` tag `0.0.4` (`0b90227d71e2b60cc685645e5c64349d6541df23`), 454 tracked files | 2026-12-15 | `Alphainfix` (8 commits), `ZyphingFHGS` (1 commit, PR #1) | Repo root `LICENSE` and `plugin/package.json` declare `AGPL-3.0-or-later`. Mixed provenance: 173 third-party Beaver AGPL files, 42 post-fork AlphainZ files, 175 founder-written files (some on Orbit MIT base), 9 Steph Ango MIT skill files, 1 sole-user file. | **Audited baseline.** Reuse strictly per §4–§5 and `provenance-manifest.csv`. |
| **GitHub Releases** | `Alphainfix/AlphainO/releases` `0.0.1`–`0.0.4` (`main.js` 1,428,481 B, `styles.css` 200,849 B, `manifest.json` 281 B in `0.0.4`) | 2026-11-27 to 2026-12-15 | Built from `esbuild.config.mjs` | **Inseparable AGPL-3.0 composite** bundling `plugin/shared/` (Beaver AGPL code + `beaver.css` + `agent-ui` CSS) + Orbit Comments MIT + Steph Ango MIT + npm MIT/Apache. | **MUST STAY OUT.** Never ship, vend, or execute release bundles (`main.js`/`styles.css`). |
| **Obsidian Skills** | `AlphainO:plugin/skills/*` (10 files) and `PR23:.../assets/obsidian-skills/*` (10 files) | 2026-11-26 upstream, 2026-11-27 added | Steph Ango (`@kepano`); `README.md` by `ZyphingFHGS` | **9 files** (`LICENSE` + `json-canvas`, `obsidian-bases`, `obsidian-markdown` + references) are SHA-256 identical to `obsidianmd/obsidian-skills@9c9560a8` (v1.2.3, **MIT**). The 10th file (`README.md`) is AlphainO-specific text naming AGPL. | **9 files reusable now (MIT)** — prefer fetching fresh from `obsidianmd/obsidian-skills` (v1.2.4 `43d0e1fa`) with `LICENSE`. Drop `README.md`. |
| **PR 23** | `Orbit in Obsidian` `origin/alphainfix/orbit-personal-alphaino` (`268481163537ea170f7be11055b4193f7185ead9`), 42 files (+4,214 / -16) | 2026-12-23 | `Alphainfix` (`Assisted-by: Antigravity:Gemini`) | Unmerged PR on MIT repo; **zero per-file licence headers**. `assistant-build.mjs` copies 49% (48/97 lines) verbatim from AGPL `esbuild.config.mjs` and compiles Beaver AGPL code; `assistant-host.js` runs that 1.4 MB bundle via `new Function`. | The owner decides PR #23. The MIT grant covers three helpers (§6.1), not the build or bundle. |

*Out of scope by charter (`PLAN.md` §6):* Branch `origin/alphainfix/integrate-alphaino` (`5d49bf89`, 2026-12-21) modifies `Obsidian/orbit-team/` (`codex/orbit-team` 0.2.0). Per contract ("Inspect prior survey alphaino, not old codex code"), its source was **not** inspected and must not be reused.

---

## 2. Commit & Authorship History of `Alphainfix/AlphainO`

All **9 commits** in `Alphainfix/AlphainO` (verified in fresh clone of `https://github.com/Alphainfix/AlphainO.git`):

| Commit | Date | Tag | Author | Scope / Provenance Significance |
| --- | --- | --- | --- | --- |
| `ce1b287` | 2026-11-26 | — | `Alphainfix` | Initial AGPL-3.0-or-later import: `plugin/src/`, `plugin/shared/` (copied from `AlphainZ`), `plugin/styles/`, `plugin/tests/`. |
| `77dc572` | 2026-11-26 | `0.0.1` | `Alphainfix` | Restructured under `plugin/`, added `docs/benchmark/` (from AlphainZ synthetic papers), `docs/images/`, CI, READMEs. |
| `712dac0` | 2026-11-26 | — | `Alphainfix` | Website link in `README.md` / `README.zh-CN.md`. |
| `9e8663f` | 2026-11-27 | — | `ZyphingFHGS` | **PR #1** (user Haoyang Ye): added `plugin/skills/` (9 MIT files from `obsidian-skills@9c9560a` + `README.md`), `plugin/src/skills/{index.ts,markdown.d.ts}`, `plugin/tests/skills.test.ts`, small hooks in `main.ts`, `vaultTools.ts`, `parts.tsx`, `zh.ts`, `esbuild.config.mjs`, `vitest.config.ts`, `smoke.cjs`, `vaultTools.test.ts`. |
| `6ac63af` | 2026-12-02 | — | `Alphainfix` | Merged PR #1 from `yhyfhgs/feat/obsidian-skills`. |
| `cfe3c25` | 2026-12-02 | `0.0.2` | `Alphainfix` | Added permissions (`permissions/*`), attachments (`files/*`), compaction (`agent/compaction.ts`), `keptSelection.ts`, Orbit Comments UI port (`comments/{controller,editorExtension,reading,ui/*}`, `styles/comments.css`), Zotero/MCP updates; updated `plugin/src/skills/index.ts` & `plugin/shared/` from `AlphainZ 0.1.82` (`2155a530`). |
| `ce51a77` | 2026-12-02 | — | `Alphainfix` | Noted in README that Orbit Comments' MIT notice is preserved in released `styles.css`. |
| `ae673f9` | 2026-12-05 | `0.0.3` | `Alphainfix` | Added `@` agent asks/inbox (`agents/{asks,inbox,requestTools,settingsSection}.ts`, `comments/{bodyAsks.ts,ui/agentStatus.ts,ui/mentions.ts}`, `clipboard.ts`, tests). |
| `0b90227` | 2026-12-15 | `0.0.4` | `Alphainfix` | Bugfixes to Reading-view comment underlines (`comments/reading.ts`), `imageIndex.ts`, minor polish. |

**External contributors in `AlphainO`:** None besides `Alphainfix` (Orbit founder) and `ZyphingFHGS` (Haoyang Ye, user/project owner) in git commits — **except** embedded third-party code from `jlegewie/beaver-zotero` (in `plugin/shared/`), `obsidianmd/obsidian-skills` (in `plugin/skills/`), and Orbit Labs' own MIT `Orbit Comments 0.1.0-dev.12` (in `plugin/src/comments/` and `plugin/styles/comments.css`).

---

## 3. Dependency & Upstream Chain: `@beaver/*`, `AlphainZ`, `beaver-zotero`, and npm

### 3.1 `plugin/shared/` (`@beaver/*` and `@alphainz/*`) — Forensic Git Trace

`https://github.com/Alphainfix/AlphainZ` shares root commit `92e71114a043f71d4d41e5ab6fbdf0d83680b234` with `https://github.com/jlegewie/beaver-zotero` (AGPL-3.0-or-later). `AlphainZ` forked directly from Joscha Legewie's commit `eed144cd` (2026-08-22; **7,456 commits** by Joscha Legewie, 30 by Claude). Every file in `AlphainO/plugin/shared/` (216 files) traces to `AlphainZ 0.1.82` (`2155a530`, 2026-12-02) except a 2-line update to `src/i18n/zh-CN.ts` in `0.0.3`:

| `plugin/shared/` Breakdown | Files | Provenance Evidence | Status |
| --- | ---: | --- | --- |
| `packages/agent-core/src/**` (exact Beaver blob or path) | 41 | **27** byte-identical git blobs to `beaver-zotero@eed144cd`; **14** at exact Beaver paths modified in `AlphainZ`. | **MUST STAY OUT** (third-party AGPL-3.0) |
| `packages/agent-ui/src/**` (exact Beaver blob, path, or relocated) | 130 | **114** byte-identical git blobs to `eed144cd` (incl. 104 icon SVGs, primitives, composer utils); **13** modified at exact Beaver paths (incl. `theme/*.css`, `ContextMenu`, `SearchMenu`, `Tooltip`, `host/types.ts`); **3** relocated from Beaver `react/components/` (`CustomInstructionsSection.tsx` 50%, `ProgressBar.tsx` 80%, `SettingsElements.tsx` 82% verbatim line overlap). | **MUST STAY OUT** (third-party AGPL-3.0) |
| `addon/content/styles/beaver.css` | 1 | Exact Beaver path at `eed144cd`, modified in `AlphainZ`; header explicitly reads *"Beaver's Zotero stylesheet"*. | **MUST STAY OUT** (third-party AGPL-3.0) |
| `src/i18n/zh-CN.ts` (5,077 lines) | 1 | Chinese translation of Beaver + AlphainZ UI strings (incl. `.beaveraction`, Zotero UI); derivative of Beaver's English copy. | **MUST STAY OUT** (derivative of third-party AGPL-3.0) |
| `packages/agent-llm/src/**` | 26 | Added by `Alphainfix` post-fork in `AlphainZ` (`src/services/llm/*` in `0.1.78`, moved to `packages/agent-llm/` in `0.1.81`). **5 files import Beaver `@beaver/agent-core`** (`customEndpoints`, `prefs`, `providerOverrides`, `visionProbe` runtime; `modelChoices` type). Published under AGPL-3.0 in a Beaver fork. | **VERIFY BEFORE REUSE / STAY OUT** (unneeded: Orbit uses `pi-durable`) |
| `packages/agent-ui/src/{conversation,settings,composer,icons,i18n}/*` (post-fork) | 15 | Added by `Alphainfix` post-fork (`TextareaComposer.tsx`, `BulletListIcon.tsx`, `conversation/*` [7], `settings/{ConversationViewSection,OllamaGuide,ProviderCards,RunLimitsSection,host}` [5], `i18n/index.ts`). **6 import third-party Beaver files** (`TextareaComposer`, `workStream`, `ConversationViewSection`, `OllamaGuide`, `ProviderCards`, `RunLimitsSection`); `TextareaComposer.tsx` shares 17 lines with Beaver's `LexicalEditorInput.tsx`. | **VERIFY BEFORE REUSE / STAY OUT** (unneeded: Orbit builds own UI) |
| `packages/agent-core/src/i18n/translate.ts` | 1 | Added by `Alphainfix` in `AlphainZ 0.1.80` (`6033beef`), 50 lines, no Beaver imports, inside AGPL fork. | **VERIFY BEFORE REUSE / STAY OUT** |
| `plugin/shared/README.md` | 1 | AlphainO documentation describing `shared/`. | **DO NOT REUSE** (AlphainO doc) |
| **Total `plugin/shared/`** | **216** | **173 MUST STAY OUT**, **42 VERIFY / STAY OUT**, **1 doc** | **Rule: Zero files from `plugin/shared/` enter Orbit.** |

**Warning on newer `AlphainZ` / future `AlphainO` (> 0.0.4):** `AlphainZ` also contains **MuPDF** (AGPL-3.0), **SentenceX** (MIT), and after 2026-12-15 merged two PRs by third-party contributor **Kit Leong** (`4fdf4439`, `955e1f84`, 2026-12-19/26); newer `beaver-zotero` adds **Indra OCR** (AI Pubs Open RAIL-M, use-restricted). None of these appear in `AlphainO@0.0.4`, but **never pull newer `AlphainZ` or `AlphainO` commits without a fresh provenance audit**.

### 3.2 npm Dependencies (`plugin/package.json` & `plugin/package-lock.json`)

Audited all **233** resolved entries in `AlphainO/plugin/package-lock.json` (0 copyleft / unknown licenses):
- **15 direct `devDependencies`**: `@codemirror/language`, `@lexical/react`, `@types/node`, `@types/react`, `@types/react-dom`, `esbuild`, `jotai`, `jsdom`, `lexical`, `obsidian`, `react`, `react-dom`, `vitest` (**MIT**); `fake-indexeddb`, `typescript` (**Apache-2.0**).
- **All 233 resolved lockfile entries**: 218 `MIT`, 4 `Apache-2.0`, 3 `ISC`, 2 `MIT-0`, 2 `BSD-2-Clause`, 2 `BSD-3-Clause`, 1 `BlueOak-1.0.0`, 1 `CC0-1.0`.
- Note: `lexical` and `@lexical/react` exist only for typechecking Beaver's unused `LexicalEditorInput.tsx` (`plugin/shared/README.md`); Orbit does not need them.

---

## 4. Complete File-Group Reuse Inventory (454 AlphainO + 42 PR 23 = 496 Files)

Exact per-file paths, commits, authors, coupling, and notes live in [`provenance-manifest.csv`](provenance-manifest.csv).

### 4.1 Reusable Immediately Under MIT (No Alphainfix Consent Needed)

| Area | Count | Paths | Evidence & Rule |
| --- | ---: | --- | --- |
| Obsidian Skills (MIT) | 9 | `plugin/skills/{LICENSE,json-canvas/{SKILL.md,references/EXAMPLES.md},obsidian-bases/{SKILL.md,references/FUNCTIONS_REFERENCE.md},obsidian-markdown/{SKILL.md,references/{CALLOUTS,EMBEDS,PROPERTIES}.md}}` (identical 9 files in PR 23) | Verified SHA-256 identical to `obsidianmd/obsidian-skills@9c9560a8` (v1.2.3, Copyright (c) 2026 Steph Ango, MIT). **Prefer fetching upstream `obsidianmd/obsidian-skills` directly** (v1.2.4 `43d0e1fa`) and preserving its `LICENSE` file. |
| Sole-user ambient declaration | 1 | `plugin/src/skills/markdown.d.ts` | 6 lines, authored solely by `ZyphingFHGS` in `9e8663f`, never edited by `Alphainfix`. |

### 4.2 First-Party Founder-Written — Self-Contained (`reusable-with-founder-consent`: 104 files)

Zero `@beaver/*` / `@alphainz/*` imports. Authored by `Alphainfix` (co-authored with `ZyphingFHGS` on `zh.ts` and `tests/smoke/smoke.cjs`). Currently published under `AGPL-3.0-or-later`. May be forked/adapted on private `dev.24` branches per `PLAN.md` §5 **only if recorded in §7**, and **blocked from public release until Alphainfix provides written MIT consent**:

- **`@` agent asks & outbox (6 files)**: `plugin/src/agents/{asks.ts,inbox.ts,settingsSection.ts}`, `plugin/src/comments/{bodyAsks.ts,ui/agentStatus.ts,ui/mentions.ts}` — highest-value reusable logic (CodeMirror syntax-tree `@` detection, line-completion idle timer, A2A ask state machine, push retry/withdrawal).
- **Permissions & edit safety checks (2 files)**: `plugin/src/permissions/{checks.ts,policy.ts}` — risky-rewrite guards, claim/already-applied checks, policy resolution.
- **Selection & context (3 files)**: `plugin/src/context/{editorContext.ts,keptSelection.ts,readingSelection.ts}` — live kept-selection highlight and Reading-view selection capture.
- **Diff & inline edit review (2 files)**: `plugin/src/edits/{diff.ts,review.ts}`.
- **Attachments (1 file)**: `plugin/src/files/attachments.ts`.
- **Zotero / AlphainZ client & MCP helpers (3 files)**: `plugin/src/zotero/client.ts`, `plugin/src/mcp/{readOnly.ts,settingsSection.ts}`.
- **Obsidian-side search & storage (10 files)**: `plugin/src/search/{chunker.ts,idbStore.ts,imagePrep.ts,imageStore.ts,index.ts,keyword.ts,paths.ts,store.ts,text.ts,types.ts}`. *(Note: `ag-index` is already building Orbit's own passage engine.)*
- **Small Obsidian UI/runtime helpers (20 files)**: `plugin/src/{clipboard.ts,dataFolder.ts,icon.ts,settingsTab.ts,zh.ts}`, `plugin/src/agent/{explain.ts,nodeFetch.ts,systemPrompt.ts}`, `plugin/src/settings/confirm.ts`, `plugin/src/view/{ChatView.tsx,Icon.tsx,Markdown.tsx,NoTooltip.tsx,commentEntry.ts,drafts.ts,markdownFixes.ts,menuLayer.tsx,noTitles.ts,time.ts,viewType.ts}`.
- **Orbit Comments port + Alphainfix deltas (18 files: 17 in `plugin/src/comments/` + `plugin/styles/comments.css`)**:
  - **14 files carry Orbit Labs' MIT notice** (ported from Orbit Comments `0.1.0-dev.12`): 13 in `plugin/src/comments/` (`anchor.ts`, `controller.ts`, `editorExtension.ts`, `reading.ts`, `ui/{discussion,dom,draft,liveEditor,margin,popover,ranges,render,toolbar}.ts`) plus `plugin/styles/comments.css`.
  - **4 files reimplement Orbit's comment format/views without team features**: `journal.ts`, `store.ts`, `CommentsView.tsx`, `ui/types.ts`.
  - **Crucial rule**: Orbit already owns `Obsidian/orbit-comments/` in `orbit-collab` under MIT. **Do NOT overwrite Orbit's MIT comments code with AlphainO's AGPL-modified port.** Only take specific Alphainfix fixes/extensions (e.g., `reading.ts` underline fix from `0.0.4`, `bodyAsks.ts`, `ui/mentions.ts`, `ui/agentStatus.ts`) if logged under §7 and covered by Alphainfix's MIT consent.
- **Self-contained tests (39 files)**: `plugin/tests/*` with zero `@beaver/*` / `@alphainz/*` imports (see manifest).

### 4.3 First-Party Founder-Written — Coupled to Beaver/AlphainZ (`reusable-with-founder-consent-decouple`: 71 files)

Authored by `Alphainfix` (co-authored with `ZyphingFHGS` on `main.ts`, `skills/index.ts`, `tools/vaultTools.ts`, `view/parts.tsx`, `tests/skills.test.ts`, `tests/vaultTools.test.ts`), **but import `@beaver/*` or `@alphainz/*` or reference `beaver.css` tokens**:

- **20 `plugin/src/` files with third-party Beaver RUNTIME imports** (must strip all Beaver UI/core/i18n imports before any reuse): `agent/runTurn.ts`, `i18n.ts`, `runtime.ts`, `settings/{LongConversationsSection,ModelChoiceSection,NoteSearchSection,PermissionsSection,SettingsPage}.tsx`, `view/{ChangeCards,ChatApp,CompactionMarker,ConversationOutline,IndexStatusButton,LayerContextMenu,LayerSearchMenu,RecentChats,ThreadListPanel,chips,parts}.tsx`, `view/turns.ts`. *(In practice, rebuild Orbit's UI on Orbit's own design system and `pi-durable` rather than stripping Beaver React components.)*
- **6 `plugin/src/` files with third-party Beaver TYPE-ONLY imports** (`@beaver/agent-core/{agents/types,types/models}`): `agent/{compaction,models,quote}.ts`, `permissions/records.ts`, `store/conversations.ts`, `view/chatContent.ts`. Replace type imports with Orbit's own types if adapted.
- **26 `plugin/src/` files importing ONLY post-fork AlphainZ `@beaver/agent-llm/*` or `agent-ui/{conversation/turns,settings/host,i18n}`**: `agent/{provider,tools}.ts`, `agents/requestTools.ts`, `comments/{CommentRail.tsx,tools.ts}`, `edits/tool.ts`, `files/tool.ts`, `main.ts`, `mcp/server.ts`, `permissions/gate.ts`, `search/{embedder,imageIndex,noteIndex}.ts`, `settings.ts`, `settings/{embedding,obsidianHost,ollama}.ts`, `skills/index.ts`, `tools/{createNote,imageTools,noteMetaTools,vaultTools}.ts`, `view/ModelButton.tsx`, `zotero/{index,result,tools}.ts`. Decouple from `agent-llm` types/helpers (most only import `type ToolDispatcher` / `type ToolSchema`) before adapting.
- **2 stylesheets coupled to Beaver CSS**: `plugin/styles/obsidian-theme.css` (maps Obsidian variables onto Beaver's `agent-ui-tokens.css` contract) and `plugin/styles/alphaino.css` (references `beaver.css` rules at lines 119, 317, 765). **Do not copy into Orbit's design system.**
- **17 tests** in `plugin/tests/` importing `@beaver/*` (8 import Beaver core/UI; 9 import `agent-llm`).

### 4.4 Excluded files and the three PR #23 exceptions

| Category | Count | Files | Rule |
| --- | ---: | --- | --- |
| **Must stay out — third-party AGPL** | **174** (AO) + **2** (PR 23) | 173 Beaver/derivative files in `plugin/shared/`, root `LICENSE`; PR 23 `assistant-build.mjs` & `assistant-host.js`. Also all GitHub Release bundles (`main.js`, `styles.css`). | **NEVER copy, vendor, bundle, or load at runtime.** |
| **Verify before reuse (stays out)** | **82** (AO) | 42 post-fork `plugin/shared/` files; 40 `docs/{benchmark,images}/` assets. | **Stays out.** Rebuild behavioral rules clean-room, or obtain written clean-room attestation + MIT consent + Beaver decoupling first. |
| **Written MIT consent** | **3** (PR #23) | `src/{zotero-bridge,edit-review,kept-selection}.js` in `plugins/orbit-assistant/` at `268481163`. | §6.1 covers these files alone. Retain `Co-authored-by` credit and log each adaptation in §7. |
| **Do not reuse — AlphainO config/docs & obsolete PR 23** | **13** (AO) + **28** (PR 23) | 11 AlphainO root/build configs (`esbuild.config.mjs`, `tsconfig.json`, `vitest.config.ts`, `package*.json`, `manifest.json`, `README*`, `ci.yml`, `.gitignore`), 2 AlphainO docs (`shared/README.md`, `skills/README.md`); 25 retired `orbit-personal` CJS files + 2 defective files (`body-asks.js`, `image-index.js`) + 1 copied `skills/README.md` in PR 23. | **Do not reuse.** |

---

## 5. Practical Guidance for Zone `agent` Designers & Builders

1. **Default to clean-room original code** for the kernel/worker (`pi-durable`), search/passage index (`ag-index`), UI (`ag-face` on Orbit's design system), and store — this avoids release-gate coupling altogether and fixes AlphainO's architectural defects (`survey/alphaino.md` §7).
2. **Highest-value founder-written candidates if forking code** (all in §4.2 / type-decoupled §4.3, zero Beaver runtime):
   - `plugin/src/comments/bodyAsks.ts` + `plugin/src/agents/{asks,inbox}.ts` (CodeMirror syntax-tree `@` detection & A2A ask lifecycle — adapt to Orbit's anchors and kernel run model);
   - `plugin/src/permissions/{policy,checks,gate}.ts` (risky-rewrite threshold, claim & already-applied checks — decouple 1 `ToolDispatcher` type);
   - `plugin/src/context/{keptSelection,readingSelection}.ts` (kept selection highlight & Reading-view selection);
   - `plugin/src/zotero/{client,tools}.ts` (localhost-only AlphainZ MCP bridge with redirect refusal & read-only filter — decouple `ToolSchema`/`untilAborted`);
   - `plugin/src/tools/{vaultTools,createNote,noteMetaTools}.ts` (tool schemas & refusal wording — decouple 2 type imports);
   - `plugin/src/skills/index.ts` (co-authored by user + Alphainfix — decouple 1 `ToolSchema` type; fetch the 9 MIT skills themselves straight from `obsidianmd/obsidian-skills`).
3. **Hard boundary**: Any PR in `dev.24` that copies or adapts even one function from `AlphainO` MUST:
   - import **zero** symbols, types, CSS classes, or tokens from `plugin/shared/`, `@beaver/*`, `@alphainz/*`, or `beaver.css`;
   - record the exact source path, commit (`0b90227d`), target path in `Obsidian/orbit/`, and author in **§7 Adapted-File Ledger** of this document.

---

## 6. Release Gate for Zone `repo` (`@coord-repo` / `coord-repo-2`)

**Blocking prerequisite before making `Orbit-Labs-AI/Orbit-in-Obsidian` public OR publishing any `0.1.0-dev.24` release artifact** (`PLAN.md` §5, GitHub issue `#42`):

1. **Written MIT consent from Alphainfix (conditional on §7 Ledger being non-empty):**
   - If **any** file is recorded in §7 (adapted from `AlphainO` or PR 23's AlphainO-derived helpers), obtain a signed/archived written statement from **Alphainfix** (`github.com/Alphainfix`, `120306167+Alphainfix@users.noreply.github.com`) explicitly granting Orbit Labs permission to relicense and distribute under the **MIT License** every listed path from `Alphainfix/AlphainO` (citing commit `0b90227d`, and `PR #23` commit `268481163` if used) and confirming those files contain no third-party code owned by Joscha Legewie / Beaver.
   - Store the consent record reference (e.g., PR/issue comment URL or signed commit/file approved by the user) in the release checklist for issue `#42`.
   - **Archived written MIT consent (2026-12-29, PR #23 comment `#issuecomment-8173720791`):** `@Alphainfix` confirmed in `https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/pull/23#issuecomment-8173720791` that `plugins/orbit-assistant/src/zotero-bridge.js`, `plugins/orbit-assistant/src/edit-review.js`, and `plugins/orbit-assistant/src/kept-selection.js` contain zero Beaver or other third-party code, granted Orbit Labs MIT license permission (use, modify, distribute, and adapted versions), agreed to modular migration into `next` (#24) with `Co-authored-by` attribution, and left PR #23 closing/merging to `@yhyfhgs`. *(Note: covers those 3 PR #23 files; any other AlphainO AGPL file adapted into `Obsidian/orbit/` still requires explicit consent + §7 entry.)*
   - **If written consent is NOT obtained before public release**, every file in §7 must be replaced with a clean-room implementation before flipping repository visibility or tagging a release.
2. **Automated provenance guard checks (recommended for `repo/guards` or release verification):**
   - **Zero third-party AGPL contamination**: fail if `Obsidian/orbit/` or build scripts reference `@beaver/`, `@alphainz/`, `beaver.css`, `alphainz-root`, `ALPHAINZ_PACKAGES`, `ALPHAINO_DIR`, `assistant-runtime.js`, or load a plugin bundle via `new Function`.
   - **Zero AGPL/copyleft npm packages** in root `package-lock.json` (verify licenses on release).
   - **Third-party MIT attribution preserved**: if `obsidianmd/obsidian-skills` files are bundled in `Obsidian/orbit/`, verify Steph Ango's MIT `LICENSE` notice is shipped in source and preserved in the built output/notices.
   - **Ledger completeness check**: every commit/PR citing `AlphainO` in commit message or review must either state *"clean-room from behavior only"* or appear in §7 below.
3. **PR #23 is for `@yhyfhgs` alone to decide.** The consent in §6.1 allows modular reuse of the three named files. It does not authorize anyone else to close or merge the PR. Leave `alphainfix/integrate-alphaino` out.

---

## 7. Adapted-File Ledger (Dev.24 Active Tracking)

Two adaptations from PR #23 are recorded below: `kept-selection.js` and `edit-review.js`. The consent in §6.1 also covers `zotero-bridge.js`; consent alone is not evidence of an adaptation. For every additional adaptation from PR #23 or `Alphainfix/AlphainO@0.0.4`, add a row in the same PR with its origin, target, attribution and consent reference.

| Target Path in `Obsidian/orbit/` | Source Path in `AlphainO` | Source Commit | Provenance Class | Beaver Imports Stripped? | PR / Branch | MIT Consent Recorded? |
| --- | --- | --- | --- | --- | --- | --- |
| `Obsidian/orbit/src/modules/alphaino/kept-passage.ts` | `Obsidian/orbit-personal/plugins/orbit-assistant/src/kept-selection.js` (PR #23; CSS Highlight helpers adapted) | `268481163` (PR #23) | Alphainfix-original (MIT consent) | N/A (zero Beaver code) | `agent/chat-shelf` | Yes (`PR #23 #issuecomment-8173720791`, 2026-12-29) |
| `Obsidian/orbit/src/shared/rewrite.ts` | `Obsidian/orbit-personal/plugins/orbit-assistant/src/edit-review.js` (PR #23; rewrite-risk thresholds and line-multiset check adapted) | `268481163` (PR #23) | Alphainfix-original (MIT consent) | N/A (zero Beaver code) | `agent/own-tools` | Yes (`PR #23 #issuecomment-8173720791`, 2026-12-29) |

---

## 8. Evidence, Method & Gaps

- **Directly verified from git/disk (2026-12-29)**:
  - Fresh public clone of `https://github.com/Alphainfix/AlphainO.git` (all 9 commits, tags `0.0.1`–`0.0.4`, all 454 files at `0b90227d`).
  - Public GitHub Releases API for `Alphainfix/AlphainO` (verified release dates & asset byte sizes for `0.0.1`–`0.0.4`).
  - Bare blobless public clones of `https://github.com/Alphainfix/AlphainZ.git` and `https://github.com/jlegewie/beaver-zotero.git` (verified shared root `92e71114`, fork point `eed144cd`, author commit counts, git blob SHA-1 matches, path/rename traces, line overlap on relocated settings files, `THIRD_PARTY_NOTICES.md`, and post-0.0.4 Kit Leong commits).
  - Public clone of `https://github.com/obsidianmd/obsidian-skills.git` (verified SHA-256 identity of all 9 skill files against commit `9c9560a8` and checked latest tag `1.2.4` `43d0e1fa`).
  - Local read-only inspection of the local maintainer checkout (archived prior to `0.0.4`: `HEAD` `9e8663f2`, `main` `ae673f90`) and of the local Orbit working repository (PR 23 commit `268481163` and `orbit-collab` `Obsidian/orbit-comments/`).
  - Programmatic license audit of all 233 entries in `AlphainO/plugin/package-lock.json`.
- **Gaps / what could not be proven from git alone**:
  1. `AlphainZ` release commits `26377dca` (`0.1.78`) and `47abf3d5` (`0.1.81`) are squashed commits; while git history proves the 42 post-fork files in `plugin/shared/` did not exist at those paths in `beaver-zotero@eed144cd`, git alone cannot prove zero lines were adapted from deleted Zotero-only Beaver files — hence all 42 remain `verify-before-reuse` (stays out).
  2. Branch `origin/alphainfix/integrate-alphaino` (`5d49bf89`) targets `Obsidian/orbit-team/` and was intentionally not inspected per `PLAN.md` §6.
  3. Built `main.js` / `styles.css` release downloads were not downloaded; their composite AGPL+Beaver contents were proven directly from `plugin/esbuild.config.mjs` (which bundles `@beaver/*` and `beaver.css`) plus release asset metadata (1.43 MB / 201 KB).
  4. This is a technical provenance and license-boundary audit, not formal legal counsel.

---

## 9. Confirmation by the Project Owner

On 2026-12-30 at 03:31 (UTC+8) the project owner confirmed this list. The question, as it was put to him in the conversation with coord-zone12-3: "**仓库公开之前**，AlphainO 代码来源的清单需要你签字确认。" (Before the repository becomes public, the list of where AlphainO's code comes from needs your signed confirmation.) His answer: "确认" (Confirmed). Entered by the coordinator of zone agent from the record of that conversation; the lead read the same words there (#22969).

It covers this list as it stood at that time, with the two adapted files of section 7. It does not cover two things:

- **Making the repository public.** That stays a decision of its own.
- **The form of the consent in section 6.1.** By its content the comment of `@Alphainfix` on pull request #23 covers both adapted files: for `kept-selection.js` and `edit-review.js` it allows use, change and distribution under MIT of "该文件及其改写版本" (the file and its adapted versions). But it ends with "Written by Antigravity on behalf of @Alphainfix." The owner was not asked whether that is enough, or whether Alphainfix should confirm it himself. This has to be decided before the repository becomes public.
