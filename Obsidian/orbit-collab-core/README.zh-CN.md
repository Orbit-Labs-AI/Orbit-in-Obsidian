# Orbit Collab Core

[English](README.md) | 简体中文 · [功能全景手册](../../docs/human/zh-CN/orbit-collab/features.md) · [套件总览](../../docs/human/zh-CN/orbit-collab/index.md) · [协议规范（英文）](CONTRACT.md) · [更新日志](CHANGELOG.zh-CN.md)

**Orbit in Obsidian 团队协作版**（`0.1.0-dev.20` 开发构建；各插件清单版本号在 `0.1.0` 正式发布前保持 `0.0.9`）的构建协调器、团队协作领域服务、套件清单（`suite.json`）与本地 Agent 桥接契约。本目录是构建与领域底座，本身不是可单独安装的 Obsidian 插件。

## 核心职责

- **套件清单与打包安装（`suite.json`、`build.mjs`、`install.mjs`）**：基于 [`Obsidian/orbit-core`](../orbit-core/README.zh-CN.md) 将十款团队插件源码编译为纯 ASCII、零注释的单文件产物（`main.js`、`styles.css`），并支持安装到指定笔记库。
- **统一中央协作库（`Collaboration/`）**：管理 Layout 2 五大顶层目录（`team/`、`records/`、`log/`、`state/`、`reports/`），其中 `records/tasks-db/` 保存各页面的优先级与权限（任务仍在成员的笔记里），并包含发布记录统一入库（`OC-36 B`）与看板/通知 1:1 对齐分区（`OC-38 B`）。
- **保存白板**：工作区逐张核对卡片的起始位置与团队当前布局，单独返回位置已变的卡片。旧设备文件仍可读取。
- **文档生命周期、审阅与提醒**：承载十二类跨插件引用图谱、事务化归档/删除/恢复、附件清单自动维护、多轮 Agent 文稿审阅、跨设备提醒回执与 Git 历史源。归档和删除记录既可从旧版的单层目录读取，也可从按月分组的目录读取。重试删除时，已经恢复的页面会保留原有的编辑权限和优先级；中途停止的恢复会在下次启动时接着做。拉取文件后，Orbit 会等 Obsidian 完成索引再修复清单。暂时读不到回执时，Orbit 会自动重试。另一台设备的文件被占用，不影响你在本机确认提醒。
- **审阅核验**：发布前须等待 Identity 的 `api.reviews.check(path)` 返回结果。复制来的绿色提示不代表已经通过，审阅结果也可能先于页面提示更新。
- **本地 Agent 桥接**：将来自 [`Obsidian/orbit-core/node/agent.mjs`](../orbit-core/README.zh-CN.md) 的 JSON 请求路由至 `orbit-identity` 及各插件处理。详见 [CONTRACT.md](CONTRACT.md) 与 [Agent Bridge Reference](../../docs/agent/orbit-collab/agent-bridge-reference.md)。
- **任务历史**：重试时即使有文件仍被占用，也能查看其他记录。压缩时按任务去除连续的重复记录，保留状态的每次往返变化。详见[历史记录规则](CONTRACT.md#index-snapshots-and-observation-history)（英文）。

## 构建、安装与分发

运行要求：**Node.js 22.19+**（零 npm 运行期依赖）及 **Obsidian 桌面端 1.5.0+**（Diagrams 与 Orbit Split View 需 `1.14.0+`）。

```sh
node Obsidian/orbit-collab-core/build.mjs
node Obsidian/orbit-collab-core/install.mjs "/path/to/your vault" --enable
```

普通成员推荐使用 `Obsidian/installer/` 一键安装程序安装发布包。在 Windows 上，如果磁盘无法解析某个库的最终路径，安装程序会使用该库的完整文件夹路径，其他库仍会正常列出。请始终同步更新全部已安装的团队插件。

## 验证与发布状态

```sh
node Obsidian/orbit-collab-core/build.mjs --check
node Obsidian/orbit-collab-core/test/run-suites.mjs
node --test scripts/release-policy.test.mjs
```

日常开发可以[只跑受影响的测试、逐文件隔离或重放随机顺序](docs/testing.md#离线测试)。发布前请按上面的命令跑全套。

开发规范、测试指南与发布流程详见 [docs/development.md](docs/development.md)、[docs/testing.md](docs/testing.md) 与 [发布流程](../../docs/releases.md)。
