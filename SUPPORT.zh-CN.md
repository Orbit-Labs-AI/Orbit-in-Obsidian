# 支持

[English](SUPPORT.md) | 简体中文

Orbit in Obsidian 是一个面向个人空间与团队空间的 Obsidian 插件（插件 ID 为 `orbit`）。本页说明求助渠道、平台支持状态、诊断报告导出方式与响应时效。使用英文或简体中文提交问题和报告均可。

## 求助渠道

| 需求 | 渠道 |
| --- | --- |
| 了解安装、迁移或使用方法 | [文档索引](docs/README.zh-CN.md)、[文档 Wiki](docs/wiki/README.zh-CN.md) 与 [模块参考](docs/reference/README.zh-CN.md) |
| 报告可复现的缺陷 | [缺陷报告表单](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/new?template=bug_report.yml) |
| 建议新功能或工作流修改 | [功能建议表单](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/new?template=feature_request.yml) |
| 报告安全缺陷、密钥泄露或私密数据外泄 | [安全策略](.github/SECURITY.md) 与 [GitHub Security](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/security)（仅私密提交） |
| 申请非安全事项的私下沟通渠道 | [私密联系表单](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/new?template=contact.yml) |
| 贡献代码或文档 | [CONTRIBUTING.zh-CN.md](CONTRIBUTING.zh-CN.md) 与 [GOVERNANCE.zh-CN.md](GOVERNANCE.zh-CN.md) |
| 查看发布状态与已知问题 | [发布说明](docs/release-notes/0.1.0-dev.24.zh-CN.md) 与 [常见问题](docs/faq.zh-CN.md) |

GitHub 上的空白议题已关闭，以确保每份报告都包含复现所需的信息。私密联系表单创建的是公开议题：请保留默认标题，不要在议题中填写细节、姓名、邮箱或附件；维护者会回复并提供私下沟通渠道。

## 平台支持状态

Orbit 要求的最低 Obsidian 版本为 `1.15.0`（见 `Obsidian/orbit/manifest.json`），清单中的 `isDesktopOnly` 为 false。`npm run typecheck` 还会运行 `Obsidian/orbit/scripts/mobile.ts` 进行移动端类型检查。下表区分声明兼容与实测验证范围。按功能逐项生成的平台差异（源自 `src/modules/*/features.ts`）见[各平台可用性](docs/reference/platforms.zh-CN.md)与[验证状态](docs/release-notes/0.1.0-dev.24.zh-CN.md#验证状态)。

| 平台 | 状态 | 已验证范围与当前限制 |
| --- | --- | --- |
| macOS | 主要桌面目标 | 主要开发环境与本地 Obsidian 应用测试宿主。任务、评论、审阅、导出、设置和隔离测试仓库均在 macOS 上运行检查。尚未记录使用经校验的正式发布包完成安装的验证结果。 |
| Windows | 支持的桌面目标，验证尚不完整 | `src/platform/desktop/` 中已有桌面打包代码以及 Windows 路径、进程与原子写入处理，`.github/workflows/windows-app.yml` 也定义了 Windows 上的 Obsidian 应用检查。但在 2026-12-30 查看的近期托管工作流运行均为跳过状态，尚未在 Windows 硬件上用正式发布包完成完整人工走查。 |
| Linux | 可运行桌面构建，人工验证尚不完整 | 使用同一插件产物，并提供 Linux 安装启动脚本（`install.sh`）。Linux 已用于自动化构建与测试，但用打包发布物完成完整人工走查仍待执行。在 Windows 或 Linux 导出 PDF 时，如有需要请在 **中日韩字体** 下选择对应字体。 |
| iOS（iPhone） | 未用正式发布包在实体设备上验证 | 移动端类型检查随 `npm run typecheck` 运行，界面适配手机抽屉与底部面板。Git 子进程、本地模型服务、向量语义搜索和外部 Agent 程序改由电脑承担；手机使用关键词搜索与网页模型接口。移动端 PDF 导出依赖 Obsidian `1.16` 及以上版本的原生打印能力，并受相应平台限制。 |
| iPadOS（iPad） | 未用正式发布包在实体设备上验证 | 触控布局、个人仓库的 Obsidian Sync、Word 与 Markdown 导出以及网页模型 AlphainO 调用均已声明支持平板。Git 同步、本地模型服务与向量搜索模型仍在电脑上运行；PDF 导出在 Obsidian `1.16` 及以上版本使用原生打印，不支持 CSS 页眉页脚。使用正式发布包的 iPad 实机验证仍待完成。 |
| Android | 暂停 | 项目负责人已暂停 Android 的主动开发与模拟器测试。当前发布计划不依赖 Android 验证，在测试恢复前不声明支持 Android。 |

团队空间要求电脑上的 Git 与共享 Git 远程仓库（`sync.git`）；Obsidian Sync 用于个人仓库。在个人仓库中，你可以选择 Obsidian Sync、Git 同步、Obsidian Sync 配合 Git 实时备份，或者完全不同步；详见[让电脑保持同步](docs/guide/devices.zh-CN.md)。

## 导出诊断报告

Orbit 在这台设备上最多保留 500 条近期诊断记录（`system.device-log`）。记录只包含已登记的步骤标识、类型、计数、耗时与时间；类型为 `error`、`warning`、`refused`、`slow`、`info` 和 `resolved`。这些条目不记录笔记正文、文件路径、网址、令牌或个人信息。

1. 打开 Obsidian **设置**，在侧边栏选择 Orbit in Obsidian，然后打开 **维护**。
2. 如果 Orbit 显示存在无法读取的记录或来自新版的记录，点击 **查看原因**；否则展开 **维护** 下的高级工具，点击 **本机日志** 旁边的 **打开日志**。
3. 使用 **搜索本机日志** 阅读和筛选条目（也可通过操作 `system.recent` 按步骤、级别、模块和时间筛选），确认相关时间段。
4. 点击 **复制以便反馈**（操作 `system.copy-report`，只能由本人的点击触发）。Orbit 会把包含 `version` 和最多 500 条 `entries`（含 UTC ISO 时间戳）的 JSON 复制到剪贴板，自身不发送任何内容。请先阅读一遍，再手动粘贴到议题或私密安全报告中。

Agent 与维护者也可以通过 `system.recent` 读取同一份脱敏 JSON 日志，并用 `system.stats` 统计条数。若怀疑本地索引过期，**维护** 下的 **重建缓存** 可以重建索引而不触碰笔记、草稿、设置或未同步的修改。排查问题时不要手动修改或删除 `Orbit-Ob/`。

## 提交问题前的准备

1. 在虚构内容的测试仓库中复现问题，不要在个人仓库或存有真实工作的共享仓库中测试。
2. 记录 Orbit 版本、Obsidian 版本、操作系统及版本、空间类型（个人或团队），以及同步方式（不同步、Obsidian Sync、Git 同步，或 Obsidian Sync 配合 Git 实时备份）。
3. 写明具体操作步骤、预期行为与实际表现，并附上核对后的 **复制以便反馈** 输出。
4. 公开发布前删除 API 密钥、令牌、密码、真实笔记内容和私人文件夹名称。涉及隐私、权限或数据丢失的缺陷，请改用[安全策略](.github/SECURITY.md)中的私密渠道。

## 响应时效

Orbit in Obsidian 由小团队维护，当前在任的仓库维护者名单见 [MAINTAINERS.zh-CN.md](MAINTAINERS.zh-CN.md)。

- 常规缺陷报告、功能建议与审阅请求：目标在 7 天内完成初步分诊或答复。
- 安全报告：目标在 3 个工作日内确认收到，并在 7 天内完成分诊与初步处理方案。
- 严重或高危安全修复：在条件允许时，目标在 30 天内私下准备修复并协调披露；涉及复杂数据或同步机制的修复可与报告者协商延期。

以上均为尽力而为的目标，并非商业服务等级承诺。
