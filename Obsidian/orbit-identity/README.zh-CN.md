# Orbit Identity

[English](README.md) | 简体中文 · [功能全景手册](../../docs/human/zh-CN/orbit-collab/features.md) · [身份与同步指南](../../docs/human/zh-CN/orbit-collab/identity-and-sync.md) · [协议规范（英文）](../orbit-collab-core/CONTRACT.md) · [更新日志](CHANGELOG.zh-CN.md)

**Orbit in Obsidian 团队协作版**（`0.1.0-dev.20`）的身份与存储底座插件，提供本地 GitHub 成员识别、严格七属性规范、目录权限护栏、文档生命周期、新手导览与中央协作库托管服务。它基于本地 Git 归属识别，而非中心化登录服务器。

## 核心能力

- **GitHub 成员识别与别名**：读取仓库 `git config user.email` 中的 GitHub 匿名邮箱（`<id>+<login>@users.noreply.github.com`），自动生成本地头像与固定成员色；修改别名时安全重命名受管成员目录并更新双链；提供 `@` 成员与 `@all` 广播补全。
- **严格七属性与自动署名（`OC-36 B`）**：人类文档固定维护七个规范属性（`added`、`updated`、`Author`、`Owner`、`Agent`、`Reviewer`、`Types`，以及可选用户自设的 `editor-width`），编辑正文自动记录净贡献并在撤销时回退，绝不向人类页面写入 `orbit_*` 插件字段。
- **目录负责人与编辑护栏**：即使各设备单独保存 Orbit Identity 的设置，管理员也以 Orbit Sync 核实的维护者名单为准。维护者在 `Tools/obsidian/access.json` 指定目录负责人、编辑范围与职责，支持“仅提示”与“强制只读”两档模式及目录级 Git 编辑历史查看。规则文件读不出来时不会放开权限，也不会被覆盖。读不出维护者名单时，状态里会指出相应文件，Orbit Identity 会自动重试，不会锁住无关笔记。即使还没重新扫描，写入任务时也会根据笔记的当前内容，判断它是否属于可按任务权限编辑的托管笔记。
- **文档生命周期与附件清单**：归档或删除前扫描十二类跨插件关联对象并弹窗确认，按页面恢复关联记录，支持跨提交重命名追踪（`PathMoves`）与附件清单自动维护。预览会列出笔记中的复选框待办；画布无法检查时，会保留可能共用的附件。文档命令不处理隐藏路径、已归档的内容和共享存储目录；自定义归档位置必须在归档目录内。
- **正文行宽、新手导览与宿主底座**：提供设备级状态栏正文宽度滑块、按角色定制的新手指南与界面导览、缓存清理、脱敏诊断日志，以及 `app.orbit.shared` 共享运行期宿主与 Agent 桥接路由。

使用 `access.check` 时，源路径和目标路径都要从库根目录写起，例如 `Notes/Plan.md`。**申请编辑**时，如果任务未能创建，Identity 会提示原因。恢复 Obsidian Git 时，Identity 不会覆盖读不出来的 `device.json`。

## 常用命令

| `Orbit Identity` 命令 | 说明 |
| --- | --- |
| `打开身份与协作状态` | 查看已识别的 GitHub 登录名、团队花名册与诊断问题 |
| `编辑我的别名` | 修改队友可见别名并自动安全改名受管目录 |
| `创建带署名的 Markdown 笔记` | 按规范属性和指定协作者创建新笔记 |
| `规范化当前文档属性` / `规范化全部文档属性` | 整理属性顺序与格式（全库批量仅维护者可用） |
| `当前笔记的负责人与权限` | 查看或配置目录负责人规则与编辑历史。保存期间若拉取更新了规则，拉取到的规则会保留，你的改动也一起保存。 |
| `设置文档优先级与权限` | 遇到冲突时先核对最新设置，再次保存也会保留别人对编辑者名单的增删。 |
| `连同关联内容一起归档当前文档` / `连同关联内容一起恢复此归档文档` | 带影响预览的事务化归档与整包恢复 |
| `加宽正文` / `缩窄正文` / `重置正文宽度` | 调节本机正文阅读宽度 |
| `打开新手指南` / `带我逛逛：界面导览` | 打开新手自检清单或真实控件交互导览 |
| `重建缓存与清理` | 清理本机陈旧缓存并重建索引 |

其他插件通过 Orbit Identity 查询成员文件夹和各成员对协作目录格式的支持情况。申请编辑只会给负责人派发任务，不会改变权限。智能体调用 `document.update` 时，可把 `workspace.query` 查到的正文哈希和页面设置版本分别作为 `expectedHash` 和 `policyRevision` 传回，避免覆盖别人的新设置。一次请求同时修改笔记和共享设置时，会先保存笔记。如果无法确认设置是否写入，请重新读取两者再重试。

## 构建与安装

```sh
node Obsidian/orbit-collab-core/build.mjs
bash Obsidian/orbit-identity/install.sh "/path/to/your vault"
```

请与其他团队协作插件一并启用 **Orbit Identity**。完整说明见 [身份归属与自动同步指南](../../docs/human/zh-CN/orbit-collab/identity-and-sync.md) 与 [CONTRACT.md](../orbit-collab-core/CONTRACT.md)。
