# 更名与停用

[English](renamed.md) | 简体中文 | [参考索引](README.zh-CN.md)

旧版插件的命令、设置、操作、记录、视图、链接与功能在统一版 Orbit 中的新名称或停用说明。

## 声明项变更

| 旧键名 | 类型 | 现在 | 说明 |
| --- | --- | --- | --- |
| `personal/orbit-board/command/new-choice` | 命令 | [`decision.create`](decision.zh-CN.md) | — |
| `personal/orbit-board/command/new-task` | 命令 | [`task.new`](task.zh-CN.md) | — |
| `personal/orbit-board/command/open-board` | 命令 | [`board.open`](board.zh-CN.md) | — |
| `personal/orbit-board/command/refresh-board` | 命令 | [`board.refresh`](board.zh-CN.md) | — |
| `personal/orbit-board/link/obsidian://orbit-board` | 链接 | [`board.link`](board.zh-CN.md) | — |
| `personal/orbit-board/view/orbit-board` | 视图 | [`board.main`](board.zh-CN.md) | — |
| `personal/orbit-diagrams/command/redraw` | 命令 | 已停用 | 主题改变时，示意图自己重绘。 |
| `personal/orbit-diagrams/fence/heatmap` | 代码块 | [`diagram.heatmap-fence`](diagram.zh-CN.md) | — |
| `personal/orbit-diagrams/fence/mermaid` | 代码块 | 已停用 | — |
| `personal/orbit-diagrams/fence/orbit-folders` | 代码块 | [`diagram.folders-fence`](diagram.zh-CN.md) | — |
| `personal/orbit-diagrams/setting/fit` | 设置 | [`diagram.fit-width`](diagram.zh-CN.md) | — |
| `personal/orbit-diagrams/setting/fullView` | 设置 | [`diagram.full-size-button`](diagram.zh-CN.md) | — |
| `personal/orbit-diagrams/setting/theme` | 设置 | [`diagram.orbit-theme`](diagram.zh-CN.md) | — |
| `personal/orbit-diagrams/view/settings:orbit-diagrams` | 视图 | 已停用 | — |
| `personal/orbit-notify/command/mark-notices-read` | 命令 | [`inbox.mark-read`](inbox.zh-CN.md) | — |
| `personal/orbit-notify/command/mark-notices-read` | 命令 | [`inbox.open`](inbox.zh-CN.md) | — |
| `personal/orbit-notify/command/open-activity` | 命令 | [`activity.open`](activity.zh-CN.md) | — |
| `personal/orbit-notify/command/open-inbox` | 命令 | [`inbox.open`](inbox.zh-CN.md) | — |
| `personal/orbit-notify/command/send-test-banner` | 命令 | [`notify.send-test`](notify.zh-CN.md) | — |
| `personal/orbit-notify/operation/notify.list` | 操作 | [`inbox.list`](inbox.zh-CN.md) | — |
| `personal/orbit-notify/operation/notify.read` | 操作 | [`inbox.update`](inbox.zh-CN.md) | — |
| `personal/orbit-notify/operation/notify.review` | 操作 | [`review.hand-in`](review.zh-CN.md) | — |
| `personal/orbit-notify/operation/notify.stats` | 操作 | [`metrics.list`](metrics.zh-CN.md) | — |
| `personal/orbit-notify/record/<config>/plugins/orbit-notify/delivery/<device>/state.json` | 记录 | [`inbox.marks`](inbox.zh-CN.md) | — |
| `personal/orbit-notify/setting/enabled` | 设置 | [`notify.system-banners`](notify.zh-CN.md) | — |
| `personal/orbit-notify/setting/foldMinutes` | 设置 | [`notify.group-minutes`](notify.zh-CN.md) | — |
| `personal/orbit-notify/setting/kinds.agent` | 设置 | [`notify.agents`](notify.zh-CN.md) | — |
| `personal/orbit-notify/setting/kinds.review` | 设置 | [`notify.reviews`](notify.zh-CN.md) | — |
| `personal/orbit-notify/setting/openIn` | 设置 | [`detail.open-notes`](detail.zh-CN.md) | — |
| `personal/orbit-notify/setting/previews` | 设置 | [`notify.system-banners`](notify.zh-CN.md) | — |
| `personal/orbit-notify/view/orbit-notify-activity` | 视图 | [`activity.main`](activity.zh-CN.md) | — |
| `personal/orbit-notify/view/orbit-notify-inbox` | 视图 | [`inbox.main`](inbox.zh-CN.md) | — |
| `personal/orbit-pdf/command/export` | 命令 | [`export.open`](export.zh-CN.md) | — |
| `personal/orbit-pdf/command/quick-export` | 命令 | [`export.run`](export.zh-CN.md) | — |
| `personal/orbit-pdf/setting/customCss` | 设置 | [`export.pdf-custom-css`](export.zh-CN.md) | — |
| `personal/orbit-pdf/setting/replaceBuiltin` | 设置 | [`export.replace-builtin-pdf`](export.zh-CN.md) | — |
| `personal/orbit-personal/command/archive-note-safely` | 命令 | [`lifecycle.archive`](lifecycle.zh-CN.md) | — |
| `personal/orbit-personal/command/comment-document` | 命令 | [`comment.open-new`](comment.zh-CN.md) | — |
| `personal/orbit-personal/command/comment-selection` | 命令 | [`comment.open-new`](comment.zh-CN.md) | — |
| `personal/orbit-personal/command/comment-structure` | 命令 | [`comment.open-on-block`](comment.zh-CN.md) | — |
| `personal/orbit-personal/command/insert-choice` | 命令 | [`decision.create`](decision.zh-CN.md) | — |
| `personal/orbit-personal/command/normalize-all-document-properties` | 命令 | 已停用 | 设置，维护，整理所有笔记的属性。 |
| `personal/orbit-personal/command/normalize-document-properties` | 命令 | [`property.tidy`](property.zh-CN.md) | — |
| `personal/orbit-personal/command/open-guide` | 命令 | [`system.open-guide`](system.zh-CN.md) | — |
| `personal/orbit-personal/command/rebuild-caches` | 命令 | [`system.clean-device`](system.zh-CN.md) | — |
| `personal/orbit-personal/command/show-history` | 命令 | [`history.open`](history.zh-CN.md) | — |
| `personal/orbit-personal/command/show-my-reminders` | 命令 | [`calendar.open-reminders`](calendar.zh-CN.md) | — |
| `personal/orbit-personal/command/show-sidebar` | 命令 | [`comment.open-list`](comment.zh-CN.md) | — |
| `personal/orbit-personal/command/text-width-narrower` | 命令 | [`layout.narrow-text`](layout.zh-CN.md) | — |
| `personal/orbit-personal/command/text-width-reset` | 命令 | [`layout.reset-text-width`](layout.zh-CN.md) | — |
| `personal/orbit-personal/command/text-width-wider` | 命令 | [`layout.widen-text`](layout.zh-CN.md) | — |
| `personal/orbit-personal/command/toggle-margin` | 命令 | [`comment.toggle-margin`](comment.zh-CN.md) | — |
| `personal/orbit-personal/command/undo-normalize-document-properties` | 命令 | [`property.open`](property.zh-CN.md) | — |
| `personal/orbit-personal/event/orbit-board-layout:changed` | 事件 | [`graph.card-moved`](graph.zh-CN.md) | — |
| `personal/orbit-personal/event/orbit-comments:changed` | 事件 | 已停用 | — |
| `personal/orbit-personal/event/orbit-comments:changes` | 事件 | 已停用 | — |
| `personal/orbit-personal/event/orbit-comments:open-thread` | 事件 | 已停用 | — |
| `personal/orbit-personal/event/orbit-comments:ready` | 事件 | 已停用 | — |
| `personal/orbit-personal/event/orbit-comments:unload` | 事件 | 已停用 | — |
| `personal/orbit-personal/event/orbit-comments:views` | 事件 | 已停用 | — |
| `personal/orbit-personal/event/orbit-moves:changed` | 信号 | [`document.changed`](document.zh-CN.md) | — |
| `personal/orbit-personal/event/orbit-reviews:changed` | 事件 | [`review.changed`](review.zh-CN.md) | — |
| `personal/orbit-personal/fence/orbit-choice` | 代码块 | [`component.old-choice`](component.zh-CN.md) | — |
| `personal/orbit-personal/operation/board.layout.get` | 操作 | [`graph.list-places`](graph.zh-CN.md) | — |
| `personal/orbit-personal/operation/board.layout.set` | 操作 | [`graph.move-card`](graph.zh-CN.md) | — |
| `personal/orbit-personal/operation/choice.archive` | 操作 | [`decision.archive`](decision.zh-CN.md) | — |
| `personal/orbit-personal/operation/choice.conclude` | 操作 | [`decision.conclude`](decision.zh-CN.md) | — |
| `personal/orbit-personal/operation/choice.create` | 操作 | [`decision.create`](decision.zh-CN.md) | — |
| `personal/orbit-personal/operation/choice.delete` | 操作 | [`decision.delete`](decision.zh-CN.md) | — |
| `personal/orbit-personal/operation/choice.get` | 操作 | [`decision.get`](decision.zh-CN.md) | — |
| `personal/orbit-personal/operation/choice.list` | 操作 | [`decision.list`](decision.zh-CN.md) | — |
| `personal/orbit-personal/operation/choice.restore` | 操作 | [`decision.restore`](decision.zh-CN.md) | — |
| `personal/orbit-personal/operation/choice.update` | 操作 | [`decision.update`](decision.zh-CN.md) | — |
| `personal/orbit-personal/operation/comment.add` | 操作 | [`comment.create`](comment.zh-CN.md) | — |
| `personal/orbit-personal/operation/comment.capture` | 操作 | [`comment.open-new`](comment.zh-CN.md) | — |
| `personal/orbit-personal/operation/comment.edit` | 操作 | [`comment.update`](comment.zh-CN.md) | — |
| `personal/orbit-personal/operation/comment.open` | 操作 | [`comment.open`](comment.zh-CN.md) | — |
| `personal/orbit-personal/operation/comment.post` | 操作 | [`comment.create`](comment.zh-CN.md) | — |
| `personal/orbit-personal/operation/comment.query` | 操作 | [`comment.list`](comment.zh-CN.md) | — |
| `personal/orbit-personal/operation/comment.reattach` | 操作 | [`anchor.move`](anchor.zh-CN.md) | — |
| `personal/orbit-personal/operation/comment.reply` | 操作 | [`comment.reply`](comment.zh-CN.md) | — |
| `personal/orbit-personal/operation/comment.resolve` | 操作 | [`comment.resolve`](comment.zh-CN.md) | — |
| `personal/orbit-personal/operation/comment.select` | 操作 | 已停用 | — |
| `personal/orbit-personal/operation/comment.state` | 操作 | [`comment.delete`](comment.zh-CN.md) | — |
| `personal/orbit-personal/operation/comment.thread` | 操作 | [`comment.get`](comment.zh-CN.md) | — |
| `personal/orbit-personal/operation/comment.threads` | 操作 | [`comment.list`](comment.zh-CN.md) | — |
| `personal/orbit-personal/operation/document.archive` | 操作 | [`lifecycle.archive`](lifecycle.zh-CN.md) | — |
| `personal/orbit-personal/operation/document.attachments` | 操作 | [`lifecycle.list-finds`](lifecycle.zh-CN.md) | — |
| `personal/orbit-personal/operation/document.delete` | 操作 | [`lifecycle.delete`](lifecycle.zh-CN.md) | — |
| `personal/orbit-personal/operation/document.health` | 操作 | [`lifecycle.list-finds`](lifecycle.zh-CN.md) | — |
| `personal/orbit-personal/operation/document.normalize` | 操作 | [`property.tidy`](property.zh-CN.md) | — |
| `personal/orbit-personal/operation/document.normalizeAll` | 操作 | [`property.tidy-all`](property.zh-CN.md) | — |
| `personal/orbit-personal/operation/document.restore` | 操作 | [`lifecycle.restore`](lifecycle.zh-CN.md) | — |
| `personal/orbit-personal/operation/document.undoNormalize` | 操作 | [`property.undo-tidy`](property.zh-CN.md) | — |
| `personal/orbit-personal/operation/lifecycle.archive` | 操作 | [`lifecycle.archive`](lifecycle.zh-CN.md) | — |
| `personal/orbit-personal/operation/lifecycle.collect` | 操作 | [`lifecycle.delete`](lifecycle.zh-CN.md) | — |
| `personal/orbit-personal/operation/lifecycle.health` | 操作 | [`lifecycle.list-finds`](lifecycle.zh-CN.md) | — |
| `personal/orbit-personal/operation/lifecycle.impact` | 操作 | [`lifecycle.impact`](lifecycle.zh-CN.md) | — |
| `personal/orbit-personal/operation/lifecycle.restore` | 操作 | [`lifecycle.restore`](lifecycle.zh-CN.md) | — |
| `personal/orbit-personal/operation/lifecycle.scan` | 操作 | [`lifecycle.list-finds`](lifecycle.zh-CN.md) | — |
| `personal/orbit-personal/operation/maintenance.rebuild` | 操作 | [`system.clean-device`](system.zh-CN.md) | — |
| `personal/orbit-personal/operation/reminders.list` | 操作 | [`inbox.list`](inbox.zh-CN.md) | — |
| `personal/orbit-personal/operation/review.approve` | 操作 | [`review.approve`](review.zh-CN.md) | — |
| `personal/orbit-personal/operation/review.changes` | 操作 | [`review.send-back`](review.zh-CN.md) | — |
| `personal/orbit-personal/operation/review.get` | 操作 | [`review.check`](review.zh-CN.md) | — |
| `personal/orbit-personal/operation/review.list` | 操作 | [`review.list`](review.zh-CN.md) | — |
| `personal/orbit-personal/operation/review.request` | 操作 | [`review.submit`](review.zh-CN.md) | — |
| `personal/orbit-personal/operation/review.revised` | 操作 | [`review.revise`](review.zh-CN.md) | — |
| `personal/orbit-personal/operation/task.create` | 操作 | [`task.create`](task.zh-CN.md) | — |
| `personal/orbit-personal/operation/task.link` | 操作 | [`task.update`](task.zh-CN.md) | — |
| `personal/orbit-personal/operation/task.toggle` | 操作 | [`task.finish`](task.zh-CN.md) | — |
| `personal/orbit-personal/operation/task.unlink` | 操作 | [`task.update`](task.zh-CN.md) | — |
| `personal/orbit-personal/operation/task.update` | 操作 | [`task.update`](task.zh-CN.md) | — |
| `personal/orbit-personal/operation/workspace.canvas` | 操作 | [`graph.create-canvas`](graph.zh-CN.md) | — |
| `personal/orbit-personal/operation/workspace.migrate` | 操作 | [`transfer.start`](transfer.zh-CN.md) | — |
| `personal/orbit-personal/operation/workspace.query` | 操作 | [`task.list`](task.zh-CN.md) | — |
| `personal/orbit-personal/property/Agent` | 属性 | [`Agent`](property.zh-CN.md) | — |
| `personal/orbit-personal/property/Types` | 属性 | [`Types`](property.zh-CN.md) | — |
| `personal/orbit-personal/property/added` | 属性 | [`added`](property.zh-CN.md) | — |
| `personal/orbit-personal/property/editor-width` | 属性 | [`editor-width`](layout.zh-CN.md) | — |
| `personal/orbit-personal/property/updated` | 属性 | [`updated`](property.zh-CN.md) | — |
| `personal/orbit-personal/property/workspace` | 属性 | [`workspace`](split.zh-CN.md) | — |
| `personal/orbit-personal/record/Orbit/data/choices/<uuid>.json` | 记录 | [`decision.decisions`](decision.zh-CN.md) | — |
| `personal/orbit-personal/record/Orbit/data/comments/<YYYY-MM>/<uuid>.json` | 记录 | [`comment.threads`](comment.zh-CN.md) | — |
| `personal/orbit-personal/record/Orbit/data/history/<YYYY-MM>/<device>.jsonl` | 记录 | [`activity.task-changes`](activity.zh-CN.md) | — |
| `personal/orbit-personal/record/Orbit/data/state/<name>--<device>.json` | 记录 | [`graph.places`](graph.zh-CN.md) | — |
| `personal/orbit-personal/record/Orbit/data/state/lifecycle-ops--<device>.json` | 记录 | [`lifecycle.outcomes`](lifecycle.zh-CN.md) | — |
| `personal/orbit-personal/record/Orbit/data/tasks/<YYYY-MM>/local--<device>.jsonl` | 记录 | [`task.tasks`](task.zh-CN.md) | — |
| `personal/orbit-personal/record/Orbit/任务.md` | 记录 | [`task.tasks`](task.zh-CN.md) | — |
| `personal/orbit-personal/setting/comments.margin` | 设置 | [`comment.show-in-margin`](comment.zh-CN.md) | — |
| `personal/orbit-personal/setting/comments.marginAutoFold` | 设置 | [`comment.auto-collapse-margin`](comment.zh-CN.md) | — |
| `personal/orbit-personal/setting/comments.marginAutoFold` | 设置 | [`comment.collapse-margin`](comment.zh-CN.md) | — |
| `personal/orbit-personal/setting/comments.marginWidth` | 设置 | [`comment.margin-width`](comment.zh-CN.md) | — |
| `personal/orbit-personal/setting/excludedFolders` | 设置 | [`document.excluded-folders`](document.zh-CN.md) | — |
| `personal/orbit-personal/setting/language` | 设置 | [`ui.language`](ui.zh-CN.md) | — |
| `personal/orbit-personal/setting/remindersEnabled` | 设置 | [`calendar.reminders`](calendar.zh-CN.md) | — |
| `personal/orbit-personal/setting/textWidthDefault` | 设置 | [`layout.text-width-default`](layout.zh-CN.md) | — |
| `personal/orbit-personal/setting/textWidthSlider` | 设置 | [`layout.status-bar-entries`](layout.zh-CN.md) | — |
| `personal/orbit-personal/setting/watchedFolders` | 设置 | [`document.watched-folders`](document.zh-CN.md) | — |
| `personal/orbit-personal/view/orbit-changes` | 视图 | [`history.note`](history.zh-CN.md) | — |
| `personal/orbit-personal/view/orbit-comments-sidebar` | 视图 | [`comment.side`](comment.zh-CN.md) | — |
| `personal/orbit-projects/command/bind-folder` | 命令 | 已停用 | 在项目的弹窗里，或文件夹的菜单里。 |
| `personal/orbit-projects/command/open-projects` | 命令 | [`forge.open`](forge.zh-CN.md) | — |
| `personal/orbit-projects/command/publish-note` | 命令 | [`forge.publish-note`](forge.zh-CN.md) | — |
| `personal/orbit-projects/operation/projects.list` | 操作 | [`project.list`](project.zh-CN.md) | — |
| `personal/orbit-projects/operation/projects.set` | 操作 | [`project.connect`](project.zh-CN.md) | — |
| `personal/orbit-projects/operation/projects.status` | 操作 | [`project.list`](project.zh-CN.md) | — |
| `personal/orbit-projects/record/Orbit/data/publications/<uuid>.json` | 记录 | [`forge.publications`](forge.zh-CN.md) | — |
| `personal/orbit-projects/record/Orbit/projects.json` | 记录 | [`project.projects`](project.zh-CN.md) | — |
| `personal/orbit-projects/view/orbit-projects-view` | 视图 | [`forge.github`](forge.zh-CN.md) | — |
| `personal/orbit-split-explorer/command/move-to-agent` | 命令 | [`split.move-to-agent`](split.zh-CN.md) | — |
| `personal/orbit-split-explorer/command/move-to-folder` | 命令 | [`split.open-folder-picker`](split.zh-CN.md) | — |
| `personal/orbit-split-explorer/command/move-to-human` | 命令 | [`split.move-to-human`](split.zh-CN.md) | — |
| `personal/orbit-split-explorer/command/save-split` | 命令 | [`split.create-snapshot`](split.zh-CN.md) | — |
| `personal/orbit-split-explorer/command/show-agent-section` | 命令 | [`split.open-agent`](split.zh-CN.md) | — |
| `personal/orbit-split-explorer/command/show-audits` | 命令 | [`split.toggle-agent-notes`](split.zh-CN.md) | — |
| `personal/orbit-split-explorer/command/show-history` | 命令 | [`split.open-history`](split.zh-CN.md) | — |
| `personal/orbit-split-explorer/command/show-records` | 命令 | [`split.toggle-logs`](split.zh-CN.md) | — |
| `personal/orbit-split-explorer/command/show-review` | 命令 | [`review.open-list`](review.zh-CN.md) | — |
| `personal/orbit-split-explorer/command/toggle-section-agent` | 命令 | [`split.toggle-agent`](split.zh-CN.md) | — |
| `personal/orbit-split-explorer/command/toggle-section-middle` | 命令 | [`split.toggle-middle`](split.zh-CN.md) | — |
| `personal/orbit-split-explorer/command/toggle-section-upper` | 命令 | [`split.toggle-upper`](split.zh-CN.md) | — |
| `personal/orbit-split-explorer/command/toggle-unified-view` | 命令 | [`split.toggle-unified`](split.zh-CN.md) | — |
| `personal/orbit-split-explorer/command/undo-last-change` | 命令 | [`split.undo-last-change`](split.zh-CN.md) | — |
| `personal/orbit-split-explorer/event/orbit-split-view:changed` | 事件 | [`split.place-changed`](split.zh-CN.md) | — |
| `personal/orbit-split-explorer/record/.split-explorer` | 记录 | [`split.vault-rules`](split.zh-CN.md) | — |
| `personal/orbit-split-explorer/setting/archive` | 设置 | [`lifecycle.archive-folder`](lifecycle.zh-CN.md) | — |
| `personal/orbit-split-explorer/setting/hidden` | 设置 | [`split.hidden-exceptions`](split.zh-CN.md) | — |
| `personal/orbit-split-explorer/setting/hiddenExtensions` | 设置 | [`split.hidden-extensions`](split.zh-CN.md) | — |
| `personal/orbit-split-explorer/setting/hiddenSection` | 设置 | [`split.hidden-section`](split.zh-CN.md) | — |
| `personal/orbit-split-explorer/setting/history` | 设置 | [`split.keep-history`](split.zh-CN.md) | — |
| `personal/orbit-split-explorer/setting/language` | 设置 | [`ui.language`](ui.zh-CN.md) | — |
| `personal/orbit-split-explorer/setting/layout` | 设置 | [`split.layout`](split.zh-CN.md) | — |
| `personal/orbit-split-explorer/setting/moves` | 设置 | [`split.default-move-scope`](split.zh-CN.md) | — |
| `personal/orbit-split-explorer/setting/newestFirst` | 设置 | [`split.newest-first`](split.zh-CN.md) | — |
| `personal/orbit-split-explorer/setting/property` | 设置 | [`split.section-property`](split.zh-CN.md) | — |
| `personal/orbit-split-explorer/setting/rules` | 设置 | [`split.device-rules`](split.zh-CN.md) | — |
| `personal/orbit-split-explorer/setting/showHidden` | 设置 | [`split.show-hidden`](split.zh-CN.md) | — |
| `personal/orbit-split-explorer/setting/splitActive` | 设置 | [`split.layout`](split.zh-CN.md) | — |
| `personal/orbit-split-explorer/view/split-explorer-agent` | 视图 | [`split.previous-agent`](split.zh-CN.md) | — |
| `personal/orbit-split-explorer/view/split-explorer-middle` | 视图 | [`split.previous-middle`](split.zh-CN.md) | — |
| `personal/orbit-tweet-card/command/refresh-cards` | 命令 | [`card.refresh`](card.zh-CN.md) | — |
| `personal/orbit-tweet-card/command/switch-card-link` | 命令 | [`card.toggle`](card.zh-CN.md) | — |
| `personal/orbit-tweet-card/command/toggle-offline` | 命令 | [`card.set-online`](card.zh-CN.md) | — |
| `personal/orbit-tweet-card/operation/cards.refresh` | 操作 | [`card.refresh`](card.zh-CN.md) | — |
| `personal/orbit-tweet-card/operation/cards.resize` | 操作 | [`card.update`](card.zh-CN.md) | — |
| `personal/orbit-tweet-card/operation/cards.switch` | 操作 | [`card.update`](card.zh-CN.md) | — |
| `personal/orbit-tweet-card/record/<config>/plugins/orbit-tweet-card/cache.json` | 记录 | [`card.cache`](card.zh-CN.md) | — |
| `personal/orbit-tweet-card/setting/offline` | 设置 | [`card.fetch-online`](card.zh-CN.md) | — |
| `team/orbit-board/command/new-task` | 命令 | [`task.new`](task.zh-CN.md) | — |
| `team/orbit-board/command/open-board` | 命令 | [`board.open`](board.zh-CN.md) | — |
| `team/orbit-board/command/refresh-board` | 命令 | [`board.refresh`](board.zh-CN.md) | — |
| `team/orbit-board/link/obsidian://orbit-board` | 链接 | [`board.link`](board.zh-CN.md) | — |
| `team/orbit-board/record/<member folder>/任务与待办.md` | 记录 | [`task.tasks`](task.zh-CN.md) | — |
| `team/orbit-board/record/Collaboration/records/tasks/<uuid>.md` | 记录 | [`task.tasks`](task.zh-CN.md) | — |
| `team/orbit-board/record/Collaboration/state/boards/<login>--<device>.json` | 记录 | [`graph.places`](graph.zh-CN.md) | — |
| `team/orbit-board/setting/excludedFolders` | 设置 | [`document.excluded-folders`](document.zh-CN.md) | — |
| `team/orbit-board/setting/rosterSource` | 设置 | [`identity.roster-note`](identity.zh-CN.md) | — |
| `team/orbit-board/setting/watchedFolders` | 设置 | [`document.watched-folders`](document.zh-CN.md) | — |
| `team/orbit-board/view/orbit-board` | 视图 | [`board.main`](board.zh-CN.md) | — |
| `team/orbit-comments/command/comment-document` | 命令 | [`comment.open-new`](comment.zh-CN.md) | — |
| `team/orbit-comments/command/comment-selection` | 命令 | [`comment.open-new`](comment.zh-CN.md) | — |
| `team/orbit-comments/command/comment-structure` | 命令 | [`comment.open-on-block`](comment.zh-CN.md) | — |
| `team/orbit-comments/command/show-sidebar` | 命令 | [`comment.open-list`](comment.zh-CN.md) | — |
| `team/orbit-comments/command/toggle-margin` | 命令 | [`comment.toggle-margin`](comment.zh-CN.md) | — |
| `team/orbit-comments/event/orbit-comments:changed` | 事件 | 已停用 | — |
| `team/orbit-comments/event/orbit-comments:changes` | 事件 | 已停用 | — |
| `team/orbit-comments/event/orbit-comments:open-thread` | 事件 | 已停用 | — |
| `team/orbit-comments/event/orbit-comments:ready` | 事件 | 已停用 | — |
| `team/orbit-comments/event/orbit-comments:unload` | 事件 | 已停用 | — |
| `team/orbit-comments/event/orbit-comments:views` | 事件 | 已停用 | — |
| `team/orbit-comments/event/orbit-documents:changed` | 事件 | 已停用 | — |
| `team/orbit-comments/event/orbit-history-source:changed` | 事件 | 已停用 | — |
| `team/orbit-comments/record/Collaboration/state/anchors/<topic>--<login>--<device>.json` | 记录 | [`anchor.passages`](anchor.zh-CN.md) | — |
| `team/orbit-comments/setting/margin` | 设置 | [`comment.show-in-margin`](comment.zh-CN.md) | — |
| `team/orbit-comments/setting/marginAutoFold` | 设置 | [`comment.auto-collapse-margin`](comment.zh-CN.md) | — |
| `team/orbit-comments/setting/marginAutoFold` | 设置 | [`comment.collapse-margin`](comment.zh-CN.md) | — |
| `team/orbit-comments/setting/marginWidth` | 设置 | [`comment.margin-width`](comment.zh-CN.md) | — |
| `team/orbit-comments/setting/showResolved` | 设置 | [`comment.show-resolved`](comment.zh-CN.md) | — |
| `team/orbit-comments/view/orbit-comments-sidebar` | 视图 | [`comment.side`](comment.zh-CN.md) | — |
| `team/orbit-comments/view/settings:orbit-comments` | 视图 | 已停用 | — |
| `team/orbit-core/property/orbit_author` | 属性 | [`Author`](property.zh-CN.md) | — |
| `team/orbit-core/property/type` | 属性 | [`Types`](property.zh-CN.md) | — |
| `team/orbit-decisions/command/insert-decision` | 命令 | [`decision.create`](decision.zh-CN.md) | — |
| `team/orbit-decisions/command/open-decision` | 命令 | [`decision.open`](decision.zh-CN.md) | — |
| `team/orbit-decisions/command/start-vote` | 命令 | [`decision.create`](decision.zh-CN.md) | — |
| `team/orbit-decisions/fence/orbit-decision` | 代码块 | [`component.old-decision`](component.zh-CN.md) | — |
| `team/orbit-decisions/operation/decision.apply` | 操作 | [`decision.apply`](decision.zh-CN.md) | — |
| `team/orbit-decisions/operation/decision.conclude` | 操作 | [`decision.conclude`](decision.zh-CN.md) | — |
| `team/orbit-decisions/operation/decision.create` | 操作 | [`decision.create`](decision.zh-CN.md) | — |
| `team/orbit-decisions/operation/decision.delete` | 操作 | [`decision.delete`](decision.zh-CN.md) | — |
| `team/orbit-decisions/operation/decision.edit` | 操作 | [`decision.update`](decision.zh-CN.md) | — |
| `team/orbit-decisions/operation/decision.end` | 操作 | [`decision.conclude`](decision.zh-CN.md) | — |
| `team/orbit-decisions/operation/decision.get` | 操作 | [`decision.get`](decision.zh-CN.md) | — |
| `team/orbit-decisions/operation/decision.link` | 操作 | [`decision.update`](decision.zh-CN.md) | — |
| `team/orbit-decisions/operation/decision.open` | 操作 | [`decision.reopen`](decision.zh-CN.md) | — |
| `team/orbit-decisions/operation/decision.propose` | 操作 | [`decision.create`](decision.zh-CN.md) | — |
| `team/orbit-decisions/operation/decision.query` | 操作 | [`decision.list`](decision.zh-CN.md) | — |
| `team/orbit-decisions/operation/decision.tiebreak` | 操作 | [`decision.conclude`](decision.zh-CN.md) | — |
| `team/orbit-decisions/record/Collaboration/records/decisions/<uuid>.md` | 记录 | [`decision.decisions`](decision.zh-CN.md) | — |
| `team/orbit-diagrams/command/redraw` | 命令 | 已停用 | 主题改变时，示意图自己重绘。 |
| `team/orbit-diagrams/event/orbit-split-view:changed` | 事件 | 已停用 | — |
| `team/orbit-diagrams/fence/heatmap` | 代码块 | [`diagram.heatmap-fence`](diagram.zh-CN.md) | — |
| `team/orbit-diagrams/fence/mermaid` | 代码块 | 已停用 | — |
| `team/orbit-diagrams/setting/fit` | 设置 | [`diagram.fit-width`](diagram.zh-CN.md) | — |
| `team/orbit-diagrams/setting/fullView` | 设置 | [`diagram.full-size-button`](diagram.zh-CN.md) | — |
| `team/orbit-diagrams/setting/language` | 设置 | [`ui.language`](ui.zh-CN.md) | — |
| `team/orbit-diagrams/setting/theme` | 设置 | [`diagram.orbit-theme`](diagram.zh-CN.md) | — |
| `team/orbit-diagrams/view/settings:orbit-diagrams` | 视图 | 已停用 | — |
| `team/orbit-identity/command/archive-document` | 命令 | [`lifecycle.archive`](lifecycle.zh-CN.md) | — |
| `team/orbit-identity/command/create-attributed-note` | 命令 | [`document.create`](document.zh-CN.md) | — |
| `team/orbit-identity/command/normalize-all-document-properties` | 命令 | 已停用 | 设置，维护，整理所有笔记的属性。 |
| `team/orbit-identity/command/normalize-document-properties` | 命令 | [`property.tidy`](property.zh-CN.md) | — |
| `team/orbit-identity/command/open-access` | 命令 | [`access.open`](access.zh-CN.md) | — |
| `team/orbit-identity/command/open-guide` | 命令 | [`system.open-guide`](system.zh-CN.md) | — |
| `team/orbit-identity/command/open-identity` | 命令 | [`identity.open`](identity.zh-CN.md) | — |
| `team/orbit-identity/command/publish-member-card` | 命令 | [`identity.open`](identity.zh-CN.md) | — |
| `team/orbit-identity/command/rebuild-caches` | 命令 | [`system.clean-device`](system.zh-CN.md) | — |
| `team/orbit-identity/command/refresh-identity` | 命令 | 已停用 | 身份自己保持最新。 |
| `team/orbit-identity/command/restore-document` | 命令 | [`lifecycle.restore`](lifecycle.zh-CN.md) | — |
| `team/orbit-identity/command/set-document-policy` | 命令 | [`access.open`](access.zh-CN.md) | — |
| `team/orbit-identity/command/show-my-reminders` | 命令 | [`calendar.open-reminders`](calendar.zh-CN.md) | — |
| `team/orbit-identity/command/start-tour` | 命令 | [`system.open-guide`](system.zh-CN.md) | — |
| `team/orbit-identity/command/text-width-narrower` | 命令 | [`layout.narrow-text`](layout.zh-CN.md) | — |
| `team/orbit-identity/command/text-width-reset` | 命令 | [`layout.reset-text-width`](layout.zh-CN.md) | — |
| `team/orbit-identity/command/text-width-wider` | 命令 | [`layout.widen-text`](layout.zh-CN.md) | — |
| `team/orbit-identity/event/orbit-access:changed` | 事件 | [`access.rule-changed`](access.zh-CN.md) | — |
| `team/orbit-identity/event/orbit-board-layout:changed` | 事件 | [`graph.card-moved`](graph.zh-CN.md) | — |
| `team/orbit-identity/event/orbit-identity:changed` | 信号 | [`identity.updated`](identity.zh-CN.md) | — |
| `team/orbit-identity/event/orbit-moves:changed` | 信号 | [`document.changed`](document.zh-CN.md) | — |
| `team/orbit-identity/event/orbit-reminders:changed` | 信号 | [`calendar.reminded`](calendar.zh-CN.md) | — |
| `team/orbit-identity/event/orbit-reviews:changed` | 事件 | [`review.changed`](review.zh-CN.md) | — |
| `team/orbit-identity/fence/orbit-access` | 代码块 | [`component.old-access`](component.zh-CN.md) | — |
| `team/orbit-identity/operation/access.check` | 操作 | [`access.check`](access.zh-CN.md) | — |
| `team/orbit-identity/operation/access.get` | 操作 | [`access.list-places`](access.zh-CN.md) | — |
| `team/orbit-identity/operation/access.remove` | 操作 | [`access.delete-rule`](access.zh-CN.md) | — |
| `team/orbit-identity/operation/access.set` | 操作 | [`access.update`](access.zh-CN.md) | — |
| `team/orbit-identity/operation/board.layout.get` | 操作 | [`graph.list-places`](graph.zh-CN.md) | — |
| `team/orbit-identity/operation/board.layout.set` | 操作 | [`graph.move-card`](graph.zh-CN.md) | — |
| `team/orbit-identity/operation/comment.add` | 操作 | [`comment.create`](comment.zh-CN.md) | — |
| `team/orbit-identity/operation/comment.capture` | 操作 | [`comment.open-new`](comment.zh-CN.md) | — |
| `team/orbit-identity/operation/comment.edit` | 操作 | [`comment.update`](comment.zh-CN.md) | — |
| `team/orbit-identity/operation/comment.open` | 操作 | [`comment.open`](comment.zh-CN.md) | — |
| `team/orbit-identity/operation/comment.post` | 操作 | [`comment.create`](comment.zh-CN.md) | — |
| `team/orbit-identity/operation/comment.query` | 操作 | [`comment.list`](comment.zh-CN.md) | — |
| `team/orbit-identity/operation/comment.react` | 操作 | [`comment.react`](comment.zh-CN.md) | — |
| `team/orbit-identity/operation/comment.reactions` | 操作 | [`comment.get`](comment.zh-CN.md) | — |
| `team/orbit-identity/operation/comment.reattach` | 操作 | [`anchor.move`](anchor.zh-CN.md) | — |
| `team/orbit-identity/operation/comment.reply` | 操作 | [`comment.reply`](comment.zh-CN.md) | — |
| `team/orbit-identity/operation/comment.resolve` | 操作 | [`comment.resolve`](comment.zh-CN.md) | — |
| `team/orbit-identity/operation/comment.select` | 操作 | 已停用 | — |
| `team/orbit-identity/operation/comment.state` | 操作 | [`comment.delete`](comment.zh-CN.md) | — |
| `team/orbit-identity/operation/comment.thread` | 操作 | [`comment.get`](comment.zh-CN.md) | — |
| `team/orbit-identity/operation/comment.threads` | 操作 | [`comment.list`](comment.zh-CN.md) | — |
| `team/orbit-identity/operation/document.archive` | 操作 | [`lifecycle.archive`](lifecycle.zh-CN.md) | — |
| `team/orbit-identity/operation/document.author` | 操作 | [`property.update-people`](property.zh-CN.md) | — |
| `team/orbit-identity/operation/document.authors` | 操作 | [`property.update-people`](property.zh-CN.md) | — |
| `team/orbit-identity/operation/document.create` | 操作 | [`document.create`](document.zh-CN.md) | — |
| `team/orbit-identity/operation/document.delete` | 操作 | [`lifecycle.delete`](lifecycle.zh-CN.md) | — |
| `team/orbit-identity/operation/document.normalize` | 操作 | [`property.tidy`](property.zh-CN.md) | — |
| `team/orbit-identity/operation/document.normalizeAll` | 操作 | [`property.tidy-all`](property.zh-CN.md) | — |
| `team/orbit-identity/operation/document.owner` | 操作 | [`property.hand-over`](property.zh-CN.md) | — |
| `team/orbit-identity/operation/document.restore` | 操作 | [`lifecycle.restore`](lifecycle.zh-CN.md) | — |
| `team/orbit-identity/operation/document.reviewers` | 操作 | [`property.update-people`](property.zh-CN.md) | — |
| `team/orbit-identity/operation/document.update` | 操作 | [`access.set-priority`](access.zh-CN.md) | — |
| `team/orbit-identity/operation/identity.get` | 操作 | [`identity.get`](identity.zh-CN.md) | — |
| `team/orbit-identity/operation/journal.capacity` | 操作 | [`store.status`](store.zh-CN.md) | — |
| `team/orbit-identity/operation/journal.held` | 操作 | [`store.status`](store.zh-CN.md) | — |
| `team/orbit-identity/operation/lifecycle.collect` | 操作 | [`lifecycle.delete`](lifecycle.zh-CN.md) | — |
| `team/orbit-identity/operation/lifecycle.health` | 操作 | [`lifecycle.list-finds`](lifecycle.zh-CN.md) | — |
| `team/orbit-identity/operation/lifecycle.impact` | 操作 | [`lifecycle.impact`](lifecycle.zh-CN.md) | — |
| `team/orbit-identity/operation/lifecycle.log` | 操作 | [`lifecycle.result`](lifecycle.zh-CN.md) | — |
| `team/orbit-identity/operation/lifecycle.retry` | 操作 | [`lifecycle.retry`](lifecycle.zh-CN.md) | — |
| `team/orbit-identity/operation/lifecycle.scan` | 操作 | [`lifecycle.list-finds`](lifecycle.zh-CN.md) | — |
| `team/orbit-identity/operation/lifecycle.settle` | 操作 | [`lifecycle.settle`](lifecycle.zh-CN.md) | — |
| `team/orbit-identity/operation/maintenance.clean` | 操作 | [`system.clean-device`](system.zh-CN.md) | — |
| `team/orbit-identity/operation/reminders.ack` | 操作 | [`inbox.update`](inbox.zh-CN.md) | — |
| `team/orbit-identity/operation/reminders.list` | 操作 | [`inbox.list`](inbox.zh-CN.md) | — |
| `team/orbit-identity/operation/review.list` | 操作 | [`review.list`](review.zh-CN.md) | — |
| `team/orbit-identity/operation/review.request` | 操作 | [`review.submit`](review.zh-CN.md) | — |
| `team/orbit-identity/operation/review.revised` | 操作 | [`review.revise`](review.zh-CN.md) | — |
| `team/orbit-identity/operation/review.timeline` | 操作 | [`review.list-steps`](review.zh-CN.md) | — |
| `team/orbit-identity/operation/store.catalog` | 操作 | [`store.catalog`](store.zh-CN.md) | — |
| `team/orbit-identity/operation/store.status` | 操作 | [`store.status`](store.zh-CN.md) | — |
| `team/orbit-identity/operation/task.accept` | 操作 | [`mention.convert`](mention.zh-CN.md) | — |
| `team/orbit-identity/operation/task.create` | 操作 | [`task.create`](task.zh-CN.md) | — |
| `team/orbit-identity/operation/task.link` | 操作 | [`task.update`](task.zh-CN.md) | — |
| `team/orbit-identity/operation/task.toggle` | 操作 | [`task.finish`](task.zh-CN.md) | — |
| `team/orbit-identity/operation/task.unlink` | 操作 | [`task.update`](task.zh-CN.md) | — |
| `team/orbit-identity/operation/task.update` | 操作 | [`task.update`](task.zh-CN.md) | — |
| `team/orbit-identity/operation/team.get` | 操作 | [`transfer.list-devices`](transfer.zh-CN.md) | — |
| `team/orbit-identity/operation/team.set` | 操作 | [`decision.set-tie-breaker`](decision.zh-CN.md) | — |
| `team/orbit-identity/operation/workspace.canvas` | 操作 | [`graph.create-canvas`](graph.zh-CN.md) | — |
| `team/orbit-identity/operation/workspace.query` | 操作 | [`task.list`](task.zh-CN.md) | — |
| `team/orbit-identity/property/Agent` | 属性 | [`Agent`](property.zh-CN.md) | — |
| `team/orbit-identity/property/Author` | 属性 | [`Author`](property.zh-CN.md) | — |
| `team/orbit-identity/property/Owner` | 属性 | [`Owner`](property.zh-CN.md) | — |
| `team/orbit-identity/property/Reviewer` | 属性 | [`Reviewer`](property.zh-CN.md) | — |
| `team/orbit-identity/property/Types` | 属性 | [`Types`](property.zh-CN.md) | — |
| `team/orbit-identity/property/added` | 属性 | [`added`](property.zh-CN.md) | — |
| `team/orbit-identity/property/created` | 属性 | [`added`](property.zh-CN.md) | — |
| `team/orbit-identity/property/editor-width` | 属性 | [`editor-width`](layout.zh-CN.md) | — |
| `team/orbit-identity/property/orbit_notify_rewrites` | 属性 | [`orbit_notify_rewrites`](mention.zh-CN.md) | — |
| `team/orbit-identity/property/orbit_notify_round` | 属性 | [`orbit_notify_round`](mention.zh-CN.md) | — |
| `team/orbit-identity/property/orbit_notify_senders` | 属性 | [`orbit_notify_senders`](mention.zh-CN.md) | — |
| `team/orbit-identity/property/orbit_owner` | 属性 | [`Owner`](property.zh-CN.md) | — |
| `team/orbit-identity/property/orbit_reviewers` | 属性 | [`Reviewer`](property.zh-CN.md) | — |
| `team/orbit-identity/property/updated` | 属性 | [`updated`](property.zh-CN.md) | — |
| `team/orbit-identity/property/workspace` | 属性 | [`workspace`](split.zh-CN.md) | — |
| `team/orbit-identity/record/<member folder>/orbit-member-folder.json` | 记录 | [`identity.earlier-names`](identity.zh-CN.md) | — |
| `team/orbit-identity/record/Collaboration/log/documents/<id>.json` | 记录 | [`document.files`](document.zh-CN.md) | — |
| `team/orbit-identity/record/Collaboration/log/events/<uuid>.json` | 记录 | [`comment.threads`](comment.zh-CN.md) | — |
| `team/orbit-identity/record/Collaboration/log/flags/<uuid>.json` | 记录 | [`decision.decisions`](decision.zh-CN.md) | — |
| `team/orbit-identity/record/Collaboration/log/history/<uuid>.json` | 记录 | [`activity.task-changes`](activity.zh-CN.md) | — |
| `team/orbit-identity/record/Collaboration/log/lifecycle/<uuid>.json` | 记录 | [`lifecycle.outcomes`](lifecycle.zh-CN.md) | — |
| `team/orbit-identity/record/Collaboration/log/packs/history/<uuid>.json` | 记录 | [`activity.task-changes`](activity.zh-CN.md) | — |
| `team/orbit-identity/record/Collaboration/state/devices/<login>--<device>.json` | 记录 | [`identity.devices`](identity.zh-CN.md) | — |
| `team/orbit-identity/record/Collaboration/team/folders/<login>.json` | 记录 | [`identity.earlier-names`](identity.zh-CN.md) | — |
| `team/orbit-identity/record/Collaboration/team/members.json` | 记录 | [`identity.earlier-names`](identity.zh-CN.md) | — |
| `team/orbit-identity/setting/access.enforce` | 设置 | [`access.enforce-rules`](access.zh-CN.md) | — |
| `team/orbit-identity/setting/autoAttributeNewNotes` | 设置 | [`property.auto-author`](property.zh-CN.md) | — |
| `team/orbit-identity/setting/excludedFolders` | 设置 | [`document.excluded-folders`](document.zh-CN.md) | — |
| `team/orbit-identity/setting/guidePage` | 设置 | [`system.guide-note`](system.zh-CN.md) | — |
| `team/orbit-identity/setting/language` | 设置 | [`ui.language`](ui.zh-CN.md) | — |
| `team/orbit-identity/setting/memberRoot` | 设置 | [`identity.member-folder`](identity.zh-CN.md) | — |
| `team/orbit-identity/setting/remindersEnabled` | 设置 | [`calendar.reminders`](calendar.zh-CN.md) | — |
| `team/orbit-identity/setting/team.tieBreaker` | 设置 | [`decision.tie-breaker`](decision.zh-CN.md) | — |
| `team/orbit-identity/setting/textWidthDefault` | 设置 | [`layout.text-width-default`](layout.zh-CN.md) | — |
| `team/orbit-identity/setting/textWidthSlider` | 设置 | [`layout.status-bar-entries`](layout.zh-CN.md) | — |
| `team/orbit-identity/setting/weeklyFolder` | 设置 | [`identity.weekly-folder`](identity.zh-CN.md) | — |
| `team/orbit-identity/view/orbit-changes` | 视图 | [`history.note`](history.zh-CN.md) | — |
| `team/orbit-notify/command/mark-all-read` | 命令 | [`inbox.mark-read`](inbox.zh-CN.md) | — |
| `team/orbit-notify/command/mark-all-read` | 命令 | [`inbox.open`](inbox.zh-CN.md) | — |
| `team/orbit-notify/command/open-bulletin` | 命令 | [`activity.open`](activity.zh-CN.md) | — |
| `team/orbit-notify/command/open-inbox` | 命令 | [`inbox.open`](inbox.zh-CN.md) | — |
| `team/orbit-notify/command/request-permission` | 命令 | [`notify.send-test`](notify.zh-CN.md) | — |
| `team/orbit-notify/command/resend-mentions` | 命令 | [`mention.resend`](mention.zh-CN.md) | — |
| `team/orbit-notify/command/retry-banners` | 命令 | [`notify.send-test`](notify.zh-CN.md) | — |
| `team/orbit-notify/command/send-test-banner` | 命令 | [`notify.send-test`](notify.zh-CN.md) | — |
| `team/orbit-notify/operation/notify.ack` | 操作 | [`inbox.update`](inbox.zh-CN.md) | — |
| `team/orbit-notify/operation/notify.archive` | 操作 | [`inbox.update`](inbox.zh-CN.md) | — |
| `team/orbit-notify/operation/notify.board` | 操作 | [`message.list`](message.zh-CN.md) | — |
| `team/orbit-notify/operation/notify.get` | 操作 | [`message.get`](message.zh-CN.md) | — |
| `team/orbit-notify/operation/notify.identities` | 操作 | [`identity.list-agents`](identity.zh-CN.md) | — |
| `team/orbit-notify/operation/notify.list` | 操作 | [`inbox.list`](inbox.zh-CN.md) | — |
| `team/orbit-notify/operation/notify.notice` | 操作 | [`message.create`](message.zh-CN.md) | — |
| `team/orbit-notify/operation/notify.read` | 操作 | [`inbox.update`](inbox.zh-CN.md) | — |
| `team/orbit-notify/operation/notify.resend` | 操作 | [`mention.resend`](mention.zh-CN.md) | — |
| `team/orbit-notify/operation/notify.restore` | 操作 | [`inbox.update`](inbox.zh-CN.md) | — |
| `team/orbit-notify/operation/notify.review` | 操作 | [`review.hand-in`](review.zh-CN.md) | — |
| `team/orbit-notify/operation/notify.stats` | 操作 | [`metrics.list`](metrics.zh-CN.md) | — |
| `team/orbit-notify/operation/notify.withdraw` | 操作 | [`message.withdraw`](message.zh-CN.md) | — |
| `team/orbit-notify/record/<config>/plugins/orbit-notify/delivery/<device>/state.json` | 记录 | [`inbox.marks`](inbox.zh-CN.md) | — |
| `team/orbit-notify/record/Collaboration/records/notice-addresses/<uuid>.json` | 记录 | [`message.messages`](message.zh-CN.md) | — |
| `team/orbit-notify/record/Collaboration/records/notices/<uuid>.json` | 记录 | [`message.messages`](message.zh-CN.md) | — |
| `team/orbit-notify/setting/enabled` | 设置 | [`notify.system-banners`](notify.zh-CN.md) | — |
| `team/orbit-notify/setting/foldMinutes` | 设置 | [`notify.group-minutes`](notify.zh-CN.md) | — |
| `team/orbit-notify/setting/kinds.agent` | 设置 | [`notify.agents`](notify.zh-CN.md) | — |
| `team/orbit-notify/setting/kinds.comment` | 设置 | [`notify.comments`](notify.zh-CN.md) | — |
| `team/orbit-notify/setting/kinds.decision` | 设置 | [`notify.decisions`](notify.zh-CN.md) | — |
| `team/orbit-notify/setting/kinds.edit` | 设置 | [`notify.edits`](notify.zh-CN.md) | — |
| `team/orbit-notify/setting/kinds.mention` | 设置 | [`notify.mentions`](notify.zh-CN.md) | — |
| `team/orbit-notify/setting/kinds.review` | 设置 | [`notify.reviews`](notify.zh-CN.md) | — |
| `team/orbit-notify/setting/kinds.task` | 设置 | [`notify.tasks`](notify.zh-CN.md) | — |
| `team/orbit-notify/setting/openIn` | 设置 | [`detail.open-notes`](detail.zh-CN.md) | — |
| `team/orbit-notify/setting/previews` | 设置 | [`notify.system-banners`](notify.zh-CN.md) | — |
| `team/orbit-notify/view/orbit-changes` | 视图 | [`history.note`](history.zh-CN.md) | — |
| `team/orbit-notify/view/orbit-notify-bulletin` | 视图 | [`activity.main`](activity.zh-CN.md) | — |
| `team/orbit-notify/view/orbit-notify-inbox` | 视图 | [`inbox.main`](inbox.zh-CN.md) | — |
| `team/orbit-projects/command/bind-folder` | 命令 | 已停用 | 在项目的弹窗里，或文件夹的菜单里。 |
| `team/orbit-projects/command/clear-cache` | 命令 | 已停用 | 设置，维护，修复 Orbit。 |
| `team/orbit-projects/command/connect` | 命令 | 已停用 | 设置，GitHub。 |
| `team/orbit-projects/command/open` | 命令 | [`forge.open`](forge.zh-CN.md) | — |
| `team/orbit-projects/command/publish` | 命令 | [`forge.publish-note`](forge.zh-CN.md) | — |
| `team/orbit-projects/command/refresh` | 命令 | 已停用 | 项目视图自己更新，视图里有“重新加载”。 |
| `team/orbit-projects/operation/projects.list` | 操作 | [`project.list`](project.zh-CN.md) | — |
| `team/orbit-projects/operation/projects.set` | 操作 | [`project.connect`](project.zh-CN.md) | — |
| `team/orbit-projects/operation/projects.status` | 操作 | [`project.list`](project.zh-CN.md) | — |
| `team/orbit-projects/record/Collaboration/records/publications/<uuid>.json` | 记录 | [`forge.publications`](forge.zh-CN.md) | — |
| `team/orbit-projects/record/Tools/obsidian/projects.json` | 记录 | [`project.projects`](project.zh-CN.md) | — |
| `team/orbit-projects/setting/apiBase` | 设置 | [`forge.api-address`](forge.zh-CN.md) | — |
| `team/orbit-projects/setting/source` | 设置 | [`forge.auth-source`](forge.zh-CN.md) | — |
| `team/orbit-projects/view/orbit-projects` | 视图 | [`forge.github`](forge.zh-CN.md) | — |
| `team/orbit-split-explorer/command/move-to-agent` | 命令 | [`split.move-to-agent`](split.zh-CN.md) | — |
| `team/orbit-split-explorer/command/move-to-folder` | 命令 | [`split.open-folder-picker`](split.zh-CN.md) | — |
| `team/orbit-split-explorer/command/move-to-human` | 命令 | [`split.move-to-human`](split.zh-CN.md) | — |
| `team/orbit-split-explorer/command/save-split` | 命令 | [`split.create-snapshot`](split.zh-CN.md) | — |
| `team/orbit-split-explorer/command/show-agent-section` | 命令 | [`split.open-agent`](split.zh-CN.md) | — |
| `team/orbit-split-explorer/command/show-audits` | 命令 | [`split.toggle-agent-notes`](split.zh-CN.md) | — |
| `team/orbit-split-explorer/command/show-history` | 命令 | [`split.open-history`](split.zh-CN.md) | — |
| `team/orbit-split-explorer/command/show-records` | 命令 | [`split.toggle-logs`](split.zh-CN.md) | — |
| `team/orbit-split-explorer/command/show-review` | 命令 | [`review.open-list`](review.zh-CN.md) | — |
| `team/orbit-split-explorer/command/toggle-section-agent` | 命令 | [`split.toggle-agent`](split.zh-CN.md) | — |
| `team/orbit-split-explorer/command/toggle-section-middle` | 命令 | [`split.toggle-middle`](split.zh-CN.md) | — |
| `team/orbit-split-explorer/command/toggle-section-upper` | 命令 | [`split.toggle-upper`](split.zh-CN.md) | — |
| `team/orbit-split-explorer/command/toggle-unified-view` | 命令 | [`split.toggle-unified`](split.zh-CN.md) | — |
| `team/orbit-split-explorer/command/undo-last-change` | 命令 | [`split.undo-last-change`](split.zh-CN.md) | — |
| `team/orbit-split-explorer/record/.split-explorer` | 记录 | [`split.vault-rules`](split.zh-CN.md) | — |
| `team/orbit-split-explorer/setting/archive` | 设置 | [`lifecycle.archive-folder`](lifecycle.zh-CN.md) | — |
| `team/orbit-split-explorer/setting/hidden` | 设置 | [`split.hidden-exceptions`](split.zh-CN.md) | — |
| `team/orbit-split-explorer/setting/hiddenExtensions` | 设置 | [`split.hidden-extensions`](split.zh-CN.md) | — |
| `team/orbit-split-explorer/setting/hiddenSection` | 设置 | [`split.hidden-section`](split.zh-CN.md) | — |
| `team/orbit-split-explorer/setting/history` | 设置 | [`split.keep-history`](split.zh-CN.md) | — |
| `team/orbit-split-explorer/setting/language` | 设置 | [`ui.language`](ui.zh-CN.md) | — |
| `team/orbit-split-explorer/setting/layout` | 设置 | [`split.layout`](split.zh-CN.md) | — |
| `team/orbit-split-explorer/setting/memberRoot` | 设置 | [`identity.member-folder`](identity.zh-CN.md) | — |
| `team/orbit-split-explorer/setting/moves` | 设置 | [`split.default-move-scope`](split.zh-CN.md) | — |
| `team/orbit-split-explorer/setting/newestFirst` | 设置 | [`split.newest-first`](split.zh-CN.md) | — |
| `team/orbit-split-explorer/setting/property` | 设置 | [`split.section-property`](split.zh-CN.md) | — |
| `team/orbit-split-explorer/setting/rules` | 设置 | [`split.device-rules`](split.zh-CN.md) | — |
| `team/orbit-split-explorer/setting/showHidden` | 设置 | [`split.show-hidden`](split.zh-CN.md) | — |
| `team/orbit-split-explorer/setting/splitActive` | 设置 | [`split.layout`](split.zh-CN.md) | — |
| `team/orbit-split-explorer/view/split-explorer-agent` | 视图 | [`split.previous-agent`](split.zh-CN.md) | — |
| `team/orbit-split-explorer/view/split-explorer-middle` | 视图 | [`split.previous-middle`](split.zh-CN.md) | — |
| `team/orbit-sync/command/apply-team-layout` | 命令 | 已停用 | 设置，团队，团队推荐的布局。 |
| `team/orbit-sync/command/clean-up` | 命令 | 已停用 | 设置，维护，修复 Orbit。 |
| `team/orbit-sync/command/open-status` | 命令 | [`sync.open`](sync.zh-CN.md) | — |
| `team/orbit-sync/command/pause-sync` | 命令 | [`sync.pause`](sync.zh-CN.md) | — |
| `team/orbit-sync/command/resume-sync` | 命令 | [`sync.resume`](sync.zh-CN.md) | — |
| `team/orbit-sync/command/sync-now` | 命令 | [`sync.run`](sync.zh-CN.md) | — |
| `team/orbit-sync/event/orbit-sync:changed` | 信号 | [`sync.changed`](sync.zh-CN.md) | — |
| `team/orbit-sync/operation/sync.deletions` | 操作 | [`guard.deletions`](guard.zh-CN.md) | — |
| `team/orbit-sync/operation/sync.now` | 操作 | [`sync.now`](sync.zh-CN.md) | — |
| `team/orbit-sync/operation/sync.pause` | 操作 | [`sync.pause`](sync.zh-CN.md) | — |
| `team/orbit-sync/operation/sync.resume` | 操作 | [`sync.resume`](sync.zh-CN.md) | — |
| `team/orbit-sync/operation/sync.signers` | 操作 | [`guard.pin-signers`](guard.zh-CN.md) | — |
| `team/orbit-sync/operation/sync.status` | 操作 | [`sync.status`](sync.zh-CN.md) | — |
| `team/orbit-sync/record/.git/orbit-sync.pause` | 记录 | [`sync.stops`](sync.zh-CN.md) | — |
| `team/orbit-sync/record/.git/orbit-sync/signers-pin.json` | 记录 | [`guard.signer-pin`](guard.zh-CN.md) | — |
| `team/orbit-sync/record/<config>/plugins/orbit-sync/device.json` | 记录 | [`sync.decisions`](sync.zh-CN.md) | — |
| `team/orbit-sync/record/Collaboration/state/conflicts/<uuid>.json` | 记录 | [`sync.conflicts`](sync.zh-CN.md) | — |
| `team/orbit-sync/record/Tools/obsidian/layout.json` | 记录 | [`layout.team-template`](layout.zh-CN.md) | — |
| `team/orbit-sync/record/Tools/obsidian/protection.json` | 记录 | [`guard.protected`](guard.zh-CN.md) | — |
| `team/orbit-sync/record/Tools/obsidian/sync.json` | 记录 | [`guard.maintainers`](guard.zh-CN.md) | — |
| `team/orbit-sync/setting/branch` | 设置 | [`git.branch`](git.zh-CN.md) | — |
| `team/orbit-sync/setting/enabled` | 设置 | [`sync.method`](sync.zh-CN.md) | — |
| `team/orbit-sync/setting/fetchSeconds` | 设置 | [`git.check-interval`](git.zh-CN.md) | — |
| `team/orbit-sync/setting/gitBinary` | 设置 | [`git.program`](git.zh-CN.md) | — |
| `team/orbit-sync/setting/keepsAppearance` | 设置 | [`config.keep-own-appearance`](config.zh-CN.md) | — |
| `team/orbit-sync/setting/letObsidianGit` | 设置 | [`git.runner`](git.zh-CN.md) | — |
| `team/orbit-sync/setting/protection.privateFolder` | 设置 | [`guard.private-folder`](guard.zh-CN.md) | — |
| `team/orbit-sync/setting/remoteHeadProbe` | 设置 | [`git.ask-github-first`](git.zh-CN.md) | — |
| `team/orbit-tweet-card/command/line-card-menu` | 命令 | [`card.open-menu`](card.zh-CN.md) | — |
| `team/orbit-tweet-card/command/refresh-cards` | 命令 | [`card.refresh`](card.zh-CN.md) | — |
| `team/orbit-tweet-card/command/toggle-line-card` | 命令 | [`card.toggle`](card.zh-CN.md) | — |
| `team/orbit-tweet-card/operation/cards.refresh` | 操作 | [`card.refresh`](card.zh-CN.md) | — |
| `team/orbit-tweet-card/operation/cards.resize` | 操作 | [`card.update`](card.zh-CN.md) | — |
| `team/orbit-tweet-card/operation/cards.switch` | 操作 | [`card.update`](card.zh-CN.md) | — |
| `team/orbit-tweet-card/record/<config>/plugins/orbit-tweet-card/cache.json` | 记录 | [`card.cache`](card.zh-CN.md) | — |
| `team/orbit-tweet-card/setting/align` | 设置 | [`card.align`](card.zh-CN.md) | — |
| `team/orbit-tweet-card/setting/blurSensitive` | 设置 | [`card.x-cover-sensitive`](card.zh-CN.md) | — |
| `team/orbit-tweet-card/setting/cacheSize` | 设置 | [`card.cache-limit`](card.zh-CN.md) | — |
| `team/orbit-tweet-card/setting/dateStyle` | 设置 | [`card.date-format`](card.zh-CN.md) | — |
| `team/orbit-tweet-card/setting/density` | 设置 | [`card.density`](card.zh-CN.md) | — |
| `team/orbit-tweet-card/setting/language` | 设置 | [`ui.language`](ui.zh-CN.md) | — |
| `team/orbit-tweet-card/setting/livePreview` | 设置 | [`card.show-in`](card.zh-CN.md) | — |
| `team/orbit-tweet-card/setting/mediaHeight` | 设置 | [`card.media-height`](card.zh-CN.md) | — |
| `team/orbit-tweet-card/setting/namedLinks` | 设置 | [`card.named-links`](card.zh-CN.md) | — |
| `team/orbit-tweet-card/setting/offline` | 设置 | [`card.fetch-online`](card.zh-CN.md) | — |
| `team/orbit-tweet-card/setting/pasteLinks` | 设置 | [`card.paste-as-card`](card.zh-CN.md) | — |
| `team/orbit-tweet-card/setting/playInline` | 设置 | [`card.x-play-here`](card.zh-CN.md) | — |
| `team/orbit-tweet-card/setting/readingView` | 设置 | [`card.show-in`](card.zh-CN.md) | — |
| `team/orbit-tweet-card/setting/refreshHours` | 设置 | [`card.refresh-hours`](card.zh-CN.md) | — |
| `team/orbit-tweet-card/setting/scheme` | 设置 | [`card.color-scheme`](card.zh-CN.md) | — |
| `team/orbit-tweet-card/setting/showMedia` | 设置 | [`card.x-media`](card.zh-CN.md) | — |
| `team/orbit-tweet-card/setting/showMetrics` | 设置 | [`card.x-counts`](card.zh-CN.md) | — |
| `team/orbit-tweet-card/setting/showNotes` | 设置 | [`card.x-community-notes`](card.zh-CN.md) | — |
| `team/orbit-tweet-card/setting/showPreviews` | 设置 | [`card.x-previews`](card.zh-CN.md) | — |
| `team/orbit-tweet-card/setting/showQuotes` | 设置 | [`card.x-quotes`](card.zh-CN.md) | — |
| `team/orbit-tweet-card/setting/showReplyTo` | 设置 | [`card.x-reply-to`](card.zh-CN.md) | — |
| `team/orbit-tweet-card/setting/skipArchive` | 设置 | [`card.show-in-archive`](card.zh-CN.md) | — |
| `team/orbit-tweet-card/setting/width` | 设置 | [`card.width`](card.zh-CN.md) | — |
| `team/orbit-tweet-card/view/settings:orbit-tweet-card` | settings | [`card.kept`](card.zh-CN.md) | — |

## 已停用的旧设置

| 旧版本 | 旧插件 | 旧键名 | 去向 |
| --- | --- | --- | --- |
| 团队版与个人版 | `orbit-board` | `projectRoot` | 改为数据记录 |
| 团队版与个人版 | `orbit-notify` | `schema` | 改为状态记录 |
| 团队版与个人版 | `orbit-split-explorer` | `labels` | 由程序自动决定 |
| 团队版与个人版 | `orbit-split-explorer` | `position` | 由程序自动决定 |
| 团队版与个人版 | `orbit-split-explorer` | `switcher` | 改为数据记录 |
| 个人版 | `orbit-board` | `view.choiceScope` | 由界面记住 |
| 个人版 | `orbit-board` | `view.todos` | 由界面记住 |
| 个人版 | `orbit-board` | `view.waiting` | 由界面记住 |
| 个人版 | `orbit-pdf` | `avoidBreaks` | 由界面记住 |
| 个人版 | `orbit-pdf` | `breakBefore` | 由界面记住 |
| 个人版 | `orbit-pdf` | `cjkFont` | 由界面记住 |
| 个人版 | `orbit-pdf` | `customHeight` | 由界面记住 |
| 个人版 | `orbit-pdf` | `customWidth` | 由界面记住 |
| 个人版 | `orbit-pdf` | `expandCallouts` | 由界面记住 |
| 个人版 | `orbit-pdf` | `fitWide` | 由界面记住 |
| 个人版 | `orbit-pdf` | `fontFamily` | 由界面记住 |
| 个人版 | `orbit-pdf` | `fontSize` | 由界面记住 |
| 个人版 | `orbit-pdf` | `footerCenter` | 由界面记住 |
| 个人版 | `orbit-pdf` | `footerLeft` | 由界面记住 |
| 个人版 | `orbit-pdf` | `footerRight` | 由界面记住 |
| 个人版 | `orbit-pdf` | `headerCenter` | 由界面记住 |
| 个人版 | `orbit-pdf` | `headerLeft` | 由界面记住 |
| 个人版 | `orbit-pdf` | `headerRight` | 由界面记住 |
| 个人版 | `orbit-pdf` | `hfFontSize` | 由界面记住 |
| 个人版 | `orbit-pdf` | `includeTitle` | 由界面记住 |
| 个人版 | `orbit-pdf` | `internalLinks` | 由界面记住 |
| 个人版 | `orbit-pdf` | `landscape` | 由界面记住 |
| 个人版 | `orbit-pdf` | `lastDir` | 改为状态记录 |
| 个人版 | `orbit-pdf` | `margin` | 由界面记住 |
| 个人版 | `orbit-pdf` | `marginBottom` | 由界面记住 |
| 个人版 | `orbit-pdf` | `marginLeft` | 由界面记住 |
| 个人版 | `orbit-pdf` | `marginRight` | 由界面记住 |
| 个人版 | `orbit-pdf` | `marginTop` | 由界面记住 |
| 个人版 | `orbit-pdf` | `multiMode` | 由界面记住 |
| 个人版 | `orbit-pdf` | `openAfterExport` | 由界面记住 |
| 个人版 | `orbit-pdf` | `outline` | 由界面记住 |
| 个人版 | `orbit-pdf` | `pageBackground` | 由界面记住 |
| 个人版 | `orbit-pdf` | `pageSize` | 由界面记住 |
| 个人版 | `orbit-pdf` | `scale` | 由界面记住 |
| 个人版 | `orbit-pdf` | `showProperties` | 由界面记住 |
| 个人版 | `orbit-pdf` | `theme` | 由界面记住 |
| 个人版 | `orbit-pdf` | `usePrintStyles` | 由界面记住 |
| 个人版 | `orbit-pdf` | `wrapCode` | 由界面记住 |
| 个人版 | `orbit-pdf` | `zoomMode` | 由界面记住 |
| 个人版 | `orbit-personal` | `comments.showResolved` | 由界面记住 |
| 个人版 | `orbit-personal` | `guide` | 改为状态记录 |
| 个人版 | `orbit-personal` | `textWidthSliderLength` | 由程序自动决定 |
| 团队版 | `orbit-board` | `archivedOpen` | 由界面记住 |
| 团队版 | `orbit-board` | `compactMentions` | 已移除 |
| 团队版 | `orbit-board` | `density` | 自动记住上次选择 |
| 团队版 | `orbit-board` | `directions` | 由界面记住 |
| 团队版 | `orbit-board` | `fields` | 由界面记住 |
| 团队版 | `orbit-board` | `groupBy` | 自动记住上次选择 |
| 团队版 | `orbit-board` | `includeBroadcast` | 由界面记住 |
| 团队版 | `orbit-board` | `layout` | 自动记住上次选择 |
| 团队版 | `orbit-board` | `postsKind` | 由界面记住 |
| 团队版 | `orbit-board` | `postsStatus` | 由界面记住 |
| 团队版 | `orbit-board` | `scope.maxFileBytes` | 由程序自动决定 |
| 团队版 | `orbit-board` | `scope.maxFiles` | 由程序自动决定 |
| 团队版 | `orbit-board` | `showCanceled` | 自动记住上次选择 |
| 团队版 | `orbit-board` | `showDone` | 自动记住上次选择 |
| 团队版 | `orbit-board` | `showSecondary` | 自动记住上次选择 |
| 团队版 | `orbit-board` | `sorts` | 由界面记住 |
| 团队版 | `orbit-identity` | `decisionFormat` | 由程序自动决定 |
| 团队版 | `orbit-identity` | `defaultFolder` | 由程序自动决定 |
| 团队版 | `orbit-identity` | `enableFolderAttribution` | 已移除 |
| 团队版 | `orbit-identity` | `storeLayout` | 由程序自动决定 |
| 团队版 | `orbit-identity` | `textWidthSliderLength` | 由程序自动决定 |
| 团队版 | `orbit-notify` | `actors` | 改为状态记录 |
| 团队版 | `orbit-notify` | `bulletinOnStart` | 自动记住上次选择 |
| 团队版 | `orbit-notify` | `check` | 改为状态记录 |
| 团队版 | `orbit-notify` | `threadFoldMinutes` | 由程序自动决定 |
| 团队版 | `orbit-projects` | `lastProject` | 改为状态记录 |
| 团队版 | `orbit-projects` | `openIn` | 自动记住上次选择 |
| 团队版 | `orbit-projects` | `projects.json` | 改为数据记录 |
| 团队版 | `orbit-split-explorer` | `author` | 已移除 |
| 团队版 | `orbit-sync` | `obsidianGit` | 改为状态记录 |
| 团队版 | `orbit-sync` | `signersPin` | 改为数据记录 |
| 团队版 | `orbit-sync` | `sync.json:plugins.*.defaults` | 合并入 `config.team-policy` |
| 团队版 | `orbit-sync` | `sync.json:plugins.*.keys` | 合并入 `config.team-policy` |
| 团队版 | `orbit-sync` | `sync.json:plugins.*.local` | 合并入 `config.team-policy` |
| 团队版 | `orbit-sync` | `sync.json:plugins.*.policy` | 合并入 `config.team-policy` |
| 团队版 | `orbit-sync` | `sync.json:startup` | 改为数据记录 |
| 团队版 | `orbit-sync` | `upstream` | 改为状态记录 |

## 功能对应关系

| 旧功能来源 | 现在 |
| --- | --- |
| `content/card.agent` | [`card.agent`](card.zh-CN.md) |
| `content/card.cache` | [`card.cache`](card.zh-CN.md) |
| `content/card.diagnostics` | [`card.diagnostics`](card.zh-CN.md) |
| `content/card.github` | [`card.github`](card.zh-CN.md) |
| `content/card.github-private` | [`card.github-private`](card.zh-CN.md) |
| `content/card.language` | [`card.language`](card.zh-CN.md) |
| `content/card.link-rule` | [`card.link-rule`](card.zh-CN.md) |
| `content/card.load-policy` | [`card.load-policy`](card.zh-CN.md) |
| `content/card.look` | [`card.look`](card.zh-CN.md) |
| `content/card.menu` | [`card.menu`](card.zh-CN.md) |
| `content/card.offline` | [`card.offline`](card.zh-CN.md) |
| `content/card.paste` | [`card.paste`](card.zh-CN.md) |
| `content/card.refresh` | [`card.refresh`](card.zh-CN.md) |
| `content/card.refused-reason` | [`card.refused-reason`](card.zh-CN.md) |
| `content/card.respect-rules` | [`card.respect-rules`](card.zh-CN.md) |
| `content/card.safe-fetch` | [`card.safe-fetch`](card.zh-CN.md) |
| `content/card.show` | [`card.show`](card.zh-CN.md) |
| `content/card.skip-archive` | [`card.skip-archive`](card.zh-CN.md) |
| `content/card.team-settings` | [`card.team-settings`](card.zh-CN.md) |
| `content/card.web` | [`card.web`](card.zh-CN.md) |
| `content/card.width` | [`card.width`](card.zh-CN.md) |
| `content/card.x-article` | [`card.x-article`](card.zh-CN.md) |
| `content/card.x-fetch` | [`card.x-fetch`](card.zh-CN.md) |
| `content/card.x-post` | [`card.x-post`](card.zh-CN.md) |
| `content/component.choice-block` | [`component.decision-block`](component.zh-CN.md) |
| `content/component.vote-block` | [`component.decision-block`](component.zh-CN.md) |
| `content/diagram.buttons` | [`diagram.buttons`](diagram.zh-CN.md) |
| `content/diagram.cache` | [`diagram.cache`](diagram.zh-CN.md) |
| `content/diagram.check` | [`diagram.check`](diagram.zh-CN.md) |
| `content/diagram.classes` | [`diagram.classes`](diagram.zh-CN.md) |
| `content/diagram.copy-any-image` | [`diagram.copy-any-image`](diagram.zh-CN.md) |
| `content/diagram.copy-image` | [`diagram.copy-image`](diagram.zh-CN.md) |
| `content/diagram.diagnostics` | [`diagram.diagnostics`](diagram.zh-CN.md) |
| `content/diagram.fit` | [`diagram.fit`](diagram.zh-CN.md) |
| `content/diagram.folders` | [`diagram.folders`](diagram.zh-CN.md) |
| `content/diagram.full-view` | [`diagram.full-view`](diagram.zh-CN.md) |
| `content/diagram.heatmap` | [`diagram.heatmap`](diagram.zh-CN.md) |
| `content/diagram.language` | 已停用 |
| `content/diagram.lazy` | [`diagram.lazy`](diagram.zh-CN.md) |
| `content/diagram.mermaid-114` | 已停用 |
| `content/diagram.no-trace` | [`diagram.no-trace`](diagram.zh-CN.md) |
| `content/diagram.old-crop` | 已停用 |
| `content/diagram.pele` | [`diagram.pele`](diagram.zh-CN.md) |
| `content/diagram.redraw` | [`diagram.settings`](diagram.zh-CN.md) |
| `content/diagram.team-settings` | [`diagram.team-settings`](diagram.zh-CN.md) |
| `content/diagram.theme` | [`diagram.theme`](diagram.zh-CN.md) |
| `content/docmodel.block-id` | [`docmodel.block-id`](docmodel.zh-CN.md) |
| `content/docmodel.block-parse` | [`docmodel.block-parse`](docmodel.zh-CN.md) |
| `content/docmodel.block-tree` | [`docmodel.block-parse`](docmodel.zh-CN.md) |
| `content/docmodel.excerpt` | [`docmodel.excerpt`](docmodel.zh-CN.md) |
| `content/docmodel.render-guard` | [`docmodel.render-guard`](docmodel.zh-CN.md) |
| `content/docmodel.safe-render` | [`docmodel.safe-render`](docmodel.zh-CN.md) |
| `content/docmodel.structure-cache` | [`docmodel.block-parse`](docmodel.zh-CN.md) |
| `content/document.agent-create` | [`document.agent-create-update`](document.zh-CN.md) |
| `content/document.auto-attribution` | [`document.auto-attribution`](document.zh-CN.md) |
| `content/document.create-attributed` | [`document.create-attributed`](document.zh-CN.md) |
| `content/document.links-follow` | [`document.links-follow`](document.zh-CN.md) |
| `content/document.move-tracking` | [`document.move-tracking`](document.zh-CN.md) |
| `content/document.pulled-renames` | [`document.pulled-renames`](document.zh-CN.md) |
| `content/document.state` | [`document.lifecycle-status`](document.zh-CN.md) |
| `content/editor.agent-insert` | [`docmodel.insert`](docmodel.zh-CN.md) |
| `content/editor.composer` | [`editor.composer`](editor.zh-CN.md) |
| `content/editor.live-field` | [`editor.live-field`](editor.zh-CN.md) |
| `content/editor.live-field-fallback` | [`editor.live-field-fallback`](editor.zh-CN.md) |
| `content/editor.paste-in-field` | [`editor.paste-in-field`](editor.zh-CN.md) |
| `content/editor.submit-keys` | [`editor.submit-keys`](editor.zh-CN.md) |
| `content/editor.undo-own` | [`docmodel.undo-own`](docmodel.zh-CN.md) |
| `content/export.clean-text` | [`export.redact`](export.zh-CN.md) |
| `content/export.pdf-batch` | [`export.pdf-batch`](export.zh-CN.md) |
| `content/export.pdf-css` | [`export.pdf-css`](export.zh-CN.md) |
| `content/export.pdf-dialog` | [`export.pdf-dialog`](export.zh-CN.md) |
| `content/export.pdf-engine` | [`export.pdf-engine`](export.zh-CN.md) |
| `content/export.pdf-fonts` | [`export.pdf-fonts`](export.zh-CN.md) |
| `content/export.pdf-header` | [`export.pdf-header`](export.zh-CN.md) |
| `content/export.pdf-links` | [`export.pdf-links`](export.zh-CN.md) |
| `content/export.pdf-paper` | [`export.pdf-paper`](export.zh-CN.md) |
| `content/export.pdf-properties` | [`export.pdf-properties`](export.zh-CN.md) |
| `content/export.pdf-quick` | [`export.pdf-quick`](export.zh-CN.md) |
| `content/export.pdf-replace` | [`export.pdf-replace`](export.zh-CN.md) |
| `content/export.pdf-standalone` | 已停用 |
| `content/export.publish-issue` | [`forge.publish-issue`](forge.zh-CN.md) |
| `content/export.publish-page` | [`forge.publish-pr`](forge.zh-CN.md) |
| `content/export.publish-record` | [`forge.publish-record`](forge.zh-CN.md) |
| `content/export.published-list` | [`forge.published-list`](forge.zh-CN.md) |
| `content/lint.conflict-guard` | [`lint.conflict-guard`](lint.zh-CN.md) |
| `content/property.edit-credit` | [`property.edit-credit`](property.zh-CN.md) |
| `content/property.model` | [`property.model`](property.zh-CN.md) |
| `content/property.normalize-all` | [`property.normalize-all`](property.zh-CN.md) |
| `content/property.normalize-note` | [`property.normalize-note`](property.zh-CN.md) |
| `content/property.people-fields` | [`property.people-fields`](property.zh-CN.md) |
| `content/property.safe-edit` | [`property.safe-edit`](property.zh-CN.md) |
| `content/property.tidy-choices` | [`property.tidy-choices`](property.zh-CN.md) |
| `content/property.transfer-owner` | [`property.transfer-owner`](property.zh-CN.md) |
| `content/property.type-names` | [`property.type-names`](property.zh-CN.md) |
| `content/property.undo` | [`property.undo`](property.zh-CN.md) |
| `discuss/access.comment-moderation` | [`access.admin-threads`](access.zh-CN.md) |
| `discuss/activity.aggregate` | [`activity.aggregate`](activity.zh-CN.md) |
| `discuss/activity.delivery-retry` | [`activity.delivery-retry`](activity.zh-CN.md) |
| `discuss/activity.edit-notifications` | [`activity.edit-notifications`](activity.zh-CN.md) |
| `discuss/activity.filters` | [`activity.filters`](activity.zh-CN.md) |
| `discuss/activity.history-catchup` | [`activity.history-catchup`](activity.zh-CN.md) |
| `discuss/activity.outside-feed` | [`activity.outside-feed`](activity.zh-CN.md) |
| `discuss/activity.partial-history` | [`activity.partial-history`](activity.zh-CN.md) |
| `discuss/activity.personal-log` | [`activity.personal-log`](activity.zh-CN.md) |
| `discuss/activity.personal-source` | [`activity.personal-source`](activity.zh-CN.md) |
| `discuss/activity.personal-timeline` | [`activity.timeline`](activity.zh-CN.md) |
| `discuss/activity.retired-startup` | [`activity.startup`](activity.zh-CN.md) |
| `discuss/activity.startup` | [`activity.startup`](activity.zh-CN.md) |
| `discuss/activity.timeline` | [`activity.timeline`](activity.zh-CN.md) |
| `discuss/activity.visit` | [`activity.visit`](activity.zh-CN.md) |
| `discuss/agent.notification-attribution` | [`agent.notification-attribution`](agent.zh-CN.md) |
| `discuss/anchor.cached-locations` | [`anchor.restart`](anchor.zh-CN.md) |
| `discuss/anchor.compare` | [`anchor.compare`](anchor.zh-CN.md) |
| `discuss/anchor.confirm-move` | [`anchor.share-step`](anchor.zh-CN.md) |
| `discuss/anchor.detached` | [`anchor.not-found`](anchor.zh-CN.md) |
| `discuss/anchor.device-hints` | [`anchor.share-step`](anchor.zh-CN.md) |
| `discuss/anchor.editor-choice` | [`anchor.choose-again`](anchor.zh-CN.md) |
| `discuss/anchor.history-work` | [`anchor.follow-versions`](anchor.zh-CN.md) |
| `discuss/anchor.late-quote` | [`anchor.agent-read`](anchor.zh-CN.md) |
| `discuss/anchor.live-motion` | [`anchor.follow-typing`](anchor.zh-CN.md) |
| `discuss/anchor.long-range` | [`anchor.long-range`](anchor.zh-CN.md) |
| `discuss/anchor.personal-history-retry` | [`anchor.follow-versions`](anchor.zh-CN.md) |
| `discuss/anchor.quote-context` | [`anchor.find`](anchor.zh-CN.md) |
| `discuss/anchor.reselect` | [`anchor.choose-again`](anchor.zh-CN.md) |
| `discuss/anchor.retired-reattach` | [`anchor.choose-again`](anchor.zh-CN.md) |
| `discuss/anchor.structure` | [`anchor.find`](anchor.zh-CN.md) |
| `discuss/anchor.version-follow` | [`anchor.follow-versions`](anchor.zh-CN.md) |
| `discuss/board.discussions` | [`comment.all-threads`](comment.zh-CN.md) |
| `discuss/board.mention-requests` | [`inbox.mentions-view`](inbox.zh-CN.md) |
| `discuss/board.shared-activity` | [`ui.places`](ui.zh-CN.md) |
| `discuss/calendar.agent-reminders` | [`calendar.acknowledge`](calendar.zh-CN.md) |
| `discuss/calendar.choice-revisit` | [`calendar.choice-revisit`](calendar.zh-CN.md) |
| `discuss/calendar.reminder-rules` | [`calendar.reminders`](calendar.zh-CN.md) |
| `discuss/comment.agent-author` | [`comment.authorship`](comment.zh-CN.md) |
| `discuss/comment.agent-select` | [`comment.agent-read`](comment.zh-CN.md) |
| `discuss/comment.agent-write` | [`comment.agent-write`](comment.zh-CN.md) |
| `discuss/comment.authorship` | [`comment.authorship`](comment.zh-CN.md) |
| `discuss/comment.body-fold` | [`comment.long-text`](comment.zh-CN.md) |
| `discuss/comment.bridge-add` | [`comment.send-once`](comment.zh-CN.md) |
| `discuss/comment.bridge-basic` | [`comment.agent-read`](comment.zh-CN.md) |
| `discuss/comment.bridge-errors` | [`comment.agent-write`](comment.zh-CN.md) |
| `discuss/comment.close-object` | [`comment.resolve`](comment.zh-CN.md) |
| `discuss/comment.conflicting-edits` | [`comment.edit`](comment.zh-CN.md) |
| `discuss/comment.copy` | [`comment.copy`](comment.zh-CN.md) |
| `discuss/comment.draft-handoff` | [`comment.drafts`](comment.zh-CN.md) |
| `discuss/comment.draft-replay` | [`comment.send-once`](comment.zh-CN.md) |
| `discuss/comment.draft-target` | [`comment.drafts`](comment.zh-CN.md) |
| `discuss/comment.edit-own` | [`comment.edit`](comment.zh-CN.md) |
| `discuss/comment.held-records` | [`comment.unreadable`](comment.zh-CN.md) |
| `discuss/comment.host-api` | [`comment.in-item`](comment.zh-CN.md) |
| `discuss/comment.keep-drafts` | [`comment.drafts`](comment.zh-CN.md) |
| `discuss/comment.live-markdown` | [`comment.reply`](comment.zh-CN.md) |
| `discuss/comment.live-refresh` | [`comment.side-view`](comment.zh-CN.md) |
| `discuss/comment.margin` | [`comment.margin`](comment.zh-CN.md) |
| `discuss/comment.margin-fold` | [`comment.margin`](comment.zh-CN.md) |
| `discuss/comment.margin-settings` | [`comment.margin`](comment.zh-CN.md) |
| `discuss/comment.margin-tools` | [`comment.margin`](comment.zh-CN.md) |
| `discuss/comment.note-lifecycle` | [`comment.follow-note`](comment.zh-CN.md) |
| `discuss/comment.note-scope` | [`comment.write`](comment.zh-CN.md) |
| `discuss/comment.object-discussion` | [`comment.in-item`](comment.zh-CN.md) |
| `discuss/comment.older-resolved` | [`comment.side-view`](comment.zh-CN.md) |
| `discuss/comment.page-actions` | [`comment.side-view`](comment.zh-CN.md) |
| `discuss/comment.personal-events` | [`comment.unreadable`](comment.zh-CN.md) |
| `discuss/comment.popover` | [`comment.margin`](comment.zh-CN.md) |
| `discuss/comment.provider` | 已停用 |
| `discuss/comment.purge-receipt` | [`comment.delete`](comment.zh-CN.md) |
| `discuss/comment.quote` | [`comment.long-text`](comment.zh-CN.md) |
| `discuss/comment.react` | [`comment.react`](comment.zh-CN.md) |
| `discuss/comment.read-deleted` | [`comment.agent-read`](comment.zh-CN.md) |
| `discuss/comment.read-redaction` | [`comment.agent-read`](comment.zh-CN.md) |
| `discuss/comment.reading-boundaries` | [`comment.exact-selection`](comment.zh-CN.md) |
| `discuss/comment.reading-selection` | [`comment.write`](comment.zh-CN.md) |
| `discuss/comment.recover-edit` | [`comment.edit`](comment.zh-CN.md) |
| `discuss/comment.relevance` | [`inbox.comment-relevance`](inbox.zh-CN.md) |
| `discuss/comment.reload-guard` | [`comment.drafts`](comment.zh-CN.md) |
| `discuss/comment.replies` | [`comment.reply`](comment.zh-CN.md) |
| `discuss/comment.resolve` | [`comment.resolve`](comment.zh-CN.md) |
| `discuss/comment.retired-sidebar` | 已停用 |
| `discuss/comment.retry-receipt` | [`comment.send-once`](comment.zh-CN.md) |
| `discuss/comment.retry-send` | [`comment.send-once`](comment.zh-CN.md) |
| `discuss/comment.reveal` | [`comment.jump`](comment.zh-CN.md) |
| `discuss/comment.ribbon` | [`comment.side-view`](comment.zh-CN.md) |
| `discuss/comment.sidebar` | [`comment.side-view`](comment.zh-CN.md) |
| `discuss/comment.sidebar-filters` | [`comment.find`](comment.zh-CN.md) |
| `discuss/comment.soft-delete` | [`comment.delete`](comment.zh-CN.md) |
| `discuss/comment.source-capture` | [`comment.exact-selection`](comment.zh-CN.md) |
| `discuss/comment.source-selection` | [`comment.write`](comment.zh-CN.md) |
| `discuss/comment.structure-select` | [`comment.write`](comment.zh-CN.md) |
| `discuss/comment.task-projection` | [`task.comments-copy`](task.zh-CN.md) |
| `discuss/comment.thread-read` | [`comment.agent-read`](comment.zh-CN.md) |
| `discuss/comment.underline` | [`comment.marks`](comment.zh-CN.md) |
| `discuss/comment.whole-document` | [`comment.write`](comment.zh-CN.md) |
| `discuss/config.comment-policy` | [`config.team-policy`](config.zh-CN.md) |
| `discuss/conflict.inbox` | [`sync.conflict-todo`](sync.zh-CN.md) |
| `discuss/dashboard.active-folders` | [`metrics.active-folders`](metrics.zh-CN.md) |
| `discuss/dashboard.agent-writing` | [`metrics.agent-writing`](metrics.zh-CN.md) |
| `discuss/dashboard.attachments` | [`metrics.attachments`](metrics.zh-CN.md) |
| `discuss/dashboard.bulk-writing` | [`metrics.bulk-writing`](metrics.zh-CN.md) |
| `discuss/dashboard.chart-table` | [`metrics.chart-table`](metrics.zh-CN.md) |
| `discuss/dashboard.collaboration` | [`metrics.collaboration`](metrics.zh-CN.md) |
| `discuss/dashboard.comment-count` | [`metrics.comment-count`](metrics.zh-CN.md) |
| `discuss/dashboard.commits` | [`metrics.commits`](metrics.zh-CN.md) |
| `discuss/dashboard.completed` | [`metrics.completed`](metrics.zh-CN.md) |
| `discuss/dashboard.daily` | [`metrics.daily`](metrics.zh-CN.md) |
| `discuss/dashboard.day-focus` | [`metrics.day-focus`](metrics.zh-CN.md) |
| `discuss/dashboard.decisions` | [`metrics.decisions`](metrics.zh-CN.md) |
| `discuss/dashboard.folder-links` | [`metrics.folder-links`](metrics.zh-CN.md) |
| `discuss/dashboard.heatmap` | [`metrics.heatmap`](metrics.zh-CN.md) |
| `discuss/dashboard.hours` | [`metrics.hours`](metrics.zh-CN.md) |
| `discuss/dashboard.keywords` | [`metrics.keywords`](metrics.zh-CN.md) |
| `discuss/dashboard.layout` | [`metrics.layout`](metrics.zh-CN.md) |
| `discuss/dashboard.member-scope` | [`metrics.member-scope`](metrics.zh-CN.md) |
| `discuss/dashboard.notification-count` | [`metrics.notification-count`](metrics.zh-CN.md) |
| `discuss/dashboard.outside-words` | [`metrics.outside-words`](metrics.zh-CN.md) |
| `discuss/dashboard.overview` | [`metrics.overview`](metrics.zh-CN.md) |
| `discuss/dashboard.pages` | [`metrics.pages`](metrics.zh-CN.md) |
| `discuss/dashboard.personal-changes` | [`metrics.personal-changes`](metrics.zh-CN.md) |
| `discuss/dashboard.personal-reviews` | [`metrics.personal-reviews`](metrics.zh-CN.md) |
| `discuss/dashboard.ranking` | [`metrics.ranking`](metrics.zh-CN.md) |
| `discuss/dashboard.score` | [`metrics.score`](metrics.zh-CN.md) |
| `discuss/dashboard.score-breakdown` | [`metrics.score`](metrics.zh-CN.md) |
| `discuss/dashboard.sources` | [`metrics.sources`](metrics.zh-CN.md) |
| `discuss/dashboard.statistics` | [`metrics.statistics`](metrics.zh-CN.md) |
| `discuss/dashboard.trend` | [`metrics.trend`](metrics.zh-CN.md) |
| `discuss/dashboard.words` | [`metrics.words`](metrics.zh-CN.md) |
| `discuss/decision.vote-reminders` | [`decision.reminders`](decision.zh-CN.md) |
| `discuss/detail.inbox-object` | [`detail.item`](detail.zh-CN.md) |
| `discuss/detail.notify-navigation` | [`detail.place`](detail.zh-CN.md) |
| `discuss/detail.notify-open-mode` | [`detail.open-mode`](detail.zh-CN.md) |
| `discuss/forge.pull-request-alerts` | [`forge.alerts`](forge.zh-CN.md) |
| `discuss/history.comment-markers` | [`history.comment-versions`](history.zh-CN.md) |
| `discuss/history.highlight-diff` | [`history.highlight-diff`](history.zh-CN.md) |
| `discuss/history.late-edits` | [`history.since-last-look`](history.zh-CN.md) |
| `discuss/history.note-changes` | [`history.note-timeline`](history.zh-CN.md) |
| `discuss/inbox.account-marks` | [`inbox.account-marks`](inbox.zh-CN.md) |
| `discuss/inbox.activity-read` | [`inbox.todo-read`](inbox.zh-CN.md) |
| `discuss/inbox.agent-ack` | [`inbox.agent-ack`](inbox.zh-CN.md) |
| `discuss/inbox.agent-list` | [`inbox.agent-list`](inbox.zh-CN.md) |
| `discuss/inbox.agent-organize` | [`inbox.agent-organize`](inbox.zh-CN.md) |
| `discuss/inbox.auto-settle` | [`inbox.auto-settle`](inbox.zh-CN.md) |
| `discuss/inbox.badge` | [`inbox.badge`](inbox.zh-CN.md) |
| `discuss/inbox.board-counts` | [`inbox.board-counts`](inbox.zh-CN.md) |
| `discuss/inbox.cached-view` | [`inbox.cached-view`](inbox.zh-CN.md) |
| `discuss/inbox.diagnostics` | [`inbox.diagnostics`](inbox.zh-CN.md) |
| `discuss/inbox.excerpts` | [`inbox.excerpts`](inbox.zh-CN.md) |
| `discuss/inbox.identity-change` | 已停用 |
| `discuss/inbox.integration` | [`inbox.integration`](inbox.zh-CN.md) |
| `discuss/inbox.local-reminder-status` | [`calendar.reminders`](calendar.zh-CN.md) |
| `discuss/inbox.mentions` | [`inbox.mentions-view`](inbox.zh-CN.md) |
| `discuss/inbox.new-rows` | [`inbox.stability`](inbox.zh-CN.md) |
| `discuss/inbox.note-lifecycle` | 已停用 |
| `discuss/inbox.open` | [`inbox.open`](inbox.zh-CN.md) |
| `discuss/inbox.pane-size` | 已停用 |
| `discuss/inbox.personal-agent-comments` | [`inbox.comment-relevance`](inbox.zh-CN.md) |
| `discuss/inbox.personal-agent-report` | [`inbox.agent-report`](inbox.zh-CN.md) |
| `discuss/inbox.personal-flush` | 已停用 |
| `discuss/inbox.personal-mark-all` | [`inbox.todo-read`](inbox.zh-CN.md) |
| `discuss/inbox.personal-review-marks` | 已停用 |
| `discuss/inbox.personal-tabs` | [`inbox.open`](inbox.zh-CN.md) |
| `discuss/inbox.progress` | [`inbox.progress`](inbox.zh-CN.md) |
| `discuss/inbox.providers` | 已停用 |
| `discuss/inbox.quit-flush` | 已停用 |
| `discuss/inbox.read-versions` | [`inbox.read-versions`](inbox.zh-CN.md) |
| `discuss/inbox.reminder-ack` | [`inbox.account-marks`](inbox.zh-CN.md) |
| `discuss/inbox.reminder-dialog` | [`calendar.dialog`](calendar.zh-CN.md) |
| `discuss/inbox.reminder-import` | [`inbox.reminder-import`](inbox.zh-CN.md) |
| `discuss/inbox.reply` | [`inbox.reply`](inbox.zh-CN.md) |
| `discuss/inbox.retired-date-groups` | [`activity.filters`](activity.zh-CN.md) |
| `discuss/inbox.retired-mention-todo` | [`inbox.mentions-view`](inbox.zh-CN.md) |
| `discuss/inbox.review-actions` | [`inbox.review-actions`](inbox.zh-CN.md) |
| `discuss/inbox.sections` | [`inbox.open`](inbox.zh-CN.md) |
| `discuss/inbox.snooze` | [`inbox.snooze`](inbox.zh-CN.md) |
| `discuss/inbox.task-card` | [`inbox.task-card`](inbox.zh-CN.md) |
| `discuss/inbox.task-deadline` | [`inbox.task-deadline`](inbox.zh-CN.md) |
| `discuss/inbox.thread-card` | [`inbox.comment-relevance`](inbox.zh-CN.md) |
| `discuss/inbox.todo-archive` | [`inbox.todo-archive`](inbox.zh-CN.md) |
| `discuss/inbox.todo-read` | [`inbox.todo-read`](inbox.zh-CN.md) |
| `discuss/inbox.vote-inline` | [`inbox.vote-inline`](inbox.zh-CN.md) |
| `discuss/inbox.vote-open` | [`inbox.vote-open`](inbox.zh-CN.md) |
| `discuss/layout.discussion-tabs` | [`layout.sidebar-defaults`](layout.zh-CN.md) |
| `discuss/lifecycle.notice-digest` | [`lifecycle.notice-digest`](lifecycle.zh-CN.md) |
| `discuss/mention.accept-task` | [`mention.convert`](mention.zh-CN.md) |
| `discuss/mention.comment` | [`mention.called`](mention.zh-CN.md) |
| `discuss/mention.everyone` | [`mention.everyone`](mention.zh-CN.md) |
| `discuss/mention.link-reminder` | [`mention.convert`](mention.zh-CN.md) |
| `discuss/mention.literal-personal` | [`mention.names`](mention.zh-CN.md) |
| `discuss/mention.note-rewrites` | [`mention.called`](mention.zh-CN.md) |
| `discuss/mention.notify-round` | [`mention.resend`](mention.zh-CN.md) |
| `discuss/mention.resend-comment` | [`mention.resend`](mention.zh-CN.md) |
| `discuss/mention.start-decision` | [`decision.request`](decision.zh-CN.md) |
| `discuss/mention.suggest` | [`mention.choose`](mention.zh-CN.md) |
| `discuss/message.addresses` | [`message.recipients`](message.zh-CN.md) |
| `discuss/message.agent-board` | [`message.agent-reads`](message.zh-CN.md) |
| `discuss/message.agent-detail` | [`message.with-context`](message.zh-CN.md) |
| `discuss/message.agent-identities` | [`message.recipients`](message.zh-CN.md) |
| `discuss/message.agent-only` | [`message.for-agents`](message.zh-CN.md) |
| `discuss/message.agent-post` | [`message.write`](message.zh-CN.md) |
| `discuss/message.board` | [`message.board`](message.zh-CN.md) |
| `discuss/message.board-read` | [`message.archive`](message.zh-CN.md) |
| `discuss/message.deduplicate` | [`message.once`](message.zh-CN.md) |
| `discuss/message.expand` | [`message.board`](message.zh-CN.md) |
| `discuss/message.filters` | [`message.find`](message.zh-CN.md) |
| `discuss/message.inbox-notices` | [`message.in-inbox`](message.zh-CN.md) |
| `discuss/message.late-addresses` | [`message.old-messages`](message.zh-CN.md) |
| `discuss/message.notice-form` | [`message.write`](message.zh-CN.md) |
| `discuss/message.notice-links` | [`message.with-context`](message.zh-CN.md) |
| `discuss/message.pending` | [`message.outcome`](message.zh-CN.md) |
| `discuss/message.retention` | [`message.shown-until`](message.zh-CN.md) |
| `discuss/message.system` | [`message.from-orbit`](message.zh-CN.md) |
| `discuss/message.withdraw-record` | [`message.withdraw`](message.zh-CN.md) |
| `discuss/metrics.agent-read` | [`metrics.agent-read`](metrics.zh-CN.md) |
| `discuss/metrics.attribution` | [`metrics.sources`](metrics.zh-CN.md) |
| `discuss/metrics.cache-invalidation` | [`metrics.incremental`](metrics.zh-CN.md) |
| `discuss/metrics.daily-score` | [`metrics.daily-score`](metrics.zh-CN.md) |
| `discuss/metrics.git-word-delta` | [`metrics.git-word-delta`](metrics.zh-CN.md) |
| `discuss/metrics.heat-history` | [`metrics.heatmap`](metrics.zh-CN.md) |
| `discuss/metrics.incremental` | [`metrics.incremental`](metrics.zh-CN.md) |
| `discuss/metrics.keywords` | [`metrics.keywords`](metrics.zh-CN.md) |
| `discuss/metrics.partial-results` | [`metrics.partial-results`](metrics.zh-CN.md) |
| `discuss/metrics.period-score` | [`metrics.period-score`](metrics.zh-CN.md) |
| `discuss/metrics.personal-score` | [`metrics.personal-score`](metrics.zh-CN.md) |
| `discuss/metrics.personal-word-delta` | [`metrics.personal-word-delta`](metrics.zh-CN.md) |
| `discuss/metrics.score-population` | [`metrics.score-population`](metrics.zh-CN.md) |
| `discuss/metrics.team-facts` | [`metrics.team-facts`](metrics.zh-CN.md) |
| `discuss/notify.banner-preview` | [`notify.banner-preview`](notify.zh-CN.md) |
| `discuss/notify.banner-test` | [`notify.banner-test`](notify.zh-CN.md) |
| `discuss/notify.blocked-storage` | [`notify.blocked-storage`](notify.zh-CN.md) |
| `discuss/notify.enable-native` | [`notify.enable-native`](notify.zh-CN.md) |
| `discuss/notify.folding` | [`notify.folding`](notify.zh-CN.md) |
| `discuss/notify.held-vote` | [`notify.held-vote`](notify.zh-CN.md) |
| `discuss/notify.initial-baseline` | [`notify.initial-baseline`](notify.zh-CN.md) |
| `discuss/notify.kind-settings` | [`notify.kind-settings`](notify.zh-CN.md) |
| `discuss/notify.managed-settings` | [`notify.managed-settings`](notify.zh-CN.md) |
| `discuss/notify.native-open-focus` | [`notify.native-open-focus`](notify.zh-CN.md) |
| `discuss/notify.personal-device-migration` | [`notify.personal-device-migration`](notify.zh-CN.md) |
| `discuss/notify.receipts` | [`notify.receipts`](notify.zh-CN.md) |
| `discuss/notify.retry-native` | [`notify.retry-native`](notify.zh-CN.md) |
| `discuss/notify.review-delay` | [`notify.review-delay`](notify.zh-CN.md) |
| `discuss/notify.system-banners` | [`notify.system-banners`](notify.zh-CN.md) |
| `discuss/notify.test-confirmation` | [`notify.banner-test`](notify.zh-CN.md) |
| `discuss/notify.vote-end` | [`notify.vote-end`](notify.zh-CN.md) |
| `discuss/presence.editor-indicators` | [`sync.presence-editing`](sync.zh-CN.md) |
| `discuss/review.agent-request` | [`review.agent-notice`](review.zh-CN.md) |
| `discuss/review.comment-timeline` | [`review.trajectory`](review.zh-CN.md) |
| `discuss/review.reminder-routing` | [`review.reminders`](review.zh-CN.md) |
| `discuss/runtime.held-inbox` | [`inbox.held-rows`](inbox.zh-CN.md) |
| `discuss/runtime.inbox-action-error` | [`inbox.action-error`](inbox.zh-CN.md) |
| `discuss/runtime.inbox-scroll-focus` | [`inbox.stability`](inbox.zh-CN.md) |
| `discuss/runtime.visible-comments` | [`comment.marks`](comment.zh-CN.md) |
| `discuss/system.inbox-update-controls` | [`system.release-announcements`](system.zh-CN.md) |
| `discuss/system.install-comments` | 已停用 |
| `discuss/system.trusted-release` | [`system.release-announcements`](system.zh-CN.md) |
| `discuss/task.submit-acceptance` | [`task.acceptance`](task.zh-CN.md) |
| `discuss/ui.comment-language` | [`ui.language`](ui.zh-CN.md) |
| `discuss/ui.comment-safe-markdown` | [`ui.safe-markdown`](ui.zh-CN.md) |
| `discuss/ui.notify-language` | [`ui.language`](ui.zh-CN.md) |
| `identity/access.admin-threads` | [`access.admin-threads`](access.zh-CN.md) |
| `identity/access.admin-work` | [`access.admin-work`](access.zh-CN.md) |
| `identity/access.ask` | [`access.ask`](access.zh-CN.md) |
| `identity/access.card-publish` | [`access.card-publish`](access.zh-CN.md) |
| `identity/access.change-rule` | [`access.change-rule`](access.zh-CN.md) |
| `identity/access.check` | [`access.check`](access.zh-CN.md) |
| `identity/access.commit-exceptions` | [`access.commit-exceptions`](access.zh-CN.md) |
| `identity/access.commit-hold` | [`access.commit-hold`](access.zh-CN.md) |
| `identity/access.conflict-right` | [`access.conflict-right`](access.zh-CN.md) |
| `identity/access.crossings` | [`access.crossings`](access.zh-CN.md) |
| `identity/access.enforce` | [`access.enforce`](access.zh-CN.md) |
| `identity/access.explorer-changes` | [`access.explorer-changes`](access.zh-CN.md) |
| `identity/access.explorer-hints` | [`access.explorer-hints`](access.zh-CN.md) |
| `identity/access.held-actions` | [`access.held-actions`](access.zh-CN.md) |
| `identity/access.history` | [`access.history`](access.zh-CN.md) |
| `identity/access.lifecycle-right` | [`access.lifecycle-right`](access.zh-CN.md) |
| `identity/access.lock` | [`access.lock`](access.zh-CN.md) |
| `identity/access.maintainers` | [`access.maintainers`](access.zh-CN.md) |
| `identity/access.member-page-exemption` | [`access.member-page-exemption`](access.zh-CN.md) |
| `identity/access.note-policy` | [`access.note-policy`](access.zh-CN.md) |
| `identity/access.policy-lines` | [`access.policy-lines`](access.zh-CN.md) |
| `identity/access.policy-moves` | [`access.policy-moves`](access.zh-CN.md) |
| `identity/access.previous-assignments` | [`access.previous-assignments`](access.zh-CN.md) |
| `identity/access.read-recovery` | [`access.read-recovery`](access.zh-CN.md) |
| `identity/access.rule-rename` | [`access.rule-rename`](access.zh-CN.md) |
| `identity/access.rules` | [`access.rules`](access.zh-CN.md) |
| `identity/access.rules-block` | [`access.rules-block`](access.zh-CN.md) |
| `identity/access.source-policy` | [`access.note-policy`](access.zh-CN.md) |
| `identity/access.store-authority` | [`access.store-authority`](access.zh-CN.md) |
| `identity/access.task-guards` | [`access.task-guards`](access.zh-CN.md) |
| `identity/access.team-admin-tasks` | [`access.team-admin-tasks`](access.zh-CN.md) |
| `identity/access.vote-block` | [`access.vote-block`](access.zh-CN.md) |
| `identity/activity.people` | [`activity.filters`](activity.zh-CN.md) |
| `identity/activity.solo-provenance` | [`activity.personal-source`](activity.zh-CN.md) |
| `identity/agent.activity-credit` | [`agent.activity-credit`](agent.zh-CN.md) |
| `identity/auth.github-consumers` | [`auth.github-consumers`](auth.zh-CN.md) |
| `identity/auth.github-match` | [`auth.github-match`](auth.zh-CN.md) |
| `identity/auth.github-options` | [`auth.github-connect`](auth.zh-CN.md) |
| `identity/auth.github-retry` | [`auth.github-retry`](auth.zh-CN.md) |
| `identity/auth.personal-github` | [`auth.github-connect`](auth.zh-CN.md) |
| `identity/board.author-view` | [`board.shared-views`](board.zh-CN.md) |
| `identity/board.canvas-credit` | [`graph.canvas-export`](graph.zh-CN.md) |
| `identity/board.filter-people` | [`board.filter`](board.zh-CN.md) |
| `identity/board.group-person` | [`board.drag-groups`](board.zh-CN.md) |
| `identity/board.member-link` | [`board.visit-view`](board.zh-CN.md) |
| `identity/board.mention-list` | [`inbox.mentions-view`](inbox.zh-CN.md) |
| `identity/board.position-writer` | [`graph.positions`](graph.zh-CN.md) |
| `identity/comment.author-colour` | [`comment.authorship`](comment.zh-CN.md) |
| `identity/comment.author-draft` | [`comment.drafts`](comment.zh-CN.md) |
| `identity/comment.close-responsible` | [`comment.resolve`](comment.zh-CN.md) |
| `identity/comment.move-credit` | [`comment.passage-state`](comment.zh-CN.md) |
| `identity/comment.reaction-owner` | [`comment.react`](comment.zh-CN.md) |
| `identity/comment.solo-reply-id` | [`comment.send-once`](comment.zh-CN.md) |
| `identity/comment.solo-ui-author` | [`comment.authorship`](comment.zh-CN.md) |
| `identity/comment.topic-right` | [`comment.write`](comment.zh-CN.md) |
| `identity/config.board-person` | [`board.device-view`](board.zh-CN.md) |
| `identity/config.project-account` | [`config.per-person-device`](config.zh-CN.md) |
| `identity/config.shared-role` | [`config.team-policy`](config.zh-CN.md) |
| `identity/dashboard.member-insights` | [`metrics.ranking`](metrics.zh-CN.md) |
| `identity/decision.electorate` | [`decision.voters`](decision.zh-CN.md) |
| `identity/decision.final-operator` | [`decision.tie`](decision.zh-CN.md) |
| `identity/decision.owner-gate` | [`decision.rights`](decision.zh-CN.md) |
| `identity/decision.personal-ballot` | [`decision.vote`](decision.zh-CN.md) |
| `identity/decision.team-authority` | [`decision.tie-breaker`](decision.zh-CN.md) |
| `identity/document.agent-authorship` | [`document.agent-create-update`](document.zh-CN.md) |
| `identity/document.attributed-new` | [`document.create-attributed`](document.zh-CN.md) |
| `identity/document.local-attribution` | [`document.auto-attribution`](document.zh-CN.md) |
| `identity/forge.account-relevance` | [`forge.scope`](forge.zh-CN.md) |
| `identity/forge.external-reviewers` | [`forge.actions`](forge.zh-CN.md) |
| `identity/guard.attributes` | [`guard.git-attributes`](guard.zh-CN.md) |
| `identity/guard.authority-history` | [`guard.maintainer-chain`](guard.zh-CN.md) |
| `identity/guard.exclusions` | [`guard.excluded-folders`](guard.zh-CN.md) |
| `identity/guard.hook` | [`guard.git-hook`](guard.zh-CN.md) |
| `identity/guard.private-files` | [`guard.private-sort`](guard.zh-CN.md) |
| `identity/guard.protected-paths` | [`guard.protected-paths`](guard.zh-CN.md) |
| `identity/guard.share-paths` | [`guard.private-folder`](guard.zh-CN.md) |
| `identity/guard.signed-settings` | [`guard.maintainer-signatures`](guard.zh-CN.md) |
| `identity/guard.signers` | [`guard.maintainer-signatures`](guard.zh-CN.md) |
| `identity/guard.team-install` | [`guard.install-team-vault`](guard.zh-CN.md) |
| `identity/identity.agent-address` | [`message.recipients`](message.zh-CN.md) |
| `identity/identity.agent-credit` | [`identity.writer`](identity.zh-CN.md) |
| `identity/identity.agent-directory` | [`identity.agents`](identity.zh-CN.md) |
| `identity/identity.agent-filter` | [`comment.find`](comment.zh-CN.md) |
| `identity/identity.agent-tags` | [`identity.writer`](identity.zh-CN.md) |
| `identity/identity.alias` | [`identity.alias`](identity.zh-CN.md) |
| `identity/identity.avatar` | [`identity.avatar`](identity.zh-CN.md) |
| `identity/identity.device-retention` | [`identity.silent-devices`](identity.zh-CN.md) |
| `identity/identity.directory` | [`identity.members`](identity.zh-CN.md) |
| `identity/identity.folder-rename` | [`identity.member-folders`](identity.zh-CN.md) |
| `identity/identity.folder-repair` | [`identity.member-folders`](identity.zh-CN.md) |
| `identity/identity.folders` | [`identity.member-folders`](identity.zh-CN.md) |
| `identity/identity.git-login` | [`identity.me`](identity.zh-CN.md) |
| `identity/identity.join` | [`identity.join`](identity.zh-CN.md) |
| `identity/identity.overview` | [`identity.overview`](identity.zh-CN.md) |
| `identity/identity.personal-board` | [`board.visit-view`](board.zh-CN.md) |
| `identity/identity.profile` | [`identity.member-card`](identity.zh-CN.md) |
| `identity/identity.resolve-alias` | [`identity.alias`](identity.zh-CN.md) |
| `identity/identity.resume-login` | [`identity.me`](identity.zh-CN.md) |
| `identity/identity.roster-page` | [`identity.expected-members`](identity.zh-CN.md) |
| `identity/identity.solo-agent` | [`identity.writer`](identity.zh-CN.md) |
| `identity/identity.solo-local` | [`identity.me`](identity.zh-CN.md) |
| `identity/identity.solo-people-free` | [`identity.me`](identity.zh-CN.md) |
| `identity/identity.status` | [`identity.status`](identity.zh-CN.md) |
| `identity/identity.team-info` | [`transfer.device-readiness`](transfer.zh-CN.md) |
| `identity/inbox.assignment-events` | [`inbox.progress`](inbox.zh-CN.md) |
| `identity/inbox.personal-device-state` | [`inbox.account-marks`](inbox.zh-CN.md) |
| `identity/inbox.solo-agent-notice` | [`inbox.agent-report`](inbox.zh-CN.md) |
| `identity/lifecycle.maintenance-device` | [`lifecycle.notice-digest`](lifecycle.zh-CN.md) |
| `identity/mention.activity` | [`inbox.mentions-view`](inbox.zh-CN.md) |
| `identity/mention.block` | [`mention.places`](mention.zh-CN.md) |
| `identity/mention.broadcast` | [`mention.everyone`](mention.zh-CN.md) |
| `identity/mention.complete` | [`mention.choose`](mention.zh-CN.md) |
| `identity/mention.concurrent-conversion` | [`mention.convert`](mention.zh-CN.md) |
| `identity/mention.convert` | [`mention.convert`](mention.zh-CN.md) |
| `identity/mention.delivery` | [`notify.mention-delivery`](notify.zh-CN.md) |
| `identity/mention.discussion` | [`comment.find`](comment.zh-CN.md) |
| `identity/mention.document-assignment` | [`task.note-assignment`](task.zh-CN.md) |
| `identity/mention.editor-chip` | [`mention.name-button`](mention.zh-CN.md) |
| `identity/mention.inline-assignment` | [`task.checkbox-signs`](task.zh-CN.md) |
| `identity/mention.link` | [`mention.convert`](mention.zh-CN.md) |
| `identity/mention.literal-text` | [`mention.names`](mention.zh-CN.md) |
| `identity/mention.live-fields` | [`mention.choose`](mention.zh-CN.md) |
| `identity/mention.pin` | [`mention.convert`](mention.zh-CN.md) |
| `identity/mention.reading-chip` | [`mention.name-button`](mention.zh-CN.md) |
| `identity/mention.reminder` | [`inbox.mentions-view`](inbox.zh-CN.md) |
| `identity/mention.repair-conversion` | [`transfer.keep-both-tasks`](transfer.zh-CN.md) |
| `identity/mention.request` | [`decision.request`](decision.zh-CN.md) |
| `identity/mention.resend` | [`mention.resend`](mention.zh-CN.md) |
| `identity/mention.resolve-name` | [`mention.names`](mention.zh-CN.md) |
| `identity/mention.rewritten` | [`mention.called`](mention.zh-CN.md) |
| `identity/mention.round` | [`mention.resend`](mention.zh-CN.md) |
| `identity/mention.solo-text` | [`mention.names`](mention.zh-CN.md) |
| `identity/mention.vote-line` | [`decision.voters`](decision.zh-CN.md) |
| `identity/message.address-record` | [`message.old-messages`](message.zh-CN.md) |
| `identity/message.agent-context` | [`message.with-context`](message.zh-CN.md) |
| `identity/message.agent-inbox` | [`message.agent-reads`](message.zh-CN.md) |
| `identity/message.agent-read` | [`message.archive`](message.zh-CN.md) |
| `identity/message.agent-send` | [`message.write`](message.zh-CN.md) |
| `identity/message.agent-withdraw` | [`message.withdraw`](message.zh-CN.md) |
| `identity/message.co-senders` | [`message.co-senders`](message.zh-CN.md) |
| `identity/message.recipient-picker` | [`message.recipients`](message.zh-CN.md) |
| `identity/notify.device-receipts` | [`notify.receipts`](notify.zh-CN.md) |
| `identity/ops.operator` | [`ops.operator-attribution`](ops.zh-CN.md) |
| `identity/ops.writer-history` | [`ops.audit-writes`](ops.zh-CN.md) |
| `identity/policy.admin-receipt` | [`ops.admin-receipt`](ops.zh-CN.md) |
| `identity/policy.agent-rights` | [`ops.check-access`](ops.zh-CN.md) |
| `identity/policy.edit-verdict` | [`ops.edit-verdict`](ops.zh-CN.md) |
| `identity/presence.editing-identity` | [`sync.presence-editing`](sync.zh-CN.md) |
| `identity/project.binding-role` | [`project.binding`](project.zh-CN.md) |
| `identity/property.change-authors` | [`property.change-authors`](property.zh-CN.md) |
| `identity/property.change-reviewers` | [`property.change-reviewers`](property.zh-CN.md) |
| `identity/property.net-author` | [`property.edit-credit`](property.zh-CN.md) |
| `identity/property.normalize-current` | [`property.normalize-note`](property.zh-CN.md) |
| `identity/property.normalize-many` | [`property.normalize-all`](property.zh-CN.md) |
| `identity/property.owner-transfer` | [`property.transfer-owner`](property.zh-CN.md) |
| `identity/property.people-circles` | [`property.people-fields`](property.zh-CN.md) |
| `identity/property.people-model` | [`property.model`](property.zh-CN.md) |
| `identity/property.solo-credits` | [`property.model`](property.zh-CN.md) |
| `identity/review.people` | [`review.flow`](review.zh-CN.md) |
| `identity/review.solo-verdict` | [`review.approve`](review.zh-CN.md) |
| `identity/runtime.projects-actor` | [`auth.wait-identity`](auth.zh-CN.md) |
| `identity/store.profile-state` | [`store.account-state`](store.zh-CN.md) |
| `identity/sync.account-tabs` | [`layout.account-tabs`](layout.zh-CN.md) |
| `identity/system.guide-identity` | [`system.getting-started-guide`](system.zh-CN.md) |
| `identity/task.pick-assignees` | [`task.people`](task.zh-CN.md) |
| `identity/task.writer-fields` | [`transfer.legacy-task-fields`](transfer.zh-CN.md) |
| `identity/transfer.device-build` | [`transfer.announce-build`](transfer.zh-CN.md) |
| `identity/transfer.device-readiness` | [`transfer.device-readiness`](transfer.zh-CN.md) |
| `identity/transfer.personal-device` | [`transfer.personal-device-id`](transfer.zh-CN.md) |
| `identity/ui.member-picker` | [`ui.member-picker`](ui.zh-CN.md) |
| `identity/ui.members-picker` | [`ui.members-picker`](ui.zh-CN.md) |
| `inventory/CORE-010` | [`ui.components`](ui.zh-CN.md) |
| `inventory/CORE-011` | [`ui.date-picker`](ui.zh-CN.md) |
| `inventory/CORE-012` | [`ui.field-pickers`](ui.zh-CN.md) |
| `inventory/CORE-019` | [`ui.chunked-lists`](ui.zh-CN.md) |
| `inventory/IDN-057` | 已停用 |
| `kernel/access.bridge-policy` | [`access.change-rule`](access.zh-CN.md) |
| `kernel/board.bridge-layout` | [`graph.positions`](graph.zh-CN.md) |
| `kernel/calendar.bridge-ack` | [`calendar.acknowledge`](calendar.zh-CN.md) |
| `kernel/calendar.bridge-reminders` | [`calendar.reminders`](calendar.zh-CN.md) |
| `kernel/card.bridge-control` | [`card.agent`](card.zh-CN.md) |
| `kernel/comment.bridge-attributed` | [`comment.agent-write`](comment.zh-CN.md) |
| `kernel/comment.bridge-reactions` | [`comment.react`](comment.zh-CN.md) |
| `kernel/comment.bridge-receipt` | [`comment.send-once`](comment.zh-CN.md) |
| `kernel/comment.bridge-threads` | [`comment.agent-read`](comment.zh-CN.md) |
| `kernel/comment.bridge-ui-contract` | [`comment.agent-read`](comment.zh-CN.md) |
| `kernel/config.safe-settings` | [`config.team-policy`](config.zh-CN.md) |
| `kernel/config.settings-recovery` | [`config.corrupt-guard`](config.zh-CN.md) |
| `kernel/decision.bridge-choices` | [`decision.edit`](decision.zh-CN.md) |
| `kernel/decision.bridge-draft` | [`decision.create`](decision.zh-CN.md) |
| `kernel/decision.bridge-inspect` | [`decision.query`](decision.zh-CN.md) |
| `kernel/decision.bridge-tiebreak` | [`decision.tie`](decision.zh-CN.md) |
| `kernel/decision.bridge-vote` | [`decision.start-end`](decision.zh-CN.md) |
| `kernel/detail.internal-navigation` | [`detail.item`](detail.zh-CN.md) |
| `kernel/document.bridge-edit` | [`document.agent-create-update`](document.zh-CN.md) |
| `kernel/document.bridge-people` | [`document.set-people`](document.zh-CN.md) |
| `kernel/events.changed-paths` | `events.changed-paths` |
| `kernel/events.frame-render` | `jobs.frame-batch` |
| `kernel/events.workspace-notices` | `events.workspace-stream` |
| `kernel/guard.install-team` | [`guard.install-team-vault`](guard.zh-CN.md) |
| `kernel/guard.personal-preflight` | [`guard.install-personal-preflight`](guard.zh-CN.md) |
| `kernel/host.agent-cli` | `host.cli-request` |
| `kernel/host.board-uri` | `host.uri-open` |
| `kernel/host.bridge-integrity` | `host.cli-request` |
| `kernel/host.bridge-vault` | `host.cli-request` |
| `kernel/host.card-fetch-policy` | `host.safe-fetch` |
| `kernel/host.personal-offline` | `host.offline-default` |
| `kernel/host.safe-files` | `host.atomic-write` |
| `kernel/host.unknown-outcome` | `host.unknown-outcome` |
| `kernel/identity.bridge-actor` | [`identity.me`](identity.zh-CN.md) |
| `kernel/identity.bridge-team` | [`decision.tie-breaker`](decision.zh-CN.md) |
| `kernel/inbox.bridge-archive` | [`inbox.todo-archive`](inbox.zh-CN.md) |
| `kernel/inbox.bridge-read` | [`inbox.agent-list`](inbox.zh-CN.md) |
| `kernel/jobs.frame-failure` | `jobs.contain-failures` |
| `kernel/jobs.startup-limits` | `jobs.git-budget` |
| `kernel/jobs.sync-hold` | [`sync.holds`](sync.zh-CN.md) |
| `kernel/jobs.visible-work` | `jobs.visible-work` |
| `kernel/layout.sidebar-seed` | [`layout.sidebar-defaults`](layout.zh-CN.md) |
| `kernel/lifecycle.bridge-aliases` | [`lifecycle.archive`](lifecycle.zh-CN.md) |
| `kernel/lifecycle.bridge-check` | [`lifecycle.attachments`](lifecycle.zh-CN.md) |
| `kernel/lifecycle.bridge-files` | [`lifecycle.archive`](lifecycle.zh-CN.md) |
| `kernel/lifecycle.bridge-preview` | [`lifecycle.preview-impact`](lifecycle.zh-CN.md) |
| `kernel/lifecycle.bridge-repair` | [`lifecycle.settle-and-retry`](lifecycle.zh-CN.md) |
| `kernel/message.bridge-board` | [`message.agent-reads`](message.zh-CN.md) |
| `kernel/message.bridge-notice` | [`message.write`](message.zh-CN.md) |
| `kernel/message.bridge-review` | [`message.report`](message.zh-CN.md) |
| `kernel/metrics.bridge-stats` | [`metrics.agent-read`](metrics.zh-CN.md) |
| `kernel/notify.bridge-resend` | [`mention.resend`](mention.zh-CN.md) |
| `kernel/ops.bridge-routing` | [`ops.dispatch`](ops.zh-CN.md) |
| `kernel/ops.identity-router` | [`ops.dispatch`](ops.zh-CN.md) |
| `kernel/ops.operator-attribution` | [`ops.operator-attribution`](ops.zh-CN.md) |
| `kernel/ops.parameter-contract` | [`ops.validate-parameters`](ops.zh-CN.md) |
| `kernel/ops.request-errors` | [`ops.request-errors`](ops.zh-CN.md) |
| `kernel/ops.write-audit` | [`ops.audit-writes`](ops.zh-CN.md) |
| `kernel/policy.agent-access` | [`ops.check-access`](ops.zh-CN.md) |
| `kernel/policy.kernel-admin-override` | [`ops.admin-receipt`](ops.zh-CN.md) |
| `kernel/project.bridge-bindings` | [`project.binding`](project.zh-CN.md) |
| `kernel/property.bridge-normalize` | [`property.normalize-note`](property.zh-CN.md) |
| `kernel/property.bridge-undo` | [`property.undo`](property.zh-CN.md) |
| `kernel/review.bridge-personal` | [`review.approve`](review.zh-CN.md) |
| `kernel/review.bridge-round` | [`review.request`](review.zh-CN.md) |
| `kernel/review.bridge-timeline` | [`review.trajectory`](review.zh-CN.md) |
| `kernel/runtime.actor-preview` | [`identity.me`](identity.zh-CN.md) |
| `kernel/runtime.identity-contract` | [`runtime.service-registry`](runtime.zh-CN.md) |
| `kernel/runtime.inbox-stability` | [`inbox.stability`](inbox.zh-CN.md) |
| `kernel/runtime.incremental-comments` | [`comment.marks`](comment.zh-CN.md) |
| `kernel/runtime.local-service` | [`runtime.local-readiness`](runtime.zh-CN.md) |
| `kernel/runtime.native-sync-start` | [`obsidian-sync.first-start-wait`](obsidian-sync.zh-CN.md) |
| `kernel/runtime.project-gate` | [`auth.wait-identity`](auth.zh-CN.md) |
| `kernel/runtime.provider-absence` | [`runtime.missing-provider`](runtime.zh-CN.md) |
| `kernel/runtime.provider-ownership` | [`runtime.provider-ownership`](runtime.zh-CN.md) |
| `kernel/runtime.quit-flush` | [`runtime.quit-flush`](runtime.zh-CN.md) |
| `kernel/runtime.shared-engines` | [`runtime.shared-engines`](runtime.zh-CN.md) |
| `kernel/runtime.shared-slots` | [`runtime.service-registry`](runtime.zh-CN.md) |
| `kernel/runtime.shared-source` | 已停用 |
| `kernel/runtime.solo-surface` | [`runtime.solo-workspace-mode`](runtime.zh-CN.md) |
| `kernel/runtime.stage-start` | [`runtime.staged-startup`](runtime.zh-CN.md) |
| `kernel/runtime.unreadable-row` | [`inbox.held-rows`](inbox.zh-CN.md) |
| `kernel/store.bridge-health` | [`store.held-records`](store.zh-CN.md) |
| `kernel/store.bridge-layout` | [`store.layout-status`](store.zh-CN.md) |
| `kernel/store.bridge-maintain` | [`store.event-packs`](store.zh-CN.md) |
| `kernel/sync.bootstrap-plugin` | 已停用 |
| `kernel/sync.bridge-control` | [`sync.control-commands`](sync.zh-CN.md) |
| `kernel/sync.bridge-holds` | [`guard.mass-deletion`](guard.zh-CN.md) |
| `kernel/sync.build-distribution` | [`system.verified-build-delivery`](system.zh-CN.md) |
| `kernel/sync.recover-external-git` | [`git.obsidian-git-handover`](git.zh-CN.md) |
| `kernel/sync.service-status` | [`sync.events-and-api`](sync.zh-CN.md) |
| `kernel/system.bridge-diagnostics` | [`system.diagnostics-query`](system.zh-CN.md) |
| `kernel/system.bridge-maintain` | [`system.clean-device-and-rebuild`](system.zh-CN.md) |
| `kernel/system.bridge-rebuild` | [`system.clean-device-and-rebuild`](system.zh-CN.md) |
| `kernel/system.bundle-js` | [`system.bundle-build`](system.zh-CN.md) |
| `kernel/system.bundle-proof` | [`system.bundle-build`](system.zh-CN.md) |
| `kernel/system.bundle-styles` | [`system.bundle-build`](system.zh-CN.md) |
| `kernel/system.card-errors` | [`system.card-diagnostics`](system.zh-CN.md) |
| `kernel/system.cleanup-shared` | [`system.clean-shared`](system.zh-CN.md) |
| `kernel/system.dev-install` | [`system.install-dev`](system.zh-CN.md) |
| `kernel/system.diagram-errors` | [`system.diagram-diagnostics`](system.zh-CN.md) |
| `kernel/system.guide-steps` | [`system.getting-started-guide`](system.zh-CN.md) |
| `kernel/system.guide-tour` | [`system.interface-tour`](system.zh-CN.md) |
| `kernel/system.health-indicator` | [`system.health-indicator`](system.zh-CN.md) |
| `kernel/system.install-downgrade` | [`system.install-downgrade`](system.zh-CN.md) |
| `kernel/system.install-dry-run` | [`system.install-dry-run`](system.zh-CN.md) |
| `kernel/system.install-edition` | [`system.install-mixed-guard`](system.zh-CN.md) |
| `kernel/system.install-integrity` | [`system.install-integrity`](system.zh-CN.md) |
| `kernel/system.install-launcher` | [`system.install-launcher`](system.zh-CN.md) |
| `kernel/system.install-offline` | [`system.install-offline`](system.zh-CN.md) |
| `kernel/system.install-recovery` | [`system.install-recovery`](system.zh-CN.md) |
| `kernel/system.install-version` | [`system.install-version`](system.zh-CN.md) |
| `kernel/system.isolated-host-test` | [`system.test-runners`](system.zh-CN.md) |
| `kernel/system.legacy-installer-hint` | [`system.install-legacy-single-archive`](system.zh-CN.md) |
| `kernel/system.log-sink` | [`system.diagnostics-log`](system.zh-CN.md) |
| `kernel/system.network-selection` | [`system.install-network-opt-in`](system.zh-CN.md) |
| `kernel/system.offline-runner` | [`system.test-runners`](system.zh-CN.md) |
| `kernel/system.personal-guide` | [`system.getting-started-guide`](system.zh-CN.md) |
| `kernel/system.personal-install` | [`system.install-network-opt-in`](system.zh-CN.md) |
| `kernel/system.personal-network-update` | [`system.install-network-opt-in`](system.zh-CN.md) |
| `kernel/system.personal-output` | [`system.bundle-build`](system.zh-CN.md) |
| `kernel/system.plugin-wrapper` | 已停用 |
| `kernel/system.project-errors` | [`system.project-diagnostics`](system.zh-CN.md) |
| `kernel/system.rebuild-local` | [`system.clean-device-and-rebuild`](system.zh-CN.md) |
| `kernel/system.recover-build` | [`system.build-rollback`](system.zh-CN.md) |
| `kernel/system.release-actions` | [`system.release-announcements`](system.zh-CN.md) |
| `kernel/system.release-assets` | [`system.release-packaging`](system.zh-CN.md) |
| `kernel/system.release-inbox` | [`system.release-announcements`](system.zh-CN.md) |
| `kernel/system.release-policy` | [`system.release-packaging`](system.zh-CN.md) |
| `kernel/system.release-trust` | [`system.release-announcements`](system.zh-CN.md) |
| `kernel/system.reload-retry` | [`system.deferred-reload`](system.zh-CN.md) |
| `kernel/system.reload-when-idle` | [`system.deferred-reload`](system.zh-CN.md) |
| `kernel/system.retired-snapshot` | 已停用 |
| `kernel/system.suite-versions` | [`system.bundle-build`](system.zh-CN.md) |
| `kernel/system.sync-clean` | [`system.clean-device-and-rebuild`](system.zh-CN.md) |
| `kernel/system.uninstall-retain` | [`system.uninstall-retain`](system.zh-CN.md) |
| `kernel/system.update-configuration` | [`config.team-policy`](config.zh-CN.md) |
| `kernel/system.verified-activation` | [`system.verified-build-delivery`](system.zh-CN.md) |
| `kernel/task.bridge-accept` | [`mention.convert`](mention.zh-CN.md) |
| `kernel/task.bridge-canvas` | [`graph.canvas-export`](graph.zh-CN.md) |
| `kernel/task.bridge-change` | [`task.edit`](task.zh-CN.md) |
| `kernel/task.bridge-history` | [`task.history`](task.zh-CN.md) |
| `kernel/task.bridge-links` | [`task.edit`](task.zh-CN.md) |
| `kernel/task.bridge-pack` | [`store.task-history-pack`](store.zh-CN.md) |
| `kernel/task.bridge-read` | [`task.query`](task.zh-CN.md) |
| `kernel/task.bridge-scope` | [`document.scan-scope`](document.zh-CN.md) |
| `kernel/transfer.announce-build` | [`transfer.announce-build`](transfer.zh-CN.md) |
| `kernel/transfer.decision-readiness` | [`transfer.decision-format-readiness`](transfer.zh-CN.md) |
| `kernel/transfer.layout-readiness` | [`transfer.device-readiness`](transfer.zh-CN.md) |
| `kernel/transfer.legacy-personal-stop` | [`transfer.legacy-personal-preflight`](transfer.zh-CN.md) |
| `kernel/transfer.personal-install-journal` | [`transfer.handoff-journal`](transfer.zh-CN.md) |
| `kernel/transfer.personal-task-upgrade` | [`transfer.import-task-list`](transfer.zh-CN.md) |
| `kernel/ui.initial-view` | [`ui.initial-view`](ui.zh-CN.md) |
| `kernel/ui.owner-overlays` | [`ui.owner-overlays`](ui.zh-CN.md) |
| `kernel/ui.window-styles` | [`ui.window-styles`](ui.zh-CN.md) |
| `settings/board.commands-and-menus` | [`board.open`](board.zh-CN.md) |
| `settings/card.commands-and-menus` | [`card.menu`](card.zh-CN.md) |
| `settings/comment.commands-hotkeys-menus` | [`comment.write`](comment.zh-CN.md) |
| `settings/config.appearance-keep` | [`config.own-appearance`](config.zh-CN.md) |
| `settings/config.board-project-root` | [`config.project-root`](config.zh-CN.md) |
| `settings/config.board-scan-scope` | [`document.scan-scope`](document.zh-CN.md) |
| `settings/config.board-team-defaults` | [`board.shared-views`](board.zh-CN.md) |
| `settings/config.cards-settings` | [`card.look`](card.zh-CN.md) |
| `settings/config.comments-settings` | [`comment.margin`](comment.zh-CN.md) |
| `settings/config.corrupt-settings-guard` | [`config.corrupt-guard`](config.zh-CN.md) |
| `settings/config.diagrams-settings` | [`diagram.settings`](diagram.zh-CN.md) |
| `settings/config.identity-access-enforce` | [`access.enforce`](access.zh-CN.md) |
| `settings/config.identity-member-folders` | [`config.member-folders`](config.zh-CN.md) |
| `settings/config.identity-new-note-settings` | [`document.auto-attribution`](document.zh-CN.md) |
| `settings/config.identity-settings-tab` | [`config.unified-settings`](config.zh-CN.md) |
| `settings/config.identity-team-decisions` | [`decision.tie-breaker`](decision.zh-CN.md) |
| `settings/config.notify-settings` | [`notify.kind-settings`](notify.zh-CN.md) |
| `settings/config.pdf-settings` | [`export.pdf-replace`](export.zh-CN.md) |
| `settings/config.personal-settings-tab` | [`config.unified-settings`](config.zh-CN.md) |
| `settings/config.projects-settings` | [`forge.settings`](forge.zh-CN.md) |
| `settings/config.setting-flip-guard` | [`config.loop-stop`](config.zh-CN.md) |
| `settings/config.split-view-settings` | [`config.unified-settings`](config.zh-CN.md) |
| `settings/config.sync-settings` | [`sync.method-choice`](sync.zh-CN.md) |
| `settings/config.team-plugin-sharing` | [`config.team-policy`](config.zh-CN.md) |
| `settings/decision.commands-and-menus` | [`decision.quick`](decision.zh-CN.md) |
| `settings/diagram.commands-and-menus` | [`diagram.buttons`](diagram.zh-CN.md) |
| `settings/export.pdf-commands-and-menus` | [`export.pdf-replace`](export.zh-CN.md) |
| `settings/forge.commands-and-menus` | [`forge.view`](forge.zh-CN.md) |
| `settings/history.personal-history-entry` | [`history.note-timeline`](history.zh-CN.md) |
| `settings/identity.commands-and-menus` | [`identity.overview`](identity.zh-CN.md) |
| `settings/layout.account-open-tabs` | [`layout.account-tabs`](layout.zh-CN.md) |
| `settings/layout.ribbon-entries` | [`layout.ribbon`](layout.zh-CN.md) |
| `settings/layout.right-sidebar-defaults` | [`layout.sidebar-defaults`](layout.zh-CN.md) |
| `settings/layout.status-bar-entries` | [`layout.status-bar`](layout.zh-CN.md) |
| `settings/layout.team-sidebar-layout` | [`layout.team-sidebars`](layout.zh-CN.md) |
| `settings/layout.team-startup-views` | [`layout.startup-views`](layout.zh-CN.md) |
| `settings/layout.text-width` | [`layout.text-width`](layout.zh-CN.md) |
| `settings/lifecycle.archive-restore-menus` | [`lifecycle.archive`](lifecycle.zh-CN.md) |
| `settings/notify.commands-and-menus` | [`notify.commands`](notify.zh-CN.md) |
| `settings/property.personal-normalize-commands` | [`property.normalize-all`](property.zh-CN.md) |
| `settings/split.commands-and-menus` | [`split.pane-options`](split.zh-CN.md) |
| `settings/sync.commands` | [`sync.control-commands`](sync.zh-CN.md) |
| `settings/system.getting-started-guide` | [`system.getting-started-guide`](system.zh-CN.md) |
| `settings/system.interface-tour` | [`system.interface-tour`](system.zh-CN.md) |
| `settings/system.maintenance-commands` | [`system.clean-device-and-rebuild`](system.zh-CN.md) |
| `settings/system.plugin-hot-reload-hints` | [`system.verified-build-delivery`](system.zh-CN.md) |
| `settings/system.release-update-hints` | [`system.release-announcements`](system.zh-CN.md) |
| `settings/ui.solo-copy-guard` | [`ui.solo-copy-guard`](ui.zh-CN.md) |
| `settings/ui.suite-language` | [`ui.language`](ui.zh-CN.md) |
| `split/access.split-folder-owners` | [`access.explorer-hints`](access.zh-CN.md) |
| `split/config.split-settings-tab` | [`config.unified-settings`](config.zh-CN.md) |
| `split/config.split-team-sync` | [`config.team-policy`](config.zh-CN.md) |
| `split/document.split-pulled-renames` | [`document.pulled-renames`](document.zh-CN.md) |
| `split/guard.split-top-folders` | [`guard.top-level-folders`](guard.zh-CN.md) |
| `split/lifecycle.split-archive-safely` | [`lifecycle.archive`](lifecycle.zh-CN.md) |
| `split/lifecycle.split-archive-tree` | [`lifecycle.archive`](lifecycle.zh-CN.md) |
| `split/project.split-folder-menus` | [`project.open-from-folder`](project.zh-CN.md) |
| `split/review.split-pane-list` | [`review.explorer-list`](review.zh-CN.md) |
| `split/split.atomic-rule-writes` | [`split.section-rules`](split.zh-CN.md) |
| `split/split.batch-actions` | [`split.batch-actions`](split.zh-CN.md) |
| `split/split.change-history-undo` | [`split.section-history`](split.zh-CN.md) |
| `split/split.drag-drop-relink` | [`split.drag-drop`](split.zh-CN.md) |
| `split/split.drop-crash-recovery` | [`split.drag-drop`](split.zh-CN.md) |
| `split/split.fold-and-heights` | [`split.collapse-panes`](split.zh-CN.md) |
| `split/split.folder-switcher` | [`split.folder-switcher`](split.zh-CN.md) |
| `split/split.hidden-items` | [`split.hidden-items`](split.zh-CN.md) |
| `split/split.hidden-types-newest-first` | [`split.hidden-extensions-and-sort`](split.zh-CN.md) |
| `split/split.human-agent-sections` | [`split.sections`](split.zh-CN.md) |
| `split/split.iconic-compat` | [`split.iconic-icons`](split.zh-CN.md) |
| `split/split.incremental-refresh` | [`split.incremental-refresh`](split.zh-CN.md) |
| `split/split.inspect-item` | [`split.inspect-path`](split.zh-CN.md) |
| `split/split.keyboard-resize-a11y` | [`split.keyboard-resize`](split.zh-CN.md) |
| `split/split.legacy-header-controls` | 已停用 |
| `split/split.logs-and-agent-notes-view` | [`split.logs-and-agent-notes`](split.zh-CN.md) |
| `split/split.mark-logs-and-agent-notes` | [`split.mark-logs-and-agent-notes`](split.zh-CN.md) |
| `split/split.member-folders` | [`split.member-folders`](split.zh-CN.md) |
| `split/split.move-section` | [`split.move-section`](split.zh-CN.md) |
| `split/split.move-to-picker` | [`split.move-to-folder`](split.zh-CN.md) |
| `split/split.new-item-routing` | [`split.new-item-routing`](split.zh-CN.md) |
| `split/split.pane-options-menu` | [`split.pane-options`](split.zh-CN.md) |
| `split/split.paste-and-import` | [`split.paste-and-import`](split.zh-CN.md) |
| `split/split.private-history-redaction` | [`split.section-history`](split.zh-CN.md) |
| `split/split.public-api-events` | [`split.api`](split.zh-CN.md) |
| `split/split.reveal-in-pane` | [`split.reveal-in-pane`](split.zh-CN.md) |
| `split/split.rules-git-collab` | 已停用 |
| `split/split.section-rules` | [`split.section-rules`](split.zh-CN.md) |
| `split/split.three-pane-layout` | [`split.three-panes`](split.zh-CN.md) |
| `split/split.unified-view` | [`split.unified-view`](split.zh-CN.md) |
| `store/auth.token-store` | [`auth.github-secret`](auth.zh-CN.md) |
| `store/config.device-sync-choice` | [`config.device-sync-choice`](config.zh-CN.md) |
| `store/config.per-member` | [`config.per-person-device`](config.zh-CN.md) |
| `store/config.settings-file` | [`config.corrupt-guard`](config.zh-CN.md) |
| `store/config.team-values` | [`config.team-policy`](config.zh-CN.md) |
| `store/conflict.records` | [`sync.conflict-records`](sync.zh-CN.md) |
| `store/document.moves` | [`document.move-tracking`](document.zh-CN.md) |
| `store/document.state` | [`document.lifecycle-status`](document.zh-CN.md) |
| `store/history.comment-versions` | [`history.comment-versions`](history.zh-CN.md) |
| `store/history.git` | [`history.git-source`](history.zh-CN.md) |
| `store/history.pack` | [`store.task-history-pack`](store.zh-CN.md) |
| `store/history.page` | [`history.note-timeline`](history.zh-CN.md) |
| `store/history.sync-and-recovery` | [`history.sync-and-recovery-source`](history.zh-CN.md) |
| `store/history.task-changes` | [`history.task-changes`](history.zh-CN.md) |
| `store/host.safe-path` | `host.safe-path` |
| `store/host.whole-file` | `host.atomic-write` |
| `store/lifecycle.archive` | [`lifecycle.archive`](lifecycle.zh-CN.md) |
| `store/lifecycle.attachments` | [`lifecycle.attachments`](lifecycle.zh-CN.md) |
| `store/lifecycle.delete` | [`lifecycle.delete`](lifecycle.zh-CN.md) |
| `store/lifecycle.health` | [`lifecycle.health-check`](lifecycle.zh-CN.md) |
| `store/lifecycle.keep-folders` | [`lifecycle.archive`](lifecycle.zh-CN.md) |
| `store/lifecycle.link-marks` | [`lifecycle.link-marks`](lifecycle.zh-CN.md) |
| `store/lifecycle.recorded-first` | [`lifecycle.crash-safe`](lifecycle.zh-CN.md) |
| `store/lifecycle.references` | [`lifecycle.reference-registry`](lifecycle.zh-CN.md) |
| `store/lifecycle.restore` | [`lifecycle.restore`](lifecycle.zh-CN.md) |
| `store/lifecycle.settle` | [`lifecycle.settle-and-retry`](lifecycle.zh-CN.md) |
| `store/store.admin-receipts` | [`ops.admin-receipt`](ops.zh-CN.md) |
| `store/store.catalog` | [`store.catalog`](store.zh-CN.md) |
| `store/store.choice-files` | [`store.choice-records`](store.zh-CN.md) |
| `store/store.conflicts-by-field` | [`store.field-merge`](store.zh-CN.md) |
| `store/store.deletion-receipts` | [`store.deletion-receipts`](store.zh-CN.md) |
| `store/store.delivery` | [`store.delivery-receipts`](store.zh-CN.md) |
| `store/store.device-caches` | [`store.device-caches`](store.zh-CN.md) |
| `store/store.device-id` | [`store.device-id`](store.zh-CN.md) |
| `store/store.drafts` | [`store.drafts`](store.zh-CN.md) |
| `store/store.events` | [`store.event-log`](store.zh-CN.md) |
| `store/store.explorer-log` | [`split.section-history`](split.zh-CN.md) |
| `store/store.file-per-device` | [`store.file-per-device`](store.zh-CN.md) |
| `store/store.find` | [`store.locate-folder`](store.zh-CN.md) |
| `store/store.flags` | [`store.record-flags`](store.zh-CN.md) |
| `store/store.folder` | [`store.locate-folder`](store.zh-CN.md) |
| `store/store.held` | [`store.held-records`](store.zh-CN.md) |
| `store/store.last-view` | [`store.view-snapshots`](store.zh-CN.md) |
| `store/store.late-files` | [`store.late-files`](store.zh-CN.md) |
| `store/store.limits` | [`store.capacity-limits`](store.zh-CN.md) |
| `store/store.log-cache` | [`store.parsed-index`](store.zh-CN.md) |
| `store/store.move` | [`transfer.import-records`](transfer.zh-CN.md) |
| `store/store.notes-cache` | [`store.parsed-index`](store.zh-CN.md) |
| `store/store.packs` | [`store.event-packs`](store.zh-CN.md) |
| `store/store.page-settings` | [`store.note-metadata-log`](store.zh-CN.md) |
| `store/store.quit` | [`runtime.quit-flush`](runtime.zh-CN.md) |
| `store/store.read-again` | [`store.busy-retry`](store.zh-CN.md) |
| `store/store.readme` | [`store.readme`](store.zh-CN.md) |
| `store/store.record-service` | [`store.collection-readiness`](store.zh-CN.md) |
| `store/store.removals` | [`store.intentional-removals`](store.zh-CN.md) |
| `store/store.solo-comments` | [`store.event-log`](store.zh-CN.md) |
| `store/store.solo-tasks` | [`store.task-event-log`](store.zh-CN.md) |
| `store/store.state-of-a-person` | [`store.account-state`](store.zh-CN.md) |
| `store/store.wait-for-sync` | [`obsidian-sync.first-start-wait`](obsidian-sync.zh-CN.md) |
| `store/store.whiteboard-places` | [`graph.positions`](graph.zh-CN.md) |
| `store/store.whole-writes` | [`store.atomic-staging`](store.zh-CN.md) |
| `store/system.clean-device` | [`system.clean-device-and-rebuild`](system.zh-CN.md) |
| `store/system.clean-shared` | [`system.clean-shared`](system.zh-CN.md) |
| `store/system.clean-sync-files` | [`system.clean-device-and-rebuild`](system.zh-CN.md) |
| `store/system.clear-github-cache` | [`system.clean-device-and-rebuild`](system.zh-CN.md) |
| `store/system.log` | [`system.diagnostics-log`](system.zh-CN.md) |
| `store/system.problems` | [`system.health-indicator`](system.zh-CN.md) |
| `store/system.read-log` | [`system.diagnostics-query`](system.zh-CN.md) |
| `store/system.rebuild` | [`system.clean-device-and-rebuild`](system.zh-CN.md) |
| `store/transfer.first-personal-store` | 已停用 |
| `store/transfer.first-team-events` | 已停用 |
| `store/transfer.import-task-list` | [`transfer.import-task-list`](transfer.zh-CN.md) |
| `store/transfer.old-service-id` | 已停用 |
| `store/transfer.readiness` | [`transfer.device-readiness`](transfer.zh-CN.md) |
| `store/transfer.upgrade-steps` | [`transfer.plugin-takeover`](transfer.zh-CN.md) |
| `sync/access.ask-to-edit` | [`access.ask`](access.zh-CN.md) |
| `sync/access.audit` | [`access.crossings`](access.zh-CN.md) |
| `sync/access.commit-rules` | [`access.commit-hold`](access.zh-CN.md) |
| `sync/access.discard-held` | [`access.held-actions`](access.zh-CN.md) |
| `sync/access.wait-together` | [`access.wait-together`](access.zh-CN.md) |
| `sync/config.apply-now` | [`config.team-policy`](config.zh-CN.md) |
| `sync/config.loop-stop` | [`config.loop-stop`](config.zh-CN.md) |
| `sync/config.maintainers-join` | [`config.maintainers-join`](config.zh-CN.md) |
| `sync/config.no-secrets` | [`config.no-secrets`](config.zh-CN.md) |
| `sync/config.own-appearance` | [`config.own-appearance`](config.zh-CN.md) |
| `sync/config.share-now` | [`config.team-policy`](config.zh-CN.md) |
| `sync/config.team-plugin-settings` | [`config.team-policy`](config.zh-CN.md) |
| `sync/conflict.card` | [`sync.conflict-card`](sync.zh-CN.md) |
| `sync/conflict.copies` | [`sync.conflict-copies`](sync.zh-CN.md) |
| `sync/conflict.follows-page` | [`sync.conflict-follows-note`](sync.zh-CN.md) |
| `sync/conflict.record` | [`sync.conflict-records`](sync.zh-CN.md) |
| `sync/conflict.rights` | [`access.conflict-right`](access.zh-CN.md) |
| `sync/conflict.safe-choice` | [`sync.conflict-safe-choice`](sync.zh-CN.md) |
| `sync/conflict.todo` | [`sync.conflict-todo`](sync.zh-CN.md) |
| `sync/guard.excluded-folders` | [`guard.excluded-folders`](guard.zh-CN.md) |
| `sync/guard.git-attributes` | [`guard.git-attributes`](guard.zh-CN.md) |
| `sync/guard.git-hook` | [`guard.git-hook`](guard.zh-CN.md) |
| `sync/guard.hand-over` | [`guard.hand-over-maintainers`](guard.zh-CN.md) |
| `sync/guard.installer` | [`guard.install-team-vault`](guard.zh-CN.md) |
| `sync/guard.kept-back` | [`guard.hold-unverified-config`](guard.zh-CN.md) |
| `sync/guard.kept-versions` | [`guard.kept-versions`](guard.zh-CN.md) |
| `sync/guard.maintainer-chain` | [`guard.maintainer-chain`](guard.zh-CN.md) |
| `sync/guard.private-folder` | [`guard.private-folder`](guard.zh-CN.md) |
| `sync/guard.private-sort` | [`guard.private-sort`](guard.zh-CN.md) |
| `sync/guard.protected-paths` | [`guard.protected-paths`](guard.zh-CN.md) |
| `sync/guard.signatures` | [`guard.maintainer-signatures`](guard.zh-CN.md) |
| `sync/guard.top-level` | [`guard.top-level-folders`](guard.zh-CN.md) |
| `sync/guard.unapproved-plugins` | [`guard.unapproved-plugins`](guard.zh-CN.md) |
| `sync/guard.unverified-device` | [`guard.unverified-device`](guard.zh-CN.md) |
| `sync/history.sync-versions` | [`history.sync-and-recovery-source`](history.zh-CN.md) |
| `sync/layout.account-tabs` | [`layout.account-tabs`](layout.zh-CN.md) |
| `sync/layout.startup-views` | [`layout.startup-views`](layout.zh-CN.md) |
| `sync/layout.team-sidebars` | [`layout.team-sidebars`](layout.zh-CN.md) |
| `sync/presence.editing` | [`sync.presence-editing`](sync.zh-CN.md) |
| `sync/store.device-files` | [`store.file-per-device`](store.zh-CN.md) |
| `sync/sync.api` | [`sync.events-and-api`](sync.zh-CN.md) |
| `sync/sync.ask-github` | [`git.ask-github`](git.zh-CN.md) |
| `sync/sync.auto-cycle` | [`git.auto-cycle`](git.zh-CN.md) |
| `sync/sync.auto-enable` | 已停用 |
| `sync/sync.build-rollback` | [`system.build-rollback`](system.zh-CN.md) |
| `sync/sync.busy-files` | [`git.busy-files`](git.zh-CN.md) |
| `sync/sync.check-interval` | [`git.check-interval`](git.zh-CN.md) |
| `sync/sync.check-rhythm` | [`git.check-interval`](git.zh-CN.md) |
| `sync/sync.commit-message` | [`git.commit-message`](git.zh-CN.md) |
| `sync/sync.cut-pull` | [`git.interrupted-pull`](git.zh-CN.md) |
| `sync/sync.damaged-device-choice` | [`sync.damaged-device-choice`](sync.zh-CN.md) |
| `sync/sync.delivery` | [`sync.delivery-status`](sync.zh-CN.md) |
| `sync/sync.device-switch` | [`sync.method-choice`](sync.zh-CN.md) |
| `sync/sync.emptied-files` | [`sync.emptied-files`](sync.zh-CN.md) |
| `sync/sync.events` | [`sync.events-and-api`](sync.zh-CN.md) |
| `sync/sync.exact-commit` | [`sync.exact-commit`](sync.zh-CN.md) |
| `sync/sync.fast-records` | [`git.fast-records`](git.zh-CN.md) |
| `sync/sync.first-download` | [`obsidian-sync.first-start-wait`](obsidian-sync.zh-CN.md) |
| `sync/sync.first-push` | [`git.first-push`](git.zh-CN.md) |
| `sync/sync.fixed-branch` | [`git.fixed-branch`](git.zh-CN.md) |
| `sync/sync.git-program` | [`git.program`](git.zh-CN.md) |
| `sync/sync.gitignore-block` | [`git.gitignore-block`](git.zh-CN.md) |
| `sync/sync.half-moves` | [`git.half-moves`](git.zh-CN.md) |
| `sync/sync.holds` | [`sync.holds`](sync.zh-CN.md) |
| `sync/sync.idle-cost` | [`git.idle-cost`](git.zh-CN.md) |
| `sync/sync.letter-case` | [`git.letter-case-rename`](git.zh-CN.md) |
| `sync/sync.linked-folder` | [`git.linked-folder`](git.zh-CN.md) |
| `sync/sync.long-pause-reminder` | [`sync.long-pause-reminder`](sync.zh-CN.md) |
| `sync/sync.mass-deletion` | [`guard.mass-deletion`](guard.zh-CN.md) |
| `sync/sync.merge-json` | [`sync.merge-json`](sync.zh-CN.md) |
| `sync/sync.merge-lists` | [`sync.merge-lists`](sync.zh-CN.md) |
| `sync/sync.merge-properties` | [`sync.merge-properties`](sync.zh-CN.md) |
| `sync/sync.merge-reviews` | [`sync.merge-reviews`](sync.zh-CN.md) |
| `sync/sync.merge-store` | [`sync.merge-store`](sync.zh-CN.md) |
| `sync/sync.merge-tasks` | [`sync.merge-tasks`](sync.zh-CN.md) |
| `sync/sync.merge-text` | [`sync.merge-text`](sync.zh-CN.md) |
| `sync/sync.name-clash` | [`git.name-clash`](git.zh-CN.md) |
| `sync/sync.now` | [`sync.control-commands`](sync.zh-CN.md) |
| `sync/sync.obsidian-git` | [`git.obsidian-git-handover`](git.zh-CN.md) |
| `sync/sync.obsidian-settings` | [`config.obsidian-shared`](config.zh-CN.md) |
| `sync/sync.offline-retry` | [`sync.offline-retry`](sync.zh-CN.md) |
| `sync/sync.open-canvas` | [`sync.open-canvas-merge`](sync.zh-CN.md) |
| `sync/sync.open-note` | [`editor.join-changes`](editor.zh-CN.md) |
| `sync/sync.own-repository` | [`git.own-repository`](git.zh-CN.md) |
| `sync/sync.panel` | [`sync.panel`](sync.zh-CN.md) |
| `sync/sync.pause` | [`sync.control-commands`](sync.zh-CN.md) |
| `sync/sync.plugin-builds` | [`system.verified-build-delivery`](system.zh-CN.md) |
| `sync/sync.quiet-state` | [`git.quiet-state`](git.zh-CN.md) |
| `sync/sync.renames-known` | [`git.renames-known`](git.zh-CN.md) |
| `sync/sync.repository-forms` | [`git.repository-forms`](git.zh-CN.md) |
| `sync/sync.resume` | [`sync.control-commands`](sync.zh-CN.md) |
| `sync/sync.safe-stops` | [`git.safe-stops`](git.zh-CN.md) |
| `sync/sync.second-window` | [`sync.second-window-lock`](sync.zh-CN.md) |
| `sync/sync.set-aside-copies` | [`git.set-aside-copies`](git.zh-CN.md) |
| `sync/sync.settled-check` | [`sync.settled-check`](sync.zh-CN.md) |
| `sync/sync.skipped-files` | [`sync.skipped-files`](sync.zh-CN.md) |
| `sync/sync.stale-lock` | [`git.stale-lock`](git.zh-CN.md) |
| `sync/sync.status-bar` | [`sync.status-bar`](sync.zh-CN.md) |
| `sync/sync.status-op` | [`sync.status-op`](sync.zh-CN.md) |
| `sync/sync.tabs-follow` | [`document.tabs-follow`](document.zh-CN.md) |
| `sync/sync.wake` | [`sync.wake`](sync.zh-CN.md) |
| `sync/system.sync-cleanup` | [`system.clean-device-and-rebuild`](system.zh-CN.md) |
| `sync/system.sync-diagnostics` | [`system.diagnostics-log`](system.zh-CN.md) |
| `work/access.admin-items` | [`access.admin-work`](access.zh-CN.md) |
| `work/access.folder-rules` | [`access.task-guards`](access.zh-CN.md) |
| `work/access.page-properties` | [`access.note-policy`](access.zh-CN.md) |
| `work/auth.auto` | [`auth.github-auto`](auth.zh-CN.md) |
| `work/auth.connect` | [`auth.github-connect`](auth.zh-CN.md) |
| `work/auth.disconnect` | [`auth.github-disconnect`](auth.zh-CN.md) |
| `work/auth.other-account` | [`auth.github-match`](auth.zh-CN.md) |
| `work/auth.per-member` | [`auth.per-member`](auth.zh-CN.md) |
| `work/auth.retry` | [`auth.github-retry`](auth.zh-CN.md) |
| `work/auth.secret` | [`auth.github-secret`](auth.zh-CN.md) |
| `work/auth.wait-identity` | [`auth.wait-identity`](auth.zh-CN.md) |
| `work/board.api` | [`board.list`](board.zh-CN.md) |
| `work/board.bases-view` | 已停用 |
| `work/board.choices-tab` | [`board.kinds`](board.zh-CN.md) |
| `work/board.day-change` | [`board.day-change`](board.zh-CN.md) |
| `work/board.decisions-tab` | [`board.kinds`](board.zh-CN.md) |
| `work/board.density` | [`board.density`](board.zh-CN.md) |
| `work/board.device-view` | [`board.device-view`](board.zh-CN.md) |
| `work/board.diagnostics` | [`system.health-indicator`](system.zh-CN.md) |
| `work/board.discussions-tab` | [`comment.all-threads`](comment.zh-CN.md) |
| `work/board.drag-groups` | [`board.drag-groups`](board.zh-CN.md) |
| `work/board.fast-start` | [`board.fast-start`](board.zh-CN.md) |
| `work/board.fields` | [`board.fields`](board.zh-CN.md) |
| `work/board.filter` | [`board.filter`](board.zh-CN.md) |
| `work/board.filter-chips` | [`board.filter`](board.zh-CN.md) |
| `work/board.fold-groups` | [`board.fold-groups`](board.zh-CN.md) |
| `work/board.group-by` | [`board.group-by`](board.zh-CN.md) |
| `work/board.here-filter` | [`comment.find`](comment.zh-CN.md) |
| `work/board.in-place` | [`board.in-place`](board.zh-CN.md) |
| `work/board.include-all` | [`inbox.include-all`](inbox.zh-CN.md) |
| `work/board.keyboard` | [`board.keyboard`](board.zh-CN.md) |
| `work/board.late-refusal` | [`ui.late-refusal`](ui.zh-CN.md) |
| `work/board.layout-lanes` | [`board.layout-lanes`](board.zh-CN.md) |
| `work/board.layout-list` | [`board.layout-list`](board.zh-CN.md) |
| `work/board.layout-table` | [`board.layout-table`](board.zh-CN.md) |
| `work/board.member-link` | [`board.visit-view`](board.zh-CN.md) |
| `work/board.members` | [`board.filter`](board.zh-CN.md) |
| `work/board.menu` | [`board.menu`](board.zh-CN.md) |
| `work/board.move-window` | [`ui.move-window`](ui.zh-CN.md) |
| `work/board.narrow` | [`board.narrow`](board.zh-CN.md) |
| `work/board.notice-actions` | [`message.archive`](message.zh-CN.md) |
| `work/board.notices-tab` | [`message.board`](message.zh-CN.md) |
| `work/board.old-display` | 已停用 |
| `work/board.older` | [`board.show-closed`](board.zh-CN.md) |
| `work/board.open` | [`board.open`](board.zh-CN.md) |
| `work/board.progress` | [`board.progress`](board.zh-CN.md) |
| `work/board.projection-warning` | [`store.projection-warning`](store.zh-CN.md) |
| `work/board.refresh` | [`board.refresh`](board.zh-CN.md) |
| `work/board.related` | [`board.today`](board.zh-CN.md) |
| `work/board.render-guard` | [`ui.render-guard`](ui.zh-CN.md) |
| `work/board.reviews-tab` | [`board.kinds`](board.zh-CN.md) |
| `work/board.search` | [`board.search`](board.zh-CN.md) |
| `work/board.shared-tab` | [`ui.places`](ui.zh-CN.md) |
| `work/board.shared-views` | [`board.shared-views`](board.zh-CN.md) |
| `work/board.show-closed` | [`board.show-closed`](board.zh-CN.md) |
| `work/board.sort` | [`board.sort`](board.zh-CN.md) |
| `work/board.status-line` | [`board.faults`](board.zh-CN.md) |
| `work/board.tabs` | [`board.kinds`](board.zh-CN.md) |
| `work/board.unsaved-guard` | [`board.unsaved-guard`](board.zh-CN.md) |
| `work/board.visit-view` | [`board.visit-view`](board.zh-CN.md) |
| `work/board.waiting` | [`board.waiting`](board.zh-CN.md) |
| `work/board.waiting-marks` | [`board.waiting`](board.zh-CN.md) |
| `work/calendar.acknowledge` | [`calendar.acknowledge`](calendar.zh-CN.md) |
| `work/calendar.dialog` | [`calendar.dialog`](calendar.zh-CN.md) |
| `work/calendar.due` | [`calendar.due`](calendar.zh-CN.md) |
| `work/calendar.exact-moment` | [`calendar.exact-moment`](calendar.zh-CN.md) |
| `work/calendar.open` | [`calendar.open`](calendar.zh-CN.md) |
| `work/calendar.reminders` | [`calendar.reminders`](calendar.zh-CN.md) |
| `work/calendar.returns` | [`calendar.returns`](calendar.zh-CN.md) |
| `work/comment.resolve-all` | [`comment.resolve`](comment.zh-CN.md) |
| `work/config.project-root` | [`config.project-root`](config.zh-CN.md) |
| `work/config.scan-scope` | [`document.scan-scope`](document.zh-CN.md) |
| `work/config.team-default-view` | [`board.shared-views`](board.zh-CN.md) |
| `work/decision.admin` | [`decision.rights`](decision.zh-CN.md) |
| `work/decision.agent-conclude` | [`decision.start-end`](decision.zh-CN.md) |
| `work/decision.agent-write` | [`decision.create`](decision.zh-CN.md) |
| `work/decision.api` | [`decision.create`](decision.zh-CN.md) |
| `work/decision.apply` | [`decision.apply`](decision.zh-CN.md) |
| `work/decision.archive` | [`decision.archive`](decision.zh-CN.md) |
| `work/decision.archived-card` | [`decision.card`](decision.zh-CN.md) |
| `work/decision.ballot-safety` | [`decision.vote`](decision.zh-CN.md) |
| `work/decision.board-summary` | [`decision.browse`](decision.zh-CN.md) |
| `work/decision.browse` | [`decision.browse`](decision.zh-CN.md) |
| `work/decision.choice-block` | [`decision.card`](decision.zh-CN.md) |
| `work/decision.choice-ops` | [`decision.edit`](decision.zh-CN.md) |
| `work/decision.choice-record` | [`decision.record`](decision.zh-CN.md) |
| `work/decision.choice-restore` | [`decision.delete`](decision.zh-CN.md) |
| `work/decision.choice-revisit` | [`decision.again`](decision.zh-CN.md) |
| `work/decision.choice-safe` | [`decision.conflict`](decision.zh-CN.md) |
| `work/decision.conflict` | [`decision.conflict`](decision.zh-CN.md) |
| `work/decision.context` | [`decision.background`](decision.zh-CN.md) |
| `work/decision.counted-ballots` | [`decision.counted`](decision.zh-CN.md) |
| `work/decision.create` | [`decision.voters`](decision.zh-CN.md) |
| `work/decision.delete` | [`decision.delete`](decision.zh-CN.md) |
| `work/decision.details` | [`decision.details`](decision.zh-CN.md) |
| `work/decision.discussion` | [`decision.discussion`](decision.zh-CN.md) |
| `work/decision.draft` | [`decision.start-end`](decision.zh-CN.md) |
| `work/decision.edit` | [`decision.wording`](decision.zh-CN.md) |
| `work/decision.extension` | [`decision.more-time`](decision.zh-CN.md) |
| `work/decision.format` | [`decision.tie-breaker`](decision.zh-CN.md) |
| `work/decision.from-list` | [`decision.quick`](decision.zh-CN.md) |
| `work/decision.from-task` | [`decision.request`](decision.zh-CN.md) |
| `work/decision.grace` | [`decision.counted`](decision.zh-CN.md) |
| `work/decision.history` | [`decision.history`](decision.zh-CN.md) |
| `work/decision.link-from-task` | [`decision.relations`](decision.zh-CN.md) |
| `work/decision.links` | [`decision.relations`](decision.zh-CN.md) |
| `work/decision.manual-result` | 已停用 |
| `work/decision.older` | [`store.event-packs`](store.zh-CN.md) |
| `work/decision.open-source` | [`decision.places`](decision.zh-CN.md) |
| `work/decision.other` | [`decision.own-answer`](decision.zh-CN.md) |
| `work/decision.other-result` | [`decision.tie`](decision.zh-CN.md) |
| `work/decision.page-card` | [`decision.card`](decision.zh-CN.md) |
| `work/decision.page-deleted` | [`decision.places`](decision.zh-CN.md) |
| `work/decision.page-rights` | [`decision.place`](decision.zh-CN.md) |
| `work/decision.permission` | [`decision.discussion`](decision.zh-CN.md) |
| `work/decision.placement` | [`decision.place`](decision.zh-CN.md) |
| `work/decision.places` | [`decision.places`](decision.zh-CN.md) |
| `work/decision.priority` | [`decision.priority`](decision.zh-CN.md) |
| `work/decision.public-ballots` | [`decision.vote`](decision.zh-CN.md) |
| `work/decision.query` | [`decision.query`](decision.zh-CN.md) |
| `work/decision.quick-vote` | [`decision.quick`](decision.zh-CN.md) |
| `work/decision.read-only` | [`decision.rights`](decision.zh-CN.md) |
| `work/decision.real-dates` | [`decision.create`](decision.zh-CN.md) |
| `work/decision.recheck` | [`decision.wording`](decision.zh-CN.md) |
| `work/decision.redraw` | [`decision.card`](decision.zh-CN.md) |
| `work/decision.reference` | [`decision.place`](decision.zh-CN.md) |
| `work/decision.reference-note` | [`decision.places`](decision.zh-CN.md) |
| `work/decision.reminders` | [`decision.reminders`](decision.zh-CN.md) |
| `work/decision.seen-wording` | [`decision.wording`](decision.zh-CN.md) |
| `work/decision.slash` | [`decision.quick`](decision.zh-CN.md) |
| `work/decision.start-end` | [`decision.start-end`](decision.zh-CN.md) |
| `work/decision.state` | [`decision.state`](decision.zh-CN.md) |
| `work/decision.tie` | [`decision.tie`](decision.zh-CN.md) |
| `work/decision.undo-start` | [`decision.quick`](decision.zh-CN.md) |
| `work/decision.unread-vote` | [`decision.counted`](decision.zh-CN.md) |
| `work/decision.unsaved-words` | [`decision.unsaved`](decision.zh-CN.md) |
| `work/decision.vote` | [`decision.vote`](decision.zh-CN.md) |
| `work/decision.vote-in-inbox` | [`decision.reminders`](decision.zh-CN.md) |
| `work/decision.voters-quorum` | [`decision.voters`](decision.zh-CN.md) |
| `work/decision.withdraw` | [`decision.withdraw`](decision.zh-CN.md) |
| `work/detail.dialog` | [`detail.item`](detail.zh-CN.md) |
| `work/detail.discussion` | [`comment.in-item`](comment.zh-CN.md) |
| `work/detail.focus-comment` | [`detail.place`](detail.zh-CN.md) |
| `work/detail.from-notice` | [`detail.item`](detail.zh-CN.md) |
| `work/detail.old-dialog` | 已停用 |
| `work/detail.open-mode` | [`detail.open-mode`](detail.zh-CN.md) |
| `work/detail.pane` | [`detail.side`](detail.zh-CN.md) |
| `work/detail.router` | [`detail.item`](detail.zh-CN.md) |
| `work/detail.show-place` | [`detail.place`](detail.zh-CN.md) |
| `work/detail.task` | [`detail.item`](detail.zh-CN.md) |
| `work/export.guard` | [`forge.publish-guard`](forge.zh-CN.md) |
| `work/export.publish` | [`forge.publish-pr`](forge.zh-CN.md) |
| `work/export.publish-issue` | [`forge.publish-issue`](forge.zh-CN.md) |
| `work/export.published-list` | [`forge.published-list`](forge.zh-CN.md) |
| `work/export.record-follows` | [`forge.publish-record`](forge.zh-CN.md) |
| `work/export.redact` | [`export.redact`](export.zh-CN.md) |
| `work/export.resume` | [`forge.publish-resume`](forge.zh-CN.md) |
| `work/forge.account-pinned` | [`forge.account-pinned`](forge.zh-CN.md) |
| `work/forge.actions` | [`forge.actions`](forge.zh-CN.md) |
| `work/forge.api` | [`forge.api`](forge.zh-CN.md) |
| `work/forge.back-links` | [`forge.back-links`](forge.zh-CN.md) |
| `work/forge.cards` | [`forge.cards`](forge.zh-CN.md) |
| `work/forge.clear-cache` | [`forge.clear-cache`](forge.zh-CN.md) |
| `work/forge.comment` | [`forge.comment`](forge.zh-CN.md) |
| `work/forge.commit-pinned` | [`forge.commit-pinned`](forge.zh-CN.md) |
| `work/forge.copy-open` | [`forge.copy-open`](forge.zh-CN.md) |
| `work/forge.create-task` | [`forge.create-task`](forge.zh-CN.md) |
| `work/forge.enterprise` | [`forge.settings`](forge.zh-CN.md) |
| `work/forge.health` | [`forge.health`](forge.zh-CN.md) |
| `work/forge.item` | [`forge.item`](forge.zh-CN.md) |
| `work/forge.keyboard` | [`forge.keyboard`](forge.zh-CN.md) |
| `work/forge.lazy-start` | [`forge.lazy-start`](forge.zh-CN.md) |
| `work/forge.lists` | [`forge.lists`](forge.zh-CN.md) |
| `work/forge.merge` | [`forge.merge`](forge.zh-CN.md) |
| `work/forge.new-item` | [`forge.new-item`](forge.zh-CN.md) |
| `work/forge.news` | [`forge.alerts`](forge.zh-CN.md) |
| `work/forge.no-agent-posts` | [`forge.no-agent-posts`](forge.zh-CN.md) |
| `work/forge.offline` | [`forge.offline`](forge.zh-CN.md) |
| `work/forge.outbox` | [`forge.outbox`](forge.zh-CN.md) |
| `work/forge.partial-lists` | [`forge.partial-lists`](forge.zh-CN.md) |
| `work/forge.reactions` | [`forge.reactions`](forge.zh-CN.md) |
| `work/forge.remote-head` | [`forge.remote-head`](forge.zh-CN.md) |
| `work/forge.review` | [`forge.review`](forge.zh-CN.md) |
| `work/forge.review-todos` | [`forge.alerts`](forge.zh-CN.md) |
| `work/forge.safe-text` | [`forge.safe-text`](forge.zh-CN.md) |
| `work/forge.scope` | [`forge.scope`](forge.zh-CN.md) |
| `work/forge.snapshots` | [`forge.snapshots`](forge.zh-CN.md) |
| `work/forge.switch-project` | [`forge.switch-project`](forge.zh-CN.md) |
| `work/forge.threads` | [`forge.threads`](forge.zh-CN.md) |
| `work/forge.view` | [`forge.view`](forge.zh-CN.md) |
| `work/graph.canvas-export` | [`graph.canvas-export`](graph.zh-CN.md) |
| `work/graph.connect-by-line` | [`graph.connect-by-line`](graph.zh-CN.md) |
| `work/graph.cycle-mark` | [`graph.cycle-mark`](graph.zh-CN.md) |
| `work/graph.engine` | [`graph.engine`](graph.zh-CN.md) |
| `work/graph.followers` | [`task.followers`](task.zh-CN.md) |
| `work/graph.many-at-once` | [`task.many-at-once`](task.zh-CN.md) |
| `work/graph.order-lists` | [`detail.order`](detail.zh-CN.md) |
| `work/graph.parent` | [`task.parent`](task.zh-CN.md) |
| `work/graph.positions` | [`graph.positions`](graph.zh-CN.md) |
| `work/graph.prerequisites` | [`task.prerequisites`](task.zh-CN.md) |
| `work/graph.progress` | [`task.progress`](task.zh-CN.md) |
| `work/graph.refusals` | [`task.refusals`](task.zh-CN.md) |
| `work/graph.related` | [`task.related`](task.zh-CN.md) |
| `work/graph.remove-line` | [`graph.remove-line`](graph.zh-CN.md) |
| `work/graph.subtask-inline` | [`detail.subtasks`](detail.zh-CN.md) |
| `work/graph.tick-subtask` | [`detail.subtasks`](detail.zh-CN.md) |
| `work/graph.tidy` | [`graph.whiteboard`](graph.zh-CN.md) |
| `work/graph.whiteboard` | [`graph.whiteboard`](graph.zh-CN.md) |
| `work/mention.convert` | [`mention.convert`](mention.zh-CN.md) |
| `work/mention.dismiss` | [`inbox.mention-dismiss`](inbox.zh-CN.md) |
| `work/mention.document-tasks` | [`board.about-note`](board.zh-CN.md) |
| `work/mention.link-task` | [`mention.convert`](mention.zh-CN.md) |
| `work/mention.read-when-done` | [`inbox.mention-read-when-done`](inbox.zh-CN.md) |
| `work/mention.request-tag` | [`decision.request`](decision.zh-CN.md) |
| `work/mention.tab` | [`inbox.mentions-view`](inbox.zh-CN.md) |
| `work/message.compose` | [`message.write`](message.zh-CN.md) |
| `work/message.withdraw` | [`message.withdraw`](message.zh-CN.md) |
| `work/project.bind` | [`project.binding`](project.zh-CN.md) |
| `work/project.binding` | [`project.binding`](project.zh-CN.md) |
| `work/project.default-binding` | [`project.binding`](project.zh-CN.md) |
| `work/project.follow-folder` | [`project.follow-folder`](project.zh-CN.md) |
| `work/project.fresh-table` | [`project.fresh-table`](project.zh-CN.md) |
| `work/project.invalid-file` | [`project.binding`](project.zh-CN.md) |
| `work/project.open-from-folder` | [`project.open-from-folder`](project.zh-CN.md) |
| `work/project.ops` | [`project.binding`](project.zh-CN.md) |
| `work/project.safe-folders` | [`project.safe-folders`](project.zh-CN.md) |
| `work/project.suggest` | [`project.suggest`](project.zh-CN.md) |
| `work/project.unbind` | [`project.binding`](project.zh-CN.md) |
| `work/review.agent-notice` | [`review.agent-notice`](review.zh-CN.md) |
| `work/review.agent-verdict` | 已停用 |
| `work/review.approve` | [`review.approve`](review.zh-CN.md) |
| `work/review.changes` | [`review.changes`](review.zh-CN.md) |
| `work/review.check` | [`review.check`](review.zh-CN.md) |
| `work/review.copy-link` | [`review.copy-link`](review.zh-CN.md) |
| `work/review.explorer-list` | [`review.explorer-list`](review.zh-CN.md) |
| `work/review.flow` | [`review.flow`](review.zh-CN.md) |
| `work/review.follows-page` | [`review.follows-page`](review.zh-CN.md) |
| `work/review.in-order` | [`review.in-order`](review.zh-CN.md) |
| `work/review.legacy` | [`review.legacy`](review.zh-CN.md) |
| `work/review.line` | [`review.line`](review.zh-CN.md) |
| `work/review.line-follows` | [`review.line`](review.zh-CN.md) |
| `work/review.list` | [`review.list`](review.zh-CN.md) |
| `work/review.new-reviewer` | [`review.new-reviewer`](review.zh-CN.md) |
| `work/review.people-decide` | [`review.people-decide`](review.zh-CN.md) |
| `work/review.pull-requests` | [`review.pull-requests`](review.zh-CN.md) |
| `work/review.reminders` | [`review.reminders`](review.zh-CN.md) |
| `work/review.reopen` | [`review.reopen`](review.zh-CN.md) |
| `work/review.request` | [`review.request`](review.zh-CN.md) |
| `work/review.revised` | [`review.revised`](review.zh-CN.md) |
| `work/review.trajectory` | [`review.trajectory`](review.zh-CN.md) |
| `work/review.two-devices` | [`review.two-devices`](review.zh-CN.md) |
| `work/system.projects-diagnostics` | [`system.project-diagnostics`](system.zh-CN.md) |
| `work/task.acceptance` | [`task.acceptance`](task.zh-CN.md) |
| `work/task.agent-create` | [`task.create`](task.zh-CN.md) |
| `work/task.agent-link-page` | [`task.edit`](task.zh-CN.md) |
| `work/task.agent-update` | [`task.edit`](task.zh-CN.md) |
| `work/task.archive` | [`task.archive`](task.zh-CN.md) |
| `work/task.author-stays` | [`task.author-stays`](task.zh-CN.md) |
| `work/task.change-queue` | [`task.change-queue`](task.zh-CN.md) |
| `work/task.checkbox` | [`task.checkbox`](task.zh-CN.md) |
| `work/task.checkbox-repeat` | [`task.checkbox-repeat`](task.zh-CN.md) |
| `work/task.checkbox-signs` | [`task.checkbox-signs`](task.zh-CN.md) |
| `work/task.checkbox-switch` | [`board.checkboxes`](board.zh-CN.md) |
| `work/task.comments-copy` | [`task.comments-copy`](task.zh-CN.md) |
| `work/task.conflict` | [`task.edit`](task.zh-CN.md) |
| `work/task.copy-link` | [`task.copy-link`](task.zh-CN.md) |
| `work/task.create` | [`task.create`](task.zh-CN.md) |
| `work/task.create-in-group` | [`task.create-in-group`](task.zh-CN.md) |
| `work/task.cycle` | [`task.repeat`](task.zh-CN.md) |
| `work/task.db-copy` | 已停用 |
| `work/task.default-due` | [`task.default-due`](task.zh-CN.md) |
| `work/task.delete` | [`task.delete`](task.zh-CN.md) |
| `work/task.description` | [`task.description`](task.zh-CN.md) |
| `work/task.destination` | [`task.create`](task.zh-CN.md) |
| `work/task.document-task` | [`task.document-task`](task.zh-CN.md) |
| `work/task.documents` | [`task.documents`](task.zh-CN.md) |
| `work/task.documents-follow` | [`task.documents-follow`](task.zh-CN.md) |
| `work/task.draft-author` | [`detail.draft`](detail.zh-CN.md) |
| `work/task.draft-undo` | [`detail.draft`](detail.zh-CN.md) |
| `work/task.due` | [`task.due`](task.zh-CN.md) |
| `work/task.earlier-assignee` | [`access.previous-assignments`](access.zh-CN.md) |
| `work/task.edit` | [`task.edit`](task.zh-CN.md) |
| `work/task.editors` | [`task.permission`](task.zh-CN.md) |
| `work/task.event-store` | [`store.task-event-log`](store.zh-CN.md) |
| `work/task.follows-page` | [`task.follows-page`](task.zh-CN.md) |
| `work/task.hand-edit` | [`task.hand-edit`](task.zh-CN.md) |
| `work/task.history` | [`task.history`](task.zh-CN.md) |
| `work/task.history-pack` | [`store.task-history-pack`](store.zh-CN.md) |
| `work/task.index` | [`store.parsed-index`](store.zh-CN.md) |
| `work/task.keep-both` | [`transfer.keep-both-tasks`](transfer.zh-CN.md) |
| `work/task.labels` | [`task.tags`](task.zh-CN.md) |
| `work/task.large-lists` | [`board.long-lists`](board.zh-CN.md) |
| `work/task.latest-values` | [`detail.draft`](detail.zh-CN.md) |
| `work/task.legacy-list` | [`transfer.import-task-list`](transfer.zh-CN.md) |
| `work/task.list-merge` | [`task.list-merge`](task.zh-CN.md) |
| `work/task.member-page` | [`task.readable-copy`](task.zh-CN.md) |
| `work/task.menu` | [`board.menu`](board.zh-CN.md) |
| `work/task.merge-devices` | [`sync.merge-tasks`](sync.zh-CN.md) |
| `work/task.nest` | [`board.nest`](board.zh-CN.md) |
| `work/task.open-source` | [`task.open-source`](task.zh-CN.md) |
| `work/task.optimistic` | [`task.optimistic`](task.zh-CN.md) |
| `work/task.order` | [`board.order`](board.zh-CN.md) |
| `work/task.page-untouched` | [`task.minimal-rewrite`](task.zh-CN.md) |
| `work/task.people` | [`task.people`](task.zh-CN.md) |
| `work/task.permission` | [`task.permission`](task.zh-CN.md) |
| `work/task.priority` | [`task.priority`](task.zh-CN.md) |
| `work/task.project` | [`task.project`](task.zh-CN.md) |
| `work/task.quarter-page` | [`transfer.quarterly-task-archive`](transfer.zh-CN.md) |
| `work/task.query` | [`task.query`](task.zh-CN.md) |
| `work/task.record` | [`task.record`](task.zh-CN.md) |
| `work/task.refusal-reasons` | [`task.refusal-reasons`](task.zh-CN.md) |
| `work/task.safe-write` | [`task.safe-write`](task.zh-CN.md) |
| `work/task.set-aside` | [`transfer.quarantine-unreadable-note`](transfer.zh-CN.md) |
| `work/task.status` | [`task.status`](task.zh-CN.md) |
| `work/task.unconfirmed-words` | [`detail.draft`](detail.zh-CN.md) |
| `work/task.unfinished-code` | [`task.close-fence`](task.zh-CN.md) |
| `work/ui.projects-language` | [`ui.language`](ui.zh-CN.md) |
