import type { RealNoteCase } from "./types.ts"

export const batch3Notes: readonly RealNoteCase[] = [
  // 21: Software changelog with repeated Added/Changed/Fixed headings prepended every release
  {
    id: "21-changelog-releases",
    title: "Changelog (repeated Added/Changed/Fixed prepended weekly)",
    category: "changelog",
    language: "en",
    sparseCheckpoints: [0, 2, 4],
    versions: [
      {
        label: "v0 up to dev.21",
        text: `# Changelog

## 0.1.0-dev.21

### Added
- Support offline queue persistence across restarts.
- Export notes to PDF with custom margins.

### Changed
- Improved comment sidebar keyboard navigation.

### Fixed
- Fixed duplicate notification banners after sleep.

## 0.1.0-dev.20

### Added
- Initial team workspace settings page.

### Fixed
- Fixed cursor jump when saving an open note.
`,
      },
      {
        label: "v1 dev.22 prepended",
        text: `# Changelog

## 0.1.0-dev.22

### Added
- Added local history source for personal workspaces.

### Changed
- Unified Chinese labels for vault and repository.

### Fixed
- Fixed crash when deleting a heading with an active thread.

## 0.1.0-dev.21

### Added
- Support offline queue persistence across restarts.
- Export notes to PDF with custom margins.

### Changed
- Improved comment sidebar keyboard navigation.

### Fixed
- Fixed duplicate notification banners after sleep.

## 0.1.0-dev.20

### Added
- Initial team workspace settings page.

### Fixed
- Fixed cursor jump when saving an open note.
`,
      },
      {
        label: "v2 dev.23 prepended + typo fix in dev.21",
        text: `# Changelog

## 0.1.0-dev.23

### Added
- Added Git presence trailers for active editing sessions.

### Changed
- Reduced memory usage of the anchor history cache.

### Fixed
- Fixed race between Git pull and unsaved editor buffers.

## 0.1.0-dev.22

### Added
- Added local history source for personal workspaces.

### Changed
- Unified Chinese labels for vault and repository.

### Fixed
- Fixed crash when deleting a heading with an active thread.

## 0.1.0-dev.21

### Added
- Support offline queue persistence across restarts and crashes.
- Export notes to PDF with custom margins.

### Changed
- Improved comment sidebar keyboard navigation.

### Fixed
- Fixed duplicate notification banners after sleep.

## 0.1.0-dev.20

### Added
- Initial team workspace settings page.

### Fixed
- Fixed cursor jump when saving an open note.
`,
      },
      {
        label: "v3 dev.24 prepended",
        text: `# Changelog

## 0.1.0-dev.24

### Added
- Unified single plugin replacing all legacy Team and Personal plugins.
- Block-level document model with evidence places and streaming drafts.

### Changed
- Solo workspaces hide all team controls by default.

### Fixed
- Fixed silent anchor misplacement on repeated template entries.

## 0.1.0-dev.23

### Added
- Added Git presence trailers for active editing sessions.

### Changed
- Reduced memory usage of the anchor history cache.

### Fixed
- Fixed race between Git pull and unsaved editor buffers.

## 0.1.0-dev.22

### Added
- Added local history source for personal workspaces.

### Changed
- Unified Chinese labels for vault and repository.

### Fixed
- Fixed crash when deleting a heading with an active thread.

## 0.1.0-dev.21

### Added
- Support offline queue persistence across restarts and crashes.
- Export notes to PDF with custom margins.

### Changed
- Improved comment sidebar keyboard navigation.

### Fixed
- Fixed duplicate notification banners after sleep.

## 0.1.0-dev.20

### Added
- Initial team workspace settings page.

### Fixed
- Fixed cursor jump when saving an open note.
`,
      },
      {
        label: "v4 dev.21 Changed entry moved to Fixed",
        text: `# Changelog

## 0.1.0-dev.24

### Added
- Unified single plugin replacing all legacy Team and Personal plugins.
- Block-level document model with evidence places and streaming drafts.

### Changed
- Solo workspaces hide all team controls by default.

### Fixed
- Fixed silent anchor misplacement on repeated template entries.

## 0.1.0-dev.23

### Added
- Added Git presence trailers for active editing sessions.

### Changed
- Reduced memory usage of the anchor history cache.

### Fixed
- Fixed race between Git pull and unsaved editor buffers.

## 0.1.0-dev.22

### Added
- Added local history source for personal workspaces.

### Changed
- Unified Chinese labels for vault and repository.

### Fixed
- Fixed crash when deleting a heading with an active thread.

## 0.1.0-dev.21

### Added
- Support offline queue persistence across restarts and crashes.
- Export notes to PDF with custom margins.

### Fixed
- Fixed duplicate notification banners after sleep.
- Improved comment sidebar keyboard navigation.

## 0.1.0-dev.20

### Added
- Initial team workspace settings page.

### Fixed
- Fixed cursor jump when saving an open note.
`,
      },
    ],
    anchors: [
      {
        id: "chg-dev21-fixed-heading",
        role: "link",
        needle: "### Fixed",
        occurrence: 0,
        expect: {
          1: { kind: "same", needle: "### Fixed", occurrence: 1 },
          3: { kind: "same", needle: "### Fixed", occurrence: 3 },
          4: { kind: "same", needle: "### Fixed", occurrence: 3 },
        },
        description: "Repeated '### Fixed' heading under dev.21 after 3 newer releases prepend above AND ### Changed right above it disappears in v4",
      },
      {
        id: "chg-dev21-offline",
        role: "comment",
        needle: "Support offline queue persistence",
        expect: {
          2: { kind: "changed", needle: "Support offline queue persistence across restarts and crashes" },
          4: { kind: "changed", needle: "Support offline queue persistence across restarts and crashes" },
        },
        description: "Changelog bullet extended by two words and pushed down 3 releases",
      },
      {
        id: "chg-dev21-nav-moved",
        role: "comment",
        needle: "Improved comment sidebar keyboard navigation",
        expect: {
          3: { kind: "same", needle: "Improved comment sidebar keyboard navigation" },
          4: { kind: "same", needle: "Improved comment sidebar keyboard navigation" },
        },
        description: "Bullet moved from ### Changed to ### Fixed inside dev.21",
      },
    ],
  },

  // 22: User interview transcript (Chinese, repeated speaker labels & short turns)
  {
    id: "22-interview-transcript-zh",
    title: "用户访谈逐字稿（重复发言人与短应答）",
    category: "transcript",
    language: "zh",
    sparseCheckpoints: [0, 2, 4],
    versions: [
      {
        label: "v0 raw transcript",
        text: `# 访谈记录：科研团队日常笔记习惯

**访谈者**：你们平时周会纪要都是怎么整理的？

**受访者**：我们就是建一篇总笔记，每周往最下面贴同一套模板，然后把上周没做完的勾选掉。

**访谈者**：对，就是这样。

**受访者**：对了，有时候同事会在某个阻塞项下面留评论，过了三周大家还要回头看那条评论。

**访谈者**：如果你们在正文里加了块编号，团队成员会介意吗？

**受访者**：非常介意。很多人还会把笔记同步到 GitHub 或者发给导师看，多出一堆乱码一样的尾缀很丑。

**访谈者**：明白。

**受访者**：还有就是表格里的观测数据，一行改动之后希望评论还挂在原来的那一行。

**访谈者**：对，就是这样。
`,
      },
      {
        label: "v1 timestamps added to turns",
        text: `# 访谈记录：科研团队日常笔记习惯

[00:12] **访谈者**：你们平时周会纪要都是怎么整理的？

[00:18] **受访者**：我们就是建一篇总笔记，每周往最下面贴同一套模板，然后把上周没做完的勾选掉。

[00:31] **访谈者**：对，就是这样。

[00:35] **受访者**：对了，有时候同事会在某个阻塞项下面留评论，过了三周大家还要回头看那条评论。

[01:02] **访谈者**：如果你们在正文里加了块编号，团队成员会介意吗？

[01:09] **受访者**：非常介意。很多人还会把笔记同步到 GitHub 或者发给导师看，多出一堆乱码一样的尾缀很丑。

[01:28] **访谈者**：明白。

[01:33] **受访者**：还有就是表格里的观测数据，一行改动之后希望评论还挂在原来的那一行。

[01:49] **访谈者**：对，就是这样。
`,
      },
      {
        label: "v2 clean filler + insert analyst callout",
        text: `# 访谈记录：科研团队日常笔记习惯

[00:12] **访谈者**：你们平时周会纪要都是怎么整理的？

[00:18] **受访者**：我们建一篇总笔记，每周往文末贴同一套模板，再把上周完成的勾选掉。

[00:35] **受访者**：有时候同事会在某个阻塞项下面留评论，过了三周大家还要回头看那条评论。

[01:02] **访谈者**：如果你们在正文里加了块编号，团队成员会介意吗？

[01:09] **受访者**：非常介意。很多人会把笔记同步到 GitHub 或者发给导师看，多出一堆乱码一样的尾缀非常影响阅读。

> [!info] 关键洞察
> 零侵入寻址是刚性需求，用户不能接受自动追加 \`^id\`。

[01:33] **受访者**：还有就是表格里的观测数据，一行改动之后希望评论还挂在原来的那一行。

[01:49] **访谈者**：对，就是这样。
`,
      },
      {
        label: "v3 redact + append follow-up question",
        text: `# 访谈记录：科研团队日常笔记习惯（脱敏版）

[00:12] **访谈者**：你们平时周会纪要都是怎么整理的？

[00:18] **受访者**：我们建一篇总笔记，每周往文末贴同一套模板，再把上周完成的勾选掉。

[00:35] **访谈者**：在阻塞项上留评论的频率高吗？

[00:38] **受访者**：有时候同事会在某个阻塞项下面留评论，过了三周大家还要回头看那条评论。

[01:02] **访谈者**：如果你们在正文里加了块编号，团队成员会介意吗？

[01:09] **受访者**：非常介意。很多人会把笔记同步到 GitHub 或者发给外部合作者看，多出一堆乱码一样的尾缀非常影响阅读。

> [!info] 关键洞察
> 零侵入寻址是刚性需求，用户不能接受自动追加 \`^id\`。

[01:33] **受访者**：还有就是表格里的观测数据，一行改动之后希望评论还挂在原来的那一行。

[01:49] **访谈者**：对，就是这样。
`,
      },
      {
        label: "v4 remove closing acknowledgement",
        text: `# 访谈记录：科研团队日常笔记习惯（脱敏版）

[00:12] **访谈者**：你们平时周会纪要都是怎么整理的？

[00:18] **受访者**：我们建一篇总笔记，每周往文末贴同一套模板，再把上周完成的勾选掉。

[00:35] **访谈者**：在阻塞项上留评论的频率高吗？

[00:38] **受访者**：有时候同事会在某个阻塞项下面留评论，过了三周大家还要回头看那条评论。

[01:02] **访谈者**：如果你们在正文里加了块编号，团队成员会介意吗？

[01:09] **受访者**：非常介意。很多人会把笔记同步到 GitHub 或者发给外部合作者看，多出一堆乱码一样的尾缀非常影响阅读。

> [!info] 关键洞察
> 零侵入寻址是刚性需求，用户不能接受自动追加 \`^id\`。

[01:33] **受访者**：还有就是表格里的观测数据，一行改动之后希望评论还挂在原来的那一行。
`,
      },
    ],
    anchors: [
      {
        id: "trn-no-id",
        role: "comment",
        needle: "非常介意。很多人还会把笔记同步到 GitHub",
        expect: {
          1: { kind: "changed", needle: "非常介意。很多人还会把笔记同步到 GitHub" },
          2: { kind: "changed", needle: "非常介意。很多人会把笔记同步到 GitHub" },
          3: { kind: "changed", needle: "非常介意。很多人会把笔记同步到 GitHub 或者发给外部合作者看" },
          4: { kind: "changed", needle: "非常介意。很多人会把笔记同步到 GitHub 或者发给外部合作者看" },
        },
        description: "Interview quote edited across 3 versions (timestamp added, filler trimmed, '导师' redacted to '外部合作者')",
      },
      {
        id: "trn-short-ack-1",
        role: "comment",
        needle: "对，就是这样。",
        occurrence: 0,
        expect: {
          1: { kind: "changed", needle: "[00:31] **访谈者**：对，就是这样。" },
          2: { kind: "gone" },
          4: { kind: "gone" },
        },
        description: "First of TWO identical short acknowledgements deleted in v2 while the second twin still exists at v2-v3! Must NOT jump to second twin!",
      },
    ],
  },

  // 23: Bilingual FAQ / Glossary (Chinese + English)
  {
    id: "23-faq-glossary-bilingual",
    title: "Orbit 词汇与常见问题（中英双语 FAQ）",
    category: "faq-glossary",
    language: "mixed",
    sparseCheckpoints: [0, 2, 4],
    versions: [
      {
        label: "v0",
        text: `# Orbit 词汇与 FAQ

### Note / 笔记
仓库里的一个 Markdown 文件，不叫“文档”也不叫“页面”。

### Place / 位置
笔记中某个块、章节或词句的证据表示，不会向正文写入额外字符。

### Passage / 原文
评论、提及或任务所指向的那段文字本身。

### Patch / 补丁
对同一篇笔记的一次原子修改，包含若干块级编辑。

### Draft / 草稿
尚未写入笔记的流式回答或未发送内容，完成时作为独立撤销步进入正文。

### Q: 为什么个人空间看不到负责人？
个人空间里只有自己和自己的 Agent，所有协作角色字段默认隐藏。

### Q: 能不能同时开 Obsidian Sync 和 Git？
可以。Obsidian Sync 负责日常实时同步，Git 作为版本历史与远端备份。

### Q: 旧插件的数据会丢吗？
不会。迁移向导会保留全部 dev.20 至 dev.23 的记录并支持回退。
`,
      },
      {
        label: "v1 insert Anchor + edit Place",
        text: `# Orbit 词汇与 FAQ

### Note / 笔记
仓库里的一个 Markdown 文件，不叫“文档”也不叫“页面”。

### Place / 位置
笔记中某个块、章节、表格行或词句的证据字符串，不会向正文写入额外字符。

### Anchor / 锚点
评论为长期跟踪原文而保存的位置、摘录与版本信息。

### Passage / 原文
评论、提及或任务所指向的那段文字本身。

### Patch / 补丁
对同一篇笔记的一次原子修改，包含若干块级编辑。

### Draft / 草稿
尚未写入笔记的流式回答或未发送内容，完成时作为独立撤销步进入正文。

### Q: 为什么个人空间看不到负责人？
个人空间里只有自己和自己的 Agent，所有协作角色字段默认隐藏。

### Q: 能不能同时开 Obsidian Sync 和 Git？
可以。Obsidian Sync 负责日常实时同步，Git 作为版本历史与远端备份。

### Q: 旧插件的数据会丢吗？
不会。迁移向导会保留全部 dev.20 至 dev.23 的记录并支持回退。
`,
      },
      {
        label: "v2 rename Q&A headings + edit answer",
        text: `# Orbit 词汇与 FAQ

### Note / 笔记
仓库里的一个 Markdown 文件，不叫“文档”也不叫“页面”。

### Place / 位置
笔记中某个块、章节、表格行或词句的证据字符串，不会向正文写入额外字符。

### Anchor / 锚点
评论为长期跟踪原文而保存的位置、摘录与版本信息。

### Passage / 原文
评论、提及或任务所指向的那段文字本身。

### Patch / 补丁
对同一篇笔记的一次原子修改，包含若干块级编辑，全部成功或全部拒绝。

### Draft / 草稿
尚未写入笔记的流式回答或未发送内容，完成时作为独立撤销步进入正文。

### Q: 个人空间为什么不显示同事和负责人？
个人空间里只有自己和自己的 Agent，所有成员、分配与审核界面默认完全隐藏。

### Q: 能不能同时开 Obsidian Sync 和 Git？
可以。Obsidian Sync 负责日常实时同步，Git 作为版本历史与远端备份，彼此互不轮询干扰。

### Q: 旧插件的数据会丢吗？
不会。迁移向导会保留全部 dev.20 至 dev.23 及个人版 0.0.12 的记录并支持一键回退。
`,
      },
      {
        label: "v3 sort glossary alphabetically",
        text: `# Orbit 词汇与 FAQ

### Anchor / 锚点
评论为长期跟踪原文而保存的位置、摘录与版本信息。

### Draft / 草稿
尚未写入笔记的流式回答或未发送内容，完成时作为独立撤销步进入正文。

### Note / 笔记
仓库里的一个 Markdown 文件，不叫“文档”也不叫“页面”。

### Passage / 原文
评论、提及或任务所指向的那段文字本身。

### Patch / 补丁
对同一篇笔记的一次原子修改，包含若干块级编辑，全部成功或全部拒绝。

### Place / 位置
笔记中某个块、章节、表格行或词句的证据字符串，不会向正文写入额外字符。

### Q: 个人空间为什么不显示同事和负责人？
个人空间里只有自己和自己的 Agent，所有成员、分配与审核界面默认完全隐藏。

### Q: 能不能同时开 Obsidian Sync 和 Git？
可以。Obsidian Sync 负责日常实时同步，Git 作为版本历史与远端备份，彼此互不轮询干扰。

### Q: 旧插件的数据会丢吗？
不会。迁移向导会保留全部 dev.20 至 dev.23 及个人版 0.0.12 的记录并支持一键回退。
`,
      },
      {
        label: "v4 add Telemetry FAQ",
        text: `# Orbit 词汇与 FAQ

### Anchor / 锚点
评论为长期跟踪原文而保存的位置、摘录与版本信息。

### Draft / 草稿
尚未写入笔记的流式回答或未发送内容，完成时作为独立撤销步进入正文。

### Note / 笔记
仓库里的一个 Markdown 文件，不叫“文档”也不叫“页面”。

### Passage / 原文
评论、提及或任务所指向的那段文字本身。

### Patch / 补丁
对同一篇笔记的一次原子修改，包含若干块级编辑，全部成功或全部拒绝。

### Place / 位置
笔记中某个块、章节、表格行或词句的证据字符串，不会向正文写入额外字符。

### Q: 个人空间为什么不显示同事和负责人？
个人空间里只有自己和自己的 Agent，所有成员、分配与审核界面默认完全隐藏。

### Q: 能不能同时开 Obsidian Sync 和 Git？
可以。Obsidian Sync 负责日常实时同步，Git 作为版本历史与远端备份，彼此互不轮询干扰。

### Q: 旧插件的数据会丢吗？
不会。迁移向导会保留全部 dev.20 至 dev.23 及个人版 0.0.12 的记录并支持一键回退。

### Q: 遥测会上传笔记内容吗？
绝不会。遥测不包含正文、标题、路径或人名，并可在设置中随时关闭。
`,
      },
    ],
    anchors: [
      {
        id: "faq-place-def",
        role: "comment",
        needle: "笔记中某个块、章节或词句的证据表示",
        expect: {
          1: { kind: "changed", needle: "笔记中某个块、章节、表格行或词句的证据字符串" },
          3: { kind: "changed", needle: "笔记中某个块、章节、表格行或词句的证据字符串" },
          4: { kind: "changed", needle: "笔记中某个块、章节、表格行或词句的证据字符串" },
        },
        description: "Glossary definition edited slightly AND alphabetically re-sorted to a different position",
      },
      {
        id: "faq-sync-answer",
        role: "link",
        needle: "Obsidian Sync 负责日常实时同步",
        expect: {
          2: { kind: "changed", needle: "Obsidian Sync 负责日常实时同步" },
          4: { kind: "changed", needle: "Obsidian Sync 负责日常实时同步" },
        },
        description: "Bilingual FAQ answer with clause appended",
      },
    ],
  },

  // 24: Architecture Decision Records log (repeated template sections)
  {
    id: "24-adr-log-en",
    title: "Architecture Decision Records Log",
    category: "adr-log",
    language: "en",
    sparseCheckpoints: [0, 2, 4],
    versions: [
      {
        label: "v0 3 ADRs",
        text: `# Architecture Decision Log

## ADR-001: Single Plugin Architecture
**Status:** Accepted

### Context
Maintaining ten Team plugins and eight Personal plugins led to duplicated sync and parsing code.

### Decision
Consolidate all modules into one plugin named Orbit in Obsidian on a small kernel.

### Consequences
Simpler installation and one shared event stream; requires a safe one-step upgrade from dev.23.

## ADR-002: Zero-Mutation Block Addressing
**Status:** Proposed

### Context
Writing synthetic block IDs into user notes pollutes Git diffs and surprises collaborators.

### Decision
Represent block places with structural and content evidence rather than mutating Markdown text.

### Consequences
Links stay clean; extreme short duplicate lines may return unsure instead of guessing.

## ADR-003: Worker-Side Search Index
**Status:** Proposed

### Context
Scanning every note on the main thread caused typing lag above 2,000 notes.

### Decision
Run passage tokenization and vector ranking in a dedicated worker fed by docmodel.changed events.

### Consequences
Typing stays smooth; index builds asynchronously after startup.
`,
      },
      {
        label: "v1 ADR-002 Accepted + ADR-004 added",
        text: `# Architecture Decision Log

## ADR-001: Single Plugin Architecture
**Status:** Accepted

### Context
Maintaining ten Team plugins and eight Personal plugins led to duplicated sync and parsing code.

### Decision
Consolidate all modules into one plugin named Orbit in Obsidian on a small kernel.

### Consequences
Simpler installation and one shared event stream; requires a safe one-step upgrade from dev.23.

## ADR-002: Zero-Mutation Block Addressing
**Status:** Accepted

### Context
Writing synthetic block IDs into user notes pollutes Git diffs and surprises collaborators.

### Decision
Represent block places with structural and content evidence rather than mutating Markdown text.

### Consequences
Links stay clean; extreme short duplicate lines may return unsure instead of guessing.

## ADR-003: Worker-Side Search Index
**Status:** Proposed

### Context
Scanning every note on the main thread caused typing lag above 2,000 notes.

### Decision
Run passage tokenization and vector ranking in a dedicated worker fed by docmodel.changed events.

### Consequences
Typing stays smooth; index builds asynchronously after startup.

## ADR-004: Streaming Draft Preview Layer
**Status:** Proposed

### Context
Writing agent tokens straight into CodeMirror polluted undo history and triggered constant sync uploads.

### Decision
Render streaming answers as CodeMirror decorations and commit text once in an isolated undo step.

### Consequences
Undo reverts the whole answer cleanly; requires a separate rendering hook for Reading View.
`,
      },
      {
        label: "v2 ADR-003 Accepted + ADR-002 Consequences amended",
        text: `# Architecture Decision Log

## ADR-001: Single Plugin Architecture
**Status:** Accepted

### Context
Maintaining ten Team plugins and eight Personal plugins led to duplicated sync and parsing code.

### Decision
Consolidate all modules into one plugin named Orbit in Obsidian on a small kernel.

### Consequences
Simpler installation and one shared event stream; requires a safe one-step upgrade from dev.23.

## ADR-002: Zero-Mutation Block Addressing
**Status:** Accepted

### Context
Writing synthetic block IDs into user notes pollutes Git diffs and surprises collaborators.

### Decision
Represent block places with structural and content evidence rather than mutating Markdown text.

### Consequences
Links stay clean; extreme short duplicate lines may return unsure instead of guessing. Explicit ^orbit-id is allowed only when the user creates a task.

## ADR-003: Worker-Side Search Index
**Status:** Accepted

### Context
Scanning every note on the main thread caused typing lag above 2,000 notes.

### Decision
Run passage tokenization and vector ranking in a dedicated worker fed by docmodel.changed events.

### Consequences
Typing stays smooth; index builds asynchronously after startup.

## ADR-004: Streaming Draft Preview Layer
**Status:** Accepted

### Context
Writing agent tokens straight into CodeMirror polluted undo history and triggered constant sync uploads.

### Decision
Render streaming answers as CodeMirror decorations and commit text once in an isolated undo step.

### Consequences
Undo reverts the whole answer cleanly; requires a separate rendering hook for Reading View.
`,
      },
      {
        label: "v3 ADR-001 amended + ADR-005 added",
        text: `# Architecture Decision Log

## ADR-001: Single Plugin Architecture
**Status:** Accepted

### Context
Maintaining ten Team plugins and eight Personal plugins led to duplicated sync and parsing code.

### Decision
Consolidate all modules into one plugin named Orbit in Obsidian on a small kernel.

### Consequences
Simpler installation and one shared event stream; requires a safe one-step upgrade from dev.23 verified on two Macs.

## ADR-002: Zero-Mutation Block Addressing
**Status:** Accepted

### Context
Writing synthetic block IDs into user notes pollutes Git diffs and surprises collaborators.

### Decision
Represent block places with structural and content evidence rather than mutating Markdown text.

### Consequences
Links stay clean; extreme short duplicate lines may return unsure instead of guessing. Explicit ^orbit-id is allowed only when the user creates a task.

## ADR-003: Worker-Side Search Index
**Status:** Accepted

### Context
Scanning every note on the main thread caused typing lag above 2,000 notes.

### Decision
Run passage tokenization and vector ranking in a dedicated worker fed by docmodel.changed events.

### Consequences
Typing stays smooth; index builds asynchronously after startup.

## ADR-004: Streaming Draft Preview Layer
**Status:** Accepted

### Context
Writing agent tokens straight into CodeMirror polluted undo history and triggered constant sync uploads.

### Decision
Render streaming answers as CodeMirror decorations and commit text once in an isolated undo step.

### Consequences
Undo reverts the whole answer cleanly; requires a separate rendering hook for Reading View.

## ADR-005: Solo vs Team Capability Flag
**Status:** Proposed

### Context
Solo users should never encounter collaboration chrome.

### Decision
Gate every team UI and query projection on workspace mode at the schema layer.

### Consequences
Zero accidental leaks of colleague names in personal vaults.
`,
      },
      {
        label: "v4 ADR-002 superseded",
        text: `# Architecture Decision Log

## ADR-001: Single Plugin Architecture
**Status:** Accepted

### Context
Maintaining ten Team plugins and eight Personal plugins led to duplicated sync and parsing code.

### Decision
Consolidate all modules into one plugin named Orbit in Obsidian on a small kernel.

### Consequences
Simpler installation and one shared event stream; requires a safe one-step upgrade from dev.23 verified on two Macs.

## ADR-002: Zero-Mutation Block Addressing
**Status:** Superseded by ADR-006

### Context
Writing synthetic block IDs into user notes pollutes Git diffs and surprises collaborators.

### Decision
Represent block places with structural and content evidence rather than mutating Markdown text.

### Consequences
Links stay clean; extreme short duplicate lines may return unsure instead of guessing. Explicit ^orbit-id is allowed only when the user creates a task.

## ADR-003: Worker-Side Search Index
**Status:** Accepted

### Context
Scanning every note on the main thread caused typing lag above 2,000 notes.

### Decision
Run passage tokenization and vector ranking in a dedicated worker fed by docmodel.changed events.

### Consequences
Typing stays smooth; index builds asynchronously after startup.

## ADR-004: Streaming Draft Preview Layer
**Status:** Accepted

### Context
Writing agent tokens straight into CodeMirror polluted undo history and triggered constant sync uploads.

### Decision
Render streaming answers as CodeMirror decorations and commit text once in an isolated undo step.

### Consequences
Undo reverts the whole answer cleanly; requires a separate rendering hook for Reading View.

## ADR-005: Solo vs Team Capability Flag
**Status:** Accepted

### Context
Solo users should never encounter collaboration chrome.

### Decision
Gate every team UI and query projection on workspace mode at the schema layer.

### Consequences
Zero accidental leaks of colleague names in personal vaults.
`,
      },
    ],
    anchors: [
      {
        id: "adr-002-status",
        role: "comment",
        needle: "**Status:** Proposed",
        occurrence: 0, // ADR-002's status line (there is also ADR-003's identical "**Status:** Proposed"!)
        expect: {
          1: { kind: "changed", needle: "**Status:** Accepted", occurrence: 1 },
          2: { kind: "changed", needle: "**Status:** Accepted", occurrence: 1 },
          4: { kind: "changed", needle: "**Status:** Superseded by ADR-006", occurrence: 0 },
        },
        description: "Very short repeated twin line '**Status:** Proposed' under ADR-002 changes to Accepted, then Superseded, while ADR-003 also has '**Status:** Proposed'!",
      },
      {
        id: "adr-003-decision",
        role: "link",
        needle: "Run passage tokenization and vector ranking",
        expect: {
          1: { kind: "same", needle: "Run passage tokenization and vector ranking" },
          4: { kind: "same", needle: "Run passage tokenization and vector ranking" },
        },
        description: "ADR-003 decision paragraph untouched while new ADRs append and sibling status lines flip",
      },
    ],
  },

  // 25: Project Hub with YAML frontmatter, wikilinks, explicit ^id, and milestone table
  {
    id: "25-project-hub-frontmatter-zh",
    title: "项目主页（YAML 属性、显式 ^id 与里程碑表）",
    category: "project-hub",
    language: "zh",
    sparseCheckpoints: [0, 2, 4],
    versions: [
      {
        label: "v0",
        text: `---
project: orbit-round
owner: 林安
stage: design
updated: 2026-12-20
---

# Orbit dev.24 项目主页

关键设计入口：[[总体架构]]、[[文档模型]]、[[组件语法]]。 ^hub-links

## 里程碑

| 阶段 | 目标日期 | 负责人 | 状态 |
| --- | --- | --- | --- |
| 内核骨架 | 2026-12-26 | 林安 | 进行中 |
| 文档模型评审 | 2026-12-29 | 陈明 | 待开始 |
| 双机同步验收 | 2027-01-03 | 周远 | 待开始 |

## 当前风险

解析器的六个边界缺陷尚未合并修复，文档模型在属性块上方插入的拦截暂时挂起。 ^risk-summary
`,
      },
      {
        label: "v1 update frontmatter + milestone statuses",
        text: `---
project: orbit-round
owner: 林安
stage: build
updated: 2026-12-26
---

# Orbit dev.24 项目主页

关键设计入口：[[总体架构]]、[[文档模型]]、[[组件语法]]、[[任务模型]]。 ^hub-links

## 里程碑

| 阶段 | 目标日期 | 负责人 | 状态 |
| --- | --- | --- | --- |
| 内核骨架 | 2026-12-26 | 林安 | 已完成 |
| 文档模型评审 | 2026-12-29 | 陈明 | 进行中 |
| 双机同步验收 | 2027-01-03 | 周远 | 待开始 |

## 当前风险

解析器的六个边界缺陷尚未合并修复，文档模型在属性块上方插入的拦截暂时挂起。 ^risk-summary
`,
      },
      {
        label: "v2 rewrite ^risk-summary completely + add row",
        text: `---
project: orbit-round
owner: 林安
stage: review
updated: 2026-12-29
---

# Orbit dev.24 项目主页

关键设计入口：[[总体架构]]、[[文档模型]]、[[组件语法]]、[[任务模型]]。 ^hub-links

## 里程碑

| 阶段 | 目标日期 | 负责人 | 状态 |
| --- | --- | --- | --- |
| 内核骨架 | 2026-12-26 | 林安 | 已完成 |
| 文档模型评审 | 2026-12-29 | 陈明 | 进行中 |
| 真实笔记回归 | 2026-12-30 | 独立测试 | 进行中 |
| 双机同步验收 | 2027-01-03 | 周远 | 待开始 |

## 当前风险

当前最大风险已转移到双机断网恢复后的离线队列顺序，解析器边界缺陷正在收口。 ^risk-summary
`,
      },
      {
        label: "v3 insert announcement paragraph at top of body",
        text: `---
project: orbit-round
owner: 林安
stage: review
updated: 2026-12-30
---

# Orbit dev.24 项目主页

> [!important] 冻结提醒
> 本周五晚冻结所有公共接口，不再新增配置开关。

关键设计入口：[[总体架构]]、[[文档模型]]、[[组件语法]]、[[任务模型]]。 ^hub-links

## 里程碑

| 阶段 | 目标日期 | 负责人 | 状态 |
| --- | --- | --- | --- |
| 内核骨架 | 2026-12-26 | 林安 | 已完成 |
| 文档模型评审 | 2026-12-29 | 陈明 | 已完成 |
| 真实笔记回归 | 2026-12-30 | 独立测试 | 已完成 |
| 双机同步验收 | 2027-01-03 | 周远 | 进行中 |

## 当前风险

当前最大风险已转移到双机断网恢复后的离线队列顺序，解析器边界缺陷正在收口。 ^risk-summary
`,
      },
      {
        label: "v4 update final milestone",
        text: `---
project: orbit-round
owner: 林安
stage: rc
updated: 2027-01-03
---

# Orbit dev.24 项目主页

> [!important] 冻结提醒
> 本周五晚冻结所有公共接口，不再新增配置开关。

关键设计入口：[[总体架构]]、[[文档模型]]、[[组件语法]]、[[任务模型]]。 ^hub-links

## 里程碑

| 阶段 | 目标日期 | 负责人 | 状态 |
| --- | --- | --- | --- |
| 内核骨架 | 2026-12-26 | 林安 | 已完成 |
| 文档模型评审 | 2026-12-29 | 陈明 | 已完成 |
| 真实笔记回归 | 2026-12-30 | 独立测试 | 已完成 |
| 双机同步验收 | 2027-01-03 | 周远 | 已完成 |

## 当前风险

所有阻塞风险已清零，进入发布候选验证。 ^risk-summary
`,
      },
    ],
    anchors: [
      {
        id: "hub-risk-id",
        role: "link",
        needle: "解析器的六个边界缺陷",
        expect: {
          1: { kind: "same", needle: "解析器的六个边界缺陷" },
          2: { kind: "changed", needle: "当前最大风险已转移到双机断网恢复" },
          4: { kind: "changed", needle: "所有阻塞风险已清零" },
        },
        description: "Block with explicit ^risk-summary rewritten completely twice",
      },
      {
        id: "hub-milestone-2",
        role: "row-link",
        needle: "文档模型评审",
        expect: {
          1: { kind: "changed", needle: "文档模型评审" },
          2: { kind: "changed", needle: "文档模型评审" },
          4: { kind: "changed", needle: "文档模型评审" },
        },
        description: "Short Chinese milestone table row whose status flips 待开始 -> 进行中 -> 已完成 and a new row is inserted right below",
      },
    ],
  },

  // 26: Bug triage log (uniform short lines moving from Open to Resolved)
  {
    id: "26-bug-triage-log",
    title: "Bug Triage Log (short uniform entries moving sections)",
    category: "bug-triage",
    language: "en",
    sparseCheckpoints: [0, 2, 4],
    versions: [
      {
        label: "v0",
        text: `# Bug Triage

## Open
- **BUG-101** [P1] Empty note crashes outline reader — Alice
- **BUG-102** [P2] Long button overflows 360px pane — Bob
- **BUG-103** [P0] Block ID on next line ignored — Alice
- **BUG-104** [P2] Heatmap skips empty middle cell — Carol
- **BUG-105** [P1] Solo mode leaks assignee filter — Bob
- **BUG-106** [P3] Typo in Chinese settings heading — Carol

## Resolved
- **BUG-099** [Fixed] Duplicate telemetry init — Alice
`,
      },
      {
        label: "v1 BUG-103 & 105 fixed and moved to Resolved",
        text: `# Bug Triage

## Open
- **BUG-101** [P1] Empty note crashes outline reader — Alice
- **BUG-102** [P2] Long button overflows 360px pane — Bob
- **BUG-104** [P2] Heatmap skips empty middle cell — Carol
- **BUG-106** [P3] Typo in Chinese settings heading — Carol
- **BUG-107** [P1] Price range $5 to $10 parsed as formula — Alice

## Resolved
- **BUG-103** [Fixed] Block ID on next line ignored — Alice
- **BUG-105** [Fixed] Solo mode leaks assignee filter — Bob
- **BUG-099** [Fixed] Duplicate telemetry init — Alice
`,
      },
      {
        label: "v2 BUG-101 reassigned + BUG-102 fixed",
        text: `# Bug Triage

## Open
- **BUG-101** [P0] Empty note crashes outline reader — Bob
- **BUG-104** [P2] Heatmap skips empty middle cell — Carol
- **BUG-106** [P3] Typo in Chinese settings heading — Carol
- **BUG-107** [P1] Price range $5 to $10 parsed as formula — Alice
- **BUG-108** [P1] Frontmatter shifted down by top insert — Alice

## Resolved
- **BUG-102** [Fixed] Long button overflows 360px pane — Bob
- **BUG-103** [Fixed] Block ID on next line ignored — Alice
- **BUG-105** [Fixed] Solo mode leaks assignee filter — Bob
- **BUG-099** [Fixed] Duplicate telemetry init — Alice
`,
      },
      {
        label: "v3 BUG-101 fixed + BUG-106 closed won't-fix (deleted)",
        text: `# Bug Triage

## Open
- **BUG-104** [P2] Heatmap skips empty middle cell — Carol
- **BUG-107** [P1] Price range $5 to $10 parsed as formula — Alice
- **BUG-108** [P1] Frontmatter shifted down by top insert — Alice

## Resolved
- **BUG-101** [Fixed] Empty note crashes outline reader — Bob
- **BUG-102** [Fixed] Long button overflows 360px pane — Bob
- **BUG-103** [Fixed] Block ID on next line ignored — Alice
- **BUG-105** [Fixed] Solo mode leaks assignee filter — Bob
- **BUG-099** [Fixed] Duplicate telemetry init — Alice
`,
      },
      {
        label: "v4 BUG-104 & 107 fixed",
        text: `# Bug Triage

## Open
- **BUG-108** [P1] Frontmatter shifted down by top insert — Alice

## Resolved
- **BUG-104** [Fixed] Heatmap skips empty middle cell — Carol
- **BUG-107** [Fixed] Price range $5 to $10 parsed as formula — Alice
- **BUG-101** [Fixed] Empty note crashes outline reader — Bob
- **BUG-102** [Fixed] Long button overflows 360px pane — Bob
- **BUG-103** [Fixed] Block ID on next line ignored — Alice
- **BUG-105** [Fixed] Solo mode leaks assignee filter — Bob
- **BUG-099** [Fixed] Duplicate telemetry init — Alice
`,
      },
    ],
    anchors: [
      {
        id: "bug-101",
        role: "task-source",
        needle: "BUG-101",
        expect: {
          1: { kind: "same", needle: "BUG-101" },
          2: { kind: "changed", needle: "BUG-101" },
          3: { kind: "changed", needle: "BUG-101" },
          4: { kind: "changed", needle: "BUG-101" },
        },
        description: "Short bug line whose priority changes [P1]->[P0]->[Fixed], assignee changes Alice->Bob, AND moves from Open to Resolved",
      },
      {
        id: "bug-103",
        role: "comment",
        needle: "BUG-103",
        expect: {
          1: { kind: "changed", needle: "BUG-103" },
          4: { kind: "changed", needle: "BUG-103" },
        },
        description: "Bug line moved from Open to Resolved with tag changed [P0]->[Fixed]",
      },
      {
        id: "bug-106",
        role: "comment",
        needle: "BUG-106",
        expect: {
          2: { kind: "same", needle: "BUG-106" },
          3: { kind: "gone" },
          4: { kind: "gone" },
        },
        description: "Deleted bug item",
      },
    ],
  },

  // 27: Operations runbook with nested ordered lists (renumbered!) and nested quotes/code
  {
    id: "27-sop-runbook-nested-lists",
    title: "Release Rollback Runbook (nested ordered lists renumbered)",
    category: "sop-runbook",
    language: "en",
    sparseCheckpoints: [0, 2, 4],
    versions: [
      {
        label: "v0",
        text: `# Emergency Rollback Runbook

1. Freeze merges on the integration branch.
   - Notify every zone coordinator in the board channel.
   > Never force-push to main or orbit-collab.
2. Capture the failing build manifest and plugin bundle hash.
   \`\`\`bash
   shasum -a 256 dist/main.js dist/manifest.json
   \`\`\`
3. Restore the previous known-good manifest in the staging vault.
   - Re-enable legacy plugins only if the migration snapshot exists.
4. Run the two-Mac smoke test before reopening merges.
`,
      },
      {
        label: "v1 insert new step 2 (renumbers 2->3, 3->4, 4->5!)",
        text: `# Emergency Rollback Runbook

1. Freeze merges on the integration branch.
   - Notify every zone coordinator in the board channel.
   > Never force-push to main or orbit-collab.
2. Snapshot the active SQLite store on both Macs before touching plugins.
   - Copy the snapshot into the local backup folder.
3. Capture the failing build manifest and plugin bundle hash.
   \`\`\`bash
   shasum -a 256 dist/main.js dist/manifest.json
   \`\`\`
4. Restore the previous known-good manifest in the staging vault.
   - Re-enable legacy plugins only if the migration snapshot exists.
5. Run the two-Mac smoke test before reopening merges.
`,
      },
      {
        label: "v2 update command inside nested code + edit step 4 sub-bullet",
        text: `# Emergency Rollback Runbook

1. Freeze merges on the integration branch.
   - Notify every zone coordinator in the board channel.
   > Never force-push to main or orbit-collab.
2. Snapshot the active SQLite store on both Macs before touching plugins.
   - Copy the snapshot into the local backup folder.
3. Capture the failing build manifest and plugin bundle hash.
   \`\`\`bash
   shasum -a 256 dist/main.js dist/manifest.json dist/styles.css
   \`\`\`
4. Restore the previous known-good manifest in the staging vault.
   - Re-enable legacy plugins only if the verified migration snapshot exists.
5. Run the two-Mac smoke test before reopening merges.
`,
      },
      {
        label: "v3 insert step 5 + split warning",
        text: `# Emergency Rollback Runbook

1. Freeze merges on the integration branch.
   - Notify every zone coordinator in the board channel.
   > Never force-push to main, orbit-collab, or orbit-personal.
2. Snapshot the active SQLite store on both Macs before touching plugins.
   - Copy the snapshot into the local backup folder.
3. Capture the failing build manifest and plugin bundle hash.
   \`\`\`bash
   shasum -a 256 dist/main.js dist/manifest.json dist/styles.css
   \`\`\`
4. Restore the previous known-good manifest in the staging vault.
   - Re-enable legacy plugins only if the verified migration snapshot exists.
5. Verify no orphaned background workers remain running on peer-host.
6. Run the two-Mac smoke test before reopening merges.
`,
      },
      {
        label: "v4 reorder steps 2 & 3",
        text: `# Emergency Rollback Runbook

1. Freeze merges on the integration branch.
   - Notify every zone coordinator in the board channel.
   > Never force-push to main, orbit-collab, or orbit-personal.
2. Capture the failing build manifest and plugin bundle hash.
   \`\`\`bash
   shasum -a 256 dist/main.js dist/manifest.json dist/styles.css
   \`\`\`
3. Snapshot the active SQLite store on both Macs before touching plugins.
   - Copy the snapshot into the local backup folder.
4. Restore the previous known-good manifest in the staging vault.
   - Re-enable legacy plugins only if the verified migration snapshot exists.
5. Verify no orphaned background workers remain running on peer-host.
6. Run the two-Mac smoke test before reopening merges.
`,
      },
    ],
    anchors: [
      {
        id: "sop-step-capture",
        role: "comment",
        needle: "Capture the failing build manifest",
        expect: {
          1: { kind: "same", needle: "Capture the failing build manifest" },
          2: { kind: "changed", needle: "Capture the failing build manifest" },
          4: { kind: "changed", needle: "Capture the failing build manifest" },
        },
        description: "Ordered list item renumbered 2->3->2 (remember docmodel says item numbers don't count!) while its nested code child changes",
      },
      {
        id: "sop-nested-quote",
        role: "comment",
        needle: "Never force-push to main",
        expect: {
          2: { kind: "same", needle: "Never force-push to main" },
          3: { kind: "changed", needle: "Never force-push to main, orbit-collab, or orbit-personal" },
          4: { kind: "changed", needle: "Never force-push to main, orbit-collab, or orbit-personal" },
        },
        description: "Blockquote nested inside ordered list item 1 edited slightly",
      },
      {
        id: "sop-step-final",
        role: "link",
        needle: "Run the two-Mac smoke test",
        expect: {
          1: { kind: "same", needle: "Run the two-Mac smoke test" },
          3: { kind: "same", needle: "Run the two-Mac smoke test" },
          4: { kind: "same", needle: "Run the two-Mac smoke test" },
        },
        description: "Final ordered list item renumbered 4 -> 5 -> 6 without changing its text",
      },
    ],
  },

]
