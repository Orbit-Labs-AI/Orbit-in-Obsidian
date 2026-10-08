# WeChat Gateway maintenance

Read the repository AGENTS.md and CONTRIBUTING.md first.

- Work on the long-lived `wechat-gateway` branch. Keep Translator and Tweet Card changes out of it. Merge released `main` back after publication; never delete this development branch.
- Commit focused, tested improvements frequently. Record user-visible work in both changelogs under Unreleased. Only a version-release PR goes to main, using a merge commit, then `wechat-gateway-v<version>` and a GitHub Release.
- Baseline: 0.2.0. Default next releases: 0.2.1, 0.2.2, etc. Agents may increment only the patch component. A feature is not permission to bump minor/major. Never reset versions to 0.0.x. Exact minor/major milestones require explicit user authorization; follow ../../docs/releases.md.
- Keep package.json, package-lock.json (top level and packages[""]), protocol version metadata and both changelogs consistent.
- The imported Chinese WeChat commands, output and instructions.md are intentional channel behavior. Preserve them during maintenance; repository integration is not authorization to translate or redesign the live UI. New engineering documentation/comments/identifiers use English.
- Never commit UPGRADE-STATUS.md, real configuration, credentials, SQLite state, media, session history, deployment backups or logs. Keep NOTICE and the root MIT license.
- Run `npm ci --ignore-scripts`, `npm test`, repository release-policy tests and `git diff --check`. Tests are offline. Do not perform paid Pi calls or send real WeChat messages merely for release checks.
- Do not install/restart a service from a branch-switching checkout. Use a tested release snapshot outside Git. Check for active/queued tasks and pending replies before a graceful restart; preserve private state, binding and Pi settings. Never interrupt work or stop the agent performing the migration.
