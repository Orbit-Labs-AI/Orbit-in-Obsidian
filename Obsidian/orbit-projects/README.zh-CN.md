# Orbit Projects

[English](README.md) | 简体中文 · [功能全景手册](../../docs/human/zh-CN/orbit-collab/features.md) · [项目与 GitHub 指南](../../docs/human/zh-CN/orbit-collab/projects-and-github.md) · [协议规范（英文）](../orbit-collab-core/CONTRACT.md) · [更新日志](CHANGELOG.zh-CN.md)

**Orbit in Obsidian 团队协作版**（`0.1.0-dev.20`）的 GitHub 项目工作区与定稿发布插件，底层由双端通用引擎 [`Obsidian/orbit-core/projects/`](../orbit-core/README.zh-CN.md) 驱动。

## 核心能力

- **零配置按人隔离 GitHub 认证**：默认自动按当前知识库成员登录名匹配本机 GitHub CLI（`gh auth login`）或 Git 凭据助手，亦支持 Device Flow、个人令牌与自托管 GHES；凭据与自定义端点严格留存本机安全存储。
- **四级智能目录 ↔ 仓库绑定**：在 `Tools/obsidian/projects.json` 维护目录与仓库映射，支持最长前缀嵌套多仓匹配（`OC-94`）、基于本机工作区的一键智能推荐，以及 O(1) 增量笔记反链索引。
- **全面升级的 PR 与议题工作区（`0.1.0-dev.20`）**：40 px 紧凑顶栏、舒朗两层卡片行与渐进披露微组件（健康绿点、差异微条、悬停 CI 进度），粘性 PR/议题详情页（对话、变更文件、检查项、提交清单）、防 XSS 安全 GFM 渲染、Diff 行内代码评审串、表情回应、标签/审阅人/合并操作及全键盘导航（`j`/`k`/`1`–`3`/`/`/`r`/`Esc`）。
- **定稿安全脱敏一键提 PR（`OC-36 B`）**：发布前自动剥离内部属性、审阅横幅、注释与私有链接并展示差异确认；发布台账统一记入 `Collaboration/records/publications/`，不向人类文档增加任何额外属性。发布中断时，弹窗会说明停在哪一步、涉及哪个分支，技术错误记入 Orbit 诊断。

## 构建与安装

```sh
node Obsidian/orbit-collab-core/build.mjs
bash Obsidian/orbit-projects/install.sh "/path/to/your vault"
```

完整说明见 [项目工作区与 GitHub 协作指南](../../docs/human/zh-CN/orbit-collab/projects-and-github.md) 与 [CONTRACT.md](../orbit-collab-core/CONTRACT.md)。
