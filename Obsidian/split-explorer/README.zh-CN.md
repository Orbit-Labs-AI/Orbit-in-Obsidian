# Split Explorer

[English](README.md) | 简体中文

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](../../LICENSE)
[![Obsidian](https://img.shields.io/badge/Obsidian-%3E%3D1.14%20desktop-7C3AED?logo=obsidian&logoColor=white)](#环境要求)

**一个仓库，两份文件列表：上面是你自己的笔记，下面放留给 Agent 的内容，不多建一个文件夹。**

Split Explorer 是一个 Obsidian 插件，面向与 AI Agent 共用的仓库。它把文件列表一分为二：原来的**文件列表**成为 **Human** 区，下方另有一个 **Agent** 区。两个区都显示仓库里真实的文件夹，各自只列出属于本区的文件，以及通往这些文件的文件夹。不移动任何文件，也不新建“Agent”或“Human”文件夹，所以文件夹层级不会变深。插件没有依赖，也没有构建步骤：`main.js` 就是源码。

- [功能](#功能)
- [环境要求](#环境要求)
- [安装](#安装)
- [使用](#使用)
- [设置与命令](#设置与命令)
- [数据与隐私](#数据与隐私)
- [开发与测试](#开发与测试)
- [限制](#限制)
- [卸载](#卸载)

## 功能

- **两个区，同一套文件夹。** 同一个项目文件夹下，项目笔记可以在 Human 区，给 Agent 的说明可以在 Agent 区。文件夹在每个含有其内容的区里都会出现；空文件夹留在它所属的区。
- **笔记自己声明归属。** 带有属性 `workspace: agent` 的笔记进入 Agent 区，`workspace: human` 进入 Human 区。Agent 写笔记时可以自己设置这个属性，任何读取 front matter 的工具也都能看到它。
- **文件夹和其他文件按规则归类。** Agent 规则写法同 `.gitignore`，可以把整个文件夹、某类文件或某个名称送进 Agent 区；以 `!` 开头的行把它们送回 Human 区。仓库可以在 `.split-explorer` 文件里自带规则，让共用这个仓库的每个人看到同样的分区；每台设备还可以再加自己的规则。`AGENTS.md`、`CLAUDE.md` 和 `GEMINI.md` 默认在 Agent 区。
- **拖一下就能移动。** 把文件、文件夹或多选项目从一个列表拖到另一个列表，或者右键选择 **移到 Agent 区** 或 **移到 Human 区**。用某个区的按钮或菜单新建的笔记和文件夹会留在该区。
- **文件列表的其他功能照常可用。** 每个区都是 Obsidian 自己的文件列表，排序、筛选框、拖放、重命名和右键菜单都在；两个区分别记住各自展开的文件夹。**在文件列表中显示当前文件**、面包屑和文件夹书签会打开含有该项目的那个区；当前打开的文件只在列出它的区里高亮。
- **融入你的仓库。** 主题样式对两个区都生效，[Iconic](https://github.com/gfxholo/iconic) 插件的图标在两个区都显示，插件的文字跟随 Obsidian 的语言（英文或简体中文）。

### 项目属于哪个区

1. 笔记自己的属性（`workspace: agent` 或 `workspace: human`；属性名可以修改，不区分大小写）。
2. 否则看匹配该项目本身的 Agent 规则：先是仓库的规则，再是本设备的规则。多行匹配时以最后一行为准，所以本设备的行优先于仓库的行。
3. 否则跟随所在文件夹，再往上直到仓库根目录；根目录下默认都是 Human。

离项目最近的一层说了算：笔记的属性优先于其文件夹的规则，子文件夹的规则优先于父文件夹的规则。

### Agent 规则

每行一个模式，匹配时不区分大小写：

| 模式 | 匹配 |
|---|---|
| `AGENTS.md` | 任意层级中名为 `AGENTS.md` 的项目（不含斜杠：按名称匹配） |
| `*.prompt.md` | 所有以 `.prompt.md` 结尾的名称 |
| `/00-System` | 仓库根目录下的文件夹 `00-System` 及其中的全部内容（含斜杠：从根目录匹配路径） |
| `Projects/*/Specs` | `Projects` 中任一文件夹下一层的 `Specs`；`*` 不跨文件夹 |
| `Projects/**/Specs` | `Projects` 下任意层级的 `Specs`；`**` 可跨文件夹 |
| `Logs/` | 任意层级中名为 `Logs` 的文件夹；末尾的斜杠表示只匹配文件夹 |
| `!/00-System/Templates` | 把该文件夹送回 Human 区，覆盖上面的 `/00-System` |
| `# 说明` | 注释 |

### 整个仓库共用的规则

仓库根目录的 `.split-explorer` 文件保存给所有拥有这个仓库的人的规则，例如所有从 Git 克隆它的人。写法相同，每行一个模式：

```text
# 本仓库的 Agent 规则
/00-System
!/00-System/Templates
```

- 在 **设置 → Split Explorer → 本仓库的 Agent 规则** 中编辑，或者用任何编辑器、Agent 修改；Obsidian 会隐藏以点开头的文件。磁盘上的变化（例如 Git 拉取）插件会立即察觉。
- 插件只在两种情况下写这个文件：你编辑了这个框；或者你在 Obsidian 中重命名、移动了文件里提到的文件夹或文件，让对应的行跟着更新。注释、空行和换行符都保持原样。
- 在两个区之间移动项目从不修改这个文件：它会在本设备的规则里添加或删除一行，本设备的规则排在仓库规则之后，因此可以覆盖它们。

## 环境要求

- 桌面端 Obsidian 1.14 或更高版本，并启用核心插件“文件列表”。已在 macOS 上的 Obsidian 1.14.4 中测试。

## 安装

把 `main.js`、`manifest.json` 和 `styles.css` 复制到 `<仓库>/.obsidian/plugins/orbit-split-explorer/`，或者用脚本完成：

```sh
git clone https://github.com/Orbit-Labs-AI/orbit-tools.git
cd orbit-tools/Obsidian/split-explorer
./install.sh /path/to/vault
```

然后在 Obsidian 中打开 **设置 → 第三方插件**，刷新已安装插件列表（或重启 Obsidian），打开 **Split Explorer**。Agent 区会出现在文件列表下方，约占侧栏高度的三分之一；拖动分隔线即可调整大小，也可以在设置中把它放到文件列表上方。更新的方法相同；脚本不会改动仓库里的 `data.json`。要加载新版本，请重启 Obsidian，或关闭再打开插件。

## 使用

- **在两个区之间移动。** 把文件、文件夹或多选项目从一个列表拖到另一个列表的任意位置，或拖到它的 **Agent** / **Human** 标签上。也可以右键 → **移到 Agent 区** / **移到 Human 区**；选中多个项目时，菜单只移动尚不在目标区的那些。对当前打开的文件，也有命令可以做同样的事。
- **移动时改动了什么。** 移动笔记会设置它的属性；如果笔记所在的文件夹本来就属于目标区，则删除该属性。移动文件夹、图片或其他非笔记文件，会在本设备的 Agent 规则中添加一行，例如 `/Projects/Specs`（移到 Human 区则是 `!/Projects/Specs`），不再需要时删除该行。在 Obsidian 中重命名或移动时，本设备和仓库规则里的路径都会随之更新。
- **在某个区里新建。** 某个区的 **新建笔记**、**新建文件夹** 按钮和文件夹菜单新建的项目会留在该区。这样新建的笔记会立即获得属性；如果 Templater 为该文件夹设置了模板，模板照常套用，属性也会保留。
- **让 Agent 自己归档。** 可以在 `AGENTS.md` 等说明中要求 Agent：为自己写的笔记加上

  ```yaml
  ---
  workspace: agent
  ---
  ```

- **取消分区。** 关闭 Agent 区的标签页，文件列表就重新显示全部文件。命令或设置中的 **显示 Agent 区** 会把它重新打开。

在两个列表之间拖动只改变项目所在的区：无论放在另一个列表的哪个位置，磁盘上的文件都不会移动。在同一个列表里拖动，仍像 Obsidian 平时那样把文件移到别的文件夹。

## 设置与命令

**设置 → Split Explorer**：

| 设置 | 作用 | 默认值 |
|---|---|---|
| Agent 区 → **显示** | 在文件列表旁打开 Agent 区 | — |
| Agent 区的位置 | 文件列表下方或上方；修改后，已打开的 Agent 区会随之移动 | 文件列表下方 |
| 属性 | 用来指定分区的笔记属性，值为 `agent` 或 `human` | `workspace` |
| 本仓库的 Agent 规则 | 保存在仓库根目录 `.split-explorer` 中的模式，与所有拥有这个仓库的人共用；见[整个仓库共用的规则](#整个仓库共用的规则)。框为空时不会创建文件 | 空 |
| 本设备的 Agent 规则 | 保存在本设备插件设置中的模式，在仓库的规则之后生效；见 [Agent 规则](#agent-规则) | `AGENTS.md`、`CLAUDE.md`、`GEMINI.md` |
| 分区标签 | 在两个列表上方显示 **Human** 和 **Agent**；标签同时也是拖放目标 | 开 |

命令：

- **显示 Agent 区**
- **把当前文件移到 Agent 区**
- **把当前文件移到 Human 区**

## 数据与隐私

- 插件不发出任何网络请求。
- 设置和本设备的规则保存在 `.obsidian/plugins/orbit-split-explorer/data.json`。不把插件 `data.json` 纳入 Git 的仓库（例如 Orbit Labs 团队仓库）中，这些规则按设备分别保存。
- 仓库的规则保存在仓库根目录的 `.split-explorer` 中，随仓库一起同步；笔记属性则随笔记一起同步。
- 只有移动笔记时才会改动笔记：通过 Obsidian 自身的 front matter 编辑添加或删除一个属性。front matter 不是有效 YAML 的笔记保持原样，并会弹出提示说明原因。
- Obsidian 的本地存储中有一个按设备保存的标记，记录 Agent 区已经打开过一次，这样你关闭它之后不会被自动重新打开。

## 开发与测试

Split Explorer 在 `split-explorer` 分支上开发，只通过发布 pull request 进入 `main`；详见[设计与迭代准则](../../CONTRIBUTING.md#design-and-iteration-guidelines)（英文）。测试需要 Node.js 22.19 或更高版本：

```sh
cd Obsidian/split-explorer
npm test
```

测试覆盖规则的解析与匹配、规则行随重命名和移动的更新、笔记、文件夹和空文件夹如何归入各区、设置校验、中英文字符串、插件所依赖的方法包装，以及发布元数据。Obsidian 中的实际行为是在 macOS 上的 Obsidian 1.14.4 中，用一个单独的测试仓库检查的（Things 主题、Iconic 1.1.10、Templater 2.25.1）：分区布局及其位置设置，仓库的规则文件，移动笔记、文件夹和其他文件，重命名，在各区新建，在文件列表中显示，高亮，在两个列表之间拖动以及拖到标签上，关闭再打开插件与分区，重新加载，中英文设置页，以及排序 5000 篇笔记所需的时间。[测试记录](docs/testing.md)（英文）列出每项检查，[开发记录](docs/development.md)（英文）说明背后的决定。

## 限制

- Obsidian 没有用于筛选文件列表的公开 API，所以插件包装了文件列表的五个方法，这些方法已对照 Obsidian 1.14.4 核实。如果 Obsidian 更新后删除了它们，插件会保持关闭并提示；如果更新改变了它们的行为，可能需要新版插件。
- 仅限桌面端；手机和平板上的 Obsidian 会忽略插件，显示普通的文件列表。
- 规则中的路径只随 Obsidian 内的重命名更新。在 Obsidian 之外（例如由脚本、Agent 或 Git）重命名或移动的文件夹会失去其规则，旧的行会一直保留，直到你删除它。笔记无论移到哪里都保留属性。
- Obsidian Sync 不同步以点开头的文件，所以不会传送 `.split-explorer`；用 Obsidian Sync 同步的仓库只能依靠各设备自己的规则。
- 除 Iconic 外，其他装饰文件列表的插件可能只作用于 Human 区。
- 修改 Obsidian 的语言后，命令名称要在 Obsidian 重启后才更新。

## 卸载

在 **设置 → 第三方插件** 中关闭插件，关闭 Agent 标签页（此时显示“插件不再活动”），然后删除 `<仓库>/.obsidian/plugins/orbit-split-explorer/`，其中也包含设置和本设备的规则。如果仓库根目录有 `.split-explorer` 且没有别人使用，也一并删除。笔记会保留你设置过的 `workspace` 属性；搜索 `[workspace:agent]` 或 `[workspace:human]` 即可找到它们。

## 许可证

[MIT](../../LICENSE)
