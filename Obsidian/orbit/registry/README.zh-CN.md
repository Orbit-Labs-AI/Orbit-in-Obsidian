# Orbit 功能登记表

[English](README.md) | 简体中文

本目录保存 `npm run check:registry` 使用的仓库内权威数据：

- `modules.jsonl`：已登记的模块 ID、双语名称、职责、分区、批次和默认依赖。
- `words.jsonl`：共享词汇表、禁用词、混用配对、日常例外短语以及仅限团队的词语。
- `origins.txt`：旧版调研和功能盘点中已冻结的来源键。
- `released-team.txt` 与 `released-personal.txt`：旧团队版和个人版已发布的九类[声明](../src/shared/registry.ts)的键，均已冻结。
- `old/<module>.jsonl`：每个模块的来源映射、可机检的延续记录（`reader`、`test` 与可选 `successor`）以及附可核验来源的退役记录（`why`、`source`），按 `old` 键排序。
- `old.jsonl`：可选的共享来源/退役文件（各模块拆分到 `old/` 目录后保持为空）。
- `tools.jsonl`：可选的外部 CLI、打包、安装器和测试运行脚本声明（`id`、`feature`、`at`、`zh`、`en` 与可选的 `replaces`）。多个不同的 `id` 可以指向同一个 `at` 脚本路径。`src/` 中没有代码引用此文件，因此它不会打包进 `main.js`。
- `asks.ts`：受限操作（`agent: "never"`、`agent: "asks"`、`shown: true`）、Agent 须先询问才能更改的设置（`agent: "asks"`）与确认弹窗使用点的唯一清单（`stays` 列明允许依据的规则，`goes` 按分区列出待移除项且只减不增），由 `test/registry/asks.test.ts` 校验。
- `open-records.ts`：没有访问规则、因而每位成员都可修改的共享记录，逐项写明理由，由 `test/registry/open-records.test.ts` 校验。

各模块的产品功能清单位于 `Obsidian/orbit/src/modules/<module>/features.ts`。位于 `src/contracts/<module>.ts`、`src/modules/<module>/contract.ts` 或 `src/kernel/own.ts` 的契约文件也可导出 `retired: readonly { key: OldKey; why: string }[]` 来声明已退役的发布键。

## 查找功能对应的代码

在 Git 仓库根目录运行 `node Obsidian/orbit/scripts/registry.ts --show`。每项功能的 `items` 来自契约中声明的操作、贡献点、贡献、事件处理程序等，或来自 `registry/tools.jsonl`。测试标签指向验证功能的用例，不能代替实现。

同一项声明也为其他功能服务时，在其他功能的 `refs` 字段中列出引用，例如 `["command:inbox.open", "command:activity.open", "command:notify.send-test"]`。每个引用必须对应唯一的声明。控件的文字或另一项功能的设置不能代替控件背后的实现。

如果没有声明指明该功能，就在 `features.ts` 的对应行填写 `code`，写明文件和实际的代码符号，例如 `src/modules/export/pdf/page-layout.ts#buildPageRuleCss`。可以指向 `src/` 或 `scripts/` 下的具名函数、有初始值的变量、类、方法或默认导出。对于 `src/contracts/` 下的文件，`code` 只能指向导出的实现，不能指向标签、操作说明或设置说明。完全由样式表实现的布局，要在 `#` 后写出完整的选择器。缺少对应代码、目标不存在或已改名，都会导致检查失败。选定的代码是否确实实现了该功能，还要对照行为测试核实。

## 平台兼容声明（`platforms`）

`features.ts` 中的每条功能记录包含 `platforms` 字段，取值为 `"all"` 或覆盖 `mac`、`windows`、`linux`、`tablet`、`phone` 与 `mobile`（代表 `tablet` 与 `phone` 两者，且不能与其中任一并列）的例外对象。仅记录例外平台，未列出的平台表示按设计正常工作。每条例外须以 `"another way: "` 或 `"no: "` 开头并附一句英文说明；将全部五个平台标为 `"no"` 会被拒绝。尚未填写 `platforms` 的条目当前按模块计数，但同一模块只要有一条填写了 `platforms`，其余未填条目即被拒绝；在 `--release` 下全局拒绝未填条目。与 `what` 一样，`platforms` 只供开发者使用：`src/` 里没有代码引用 `features.ts`，两者都不会进入 `main.js`。

## 已发布名称的延续与退役记录

已发布的团队版与个人版键若以不同类型、共享读取器或改名后的机制继续存在，或已获明确批准退役，均记录在 `old/<module>.jsonl` 中，并由校验器对照仓库磁盘文件核验：

- 延续记录（`old`、`reader`、`test` 与可选 `successor`）：
  - `reader`：格式为 `Obsidian/orbit/src/<file>#<symbol>`。校验器会确认文件存在且在注释之外声明了 `<symbol>`，并拒绝仅列出弃用项的清单（`src/shared/old-settings*.ts` 中的 `DROPPED_*` 以及 `src/modules/transfer/places.ts` 中的 `left(...)` 条目）。
  - `test`：格式为 `Obsidian/orbit/test/<file>.test.<ext>#<probe>`。校验器会确认文件存在、包含 `test()` 或 `it()` 用例，且在注释之外出现 `<probe>`。
  - `successor`（可选）：单个已声明条目（`<kind>:<id>`）或功能（`feature:<id>`），或旧项拆分为多个后继时的非空列表。当 `old` 的固定字面部分未出现在有效读取器代码或测试文件中时必须填写。运行 `node Obsidian/orbit/scripts/registry.ts --renamed-lives-on` 可输出全部带有 `successor` 的条目供审计。
- 已发布键退役记录（`old`、`why`、`source`）：在 `old/<module>.jsonl` 中退役已发布的 `team/*` 或 `personal/*` 键必须提供可核验的 `source`（`owner:<rev>#<id>`、`contract:src/<path>.ts` 或仓库中真实存在的 `doc:<path>#<anchor>`）；纯自由文本退役会被拒绝。

<a id="owner-2026-12-30"></a>
## 2026-12-30 负责人决定：退役 98 个旧名称

2026-12-30 负责人批准退役 98 个旧团队版和个人版键（可以不再读取旧名字）。这些名称不再需要运行时读取器。它们在 `old/<module>.jsonl` 中的记录使用 `"source": "doc:Obsidian/orbit/registry/README.md#owner-2026-12-30"`，磁盘上的既有文件保持不变。其余没有经过验证的运行时读取器和断言测试的名称在 `--release --all` 中继续保持未决；只有这 98 个键和此前两项经负责人批准的退役（`owner:bc4740f21#work/board.bases-view` 与 `owner:bc4740f21#Q10`）记为已退役。

<a id="owner-2026-12-30-0337"></a>
## 2026-12-30 03:37 负责人决定：退役 29 个旧显示、标记、插件同步与命令键

2026-12-30 03:37 负责人批准退役全部 29 个剩余旧键：15 个旧看板显示设置、上次打开的项目、第三方插件同步设置与快照记录、保存的 Obsidian Git 数值、4 个页面标记属性，以及 3 个操作和命令（都不带）。它们在 `old/<module>.jsonl` 中的记录使用 `"source": "doc:Obsidian/orbit/registry/README.md#owner-2026-12-30-0337"`。磁盘上的既有文件保持不变，本决定不涵盖这 29 个之外的任何键。

<a id="owner-2026-12-30-0341"></a>
## 2026-12-30 03:41 负责人决定：旧数据不必带入新版

2026-12-30 03:41 负责人决定：所有功能都要迁移到新版，旧数据和旧版本兼容不必考虑（功能是要迁移过来重构的，只是很多就数据处理和版本兼容不用考虑）。因此，接管只提供没有已知问题的部分。据此退役 19 个旧键：旧设备信任的签名密钥（`team/orbit-sync/setting/signersPin`，这项功能由操作 `guard.pin-signers` 继续提供）；旧同步的开关（`team/orbit-sync/setting/enabled`，现由 `sync.git` 与 `config.device-sync-choice` 提供）；旧同步保存在 `.git/orbit-sync/` 下的 12 个内部状态文件与文件夹（`emptied.json`、`half-moves.json`、`held-aside`、`held-config.json`、`held-conflicts`、`held-deletes.json`、`held-merges.json`、`held-since.json`、`kept`、`private-moves.jsonl`、`pull.json`、`renames.json`）；`Collaboration/records/releases/` 下旧插件的更新通知；`Collaboration/log/staging/` 下的日志暂存文件；`<config>/plugins/orbit-projects/snapshots/<repo>.json` 这两份旧项目快照缓存；以及未使用的 Orbit Sync `local.json` 设置文件。它们的记录都使用 `"source": "doc:Obsidian/orbit/registry/README.md#owner-2026-12-30-0341"`，原引文不变，旧文件仍留在原处。

## 导入模块的功能清单

不要创建空的 `features.ts`，也不要用占位内容填充。模块的功能清单在 `<staging>/features/<module>.jsonl` 中准备好后，运行以下命令导入：

```sh
node Obsidian/orbit/scripts/registry/import.ts <staging-registry-dir> <module> [<module>...]
```

导入脚本至少需要指定一个模块名，且在未传 `--replace` 时会拒绝覆盖已存在 `features.ts` 的模块。若暂存区的 `words.jsonl` 或 `modules.jsonl` 一并有更新，追加 `--sync-vocab`。随后校验产品功能条目与旧来源键的 1:1 对应关系，并运行登记表检查：

```sh
node Obsidian/orbit/scripts/registry/import.ts --verify <staging-registry-dir> <module> [<module>...]
npm run check:registry
```
