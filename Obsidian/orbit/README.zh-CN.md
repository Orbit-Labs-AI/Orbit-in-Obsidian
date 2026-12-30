# Orbit in Obsidian（`orbit`）包

[English](README.md) | 简体中文

Orbit in Obsidian 是一个同时服务个人空间和团队空间的 Obsidian 插件。本目录包含插件源码、模块注册表、检查脚本、内置技能和测试。插件可在桌面端、手机和平板上从 Obsidian `1.15.0` 开始加载，版本号写在 [`manifest.json`](manifest.json) 中。安装说明和用户指南从[仓库 README](../../README.zh-CN.md) 开始阅读。

## 包的结构

`src/kernel/` 里的小型内核负责操作、权限、事件流、后台工作和存储。模块在 `src/contracts/` 中声明记录、操作、设置和扩展点，在 `src/modules/` 中实现它们。模块之间只通过这些声明和扩展点往来；`src/modules/index.ts` 是唯一导入各个模块的文件。`src/ui/` 存放共享界面外壳和控件，`src/platform/` 存放 Obsidian 与设备适配层，`src/workers/` 存放后台工作线程，`src/shared/` 存放不依赖 DOM 或 Node 的纯函数。

## 从源码构建

使用 Node.js 22.19 或更新版本，并在仓库根目录运行命令。测试和检查直接运行在 TypeScript 源码上，不需要先构建。

```sh
npm ci --ignore-scripts
npm run build
```

`npm run build` 会把 `main.js`、`manifest.json` 和 `styles.css` 写入 `Obsidian/orbit/dist/`（已被 Git 忽略），或写入通过 `-- --out <folder>` 指定的新目录或空目录。要安装到包含 `.obsidian` 的虚构测试仓库，可先用 `node Obsidian/orbit/install.mjs "/path/to/synthetic-vault" --from Obsidian/orbit/dist --enable --dry-run` 预览，只有一次性测试仓库才去掉 `--dry-run`。切勿安装到真实仓库。

## 检查与测试

每项检查都有对应的仓库根目录 npm 脚本；[检查、钩子与持续集成](../../docs/contributing-checks.zh-CN.md)逐一说明。

| 命令 | 用途 |
| --- | --- |
| `npm run typecheck` | 检查插件包类型，并检查不含 Node 类型的手机端代码 |
| `npm run check:boundaries` | 检查导入分层、模块隔离与隐私读取器 |
| `npm run check:craft` | 检查 `scripts/craft.json` 中登记的代码健康棘轮 |
| `npm run check:settings` | 检查设置声明、双语文案、命令与页面 |
| `npm run check:look` | 检查生成的外观样式表是否与源一致 |
| `npm run check:registry` | 检查模块注册表、功能、来源与词汇 |
| `npm run check:docs` | 检查指南清单、配对、链接、锚点与声明的名称 |
| `npm run check:budgets` | 检查构建产物、各部分体积与第三方声明 |
| `npm run check:notices` | 检查 `THIRD_PARTY_NOTICES.txt` 是否与打包依赖一致 |
| `npm run check:public` | 检查公开前的来源台账、分发规则与分支规则 |
| `npm test -- <filter>` | 运行 `test/` 下指定的离线测试 |
| `npm run test:changed -- --base <ref>` | 运行相对 `<ref>` 受影响测试 |
| `npm run test:apps` | 在全新配置和虚构仓库中运行 Obsidian 桌面端应用检查 |

`test/` 下的测试使用本地夹具离线运行，不调用付费模型。每个测试文件单独进程运行。`npm run test:apps` 只构建一次，并在全新的 Obsidian 配置和虚构仓库中运行所有 `*.app.check.ts`；它需要 Obsidian 桌面端。`test/e2e/README.md` 说明手机和平板检查以及如何为模块添加步骤。

## 代码放在哪里

`scripts/policy.ts` 定义了 `npm run check:boundaries` 执行的导入规则。各目录可以导入自身文件以及下表列出的层。

| `src/` 下的目录 | 还可以导入 |
| --- | --- |
| `main.ts` | `kernel`、`contracts`、`platform`、`ui`、`shared`、模块注册表和 `obsidian` |
| `modules/index.ts` | `kernel`、`contracts` 和模块实现 |
| `contracts/` | `kernel`；仅含数据的模块声明 |
| `shared/` | `contracts` 中的类型；不依赖 DOM、Obsidian 或 Node 全局对象的纯 ECMAScript |
| `kernel/` | `shared` |
| `platform/` | `kernel`、`contracts`、`shared`、Obsidian 和静态导入的 `fflate`；只有 `platform/desktop/` 可导入 Node 或 Electron，在桌面端以字面量 `import()` 加载 |
| `ui/` | `kernel`、`contracts`、`shared`、Obsidian、`preact` 和 `@preact/signals` |
| `modules/<id>/` | `kernel`、`contracts`、`ui`、`shared`，以及来自 `platform` 的 `import type`；禁止导入其他模块 |
| `workers/` | `kernel`、`shared` 和 `contracts` 中的类型 |

## 模块与契约

- 契约：新建 `src/contracts/<id>.ts`，放置仅含数据的记录、操作、设置和扩展点。
- 模块：新建 `src/modules/<id>/`，放入 `features.ts`，并在 `test/modules/<id>/` 下添加测试，然后在 `src/modules/index.ts` 中登记一项 `{ of, load }`。使用显式 `.ts` 导入和 Node 可直接剥离类型的语法。
- 界面：在模块契约中声明视图、弹窗、命令、功能区图标、菜单和代码块；`src/ui/shell/` 随模块一起添加和移除它们。组件和窗口服务从 `src/ui/index.ts` 导入。
- 设置：在模块契约中为每项设置写一句话说明每个取值（`says`）并注明位置（`at`）；`npm run check:settings` 会对照 `scripts/settings/register.jsonl` 检查。
- 工作线程与依赖：新建 `src/workers/<id>.ts`，辅助文件放在子目录；添加依赖前先检查许可证、手机端兼容性和打包体积。运行 `npm run notices`，并一起提交根目录清单、锁文件和 `THIRD_PARTY_NOTICES.txt`。

## 记录与私密内容

Orbit 把共享记录保存在 `Orbit-Ob/log/`，把私密记录保存在 `Orbit-Ob/private/`，从不写进笔记。团队 Git 同步会排除 `Orbit-Ob/private/`，Orbit 在团队空间写入私密内容之前会确认这一排除；文件夹分开存放不等于加密。一次性导入会把已识别的旧 `Orbit/` 记录复制到 `Orbit-Ob/`，不删除也不重命名原文件。记录格式和恢复规则见 `src/kernel/store/` 与 `src/platform/host/` 下的 README。

## 使用数据

默认构建（`npm run build`）不包含发送模块、使用数据设置和接收地址；`scripts/distribution.ts` 会拒绝包含其中任何一项的社区版构建。要在直接分发的版本中加入发送模块，请运行 `npm run build -- --distribution=direct --usage --receiver=HTTPS_URL --out <folder>/orbit`。必须指定 HTTPS 基础地址，不能包含凭据、查询参数或片段。没有默认地址。发送器会在地址后加上 `/v1/days`，不会跟随重定向。源码映射和构建记录保存在插件目录外的 `<folder>/usage/` 下。

在 `--usage` 构建中，`telemetry.send` 设置默认关闭（见 `src/contracts/telemetry.ts` 中的 `normal: false`）。在首次启动页展示使用数据说明并且本人开启**发送使用数据**之前，Orbit 既不统计也不发送任何数据。开启之后，Orbit 才统计操作和出错记录，形成每日汇总并在联网时发送；汇总从不包含笔记内容、标题、路径、姓名、评论、提示词或凭据。

Orbit 最多重试排队中的汇总 14 天。在“设置 → Orbit in Obsidian → 维护”中，**看看发送过什么**会显示最近 30 天的记录和消息的原始字节；关闭**发送使用数据**会停止统计、取消当前请求并清空队列。如果中断的请求可能已经到达服务器，Orbit 会保留一条“可能已送达”的记录，不再重发。`server/telemetry/` 中的维护者端接收程序只与插件共用 `src/shared/usage.ts`，只监听 `127.0.0.1`，不属于插件。

## 重复任务

打开一项任务，点**添加**和**重复**，应用前先核对接下来的三个日期。重复规则从截止日或完成日算起；没有截止日期时，第一个间隔从完成时开始。**完成**和**跳过本次**各自最多生成一个后续任务，它保留任务标题、人员、权限、项目、父任务和清单，但清单从头开始未勾选。重新打开再完成时会尊重对后续任务的修改，也不会恢复已删除的后续任务。取消会结束重复。带 🔁 的笔记复选框仍由 Tasks 插件负责；Agent 调用 `task.set-repeat` 和 `task.skip`。

## 技能与外部接入

`skills/` 以中英文配对形式保存八项内置技能，另有来自 `obsidianmd/obsidian-skills`、采用 MIT 许可证并附许可证文件的 `skills/obsidian-skills/`。修改技能时只需编辑相应的 Markdown 文件。下次构建时，这些文件会和指南一起打包进 `main.js`。已连接的程序通过 `127.0.0.1` 上的 MCP 使用 `help`、`read` 和 `change` 三个工具访问 Orbit。`agent.mjs` 可以在电脑上从命令行发送请求，并可用票据查询结果，避免重复发送。

## 第三方许可声明

`THIRD_PARTY_NOTICES.txt` 由 `npm run notices` 根据 esbuild 元数据和 `scripts/notices/static.json`、按 `scripts/licenses.ts` 的许可证白名单生成；`npm run check:notices` 会在声明过时失败。`src/shared/match/` 中的内置语言数据表也连同来源和许可证列在 `THIRD_PARTY_NOTICES.txt` 中。

## 更多文档

- [仓库 README](../../README.zh-CN.md)——概览、安装和现场指南示例。
- [参与贡献](../../CONTRIBUTING.zh-CN.md)——开发环境、检查与拉取请求规则。
- [代码架构](../../docs/architecture.zh-CN.md)——源码分层、模块隔离与预算。
- [检查、钩子与持续集成](../../docs/contributing-checks.zh-CN.md)——完整检查矩阵与规范。
- [用户指南](../../docs/README.zh-CN.md)——所有指南页面。
