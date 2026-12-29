# Security policy

If a bug can expose private notes, lose or corrupt vault data, send data off a device unexpectedly, leak credentials, or grant access without consent, do not open a public issue or pull request.

## Reporting privately

1. Open [Security](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/security). If private vulnerability reporting is enabled, submit the report there.
2. Otherwise, use an existing private channel with a maintainer or open a [private contact request](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/new?template=contact.yml). That request is publicly visible, so include no details, names, email addresses, or files.
3. In the private channel, provide your Orbit and Obsidian versions, operating system, sync method, expected and observed behavior, and user impact. Reproduce using a synthetic vault. Never send a real vault, API keys, tokens, or unredacted logs.

## Response targets

Orbit in Obsidian is maintained by a small team. Our targets are:

- Acknowledgment: within 3 business days.
- Triage and initial plan: within 7 days, confirming affected versions and severity.
- Fix and coordinated disclosure: prepared and verified in private, targeting 30 days for critical or high-severity issues where feasible. Complex data or sync fixes may require an agreed extension with the reporter.

These are project targets, not a commercial service guarantee.

## Supported versions

Report issues affecting the latest release on `main` or the current integration branch `next`. If you encounter a problem on an older build, include its version string, and do not upgrade a live vault solely to reproduce the issue.

---

# 安全策略

如果缺陷可能泄露私人笔记、导致仓库数据丢失或损坏、未经预期向设备外发送数据、泄露凭据或未经同意获取权限，请勿在公开议题或拉取请求中披露细节。

## 私密报告方式

1. 打开[安全页面](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/security)。若已启用私密漏洞报告，请直接通过该入口提交。
2. 否则，请通过已有私密渠道联系维护者，或提交[私密联系请求](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/new?template=contact.yml)。该请求对所有人可见，请勿附上任何细节、姓名、邮箱或文件。
3. 在私密渠道中提供 Orbit 与 Obsidian 版本、操作系统、同步方式、预期行为、实际行为以及对用户的影响。请使用虚构测试仓库复现，切勿发送真实仓库、API 密钥、令牌或未经脱敏的日志。

## 响应目标

Orbit in Obsidian 由小团队维护，响应目标如下：

- 确认收到：3 个工作日内。
- 分诊与初步方案：7 天内确认受影响版本与严重程度。
- 修复与协调披露：在私下准备并验证修复；对于严重或高危问题，力争在 30 天内修复并协调披露。涉及复杂数据或同步机制的问题可与报告者协商延长期限。

以上为项目目标，并非商业服务承诺。

## 支持的版本

欢迎报告影响 `main` 最新发布版或当前集成分支 `next` 的安全问题。若问题出现在旧版本上，请写明版本号，且不要为了复现问题而升级存有真实数据的仓库。
