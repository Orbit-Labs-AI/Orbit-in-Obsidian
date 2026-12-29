# AlphainO、Skills 与 PR 23 的来源及复用边界

[English](provenance.md) | 简体中文

调查 `ag-origin`，2026-12-29。适用规则：`PLAN.md` §5 与 §6、`USER.md`（2026-12-28 16:49 补充）、`library/decisions.md`（00:50）。
逐文件配套清单：[`provenance-manifest.csv`](provenance-manifest.csv)（**496 行**：`Alphainfix/AlphainO@0.0.4` 的全部 **454** 个受跟踪文件，以及 PR 23 的全部 **42** 个改动文件）。

## 执行结论

1. **`@beaver/*` 与 `@alphainz/*` 不是 npm 包**——它们是 esbuild/TypeScript/Vitest 的路径别名（`plugin/esbuild.config.mjs:203-206`、`plugin/tsconfig.json:22-25`），指向 `plugin/shared/`；该目录复制自 [`Alphainfix/AlphainZ`](https://github.com/Alphainfix/AlphainZ)，而后者是 [`jlegewie/beaver-zotero`](https://github.com/jlegewie/beaver-zotero) 的直接 Git 分叉（AGPL-3.0-or-later，截至分叉点 `eed144cd`，Joscha Legewie 共有 **7,456** 次提交）。
2. **`plugin/shared/` 内有 173 个文件必须永久排除**（141 个与 `beaver-zotero@eed144cd` 逐字节相同的 Git blob，28 个位于相同路径但经修改的 Beaver 文件，3 个从 `react/components/` 迁移、逐行重合度 50%–82% 的 Beaver 设置组件，以及翻译 Beaver 界面文案的 `src/i18n/zh-CN.ts`）。Alphainfix 无法把 Joscha Legewie 的第三方 AGPL-3.0 代码改以 MIT 重新许可。
3. **`plugin/shared/` 内其余 42 个代码文件**（`packages/agent-llm/` 26 个、`packages/agent-ui/` 15 个、`packages/agent-core/src/i18n/translate.ts` 1 个）由 Alphainfix 在分叉 Beaver 之后添加于 AGPL-3.0 仓库内；**其中 11 个仍导入第三方 Beaver 文件**，`TextareaComposer.tsx` 与 Beaver 的 `LexicalEditorInput.tsx` 有 17 行接口/处理逻辑重合。由于 Orbit 基于 `@earendil-works/pi-durable` 与自有 UI 套件构建，**整个 `plugin/shared/` 一律排除**，除非某个文件同时取得创始人净室声明、书面 MIT 同意并彻底解除 Beaver 耦合。
4. **任何 AlphainO 发布产物（`main.js`、`styles.css`）都不得被打包、分发或运行时加载。** 每个 GitHub Release（`0.0.1`–`0.0.4`）都把 172 个 Beaver AGPL-3.0 代码/CSS 文件打进 `main.js`（约 1.43 MB）与 `styles.css`（约 201 KB）。
5. **`AlphainO@0.0.4` 中 104 个自包含第一方文件**（`comments/` 之外的 `plugin/src/` `44` 个、`plugin/src/comments/` `20` 个、`plugin/styles/comments.css` `1` 个、`plugin/tests/` `39` 个）与 **71 个与 Beaver/AlphainZ 耦合的第一方文件**（`comments/` 之外的 `plugin/src/` `50` 个、`plugin/src/comments/` `2` 个、`plugin/styles/` `2` 个、`plugin/tests/` `17` 个）由创始人 `Alphainfix` 编写（其中 8 个与用户 `ZyphingFHGS` 共同署名），并按 `AGPL-3.0-or-later` 发布。根据 `PLAN.md` §5，创始人编写的文件（剥离所有 Beaver/AlphainZ 导入后）可以在私有 `dev.24` 分支上分叉**但只有记入下文 §7 才允许**，并且**在仓库公开或发布版本之前，取得 Alphainfix 的书面 MIT 重新许可同意是硬性发布闸门**。
6. **`plugin/skills/` 的 10 个文件中有 9 个（以及 PR 23 中相同的 9 个）** 经 SHA-256 逐字节验证，是 `obsidianmd/obsidian-skills@9c9560a8`（v1.2.3，MIT，Copyright (c) 2026 Steph Ango）的副本，**可立即按 MIT 复用**——最好直接从上游 `obsidianmd/obsidian-skills` 获取（当前 v1.2.4，`43d0e1fa`）并保留 `LICENSE`。排除第 10 个文件（`README.md`），它是 AlphainO 专属的 AGPL 文档。
7. **只有 `@yhyfhgs` 能决定关闭还是合并 PR #23**（`268481163`，42 个文件）。整个 PR 并未获准复用：`assistant-build.mjs` 有 48/97 行规范化文本与 AGPL 构建脚本相同，`assistant-host.js` 通过 `new Function` 加载 AGPL 与 Beaver 打包产物。贡献者的书面 MIT 同意只覆盖三个具名辅助文件（§6.1）。§7 记录了两项改编。九个 MIT skill 文件请从上游获取（§4.1）。

---

## 1. 区分来源：本地检出、上游仓库、发布产物、Skills 与 PR 23

| 来源 | 精确引用 / 路径 | 日期 | 作者 | 许可 / 组成 | 结论 |
| --- | --- | --- | --- | --- | --- |
| **本地检出** | 本地维护者检出（早于 `0.0.4` 归档）——`HEAD` 位于 `feat/obsidian-skills`（`9e8663f2`）；本地 `main` 与 `origin/main` 位于 `ae673f90`（`0.0.3`） | 2026-11-27（`HEAD`）、2026-12-05（`main`） | `Alphainfix`、`ZyphingFHGS` | `AGPL-3.0-or-later`；工作树**落后 3 个发布版本**（`0.0.1` 加 PR #1 skills；落后 `0.0.4` 111 个文件 / +27,451 行），本地 `main` 也落后 `0.0.4` 1 个版本。除 `.DS_Store` 外干净。 | **不要作为事实基准。** 始终引用上游 `0.0.4`（`0b90227d`）。绝不修改该检出。 |
| **上游仓库** | `https://github.com/Alphainfix/AlphainO` 标签 `0.0.4`（`0b90227d71e2b60cc685645e5c64349d6541df23`），454 个受跟踪文件 | 2026-12-15 | `Alphainfix`（8 次提交）、`ZyphingFHGS`（1 次提交，PR #1） | 仓库根 `LICENSE` 与 `plugin/package.json` 声明 `AGPL-3.0-or-later`。混合来源：173 个第三方 Beaver AGPL 文件、42 个分叉后的 AlphainZ 文件、175 个创始人编写文件（部分基于 Orbit MIT 代码）、9 个 Steph Ango MIT skill 文件、1 个仅用户编写的文件。 | **审计基线。** 严格按 §4–§5 与 `provenance-manifest.csv` 复用。 |
| **GitHub Releases** | `Alphainfix/AlphainO/releases` `0.0.1`–`0.0.4`（`main.js` 1,428,481 B、`styles.css` 200,849 B、`0.0.4` 中 `manifest.json` 281 B） | 2026-11-27 至 2026-12-15 | 由 `esbuild.config.mjs` 构建 | **不可分割的 AGPL-3.0 复合体**，打包了 `plugin/shared/`（Beaver AGPL 代码 + `beaver.css` + `agent-ui` CSS）、Orbit Comments MIT、Steph Ango MIT 与 npm MIT/Apache 代码。 | **必须排除。** 绝不分发、内置或执行发布产物（`main.js`/`styles.css`）。 |
| **Obsidian Skills** | `AlphainO:plugin/skills/*`（10 个文件）与 `PR23:.../assets/obsidian-skills/*`（10 个文件） | 上游 2026-11-26，添加于 2026-11-27 | Steph Ango（`@kepano`）；`README.md` 由 `ZyphingFHGS` 编写 | **9 个文件**（`LICENSE` 加 `json-canvas`、`obsidian-bases`、`obsidian-markdown` 及其参考材料）与 `obsidianmd/obsidian-skills@9c9560a8`（v1.2.3，**MIT**）的 SHA-256 完全一致。第 10 个文件（`README.md`）是点名 AGPL 的 AlphainO 专属文本。 | **9 个文件可立即复用（MIT）**——最好从 `obsidianmd/obsidian-skills`（v1.2.4 `43d0e1fa`）直接重新获取并带上 `LICENSE`。丢弃 `README.md`。 |
| **PR 23** | `Orbit in Obsidian` `origin/alphainfix/orbit-personal-alphaino`（`268481163537ea170f7be11055b4193f7185ead9`），42 个文件（+4,214 / -16） | 2026-12-23 | `Alphainfix`（`Assisted-by: Antigravity:Gemini`） | MIT 仓库上未合并的 PR；**每文件均无许可头**。`assistant-build.mjs` 逐字照搬 AGPL `esbuild.config.mjs` 的 49%（48/97 行）并编译 Beaver AGPL 代码；`assistant-host.js` 通过 `new Function` 运行那个 1.4 MB 打包产物。 | PR #23 由项目负责人决定。MIT 授权只覆盖三个辅助文件（§6.1），不覆盖构建脚本或打包产物。 |

*按章程（`PLAN.md` §6）不在范围内：* 分支 `origin/alphainfix/integrate-alphaino`（`5d49bf89`，2026-12-21）修改了 `Obsidian/orbit-team/`（`codex/orbit-team` 0.2.0）。按合同（“检查早先的 alphaino 调查，而不是旧的 codex 代码”），其源码**未被检查**且不得复用。

---

## 2. `Alphainfix/AlphainO` 的提交与作者历史

`Alphainfix/AlphainO` 的全部 **9 次提交**（在 `https://github.com/Alphainfix/AlphainO.git` 的全新克隆中验证）：

| 提交 | 日期 | 标签 | 作者 | 范围 / 来源意义 |
| --- | --- | --- | --- | --- |
| `ce1b287` | 2026-11-26 | — | `Alphainfix` | 初始 AGPL-3.0-or-later 导入：`plugin/src/`、`plugin/shared/`（复制自 `AlphainZ`）、`plugin/styles/`、`plugin/tests/`。 |
| `77dc572` | 2026-11-26 | `0.0.1` | `Alphainfix` | 重组到 `plugin/` 下，加入 `docs/benchmark/`（来自 AlphainZ 合成论文）、`docs/images/`、CI、各 README。 |
| `712dac0` | 2026-11-26 | — | `Alphainfix` | `README.md` / `README.zh-CN.md` 中的网站链接。 |
| `9e8663f` | 2026-11-27 | — | `ZyphingFHGS` | **PR #1**（用户 Haoyang Ye）：加入 `plugin/skills/`（来自 `obsidian-skills@9c9560a` 的 9 个 MIT 文件加 `README.md`）、`plugin/src/skills/{index.ts,markdown.d.ts}`、`plugin/tests/skills.test.ts`，以及 `main.ts`、`vaultTools.ts`、`parts.tsx`、`zh.ts`、`esbuild.config.mjs`、`vitest.config.ts`、`smoke.cjs`、`vaultTools.test.ts` 中的小幅挂钩。 |
| `6ac63af` | 2026-12-02 | — | `Alphainfix` | 合并来自 `yhyfhgs/feat/obsidian-skills` 的 PR #1。 |
| `cfe3c25` | 2026-12-02 | `0.0.2` | `Alphainfix` | 加入权限（`permissions/*`）、附件（`files/*`）、压缩（`agent/compaction.ts`）、`keptSelection.ts`、Orbit Comments 界面移植（`comments/{controller,editorExtension,reading,ui/*}`、`styles/comments.css`）、Zotero/MCP 更新；从 `AlphainZ 0.1.82`（`2155a530`）更新 `plugin/src/skills/index.ts` 与 `plugin/shared/`。 |
| `ce51a77` | 2026-12-02 | — | `Alphainfix` | 在 README 中注明 Orbit Comments 的 MIT 声明保留在发布的 `styles.css` 中。 |
| `ae673f9` | 2026-12-05 | `0.0.3` | `Alphainfix` | 加入 `@` agent 询问/发件箱（`agents/{asks,inbox,requestTools,settingsSection}.ts`、`comments/{bodyAsks.ts,ui/agentStatus.ts,ui/mentions.ts}`、`clipboard.ts` 及测试）。 |
| `0b90227` | 2026-12-15 | `0.0.4` | `Alphainfix` | 阅读视图评论下划线（`comments/reading.ts`）、`imageIndex.ts` 修复及少量打磨。 |

**`AlphainO` 的外部贡献者：** Git 提交中除 `Alphainfix`（Orbit 创始人）与 `ZyphingFHGS`（Haoyang Ye，用户/项目负责人）外没有其他人——**除了**嵌入的第三方代码：来自 `jlegewie/beaver-zotero`（位于 `plugin/shared/`）、`obsidianmd/obsidian-skills`（位于 `plugin/skills/`），以及 Orbit Labs 自己的 MIT `Orbit Comments 0.1.0-dev.12`（位于 `plugin/src/comments/` 与 `plugin/styles/comments.css`）。

---

## 3. 依赖与上游链条：`@beaver/*`、`AlphainZ`、`beaver-zotero` 与 npm

### 3.1 `plugin/shared/`（`@beaver/*` 与 `@alphainz/*`）——Git 取证追踪

`https://github.com/Alphainfix/AlphainZ` 与 `https://github.com/jlegewie/beaver-zotero`（AGPL-3.0-or-later）共享根提交 `92e71114a043f71d4d41e5ab6fbdf0d83680b234`。`AlphainZ` 直接分叉自 Joscha Legewie 的提交 `eed144cd`（2026-08-22；Joscha Legewie **7,456 次提交**，Claude 30 次）。`AlphainO/plugin/shared/` 的全部 216 个文件都可追溯到 `AlphainZ 0.1.82`（`2155a530`，2026-12-02），只有 `src/i18n/zh-CN.ts` 在 `0.0.3` 有一处 2 行更新：

| `plugin/shared/` 构成 | 文件数 | 来源证据 | 状态 |
| --- | ---: | --- | --- |
| `packages/agent-core/src/**`（与 Beaver blob 或路径完全相同） | 41 | **27** 个与 `beaver-zotero@eed144cd` 逐字节相同的 Git blob；**14** 个位于 Beaver 原路径但在 `AlphainZ` 中被修改。 | **必须排除**（第三方 AGPL-3.0） |
| `packages/agent-ui/src/**`（与 Beaver blob、路径相同或迁移） | 130 | **114** 个与 `eed144cd` 逐字节相同的 Git blob（含 104 个图标 SVG、基础组件、输入框工具）；**13** 个位于 Beaver 原路径但被修改（含 `theme/*.css`、`ContextMenu`、`SearchMenu`、`Tooltip`、`host/types.ts`）；**3** 个从 Beaver `react/components/` 迁移（`CustomInstructionsSection.tsx` 50%、`ProgressBar.tsx` 80%、`SettingsElements.tsx` 82% 逐行重合）。 | **必须排除**（第三方 AGPL-3.0） |
| `addon/content/styles/beaver.css` | 1 | 在 `eed144cd` 中是 Beaver 原路径，`AlphainZ` 中经修改；文件头明确写着 *“Beaver's Zotero stylesheet”*。 | **必须排除**（第三方 AGPL-3.0） |
| `src/i18n/zh-CN.ts`（5,077 行） | 1 | Beaver 加 AlphainZ 界面文案的中文翻译（含 `.beaveraction`、Zotero 界面）；是 Beaver 英文文案的衍生作品。 | **必须排除**（第三方 AGPL-3.0 衍生作品） |
| `packages/agent-llm/src/**` | 26 | 分叉后由 `Alphainfix` 在 `AlphainZ` 中加入（`0.1.78` 中的 `src/services/llm/*`，`0.1.81` 移到 `packages/agent-llm/`）。**5 个文件导入 Beaver `@beaver/agent-core`**（运行时用 `customEndpoints`、`prefs`、`providerOverrides`、`visionProbe`；类型用 `modelChoices`）。在 Beaver 分叉中以 AGPL-3.0 发布。 | **复用前须核实 / 排除**（不需要：Orbit 使用 `pi-durable`） |
| `packages/agent-ui/src/{conversation,settings,composer,icons,i18n}/*`（分叉后） | 15 | 分叉后由 `Alphainfix` 加入（`TextareaComposer.tsx`、`BulletListIcon.tsx`、`conversation/*` [7]、`settings/{ConversationViewSection,OllamaGuide,ProviderCards,RunLimitsSection,host}` [5]、`i18n/index.ts`）。**6 个导入第三方 Beaver 文件**（`TextareaComposer`、`workStream`、`ConversationViewSection`、`OllamaGuide`、`ProviderCards`、`RunLimitsSection`）；`TextareaComposer.tsx` 与 Beaver 的 `LexicalEditorInput.tsx` 有 17 行重合。 | **复用前须核实 / 排除**（不需要：Orbit 自建界面） |
| `packages/agent-core/src/i18n/translate.ts` | 1 | `Alphainfix` 在 `AlphainZ 0.1.80`（`6033beef`）中加入，50 行，无 Beaver 导入，位于 AGPL 分叉内。 | **复用前须核实 / 排除** |
| `plugin/shared/README.md` | 1 | 描述 `shared/` 的 AlphainO 文档。 | **不复用**（AlphainO 文档） |
| **`plugin/shared/` 合计** | **216** | **173 必须排除**、**42 核实 / 排除**、**1 文档** | **规则：`plugin/shared/` 中的文件一个都不进入 Orbit。** |

**关于更新的 `AlphainZ` / 未来 `AlphainO`（> 0.0.4）的警告：** `AlphainZ` 还包含 **MuPDF**（AGPL-3.0）、**SentenceX**（MIT），并且在 2026-12-15 之后合并了第三方贡献者 **Kit Leong** 的两个 PR（`4fdf4439`、`955e1f84`，2026-12-19/26）；更新的 `beaver-zotero` 加入了 **Indra OCR**（AI Pubs Open RAIL-M，使用受限）。`AlphainO@0.0.4` 中没有这些内容，但**未经全新来源审计，绝不拉取更新的 `AlphainZ` 或 `AlphainO` 提交**。

### 3.2 npm 依赖（`plugin/package.json` 与 `plugin/package-lock.json`）

审计了 `AlphainO/plugin/package-lock.json` 的全部 **233** 个解析条目（0 个 copyleft / 未知许可）：
- **15 个直接 `devDependencies`**：`@codemirror/language`、`@lexical/react`、`@types/node`、`@types/react`、`@types/react-dom`、`esbuild`、`jotai`、`jsdom`、`lexical`、`obsidian`、`react`、`react-dom`、`vitest`（**MIT**）；`fake-indexeddb`、`typescript`（**Apache-2.0**）。
- **全部 233 个锁文件条目**：218 个 `MIT`、4 个 `Apache-2.0`、3 个 `ISC`、2 个 `MIT-0`、2 个 `BSD-2-Clause`、2 个 `BSD-3-Clause`、1 个 `BlueOak-1.0.0`、1 个 `CC0-1.0`。
- 注意：`lexical` 与 `@lexical/react` 仅用于类型检查 Beaver 未使用的 `LexicalEditorInput.tsx`（`plugin/shared/README.md`）；Orbit 不需要它们。

---

## 4. 完整文件组复用清单（AlphainO 454 个 + PR 23 42 个 = 496 个文件）

精确的逐文件路径、提交、作者、耦合情况与备注见 [`provenance-manifest.csv`](provenance-manifest.csv)。

### 4.1 可按 MIT 立即复用（无需 Alphainfix 同意）

| 区域 | 数量 | 路径 | 证据与规则 |
| --- | ---: | --- | --- |
| Obsidian Skills（MIT） | 9 | `plugin/skills/{LICENSE,json-canvas/{SKILL.md,references/EXAMPLES.md},obsidian-bases/{SKILL.md,references/FUNCTIONS_REFERENCE.md},obsidian-markdown/{SKILL.md,references/{CALLOUTS,EMBEDS,PROPERTIES}.md}}`（PR 23 中相同的 9 个文件） | 已验证与 `obsidianmd/obsidian-skills@9c9560a8`（v1.2.3，Copyright (c) 2026 Steph Ango，MIT）SHA-256 完全一致。**最好直接从上游 `obsidianmd/obsidian-skills` 获取**（v1.2.4 `43d0e1fa`）并保留其 `LICENSE` 文件。 |
| 仅用户编写的环境声明 | 1 | `plugin/src/skills/markdown.d.ts` | 6 行，仅由 `ZyphingFHGS` 在 `9e8663f` 编写，从未被 `Alphainfix` 修改。 |

### 4.2 第一方创始人所写——自包含（`reusable-with-founder-consent`：104 个文件）

零 `@beaver/*` / `@alphainz/*` 导入。由 `Alphainfix` 编写（`zh.ts` 与 `tests/smoke/smoke.cjs` 与 `ZyphingFHGS` 共同署名）。目前按 `AGPL-3.0-or-later` 发布。按 `PLAN.md` §5，可以在私有 `dev.24` 分支上分叉/改编，**但只有记入 §7 才允许**，并且**在 Alphainfix 提供书面 MIT 同意之前不得公开发布**：

- **`@` agent 询问与发件箱（6 个文件）**：`plugin/src/agents/{asks.ts,inbox.ts,settingsSection.ts}`、`plugin/src/comments/{bodyAsks.ts,ui/agentStatus.ts,ui/mentions.ts}`——最高价值的可复用逻辑（CodeMirror 语法树 `@` 检测、行补全空闲计时器、A2A 询问状态机、推送重试/撤回）。
- **权限与编辑安全检查（2 个文件）**：`plugin/src/permissions/{checks.ts,policy.ts}`——高风险改写守卫、声明/已应用检查、策略解析。
- **选区与上下文（3 个文件）**：`plugin/src/context/{editorContext.ts,keptSelection.ts,readingSelection.ts}`——实时的保留选区高亮与阅读视图选区捕获。
- **差异与行内编辑审阅（2 个文件）**：`plugin/src/edits/{diff.ts,review.ts}`。
- **附件（1 个文件）**：`plugin/src/files/attachments.ts`。
- **Zotero / AlphainZ 客户端与 MCP 辅助（3 个文件）**：`plugin/src/zotero/client.ts`、`plugin/src/mcp/{readOnly.ts,settingsSection.ts}`。
- **Obsidian 侧搜索与存储（10 个文件）**：`plugin/src/search/{chunker.ts,idbStore.ts,imagePrep.ts,imageStore.ts,index.ts,keyword.ts,paths.ts,store.ts,text.ts,types.ts}`。*（注：`ag-index` 已经在构建 Orbit 自己的段落引擎。）*
- **小型 Obsidian 界面/运行时辅助（20 个文件）**：`plugin/src/{clipboard.ts,dataFolder.ts,icon.ts,settingsTab.ts,zh.ts}`、`plugin/src/agent/{explain.ts,nodeFetch.ts,systemPrompt.ts}`、`plugin/src/settings/confirm.ts`、`plugin/src/view/{ChatView.tsx,Icon.tsx,Markdown.tsx,NoTooltip.tsx,commentEntry.ts,drafts.ts,markdownFixes.ts,menuLayer.tsx,noTitles.ts,time.ts,viewType.ts}`。
- **Orbit Comments 移植与 Alphainfix 增量（18 个文件：`plugin/src/comments/` 17 个 + `plugin/styles/comments.css`）**：
  - **14 个文件带有 Orbit Labs 的 MIT 声明**（移植自 Orbit Comments `0.1.0-dev.12`）：`plugin/src/comments/` 13 个（`anchor.ts`、`controller.ts`、`editorExtension.ts`、`reading.ts`、`ui/{discussion,dom,draft,liveEditor,margin,popover,ranges,render,toolbar}.ts`）加 `plugin/styles/comments.css`。
  - **4 个文件在没有团队功能的情况下重新实现 Orbit 评论格式/视图**：`journal.ts`、`store.ts`、`CommentsView.tsx`、`ui/types.ts`。
  - **关键规则**：Orbit 已经在 `orbit-collab` 下以 MIT 拥有 `Obsidian/orbit-comments/`。**不要用 AlphainO 的 AGPL 修改移植覆盖 Orbit 的 MIT 评论代码。** 只取特定的 Alphainfix 修复/扩展（例如 `0.0.4` 的 `reading.ts` 下划线修复、`bodyAsks.ts`、`ui/mentions.ts`、`ui/agentStatus.ts`），并且必须记入 §7 并受 Alphainfix 的 MIT 同意覆盖。
- **自包含测试（39 个文件）**：`plugin/tests/*`，零 `@beaver/*` / `@alphainz/*` 导入（见清单）。

### 4.3 第一方创始人所写——与 Beaver/AlphainZ 耦合（`reusable-with-founder-consent-decouple`：71 个文件）

由 `Alphainfix` 编写（`main.ts`、`skills/index.ts`、`tools/vaultTools.ts`、`view/parts.tsx`、`tests/skills.test.ts`、`tests/vaultTools.test.ts` 与 `ZyphingFHGS` 共同署名），**但导入 `@beaver/*` 或 `@alphainz/*`，或引用 `beaver.css` 的 token**：

- **20 个带第三方 Beaver 运行时导入的 `plugin/src/` 文件**（任何复用前都必须剥离所有 Beaver 界面/核心/i18n 导入）：`agent/runTurn.ts`、`i18n.ts`、`runtime.ts`、`settings/{LongConversationsSection,ModelChoiceSection,NoteSearchSection,PermissionsSection,SettingsPage}.tsx`、`view/{ChangeCards,ChatApp,CompactionMarker,ConversationOutline,IndexStatusButton,LayerContextMenu,LayerSearchMenu,RecentChats,ThreadListPanel,chips,parts}.tsx`、`view/turns.ts`。*（实际上，请在 Orbit 自己的设计系统与 `pi-durable` 上重建界面，而不是剥离 Beaver React 组件。）*
- **6 个仅类型导入第三方 Beaver 的 `plugin/src/` 文件**（`@beaver/agent-core/{agents/types,types/models}`）：`agent/{compaction,models,quote}.ts`、`permissions/records.ts`、`store/conversations.ts`、`view/chatContent.ts`。若改编，请用 Orbit 自己的类型替换这些类型导入。
- **26 个只导入分叉后 AlphainZ `@beaver/agent-llm/*` 或 `agent-ui/{conversation/turns,settings/host,i18n}` 的 `plugin/src/` 文件**：`agent/{provider,tools}.ts`、`agents/requestTools.ts`、`comments/{CommentRail.tsx,tools.ts}`、`edits/tool.ts`、`files/tool.ts`、`main.ts`、`mcp/server.ts`、`permissions/gate.ts`、`search/{embedder,imageIndex,noteIndex}.ts`、`settings.ts`、`settings/{embedding,obsidianHost,ollama}.ts`、`skills/index.ts`、`tools/{createNote,imageTools,noteMetaTools,vaultTools}.ts`、`view/ModelButton.tsx`、`zotero/{index,result,tools}.ts`。改编前先解除对 `agent-llm` 类型/辅助函数的依赖（大多数只导入 `type ToolDispatcher` / `type ToolSchema`）。
- **2 个与 Beaver CSS 耦合的样式表**：`plugin/styles/obsidian-theme.css`（把 Obsidian 变量映射到 Beaver 的 `agent-ui-tokens.css` 契约）与 `plugin/styles/alphaino.css`（在第 119、317、765 行引用 `beaver.css` 规则）。**不要复制进 Orbit 的设计系统。**
- **17 个导入 `@beaver/*` 的 `plugin/tests/` 测试**（8 个导入 Beaver 核心/界面；9 个导入 `agent-llm`）。

### 4.4 排除文件与 PR #23 的三项例外

| 类别 | 数量 | 文件 | 规则 |
| --- | ---: | --- | --- |
| **必须排除——第三方 AGPL** | **174**（AO）+ **2**（PR 23） | `plugin/shared/` 中 173 个 Beaver/衍生文件、根 `LICENSE`；PR 23 的 `assistant-build.mjs` 与 `assistant-host.js`。以及所有 GitHub Release 打包产物（`main.js`、`styles.css`）。 | **绝不复制、内置、打包或运行时加载。** |
| **复用前须核实（保持排除）** | **82**（AO） | 42 个分叉后的 `plugin/shared/` 文件；40 个 `docs/{benchmark,images}/` 资源。 | **保持排除。** 净室重建行为规则，或先取得书面净室声明、MIT 同意与 Beaver 解耦。 |
| **书面 MIT 同意** | **3**（PR 23） | `268481163` 中 `plugins/orbit-assistant/` 下的 `src/{zotero-bridge,edit-review,kept-selection}.js`。 | §6.1 仅覆盖这些文件。保留 `Co-authored-by` 署名并在 §7 记录每项改编。 |
| **不复用——AlphainO 配置/文档与过时的 PR 23** | **13**（AO）+ **28**（PR 23） | 11 个 AlphainO 根/构建配置（`esbuild.config.mjs`、`tsconfig.json`、`vitest.config.ts`、`package*.json`、`manifest.json`、`README*`、`ci.yml`、`.gitignore`）、2 个 AlphainO 文档（`shared/README.md`、`skills/README.md`）；PR 23 中 25 个已退役的 `orbit-personal` CJS 文件 + 2 个有缺陷文件（`body-asks.js`、`image-index.js`）+ 1 个复制的 `skills/README.md`。 | **不复用。** |

---

## 5. 给 `agent` 区设计者与构建者的实践指引

1. **默认采用净室原创代码**来构建内核/worker（`pi-durable`）、搜索/段落索引（`ag-index`）、界面（基于 Orbit 设计系统的 `ag-face`）与存储——这能完全避免发布闸门耦合，并修复 AlphainO 的架构缺陷（`survey/alphaino.md` §7）。
2. **如果分叉代码，价值最高的创始人编写候选**（全部在 §4.2 / 类型解耦的 §4.3，零 Beaver 运行时）：
   - `plugin/src/comments/bodyAsks.ts` + `plugin/src/agents/{asks,inbox}.ts`（CodeMirror 语法树 `@` 检测与 A2A 询问生命周期——适配到 Orbit 的锚点与内核运行模型）；
   - `plugin/src/permissions/{policy,checks,gate}.ts`（高风险改写阈值、声明与已应用检查——解耦 1 个 `ToolDispatcher` 类型）；
   - `plugin/src/context/{keptSelection,readingSelection}.ts`（保留选区高亮与阅读视图选区）；
   - `plugin/src/zotero/{client,tools}.ts`（仅限 localhost 的 AlphainZ MCP 桥接，带重定向拒绝与只读过滤——解耦 `ToolSchema`/`untilAborted`）；
   - `plugin/src/tools/{vaultTools,createNote,noteMetaTools}.ts`（工具 schema 与拒绝文案——解耦 2 个类型导入）；
   - `plugin/src/skills/index.ts`（用户与 Alphainfix 共同署名——解耦 1 个 `ToolSchema` 类型；9 个 MIT skill 本身直接从 `obsidianmd/obsidian-skills` 获取）。
3. **硬性边界**：任何在 `dev.24` 中复制或改编哪怕一个函数来源自 `AlphainO` 的 PR 都必须：
   - 从 `plugin/shared/`、`@beaver/*`、`@alphainz/*` 或 `beaver.css` 导入**零个**符号、类型、CSS 类或 token；
   - 在本文档的 **§7 改编文件台账**中记录精确来源路径、提交（`0b90227d`）、`Obsidian/orbit/` 中的目标路径与作者。

---

## 6. `repo` 区的发布闸门（`@coord-repo` / `coord-repo-2`）

**让 `Orbit-Labs-AI/Orbit-in-Obsidian` 公开或发布任何 `0.1.0-dev.24` 发布产物之前的阻塞性前提**（`PLAN.md` §5，GitHub issue `#42`）：

1. **Alphainfix 的书面 MIT 同意（以 §7 台账非空为条件）：**
   - 如果 §7 记录了**任何**文件（改编自 `AlphainO` 或 PR 23 的 AlphainO 衍生辅助文件），须取得 **Alphainfix**（`github.com/Alphainfix`、`120306167+Alphainfix@users.noreply.github.com`）的签署/归档书面声明，明确授予 Orbit Labs 按 **MIT License** 重新许可与分发 `Alphainfix/AlphainO` 中每个所列路径的权限（引用提交 `0b90227d`，如使用则也引用 `PR #23` 提交 `268481163`），并确认这些文件不含 Joscha Legewie / Beaver 拥有的第三方代码。
   - 将同意记录引用（例如 PR/issue 评论 URL 或经用户批准的签署提交/文件）存入 issue `#42` 的发布检查表。
   - **归档的书面 MIT 同意（2026-12-29，PR #23 评论 `#issuecomment-8173720791`）：** `@Alphainfix` 在 `https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/pull/23#issuecomment-8173720791` 确认 `plugins/orbit-assistant/src/zotero-bridge.js`、`plugins/orbit-assistant/src/edit-review.js` 与 `plugins/orbit-assistant/src/kept-selection.js` 不含任何 Beaver 或其他第三方代码，授予 Orbit Labs MIT 许可（使用、修改、分发及改编版本），同意以 `Co-authored-by` 署名模块化迁移进 `next`（#24），并把 PR #23 的关闭/合并留给 `@yhyfhgs`。*（注：仅覆盖这 3 个 PR #23 文件；任何其他改编进 `Obsidian/orbit/` 的 AlphainO AGPL 文件仍需要明确同意与 §7 条目。）*
   - **如果在公开发布前未取得书面同意**，在切换仓库可见性或打标签发布前，§7 中每个文件都必须替换为净室实现。
2. **自动来源守卫检查（建议用于 `repo/guards` 或发布验证）：**
   - **零第三方 AGPL 污染**：若 `Obsidian/orbit/` 或构建脚本引用 `@beaver/`、`@alphainz/`、`beaver.css`、`alphainz-root`、`ALPHAINZ_PACKAGES`、`ALPHAINO_DIR`、`assistant-runtime.js`，或通过 `new Function` 加载插件打包产物，则失败。
   - 根 `package-lock.json` 中**零 AGPL/copyleft npm 包**（发布时核实许可）。
   - **保留第三方 MIT 署名**：若 `Obsidian/orbit/` 打包了 `obsidianmd/obsidian-skills` 文件，核实 Steph Ango 的 MIT `LICENSE` 声明随源码分发并保留在构建产物/声明中。
   - **台账完整性检查**：每个在提交信息或审阅中引用 `AlphainO` 的提交/PR 要么声明 *“仅基于行为的净室实现”*，要么出现在下文 §7 中。
3. **PR #23 只由 `@yhyfhgs` 决定。** §6.1 的同意允许模块化复用三个具名文件，并不授权其他任何人关闭或合并该 PR。请把 `alphainfix/integrate-alphaino` 排除在外。

---

## 7. 改编文件台账（dev.24 主动跟踪）

下面记录了两项来自 PR #23 的改编：`kept-selection.js` 与 `edit-review.js`。§6.1 的同意也覆盖 `zotero-bridge.js`；但同意本身不构成改编证据。对于来自 PR #23 或 `Alphainfix/AlphainO@0.0.4` 的每一项新增改编，请在同一 PR 中添加一行，写明来源、目标、署名与同意引用。

| Target Path in `Obsidian/orbit/` | Source Path in `AlphainO` | Source Commit | Provenance Class | Beaver Imports Stripped? | PR / Branch | MIT Consent Recorded? |
| --- | --- | --- | --- | --- | --- | --- |
| `Obsidian/orbit/src/modules/alphaino/kept-passage.ts` | `Obsidian/orbit-personal/plugins/orbit-assistant/src/kept-selection.js`（PR #23；改编了 CSS Highlight 辅助函数） | `268481163`（PR #23） | Alphainfix-original（MIT 同意） | N/A（零 Beaver 代码） | `agent/chat-shelf` | 是（`PR #23 #issuecomment-8173720791`，2026-12-29） |
| `Obsidian/orbit/src/shared/rewrite.ts` | `Obsidian/orbit-personal/plugins/orbit-assistant/src/edit-review.js`（PR #23；改编了改写风险阈值与行多重集检查） | `268481163`（PR #23） | Alphainfix-original（MIT 同意） | N/A（零 Beaver 代码） | `agent/own-tools` | 是（`PR #23 #issuecomment-8173720791`，2026-12-29） |

---

## 8. 证据、方法与缺口

- **直接通过 Git/磁盘验证（2026-12-29）**：
  - 全新公开克隆 `https://github.com/Alphainfix/AlphainO.git`（全部 9 次提交、标签 `0.0.1`–`0.0.4`、`0b90227d` 处全部 454 个文件）。
  - `Alphainfix/AlphainO` 的公开 GitHub Releases API（核实 `0.0.1`–`0.0.4` 的发布日期与产物字节大小）。
  - 公开裸 blobless 克隆 `https://github.com/Alphainfix/AlphainZ.git` 与 `https://github.com/jlegewie/beaver-zotero.git`（核实共享根 `92e71114`、分叉点 `eed144cd`、作者提交数、Git blob SHA-1 匹配、路径/重命名轨迹、迁移设置文件的行重合、`THIRD_PARTY_NOTICES.md`，以及 0.0.4 之后 Kit Leong 的提交）。
  - 公开克隆 `https://github.com/obsidianmd/obsidian-skills.git`（核实全部 9 个 skill 文件与提交 `9c9560a8` 的 SHA-256 一致，并检查最新标签 `1.2.4` `43d0e1fa`）。
  - 本地只读检查本地维护者检出（早于 `0.0.4` 归档：`HEAD` `9e8663f2`，`main` `ae673f90`）与本地 Orbit 工作仓库（PR 23 提交 `268481163` 及 `orbit-collab` 的 `Obsidian/orbit-comments/`）。
  - 对 `AlphainO/plugin/package-lock.json` 全部 233 个条目的程序化许可审计。
- **缺口 / 仅凭 Git 无法证明的内容**：
  1. `AlphainZ` 的发布提交 `26377dca`（`0.1.78`）与 `47abf3d5`（`0.1.81`）是压缩提交；虽然 Git 历史证明 `plugin/shared/` 中 42 个分叉后文件在 `beaver-zotero@eed144cd` 的这些路径上不存在，但仅凭 Git 无法证明没有一行改编自已删除的 Zotero 专属 Beaver 文件——因此这 42 个文件仍全部为 `verify-before-reuse`（保持排除）。
  2. 分支 `origin/alphainfix/integrate-alphaino`（`5d49bf89`）针对 `Obsidian/orbit-team/`，按 `PLAN.md` §6 有意未检查。
  3. 未下载已构建的 `main.js` / `styles.css` 发布文件；其 AGPL+Beaver 复合内容直接由 `plugin/esbuild.config.mjs`（打包 `@beaver/*` 与 `beaver.css`）及发布产物元数据（1.43 MB / 201 KB）证明。
  4. 这是技术性的来源与许可边界审计，不是正式法律意见。

---

## 9. 项目负责人确认

项目负责人于 2026-12-30 03:31（UTC+8）确认了这份清单。在 coord-zone12-3 的对话中，向他提出的问题是：“**仓库公开之前**，AlphainO 代码来源的清单需要你签字确认。”他的回答是：“确认”。由 agent 区协调者根据该对话记录录入；负责人也在那里读到了同样的原话（#22969）。

它覆盖当时状态的这份清单，包括第 7 节中的两个改编文件。它不覆盖两件事：

- **让仓库公开。** 那仍是一个独立的决定。
- **第 6.1 节同意的形式。** 从内容上看，`@Alphainfix` 在拉取请求 #23 的评论覆盖了两个改编文件：对于 `kept-selection.js` 与 `edit-review.js`，它允许以 MIT 使用、修改和分发“该文件及其改写版本”。但评论结尾写着“Written by Antigravity on behalf of @Alphainfix.”。没有人问过负责人这是否足够，或者是否应由 Alphainfix 本人确认。这件事必须在仓库公开之前决定。
