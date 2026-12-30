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

如果一个缺陷可能让别人看到私密笔记、丢失或损坏仓库里的数据、在你不知情时把数据发到设备以外、泄露密钥，或者未经同意取得权限，请不要公开提交议题或拉取请求。

## 私密报告方式

1. 打开[安全页面](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/security)。如果已经启用私密漏洞报告，就在那里提交。
2. 没有启用时，请通过已有的私密渠道联系维护者，或者提交[私密联系请求](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/issues/new?template=contact.yml)。这个请求所有人都能看到，不要写任何细节、姓名和邮箱，也不要附文件。
3. 在私密渠道中提供 Orbit 与 Obsidian 版本、操作系统、同步方式、预期行为、实际行为以及对用户的影响。请在内容虚构的测试仓库里复现。不要发送真实仓库、API 密钥、令牌或没有去掉私密内容的日志。

## 响应目标

Orbit in Obsidian 由小团队维护，响应目标如下：

- 确认收到：3 个工作日内。
- 评估和初步方案：7 天内确认受影响的版本和严重程度。
- 修复和公布：修复在私下准备和验证；严重或高危的问题，条件允许时力争在 30 天内完成，并和报告者商定公布时间。涉及数据或同步的复杂问题，可以和报告者商定延长期限。

这些是项目的目标，不是商业服务承诺。

## 支持的版本

请报告影响 `main` 上最新发布版或当前集成分支 `next` 的问题。如果问题出现在较早的版本上，请写明版本号；不要只为了复现问题而升级正在使用的仓库。
