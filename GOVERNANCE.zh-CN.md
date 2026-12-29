# 治理规则

[English](GOVERNANCE.md) | 简体中文

本页规定 Orbit in Obsidian 的决策权限、拉取请求与设计提案审阅流程、维护者职责、版本规则，以及在项目转为公开开源前必须完成的各项门槛。

## 角色与职责

| 角色 | 权限与职责 |
| --- | --- |
| 贡献者 | 提交议题或拉取请求、改进代码或文档，并如实报告验证结果。 |
| 审阅者 | 检查拉取请求的正确性、架构边界、隐私、安全、迁移安全与中英文一致性；可以不是维护者。 |
| 仓库维护者 | 持有 GitHub 写权限，分诊议题并管理标签，审阅拉取请求，维护 [MAINTAINERS.md](MAINTAINERS.zh-CN.md) 中的各责任区，执行发布与分支规则。当前 [MAINTAINERS.md](MAINTAINERS.zh-CN.md) 名单显示 `@yhyfhgs` 是唯一在任的仓库维护者。 |
| 项目负责人 | `@yhyfhgs`（列于 `.github/CODEOWNERS`）对治理规则、仓库可见性、维护者任免以及次版本号和主版本号修改拥有最终决定权。 |

GitHub 上的仓库维护者与团队空间内的维护者（`guard.maintainers`）是两个不同的角色；后者负责某一个共享仓库的规则与受保护路径。拥有其中一种身份不会自动获得另一种身份，也不会获得访问私密仓库内容的权限。

## 拉取请求与设计提案流程

统一插件的所有当前开发都面向 `Obsidian/orbit/` 的 `next` 分支。历史分支 `orbit-collab` 与 `orbit-personal` 仅为旧版发布历史保留，不再接收统一插件的新功能。

1. 涉及数据、权限、迁移或公开契约的缺陷先开议题，并在拉取请求中用 `Refs #` 语法关联。范围小、自成一体的修复和文档更正可以直接提交拉取请求。
2. 使用聚焦的主题分支面向 `next` 提交，标题采用 `type(scope): summary` 格式（纯 ASCII，最长 120 个字符），由 `scripts/repo-check.mjs` 检查。具体约定见 [CONTRIBUTING.md](CONTRIBUTING.zh-CN.md)。
3. 行为修改同时提交配套测试，同步更新 `features.ts`、契约声明与 `docs/guide/pages.json`，并在同一个提交中提供英文文档和完整的简体中文译文。成员可见的行为变化记入中英文更新日志的 `## Unreleased`。
4. 确认 `Verify` 检查通过。`state: ready`、`ci: cross-platform` 等标签的使用遵循 [CONTRIBUTING.md](CONTRIBUTING.zh-CN.md) 中的规则。跳过的检查如实写为跳过，失败的检查不算作通过。
5. 审阅开始后不再强制推送改写提交。维护者使用合并提交合入代码，合并后删除主题分支。

项目不单设 RFC 目录。涉及内核契约、跨模块边界、记录格式、迁移规则、同步传输、权限模型或外部 Agent 接口的设计提案，以 GitHub 议题或面向 `next` 的草稿拉取请求提交。提案需要写明：

- 要解决的问题与面向用户的行为，并附具体例子或失败场景；
- 受影响的契约与操作（声明在 `Obsidian/orbit/src/contracts/` 中），以及为什么现有贡献项无法承载这项修改；
- 记录兼容性、迁移、回退和双设备冲突处理方案，包括 `Orbit-Ob/log/` 中的既有记录；
- 对隐私、权限、外发网络请求和费用的影响，以及桌面端与移动端的平台差异；
- 需要同步更新的模块参考页、`docs/wiki/`、`docs/guide/` 以及 `Obsidian/orbit/skills/` 下的技能文件。

相关责任区的维护者与项目负责人在该议题或拉取请求中记录结论和附带条件后，实现代码才能合入。意见分歧以具体行为、例子和测试来讨论；若无法达成共识，由相关责任区维护者整理备选方案，交由 `@yhyfhgs` 决定。

## 受保护与高风险的修改

凡可能造成用户数据丢失、覆盖、泄露或擦除，改变存储或迁移格式、删除或撤销机制，改变同步、身份、权限、受保护文件或隐私规则，向设备外发送数据，产生费用或修改费用上限，或者修改共享内核契约的修改，都属于受保护修改。受保护修改必须满足：

1. 有针对性的测试在修复前失败、修复后通过；相关场景还需覆盖第二台设备或离线情况。
2. 由未参与编写的独立审阅者检查确切的提交头：由另一个人审阅，或者对 Agent 编写的代码由另一个模型家族审阅。
3. 针对确切提交差异的明确批准。针对数据、权限、同步、隐私或费用的修改，既往的一揽子批准或对另一个提交点的批准一律无效。
4. 维护者的明确签署；涉及安装、接管或跨设备投递的风险，还必须完成真实操作走查。

受保护审批只对已审阅的那个提交有效。受保护差异在之后发生修改时，必须针对新的提交头重新检查。

## Agent 参与与责任

Agent 可以起草代码、测试和文档，但在项目中不拥有审批权：

- 使用 AI 工具修改的提交必须带有 [CONTRIBUTING.md](CONTRIBUTING.zh-CN.md) 要求的署名尾注：

  ```text
  Assisted-by: <agent>:<model>
  ```

- 发起拉取请求的人类贡献者对每一行代码、许可证合规性、检查结果和文字声明负责。
- Agent 不能批准自己编写的拉取请求，不能发布正式版本，不能应用远程分支规则集，也不能为了让检查变绿而削弱检查规则。
- Orbit 产品内部的规则同样执行这一边界：授予模型发送同意（`model.create-consent`）、启动记录导入（`transfer.start`）以及投出最终审阅结论，均限定由人完成（`review.people-decide`）。

## 成为维护者与退出

`@yhyfhgs` 任命仓库维护者。现有维护者可以提名贡献者，由 `@yhyfhgs` 在更新 [MAINTAINERS.md](MAINTAINERS.zh-CN.md)（涉及代码归属变化时同时更新 `.github/CODEOWNERS`）的拉取请求中批准任命。被提名者需已展现出：

1. 提交了聚焦、带测试和双语文档的拉取请求，合入时未留下未解决的审阅问题；
2. 审阅细致，能发现数据安全、隐私或边界问题，并如实说明运行过哪些检查、没运行哪些；
3. 交接与范围纪律可靠，使用明确的路径清单提交整洁的提交。

维护者可随时通知 `@yhyfhgs` 并提交更新名单的拉取请求退出。连续 6 个月未参与且无事先说明时，可在私下确认后将该维护者移入荣誉退休名单，之后仍可经同一任命流程回归。涉及行为准则或利益冲突争议的人员，按 [.github/CODE_OF_CONDUCT.md](.github/CODE_OF_CONDUCT.md) 回避。

## 版本与发布

`Obsidian/orbit/manifest.json` 记录唯一的插件版本号。`Obsidian/orbit/scripts/release.ts` 中的 `orbitVersion` 接受的版本格式为 `0.1.<N>` 或 `0.1.<N>-dev.<M>`。常规正式版仅将最后一位数字加 1；提高中间或首位数字，必须由 `@yhyfhgs` 在对应发布拉取请求上针对确切版本号书面批准。

标签统一使用前缀 `orbit-v`：`orbit-v<version>` 这类开发预发布标签打在 `next` 的第一父提交历史上，并标记为 GitHub 预发布；正式标签打在 `main` 上具有两个父提交的合并提交上，发布后把 `main` 合并回 `next`。打包与标签验证通过 `scripts/release-draft.mjs` 和手动触发的 `.github/workflows/draft-release.yml` 执行。标签不会移动、删除或重建。完整流程见 [docs/releases.md](docs/releases.zh-CN.md)。

## 公开前发布门槛

在仓库可见性从 `PRIVATE` 改为公开之前，或在向 Obsidian 社区插件目录提交之前，以下每一项门槛都必须关闭并在发布拉取请求中留下证据。下列状态核查于 2026-12-30。

1. 改编代码的 MIT 授权与来源台账检查。拉取请求 #23 已关闭且未合并。`@Alphainfix` 于 2026-12-29 在拉取请求 #23 下发表的评论 `8173720791` 对三个具名源文件（zotero-bridge.js、edit-review.js 和 kept-selection.js）授予 MIT 使用权利，声明其中不含 Beaver 或第三方代码，文末署有 "Written by Antigravity on behalf of @Alphainfix"。当前代码树中有两份改编文件（`kept-passage.ts` 和 `rewrite.ts`）登记在 Swarm 台账 library/agent/provenance.md 里。仍有四处缺口：台账放在仓库之外，尚未归档到仓库内可追溯的固定位置；严格台账校验目前会拒绝这两条记录，因为其 Beaver Imports Stripped 单元格写的是 `N/A (zero Beaver code)` 而不是 `yes`；默认的 `npm run check:public` 不会传入 `--ledger`，因此不会检查这张表；项目负责人还需确认带有 Agent 代写署名的这条评论确实覆盖代码树中的全部改编文件，或者另行取得作者本人直接确认。对归档在仓库内的台账持续运行 `node scripts/provenance-guard.mjs --ledger library/agent/provenance.md` 直至正常退出。
2. 公开就绪检查命令。2026-12-30 在主干提交 `16bc2020376` 上运行时，`npm run check:public` 返回 `ok: true`：对 `Obsidian/orbit`、`scripts` 和 `Obsidian/installer` 的来源引用与锁文件许可证检查、分发检查（社区包不含遥测模块、设置项和接收地址标记；`--usage` 直接构建包会包含这些标记）以及本地规则集验证均已通过。须在最终公开版本的提交点上重新执行，并归档其 JSON 输出。
3. 遥测策略与接收服务器对齐。当前源码中，`Obsidian/orbit/scripts/build.ts` 的 `receiver` 是 `http://127.0.0.1:8411`（本机回环地址），`telemetry.send` 默认为 false，官方 `draft-release.yml` 运行不带 `--usage` 的 `npm run build`，因此该工作流打出的正式包不含上报模块。但本轮记录的负责人决定指定了位于 `fhxgs.cc` 子域名下、由负责人运营的服务器，并要求首页说明后在后台发送；`host.offline-default` 的功能描述文字也仍按默认启用描述。公开发布前，负责人必须选定并实现一套一致策略：若随包提供使用数据上报，就把回环地址换成已验证的 HTTPS 接收地址，并统一设置默认值、功能描述文字与[隐私说明](docs/privacy.zh-CN.md)；同时保证社区目录版本不含上报模块。
4. 社区目录展示名称。`Obsidian/orbit/src/kernel/brand.ts` 中的 `PRODUCT_NAME` 是 `Orbit in Obsidian`。如 [docs/releases.md](docs/releases.zh-CN.md) 所述，Obsidian 社区插件目录不接受名称中包含 "Obsidian" 的插件上架名。须确定并批准目录展示名称，使其只在一个品牌常量源中维护，并在提交目录申请前验证关闭 `--usage` 的社区构建。通过 GitHub 直接分发的版本可以保留现有产品名称。
5. 远程分支规则集与真实运行的托管 CI。仓库私有期间尚未应用远程分支规则集。先用 `node scripts/rulesets.mjs` 预览；只有在仓库转为公开之后，仓库维护者才能运行 `node scripts/rulesets.mjs --apply`，以强制合并提交、禁止删除分支和强制推送，并要求 `next` 上的 `Verify` 状态检查。2026-12-30 检查的最近 60 次 GitHub Actions 工作流运行全部因托管 CI 暂停而显示为 `skipped`。公开测试版前，必需的 CI 和跨平台任务必须在确切的发布提交上真实运行并通过。
6. 内部路径与密钥卫生。过去因覆盖注释而被点名的拉取请求 #87 已于 2026-12-28 合并。2026-12-30 对 `Obsidian/orbit/src` 的源码扫描发现硬编码的 `/Users/` 路径为 0 处，`scripts/repo-check.mjs` 也会扫描跟踪修改中的密钥。公开发布前，须在当前整个代码树中重新运行密钥和本机内部路径扫描，并检查历史提交的暴露情况，而不是只看某个已关闭的拉取请求编号。
7. 明确的可见性批准。仓库当前可见性为 `PRIVATE`。只有在第 1 至第 6 项在发布拉取请求上以书面证据核实后，才能由 `@yhyfhgs` 授权改变仓库可见性。

## 修改本规则

通过拉取请求提出修改，写明理由、对贡献者和维护者的影响，并同步修改 `GOVERNANCE.md` 与 `GOVERNANCE.zh-CN.md`。涉及权限划分、发布门槛或维护者任期规则的实质修改，须经 `@yhyfhgs` 批准。
