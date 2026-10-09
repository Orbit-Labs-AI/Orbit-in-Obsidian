# WeChat Gateway maintenance

Read the repository AGENTS.md and CONTRIBUTING.md first.

- Work on the long-lived `wechat-gateway` branch. Keep Translator and Tweet Card changes out of it. Merge released `main` back after publication; never delete this development branch.
- Commit focused, tested improvements frequently. Record user-visible work in both changelogs under Unreleased. Only a version-release PR goes to main, using a merge commit, then `wechat-gateway-v<version>` and a GitHub Release.
- Baseline: 0.2.0. Default next releases: 0.2.1, 0.2.2, etc. Agents may increment only the patch component. A feature is not permission to bump minor/major. Never reset versions to 0.0.x. Exact minor/major milestones require explicit user authorization; follow ../../docs/releases.md.
- Keep package.json, package-lock.json (top level and packages[""]), protocol version metadata and both changelogs consistent.
- The imported Chinese WeChat commands, output and instructions.md are intentional channel behavior. Preserve them during maintenance; repository integration is not authorization to translate or redesign the live UI. New engineering documentation/comments/identifiers use English.
- Never commit UPGRADE-STATUS.md, real configuration, credentials, SQLite state, media, session history, deployment backups or logs. Keep NOTICE and the root MIT license.
- Run `npm ci --ignore-scripts`, `npm test` (requires FFmpeg/FFprobe), repository release-policy tests and `git diff --check`. Run `npm run test:host` when Pi is installed: it loads both gateway extensions in a temporary offline configuration without model calls. Report absent host checks separately; do not perform paid Pi calls or send real WeChat messages merely for release checks.
- Preserve the complete-tool behavior explicitly requested by the owner; do not restore gateway tool allowlists or the global single-writer gate. Keep Pi trust decisions, owner binding, cancellation and explicit authorization boundaries. Shared projects still need edit coordination.
- The local upgrade was provisionally labeled 0.3.0 without milestone approval. Publish it as the next authorized patch, 0.2.2, not as a 0.3.0 tag. Preserve `full_tools_v3` and other database migration keys: they are durable schema identities, not release numbers.
- Do not install/restart a service from a branch-switching checkout. Use a tested release snapshot outside Git. Check for active/queued tasks and pending replies before a graceful restart; preserve private state, binding and Pi settings. Never interrupt work or stop the agent performing the migration.
