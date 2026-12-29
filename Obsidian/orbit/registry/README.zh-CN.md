# Orbit 功能登记表

[English](README.md) | 简体中文

本目录保存 `npm run check:registry` 使用的仓库内权威数据：

- `modules.jsonl`：已登记的模块 ID、双语名称、职责、分区、批次和默认依赖。
- `words.jsonl`：共享词汇表、禁用词、混用配对、日常例外短语以及仅限团队的词语。
- `origins.txt`：冻结的 1,270 条旧版调研与功能盘点来源键。
- `released-team.txt` 与 `released-personal.txt`：冻结的旧团队版（504 条）与旧个人版（285 条）9 类已发布键。
- `old/<module>.jsonl`：按模块拆分的来源映射与退役说明，按 `old` 键排序，避免并行分支合并时在单一文件冲突。
- `old.jsonl`：可选的共享来源/退役文件（各模块拆分到 `old/` 目录后保持为空）。
- `tools.jsonl`：可选的外部 CLI、打包、安装器和测试运行脚本声明（`id`、`feature`、`at`、`zh`、`en` 与可选的 `replaces`）。多个不同的 `id` 可以指向同一个 `at` 脚本路径。`src/` 中没有代码引用此文件，因此向 `main.js` 增加 0 字节。
- `asks.ts`：受限操作（`agent: "never"`、`agent: "asks"`、`shown: true`）、Agent 须先询问才能更改的设置（`agent: "asks"`）与确认弹窗使用点的唯一清单（`stays` 列明允许依据的规则，`goes` 按分区列出待移除项且只减不增），由 `test/registry/asks.test.ts` 校验。
- `open-records.ts`：没有访问规则、因而每位成员都可修改的共享记录，逐项写明理由，由 `test/registry/open-records.test.ts` 校验。

各模块的产品功能清单位于 `Obsidian/orbit/src/modules/<module>/features.ts`。位于 `src/contracts/<module>.ts`、`src/modules/<module>/contract.ts` 或 `src/kernel/own.ts` 的契约文件也可导出 `retired: readonly { key: OldKey; why: string }[]` 来声明已退役的发布键。

## 平台兼容声明（`platforms`）

`features.ts` 中的每条功能记录包含 `platforms` 字段，取值为 `"all"` 或覆盖 `mac`、`windows`、`linux`、`tablet`、`phone` 与 `mobile`（代表 `tablet` 与 `phone` 两者，且不能与其中任一并列）的例外对象。仅记录例外平台，未列出的平台表示按设计正常工作。每条例外须以 `"another way: "` 或 `"no: "` 开头并附一句英文说明；将全部五个平台标为 `"no"` 会被拒绝。尚未填写 `platforms` 的条目当前按模块计数，但同一模块只要有一条填写了 `platforms`，其余未填条目即被拒绝；在 `--release` 下全局拒绝未填条目。与 `what` 一样，`platforms` 只供开发者使用：`src/` 里没有代码引用 `features.ts`，两者都不会进入 `main.js`。

## 导入下一个已完成的模块清单

任何模块都不生成空白或虚构的 `features.ts`。当其余模块在暂存区完成合并清单（`<staging>/features/<module>.jsonl`）后，用一条命令导入仓库：

```sh
node Obsidian/orbit/scripts/registry/import.ts <staging-registry-dir> <module> [<module>...]
```

导入脚本至少需要指定一个模块名，且在未传 `--replace` 时会拒绝覆盖已存在 `features.ts` 的模块。若暂存区的 `words.jsonl` 或 `modules.jsonl` 一并有更新，追加 `--sync-vocab`。随后校验产品功能条目与旧来源键的 1:1 对应关系，并运行登记表检查：

```sh
node Obsidian/orbit/scripts/registry/import.ts --verify <staging-registry-dir> <module> [<module>...]
npm run check:registry
```
