<!--
English first, then the complete Chinese translation: the same points in the same order, the same numbers and links.
Title, in English: <type>(<line>): <summary>, like a commit message. Delete the comments.
先写英文，再给出完整的中文翻译：要点、顺序、数字和链接都相同。标题用英文。写完后删除这些注释。
-->

## Summary

<!-- What changes, and which problem it solves. Link the parent issue (https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/milestone/1) and name the target: unified plugin (`next`), Team (`orbit-collab`) or Personal (`orbit-personal`). -->

## Verification

<!-- The commands you ran with their results, what you skipped, and what nobody has checked yet: for example Windows, or behaviour that only the isolated end-to-end harness has shown. -->

---

## 摘要

<!-- 说明改动和解决的问题，关联上级议题（https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/milestone/1），写明目标：统一插件（`next`）、团队协作版（`orbit-collab`）或个人效率版（`orbit-personal`）。 -->

## 验证

<!-- 完整翻译上面的 Verification。 -->

---

## Checklist · 检查清单

- [ ] The Chinese half says everything that the English half says.<br>中文部分完整，没有省略英文部分的内容。
- [ ] The pull request targets the right branch: unified plugin into `next`, a fix into its edition line, or a version release from `orbit-collab` or `orbit-personal` into `main`, merged with a merge commit.<br>目标分支正确：统一插件合入 `next`，现有版本的修复合入所属开发线；版本发布从 `orbit-collab` 或 `orbit-personal` 合入 `main`，用合并提交。
- [ ] The edition's offline checks pass (`node Obsidian/orbit-collab-core/build.mjs --check` and `node Obsidian/orbit-collab-core/test/run-suites.mjs`, or `npm run check` and `npm test` in `Obsidian/orbit-personal`), and so does `node --test scripts/release-policy.test.mjs`.<br>离线检查全部通过：团队协作版运行 `node Obsidian/orbit-collab-core/build.mjs --check` 和 `node Obsidian/orbit-collab-core/test/run-suites.mjs`，个人效率版在 `Obsidian/orbit-personal` 里运行 `npm run check` 和 `npm test`；`node --test scripts/release-policy.test.mjs` 也通过。
- [ ] For a release: only the last version number rises (or an exact maintainer approval exists for a milestone), every manifest of the edition matches, and both changelogs have dated notes.<br>如果是版本发布：只升最后一位版本号（里程碑须有维护者对这个版本号的明确批准），所有清单文件都对得上，中英文更新日志都有带日期的一节。
- [ ] The change is recorded once in the edition's changelog, under `## Unreleased`, in both languages.<br>改动已在所属版本更新日志的 `## Unreleased` 下记录一次，中英文都有。
- [ ] The affected documents, guides and READMEs are updated in this pull request, in both languages.<br>受影响的文档、指南和 README 已在本次拉取请求中更新，中英文都有。
- [ ] A new record, store path or agent operation is described in the contract, and older builds ignore it without errors.<br>新的记录、存储路径或 Agent 操作已写进契约，旧版本会忽略它而不报错。
- [ ] No credentials, personal configuration, vault contents, prompt history, session logs or test artifacts are included.<br>不含凭据、个人配置、知识库内容、提示词历史、会话日志或测试产物。
