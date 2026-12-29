# What is called differently

English | [简体中文](renamed.zh-CN.md) | [Reference index](README.md)

Mappings from earlier plugin commands, settings, operations, records, views, links and features to unified Orbit declarations.

## Declarations

| Previous key | Kind | Now | Note |
| --- | --- | --- | --- |
| `personal/orbit-board/command/new-choice` | Command | [`decision.create`](decision.md) | — |
| `personal/orbit-board/command/new-task` | Command | [`task.new`](task.md) | — |
| `personal/orbit-board/command/open-board` | Command | [`board.open`](board.md) | — |
| `personal/orbit-board/command/refresh-board` | Command | [`board.refresh`](board.md) | — |
| `personal/orbit-board/link/obsidian://orbit-board` | Link | [`board.link`](board.md) | — |
| `personal/orbit-board/view/orbit-board` | View | [`board.main`](board.md) | — |
| `personal/orbit-diagrams/command/redraw` | Command | Retired | Diagrams redraw by themselves when the theme changes. |
| `personal/orbit-diagrams/fence/heatmap` | Code block | [`diagram.heatmap-fence`](diagram.md) | — |
| `personal/orbit-diagrams/fence/mermaid` | Code block | Retired | — |
| `personal/orbit-diagrams/fence/orbit-folders` | Code block | [`diagram.folders-fence`](diagram.md) | — |
| `personal/orbit-diagrams/setting/fit` | Setting | [`diagram.fit-width`](diagram.md) | — |
| `personal/orbit-diagrams/setting/fullView` | Setting | [`diagram.full-size-button`](diagram.md) | — |
| `personal/orbit-diagrams/setting/theme` | Setting | [`diagram.orbit-theme`](diagram.md) | — |
| `personal/orbit-diagrams/view/settings:orbit-diagrams` | View | Retired | — |
| `personal/orbit-notify/command/mark-notices-read` | Command | [`inbox.mark-read`](inbox.md) | — |
| `personal/orbit-notify/command/mark-notices-read` | Command | [`inbox.open`](inbox.md) | — |
| `personal/orbit-notify/command/open-activity` | Command | [`activity.open`](activity.md) | — |
| `personal/orbit-notify/command/open-inbox` | Command | [`inbox.open`](inbox.md) | — |
| `personal/orbit-notify/command/send-test-banner` | Command | [`notify.send-test`](notify.md) | — |
| `personal/orbit-notify/operation/notify.list` | Operation | [`inbox.list`](inbox.md) | — |
| `personal/orbit-notify/operation/notify.read` | Operation | [`inbox.update`](inbox.md) | — |
| `personal/orbit-notify/operation/notify.review` | Operation | [`review.hand-in`](review.md) | — |
| `personal/orbit-notify/operation/notify.stats` | Operation | [`metrics.list`](metrics.md) | — |
| `personal/orbit-notify/record/<config>/plugins/orbit-notify/delivery/<device>/state.json` | Record | [`inbox.marks`](inbox.md) | — |
| `personal/orbit-notify/setting/enabled` | Setting | [`notify.system-banners`](notify.md) | — |
| `personal/orbit-notify/setting/foldMinutes` | Setting | [`notify.group-minutes`](notify.md) | — |
| `personal/orbit-notify/setting/kinds.agent` | Setting | [`notify.agents`](notify.md) | — |
| `personal/orbit-notify/setting/kinds.review` | Setting | [`notify.reviews`](notify.md) | — |
| `personal/orbit-notify/setting/openIn` | Setting | [`detail.open-notes`](detail.md) | — |
| `personal/orbit-notify/setting/previews` | Setting | [`notify.system-banners`](notify.md) | — |
| `personal/orbit-notify/view/orbit-notify-activity` | View | [`activity.main`](activity.md) | — |
| `personal/orbit-notify/view/orbit-notify-inbox` | View | [`inbox.main`](inbox.md) | — |
| `personal/orbit-pdf/command/export` | Command | [`export.open`](export.md) | — |
| `personal/orbit-pdf/command/quick-export` | Command | [`export.run`](export.md) | — |
| `personal/orbit-pdf/setting/customCss` | Setting | [`export.pdf-custom-css`](export.md) | — |
| `personal/orbit-pdf/setting/replaceBuiltin` | Setting | [`export.replace-builtin-pdf`](export.md) | — |
| `personal/orbit-personal/command/archive-note-safely` | Command | [`lifecycle.archive`](lifecycle.md) | — |
| `personal/orbit-personal/command/comment-document` | Command | [`comment.open-new`](comment.md) | — |
| `personal/orbit-personal/command/comment-selection` | Command | [`comment.open-new`](comment.md) | — |
| `personal/orbit-personal/command/comment-structure` | Command | [`comment.open-on-block`](comment.md) | — |
| `personal/orbit-personal/command/insert-choice` | Command | [`decision.create`](decision.md) | — |
| `personal/orbit-personal/command/normalize-all-document-properties` | Command | Retired | Settings, Maintenance, Tidy the properties of all notes. |
| `personal/orbit-personal/command/normalize-document-properties` | Command | [`property.tidy`](property.md) | — |
| `personal/orbit-personal/command/open-guide` | Command | [`system.open-guide`](system.md) | — |
| `personal/orbit-personal/command/rebuild-caches` | Command | [`system.clean-device`](system.md) | — |
| `personal/orbit-personal/command/show-history` | Command | [`history.open`](history.md) | — |
| `personal/orbit-personal/command/show-my-reminders` | Command | [`calendar.open-reminders`](calendar.md) | — |
| `personal/orbit-personal/command/show-sidebar` | Command | [`comment.open-list`](comment.md) | — |
| `personal/orbit-personal/command/text-width-narrower` | Command | [`layout.narrow-text`](layout.md) | — |
| `personal/orbit-personal/command/text-width-reset` | Command | [`layout.reset-text-width`](layout.md) | — |
| `personal/orbit-personal/command/text-width-wider` | Command | [`layout.widen-text`](layout.md) | — |
| `personal/orbit-personal/command/toggle-margin` | Command | [`comment.toggle-margin`](comment.md) | — |
| `personal/orbit-personal/command/undo-normalize-document-properties` | Command | [`property.open`](property.md) | — |
| `personal/orbit-personal/event/orbit-board-layout:changed` | Event | [`graph.card-moved`](graph.md) | — |
| `personal/orbit-personal/event/orbit-comments:changed` | Event | Retired | — |
| `personal/orbit-personal/event/orbit-comments:changes` | Event | Retired | — |
| `personal/orbit-personal/event/orbit-comments:open-thread` | Event | Retired | — |
| `personal/orbit-personal/event/orbit-comments:ready` | Event | Retired | — |
| `personal/orbit-personal/event/orbit-comments:unload` | Event | Retired | — |
| `personal/orbit-personal/event/orbit-comments:views` | Event | Retired | — |
| `personal/orbit-personal/event/orbit-moves:changed` | Signal | [`document.changed`](document.md) | — |
| `personal/orbit-personal/event/orbit-reviews:changed` | Event | [`review.changed`](review.md) | — |
| `personal/orbit-personal/fence/orbit-choice` | Code block | [`component.old-choice`](component.md) | — |
| `personal/orbit-personal/operation/board.layout.get` | Operation | [`graph.list-places`](graph.md) | — |
| `personal/orbit-personal/operation/board.layout.set` | Operation | [`graph.move-card`](graph.md) | — |
| `personal/orbit-personal/operation/choice.archive` | Operation | [`decision.archive`](decision.md) | — |
| `personal/orbit-personal/operation/choice.conclude` | Operation | [`decision.conclude`](decision.md) | — |
| `personal/orbit-personal/operation/choice.create` | Operation | [`decision.create`](decision.md) | — |
| `personal/orbit-personal/operation/choice.delete` | Operation | [`decision.delete`](decision.md) | — |
| `personal/orbit-personal/operation/choice.get` | Operation | [`decision.get`](decision.md) | — |
| `personal/orbit-personal/operation/choice.list` | Operation | [`decision.list`](decision.md) | — |
| `personal/orbit-personal/operation/choice.restore` | Operation | [`decision.restore`](decision.md) | — |
| `personal/orbit-personal/operation/choice.update` | Operation | [`decision.update`](decision.md) | — |
| `personal/orbit-personal/operation/comment.add` | Operation | [`comment.create`](comment.md) | — |
| `personal/orbit-personal/operation/comment.capture` | Operation | [`comment.open-new`](comment.md) | — |
| `personal/orbit-personal/operation/comment.edit` | Operation | [`comment.update`](comment.md) | — |
| `personal/orbit-personal/operation/comment.open` | Operation | [`comment.open`](comment.md) | — |
| `personal/orbit-personal/operation/comment.post` | Operation | [`comment.create`](comment.md) | — |
| `personal/orbit-personal/operation/comment.query` | Operation | [`comment.list`](comment.md) | — |
| `personal/orbit-personal/operation/comment.reattach` | Operation | [`anchor.move`](anchor.md) | — |
| `personal/orbit-personal/operation/comment.reply` | Operation | [`comment.reply`](comment.md) | — |
| `personal/orbit-personal/operation/comment.resolve` | Operation | [`comment.resolve`](comment.md) | — |
| `personal/orbit-personal/operation/comment.select` | Operation | Retired | — |
| `personal/orbit-personal/operation/comment.state` | Operation | [`comment.delete`](comment.md) | — |
| `personal/orbit-personal/operation/comment.thread` | Operation | [`comment.get`](comment.md) | — |
| `personal/orbit-personal/operation/comment.threads` | Operation | [`comment.list`](comment.md) | — |
| `personal/orbit-personal/operation/document.archive` | Operation | [`lifecycle.archive`](lifecycle.md) | — |
| `personal/orbit-personal/operation/document.attachments` | Operation | [`lifecycle.list-finds`](lifecycle.md) | — |
| `personal/orbit-personal/operation/document.delete` | Operation | [`lifecycle.delete`](lifecycle.md) | — |
| `personal/orbit-personal/operation/document.health` | Operation | [`lifecycle.list-finds`](lifecycle.md) | — |
| `personal/orbit-personal/operation/document.normalize` | Operation | [`property.tidy`](property.md) | — |
| `personal/orbit-personal/operation/document.normalizeAll` | Operation | [`property.tidy-all`](property.md) | — |
| `personal/orbit-personal/operation/document.restore` | Operation | [`lifecycle.restore`](lifecycle.md) | — |
| `personal/orbit-personal/operation/document.undoNormalize` | Operation | [`property.undo-tidy`](property.md) | — |
| `personal/orbit-personal/operation/lifecycle.archive` | Operation | [`lifecycle.archive`](lifecycle.md) | — |
| `personal/orbit-personal/operation/lifecycle.collect` | Operation | [`lifecycle.delete`](lifecycle.md) | — |
| `personal/orbit-personal/operation/lifecycle.health` | Operation | [`lifecycle.list-finds`](lifecycle.md) | — |
| `personal/orbit-personal/operation/lifecycle.impact` | Operation | [`lifecycle.impact`](lifecycle.md) | — |
| `personal/orbit-personal/operation/lifecycle.restore` | Operation | [`lifecycle.restore`](lifecycle.md) | — |
| `personal/orbit-personal/operation/lifecycle.scan` | Operation | [`lifecycle.list-finds`](lifecycle.md) | — |
| `personal/orbit-personal/operation/maintenance.rebuild` | Operation | [`system.clean-device`](system.md) | — |
| `personal/orbit-personal/operation/reminders.list` | Operation | [`inbox.list`](inbox.md) | — |
| `personal/orbit-personal/operation/review.approve` | Operation | [`review.approve`](review.md) | — |
| `personal/orbit-personal/operation/review.changes` | Operation | [`review.send-back`](review.md) | — |
| `personal/orbit-personal/operation/review.get` | Operation | [`review.check`](review.md) | — |
| `personal/orbit-personal/operation/review.list` | Operation | [`review.list`](review.md) | — |
| `personal/orbit-personal/operation/review.request` | Operation | [`review.submit`](review.md) | — |
| `personal/orbit-personal/operation/review.revised` | Operation | [`review.revise`](review.md) | — |
| `personal/orbit-personal/operation/task.create` | Operation | [`task.create`](task.md) | — |
| `personal/orbit-personal/operation/task.link` | Operation | [`task.update`](task.md) | — |
| `personal/orbit-personal/operation/task.toggle` | Operation | [`task.finish`](task.md) | — |
| `personal/orbit-personal/operation/task.unlink` | Operation | [`task.update`](task.md) | — |
| `personal/orbit-personal/operation/task.update` | Operation | [`task.update`](task.md) | — |
| `personal/orbit-personal/operation/workspace.canvas` | Operation | [`graph.create-canvas`](graph.md) | — |
| `personal/orbit-personal/operation/workspace.migrate` | Operation | [`transfer.start`](transfer.md) | — |
| `personal/orbit-personal/operation/workspace.query` | Operation | [`task.list`](task.md) | — |
| `personal/orbit-personal/property/Agent` | Property | [`Agent`](property.md) | — |
| `personal/orbit-personal/property/Types` | Property | [`Types`](property.md) | — |
| `personal/orbit-personal/property/added` | Property | [`added`](property.md) | — |
| `personal/orbit-personal/property/editor-width` | Property | [`editor-width`](layout.md) | — |
| `personal/orbit-personal/property/updated` | Property | [`updated`](property.md) | — |
| `personal/orbit-personal/property/workspace` | Property | [`workspace`](split.md) | — |
| `personal/orbit-personal/record/Orbit/data/choices/<uuid>.json` | Record | [`decision.decisions`](decision.md) | — |
| `personal/orbit-personal/record/Orbit/data/comments/<YYYY-MM>/<uuid>.json` | Record | [`comment.threads`](comment.md) | — |
| `personal/orbit-personal/record/Orbit/data/history/<YYYY-MM>/<device>.jsonl` | Record | [`activity.task-changes`](activity.md) | — |
| `personal/orbit-personal/record/Orbit/data/state/<name>--<device>.json` | Record | [`graph.places`](graph.md) | — |
| `personal/orbit-personal/record/Orbit/data/state/lifecycle-ops--<device>.json` | Record | [`lifecycle.outcomes`](lifecycle.md) | — |
| `personal/orbit-personal/record/Orbit/data/tasks/<YYYY-MM>/local--<device>.jsonl` | Record | [`task.tasks`](task.md) | — |
| `personal/orbit-personal/record/Orbit/任务.md` | Record | [`task.tasks`](task.md) | — |
| `personal/orbit-personal/setting/comments.margin` | Setting | [`comment.show-in-margin`](comment.md) | — |
| `personal/orbit-personal/setting/comments.marginAutoFold` | Setting | [`comment.auto-collapse-margin`](comment.md) | — |
| `personal/orbit-personal/setting/comments.marginAutoFold` | Setting | [`comment.collapse-margin`](comment.md) | — |
| `personal/orbit-personal/setting/comments.marginWidth` | Setting | [`comment.margin-width`](comment.md) | — |
| `personal/orbit-personal/setting/excludedFolders` | Setting | [`document.excluded-folders`](document.md) | — |
| `personal/orbit-personal/setting/language` | Setting | [`ui.language`](ui.md) | — |
| `personal/orbit-personal/setting/remindersEnabled` | Setting | [`calendar.reminders`](calendar.md) | — |
| `personal/orbit-personal/setting/textWidthDefault` | Setting | [`layout.text-width-default`](layout.md) | — |
| `personal/orbit-personal/setting/textWidthSlider` | Setting | [`layout.status-bar-entries`](layout.md) | — |
| `personal/orbit-personal/setting/watchedFolders` | Setting | [`document.watched-folders`](document.md) | — |
| `personal/orbit-personal/view/orbit-changes` | View | [`history.note`](history.md) | — |
| `personal/orbit-personal/view/orbit-comments-sidebar` | View | [`comment.side`](comment.md) | — |
| `personal/orbit-projects/command/bind-folder` | Command | Retired | In the dialog of the project or the menu of the folder. |
| `personal/orbit-projects/command/open-projects` | Command | [`forge.open`](forge.md) | — |
| `personal/orbit-projects/command/publish-note` | Command | [`forge.publish-note`](forge.md) | — |
| `personal/orbit-projects/operation/projects.list` | Operation | [`project.list`](project.md) | — |
| `personal/orbit-projects/operation/projects.set` | Operation | [`project.connect`](project.md) | — |
| `personal/orbit-projects/operation/projects.status` | Operation | [`project.list`](project.md) | — |
| `personal/orbit-projects/record/Orbit/data/publications/<uuid>.json` | Record | [`forge.publications`](forge.md) | — |
| `personal/orbit-projects/record/Orbit/projects.json` | Record | [`project.projects`](project.md) | — |
| `personal/orbit-projects/view/orbit-projects-view` | View | [`forge.github`](forge.md) | — |
| `personal/orbit-split-explorer/command/move-to-agent` | Command | [`split.move-to-agent`](split.md) | — |
| `personal/orbit-split-explorer/command/move-to-folder` | Command | [`split.open-folder-picker`](split.md) | — |
| `personal/orbit-split-explorer/command/move-to-human` | Command | [`split.move-to-human`](split.md) | — |
| `personal/orbit-split-explorer/command/save-split` | Command | [`split.create-snapshot`](split.md) | — |
| `personal/orbit-split-explorer/command/show-agent-section` | Command | [`split.open-agent`](split.md) | — |
| `personal/orbit-split-explorer/command/show-audits` | Command | [`split.toggle-agent-notes`](split.md) | — |
| `personal/orbit-split-explorer/command/show-history` | Command | [`split.open-history`](split.md) | — |
| `personal/orbit-split-explorer/command/show-records` | Command | [`split.toggle-logs`](split.md) | — |
| `personal/orbit-split-explorer/command/show-review` | Command | [`review.open-list`](review.md) | — |
| `personal/orbit-split-explorer/command/toggle-section-agent` | Command | [`split.toggle-agent`](split.md) | — |
| `personal/orbit-split-explorer/command/toggle-section-middle` | Command | [`split.toggle-middle`](split.md) | — |
| `personal/orbit-split-explorer/command/toggle-section-upper` | Command | [`split.toggle-upper`](split.md) | — |
| `personal/orbit-split-explorer/command/toggle-unified-view` | Command | [`split.toggle-unified`](split.md) | — |
| `personal/orbit-split-explorer/command/undo-last-change` | Command | [`split.undo-last-change`](split.md) | — |
| `personal/orbit-split-explorer/event/orbit-split-view:changed` | Event | [`split.place-changed`](split.md) | — |
| `personal/orbit-split-explorer/record/.split-explorer` | Record | [`split.vault-rules`](split.md) | — |
| `personal/orbit-split-explorer/setting/archive` | Setting | [`lifecycle.archive-folder`](lifecycle.md) | — |
| `personal/orbit-split-explorer/setting/hidden` | Setting | [`split.hidden-exceptions`](split.md) | — |
| `personal/orbit-split-explorer/setting/hiddenExtensions` | Setting | [`split.hidden-extensions`](split.md) | — |
| `personal/orbit-split-explorer/setting/hiddenSection` | Setting | [`split.hidden-section`](split.md) | — |
| `personal/orbit-split-explorer/setting/history` | Setting | [`split.keep-history`](split.md) | — |
| `personal/orbit-split-explorer/setting/language` | Setting | [`ui.language`](ui.md) | — |
| `personal/orbit-split-explorer/setting/layout` | Setting | [`split.layout`](split.md) | — |
| `personal/orbit-split-explorer/setting/moves` | Setting | [`split.default-move-scope`](split.md) | — |
| `personal/orbit-split-explorer/setting/newestFirst` | Setting | [`split.newest-first`](split.md) | — |
| `personal/orbit-split-explorer/setting/property` | Setting | [`split.section-property`](split.md) | — |
| `personal/orbit-split-explorer/setting/rules` | Setting | [`split.device-rules`](split.md) | — |
| `personal/orbit-split-explorer/setting/showHidden` | Setting | [`split.show-hidden`](split.md) | — |
| `personal/orbit-split-explorer/setting/splitActive` | Setting | [`split.layout`](split.md) | — |
| `personal/orbit-split-explorer/view/split-explorer-agent` | View | [`split.previous-agent`](split.md) | — |
| `personal/orbit-split-explorer/view/split-explorer-middle` | View | [`split.previous-middle`](split.md) | — |
| `personal/orbit-tweet-card/command/refresh-cards` | Command | [`card.refresh`](card.md) | — |
| `personal/orbit-tweet-card/command/switch-card-link` | Command | [`card.toggle`](card.md) | — |
| `personal/orbit-tweet-card/command/toggle-offline` | Command | [`card.set-online`](card.md) | — |
| `personal/orbit-tweet-card/operation/cards.refresh` | Operation | [`card.refresh`](card.md) | — |
| `personal/orbit-tweet-card/operation/cards.resize` | Operation | [`card.update`](card.md) | — |
| `personal/orbit-tweet-card/operation/cards.switch` | Operation | [`card.update`](card.md) | — |
| `personal/orbit-tweet-card/record/<config>/plugins/orbit-tweet-card/cache.json` | Record | [`card.cache`](card.md) | — |
| `personal/orbit-tweet-card/setting/offline` | Setting | [`card.fetch-online`](card.md) | — |
| `team/orbit-board/command/new-task` | Command | [`task.new`](task.md) | — |
| `team/orbit-board/command/open-board` | Command | [`board.open`](board.md) | — |
| `team/orbit-board/command/refresh-board` | Command | [`board.refresh`](board.md) | — |
| `team/orbit-board/link/obsidian://orbit-board` | Link | [`board.link`](board.md) | — |
| `team/orbit-board/record/<member folder>/任务与待办.md` | Record | [`task.tasks`](task.md) | — |
| `team/orbit-board/record/Collaboration/records/tasks/<uuid>.md` | Record | [`task.tasks`](task.md) | — |
| `team/orbit-board/record/Collaboration/state/boards/<login>--<device>.json` | Record | [`graph.places`](graph.md) | — |
| `team/orbit-board/setting/excludedFolders` | Setting | [`document.excluded-folders`](document.md) | — |
| `team/orbit-board/setting/rosterSource` | Setting | [`identity.roster-note`](identity.md) | — |
| `team/orbit-board/setting/watchedFolders` | Setting | [`document.watched-folders`](document.md) | — |
| `team/orbit-board/view/orbit-board` | View | [`board.main`](board.md) | — |
| `team/orbit-comments/command/comment-document` | Command | [`comment.open-new`](comment.md) | — |
| `team/orbit-comments/command/comment-selection` | Command | [`comment.open-new`](comment.md) | — |
| `team/orbit-comments/command/comment-structure` | Command | [`comment.open-on-block`](comment.md) | — |
| `team/orbit-comments/command/show-sidebar` | Command | [`comment.open-list`](comment.md) | — |
| `team/orbit-comments/command/toggle-margin` | Command | [`comment.toggle-margin`](comment.md) | — |
| `team/orbit-comments/event/orbit-comments:changed` | Event | Retired | — |
| `team/orbit-comments/event/orbit-comments:changes` | Event | Retired | — |
| `team/orbit-comments/event/orbit-comments:open-thread` | Event | Retired | — |
| `team/orbit-comments/event/orbit-comments:ready` | Event | Retired | — |
| `team/orbit-comments/event/orbit-comments:unload` | Event | Retired | — |
| `team/orbit-comments/event/orbit-comments:views` | Event | Retired | — |
| `team/orbit-comments/event/orbit-documents:changed` | Event | Retired | — |
| `team/orbit-comments/event/orbit-history-source:changed` | Event | Retired | — |
| `team/orbit-comments/record/Collaboration/state/anchors/<topic>--<login>--<device>.json` | Record | [`anchor.passages`](anchor.md) | — |
| `team/orbit-comments/setting/margin` | Setting | [`comment.show-in-margin`](comment.md) | — |
| `team/orbit-comments/setting/marginAutoFold` | Setting | [`comment.auto-collapse-margin`](comment.md) | — |
| `team/orbit-comments/setting/marginAutoFold` | Setting | [`comment.collapse-margin`](comment.md) | — |
| `team/orbit-comments/setting/marginWidth` | Setting | [`comment.margin-width`](comment.md) | — |
| `team/orbit-comments/setting/showResolved` | Setting | [`comment.show-resolved`](comment.md) | — |
| `team/orbit-comments/view/orbit-comments-sidebar` | View | [`comment.side`](comment.md) | — |
| `team/orbit-comments/view/settings:orbit-comments` | View | Retired | — |
| `team/orbit-core/property/orbit_author` | Property | [`Author`](property.md) | — |
| `team/orbit-core/property/type` | Property | [`Types`](property.md) | — |
| `team/orbit-decisions/command/insert-decision` | Command | [`decision.create`](decision.md) | — |
| `team/orbit-decisions/command/open-decision` | Command | [`decision.open`](decision.md) | — |
| `team/orbit-decisions/command/start-vote` | Command | [`decision.create`](decision.md) | — |
| `team/orbit-decisions/fence/orbit-decision` | Code block | [`component.old-decision`](component.md) | — |
| `team/orbit-decisions/operation/decision.apply` | Operation | [`decision.apply`](decision.md) | — |
| `team/orbit-decisions/operation/decision.conclude` | Operation | [`decision.conclude`](decision.md) | — |
| `team/orbit-decisions/operation/decision.create` | Operation | [`decision.create`](decision.md) | — |
| `team/orbit-decisions/operation/decision.delete` | Operation | [`decision.delete`](decision.md) | — |
| `team/orbit-decisions/operation/decision.edit` | Operation | [`decision.update`](decision.md) | — |
| `team/orbit-decisions/operation/decision.end` | Operation | [`decision.conclude`](decision.md) | — |
| `team/orbit-decisions/operation/decision.get` | Operation | [`decision.get`](decision.md) | — |
| `team/orbit-decisions/operation/decision.link` | Operation | [`decision.update`](decision.md) | — |
| `team/orbit-decisions/operation/decision.open` | Operation | [`decision.reopen`](decision.md) | — |
| `team/orbit-decisions/operation/decision.propose` | Operation | [`decision.create`](decision.md) | — |
| `team/orbit-decisions/operation/decision.query` | Operation | [`decision.list`](decision.md) | — |
| `team/orbit-decisions/operation/decision.tiebreak` | Operation | [`decision.conclude`](decision.md) | — |
| `team/orbit-decisions/record/Collaboration/records/decisions/<uuid>.md` | Record | [`decision.decisions`](decision.md) | — |
| `team/orbit-diagrams/command/redraw` | Command | Retired | Diagrams redraw by themselves when the theme changes. |
| `team/orbit-diagrams/event/orbit-split-view:changed` | Event | Retired | — |
| `team/orbit-diagrams/fence/heatmap` | Code block | [`diagram.heatmap-fence`](diagram.md) | — |
| `team/orbit-diagrams/fence/mermaid` | Code block | Retired | — |
| `team/orbit-diagrams/setting/fit` | Setting | [`diagram.fit-width`](diagram.md) | — |
| `team/orbit-diagrams/setting/fullView` | Setting | [`diagram.full-size-button`](diagram.md) | — |
| `team/orbit-diagrams/setting/language` | Setting | [`ui.language`](ui.md) | — |
| `team/orbit-diagrams/setting/theme` | Setting | [`diagram.orbit-theme`](diagram.md) | — |
| `team/orbit-diagrams/view/settings:orbit-diagrams` | View | Retired | — |
| `team/orbit-identity/command/archive-document` | Command | [`lifecycle.archive`](lifecycle.md) | — |
| `team/orbit-identity/command/create-attributed-note` | Command | [`document.create`](document.md) | — |
| `team/orbit-identity/command/normalize-all-document-properties` | Command | Retired | Settings, Maintenance, Tidy the properties of all notes. |
| `team/orbit-identity/command/normalize-document-properties` | Command | [`property.tidy`](property.md) | — |
| `team/orbit-identity/command/open-access` | Command | [`access.open`](access.md) | — |
| `team/orbit-identity/command/open-guide` | Command | [`system.open-guide`](system.md) | — |
| `team/orbit-identity/command/open-identity` | Command | [`identity.open`](identity.md) | — |
| `team/orbit-identity/command/publish-member-card` | Command | [`identity.open`](identity.md) | — |
| `team/orbit-identity/command/rebuild-caches` | Command | [`system.clean-device`](system.md) | — |
| `team/orbit-identity/command/refresh-identity` | Command | Retired | Identity stays fresh by itself. |
| `team/orbit-identity/command/restore-document` | Command | [`lifecycle.restore`](lifecycle.md) | — |
| `team/orbit-identity/command/set-document-policy` | Command | [`access.open`](access.md) | — |
| `team/orbit-identity/command/show-my-reminders` | Command | [`calendar.open-reminders`](calendar.md) | — |
| `team/orbit-identity/command/start-tour` | Command | [`system.open-guide`](system.md) | — |
| `team/orbit-identity/command/text-width-narrower` | Command | [`layout.narrow-text`](layout.md) | — |
| `team/orbit-identity/command/text-width-reset` | Command | [`layout.reset-text-width`](layout.md) | — |
| `team/orbit-identity/command/text-width-wider` | Command | [`layout.widen-text`](layout.md) | — |
| `team/orbit-identity/event/orbit-access:changed` | Event | [`access.rule-changed`](access.md) | — |
| `team/orbit-identity/event/orbit-board-layout:changed` | Event | [`graph.card-moved`](graph.md) | — |
| `team/orbit-identity/event/orbit-identity:changed` | Signal | [`identity.updated`](identity.md) | — |
| `team/orbit-identity/event/orbit-moves:changed` | Signal | [`document.changed`](document.md) | — |
| `team/orbit-identity/event/orbit-reminders:changed` | Signal | [`calendar.reminded`](calendar.md) | — |
| `team/orbit-identity/event/orbit-reviews:changed` | Event | [`review.changed`](review.md) | — |
| `team/orbit-identity/fence/orbit-access` | Code block | [`component.old-access`](component.md) | — |
| `team/orbit-identity/operation/access.check` | Operation | [`access.check`](access.md) | — |
| `team/orbit-identity/operation/access.get` | Operation | [`access.list-places`](access.md) | — |
| `team/orbit-identity/operation/access.remove` | Operation | [`access.delete-rule`](access.md) | — |
| `team/orbit-identity/operation/access.set` | Operation | [`access.update`](access.md) | — |
| `team/orbit-identity/operation/board.layout.get` | Operation | [`graph.list-places`](graph.md) | — |
| `team/orbit-identity/operation/board.layout.set` | Operation | [`graph.move-card`](graph.md) | — |
| `team/orbit-identity/operation/comment.add` | Operation | [`comment.create`](comment.md) | — |
| `team/orbit-identity/operation/comment.capture` | Operation | [`comment.open-new`](comment.md) | — |
| `team/orbit-identity/operation/comment.edit` | Operation | [`comment.update`](comment.md) | — |
| `team/orbit-identity/operation/comment.open` | Operation | [`comment.open`](comment.md) | — |
| `team/orbit-identity/operation/comment.post` | Operation | [`comment.create`](comment.md) | — |
| `team/orbit-identity/operation/comment.query` | Operation | [`comment.list`](comment.md) | — |
| `team/orbit-identity/operation/comment.react` | Operation | [`comment.react`](comment.md) | — |
| `team/orbit-identity/operation/comment.reactions` | Operation | [`comment.get`](comment.md) | — |
| `team/orbit-identity/operation/comment.reattach` | Operation | [`anchor.move`](anchor.md) | — |
| `team/orbit-identity/operation/comment.reply` | Operation | [`comment.reply`](comment.md) | — |
| `team/orbit-identity/operation/comment.resolve` | Operation | [`comment.resolve`](comment.md) | — |
| `team/orbit-identity/operation/comment.select` | Operation | Retired | — |
| `team/orbit-identity/operation/comment.state` | Operation | [`comment.delete`](comment.md) | — |
| `team/orbit-identity/operation/comment.thread` | Operation | [`comment.get`](comment.md) | — |
| `team/orbit-identity/operation/comment.threads` | Operation | [`comment.list`](comment.md) | — |
| `team/orbit-identity/operation/document.archive` | Operation | [`lifecycle.archive`](lifecycle.md) | — |
| `team/orbit-identity/operation/document.author` | Operation | [`property.update-people`](property.md) | — |
| `team/orbit-identity/operation/document.authors` | Operation | [`property.update-people`](property.md) | — |
| `team/orbit-identity/operation/document.create` | Operation | [`document.create`](document.md) | — |
| `team/orbit-identity/operation/document.delete` | Operation | [`lifecycle.delete`](lifecycle.md) | — |
| `team/orbit-identity/operation/document.normalize` | Operation | [`property.tidy`](property.md) | — |
| `team/orbit-identity/operation/document.normalizeAll` | Operation | [`property.tidy-all`](property.md) | — |
| `team/orbit-identity/operation/document.owner` | Operation | [`property.hand-over`](property.md) | — |
| `team/orbit-identity/operation/document.restore` | Operation | [`lifecycle.restore`](lifecycle.md) | — |
| `team/orbit-identity/operation/document.reviewers` | Operation | [`property.update-people`](property.md) | — |
| `team/orbit-identity/operation/document.update` | Operation | [`access.set-priority`](access.md) | — |
| `team/orbit-identity/operation/identity.get` | Operation | [`identity.get`](identity.md) | — |
| `team/orbit-identity/operation/journal.capacity` | Operation | [`store.status`](store.md) | — |
| `team/orbit-identity/operation/journal.held` | Operation | [`store.status`](store.md) | — |
| `team/orbit-identity/operation/lifecycle.collect` | Operation | [`lifecycle.delete`](lifecycle.md) | — |
| `team/orbit-identity/operation/lifecycle.health` | Operation | [`lifecycle.list-finds`](lifecycle.md) | — |
| `team/orbit-identity/operation/lifecycle.impact` | Operation | [`lifecycle.impact`](lifecycle.md) | — |
| `team/orbit-identity/operation/lifecycle.log` | Operation | [`lifecycle.result`](lifecycle.md) | — |
| `team/orbit-identity/operation/lifecycle.retry` | Operation | [`lifecycle.retry`](lifecycle.md) | — |
| `team/orbit-identity/operation/lifecycle.scan` | Operation | [`lifecycle.list-finds`](lifecycle.md) | — |
| `team/orbit-identity/operation/lifecycle.settle` | Operation | [`lifecycle.settle`](lifecycle.md) | — |
| `team/orbit-identity/operation/maintenance.clean` | Operation | [`system.clean-device`](system.md) | — |
| `team/orbit-identity/operation/reminders.ack` | Operation | [`inbox.update`](inbox.md) | — |
| `team/orbit-identity/operation/reminders.list` | Operation | [`inbox.list`](inbox.md) | — |
| `team/orbit-identity/operation/review.list` | Operation | [`review.list`](review.md) | — |
| `team/orbit-identity/operation/review.request` | Operation | [`review.submit`](review.md) | — |
| `team/orbit-identity/operation/review.revised` | Operation | [`review.revise`](review.md) | — |
| `team/orbit-identity/operation/review.timeline` | Operation | [`review.list-steps`](review.md) | — |
| `team/orbit-identity/operation/store.catalog` | Operation | [`store.catalog`](store.md) | — |
| `team/orbit-identity/operation/store.status` | Operation | [`store.status`](store.md) | — |
| `team/orbit-identity/operation/task.accept` | Operation | [`mention.convert`](mention.md) | — |
| `team/orbit-identity/operation/task.create` | Operation | [`task.create`](task.md) | — |
| `team/orbit-identity/operation/task.link` | Operation | [`task.update`](task.md) | — |
| `team/orbit-identity/operation/task.toggle` | Operation | [`task.finish`](task.md) | — |
| `team/orbit-identity/operation/task.unlink` | Operation | [`task.update`](task.md) | — |
| `team/orbit-identity/operation/task.update` | Operation | [`task.update`](task.md) | — |
| `team/orbit-identity/operation/team.get` | Operation | [`transfer.list-devices`](transfer.md) | — |
| `team/orbit-identity/operation/team.set` | Operation | [`decision.set-tie-breaker`](decision.md) | — |
| `team/orbit-identity/operation/workspace.canvas` | Operation | [`graph.create-canvas`](graph.md) | — |
| `team/orbit-identity/operation/workspace.query` | Operation | [`task.list`](task.md) | — |
| `team/orbit-identity/property/Agent` | Property | [`Agent`](property.md) | — |
| `team/orbit-identity/property/Author` | Property | [`Author`](property.md) | — |
| `team/orbit-identity/property/Owner` | Property | [`Owner`](property.md) | — |
| `team/orbit-identity/property/Reviewer` | Property | [`Reviewer`](property.md) | — |
| `team/orbit-identity/property/Types` | Property | [`Types`](property.md) | — |
| `team/orbit-identity/property/added` | Property | [`added`](property.md) | — |
| `team/orbit-identity/property/created` | Property | [`added`](property.md) | — |
| `team/orbit-identity/property/editor-width` | Property | [`editor-width`](layout.md) | — |
| `team/orbit-identity/property/orbit_notify_rewrites` | Property | [`orbit_notify_rewrites`](mention.md) | — |
| `team/orbit-identity/property/orbit_notify_round` | Property | [`orbit_notify_round`](mention.md) | — |
| `team/orbit-identity/property/orbit_notify_senders` | Property | [`orbit_notify_senders`](mention.md) | — |
| `team/orbit-identity/property/orbit_owner` | Property | [`Owner`](property.md) | — |
| `team/orbit-identity/property/orbit_reviewers` | Property | [`Reviewer`](property.md) | — |
| `team/orbit-identity/property/updated` | Property | [`updated`](property.md) | — |
| `team/orbit-identity/property/workspace` | Property | [`workspace`](split.md) | — |
| `team/orbit-identity/record/<member folder>/orbit-member-folder.json` | Record | [`identity.earlier-names`](identity.md) | — |
| `team/orbit-identity/record/Collaboration/log/documents/<id>.json` | Record | [`document.files`](document.md) | — |
| `team/orbit-identity/record/Collaboration/log/events/<uuid>.json` | Record | [`comment.threads`](comment.md) | — |
| `team/orbit-identity/record/Collaboration/log/flags/<uuid>.json` | Record | [`decision.decisions`](decision.md) | — |
| `team/orbit-identity/record/Collaboration/log/history/<uuid>.json` | Record | [`activity.task-changes`](activity.md) | — |
| `team/orbit-identity/record/Collaboration/log/lifecycle/<uuid>.json` | Record | [`lifecycle.outcomes`](lifecycle.md) | — |
| `team/orbit-identity/record/Collaboration/log/packs/history/<uuid>.json` | Record | [`activity.task-changes`](activity.md) | — |
| `team/orbit-identity/record/Collaboration/state/devices/<login>--<device>.json` | Record | [`identity.devices`](identity.md) | — |
| `team/orbit-identity/record/Collaboration/team/folders/<login>.json` | Record | [`identity.earlier-names`](identity.md) | — |
| `team/orbit-identity/record/Collaboration/team/members.json` | Record | [`identity.earlier-names`](identity.md) | — |
| `team/orbit-identity/setting/access.enforce` | Setting | [`access.enforce-rules`](access.md) | — |
| `team/orbit-identity/setting/autoAttributeNewNotes` | Setting | [`property.auto-author`](property.md) | — |
| `team/orbit-identity/setting/excludedFolders` | Setting | [`document.excluded-folders`](document.md) | — |
| `team/orbit-identity/setting/guidePage` | Setting | [`system.guide-note`](system.md) | — |
| `team/orbit-identity/setting/language` | Setting | [`ui.language`](ui.md) | — |
| `team/orbit-identity/setting/memberRoot` | Setting | [`identity.member-folder`](identity.md) | — |
| `team/orbit-identity/setting/remindersEnabled` | Setting | [`calendar.reminders`](calendar.md) | — |
| `team/orbit-identity/setting/team.tieBreaker` | Setting | [`decision.tie-breaker`](decision.md) | — |
| `team/orbit-identity/setting/textWidthDefault` | Setting | [`layout.text-width-default`](layout.md) | — |
| `team/orbit-identity/setting/textWidthSlider` | Setting | [`layout.status-bar-entries`](layout.md) | — |
| `team/orbit-identity/setting/weeklyFolder` | Setting | [`identity.weekly-folder`](identity.md) | — |
| `team/orbit-identity/view/orbit-changes` | View | [`history.note`](history.md) | — |
| `team/orbit-notify/command/mark-all-read` | Command | [`inbox.mark-read`](inbox.md) | — |
| `team/orbit-notify/command/mark-all-read` | Command | [`inbox.open`](inbox.md) | — |
| `team/orbit-notify/command/open-bulletin` | Command | [`activity.open`](activity.md) | — |
| `team/orbit-notify/command/open-inbox` | Command | [`inbox.open`](inbox.md) | — |
| `team/orbit-notify/command/request-permission` | Command | [`notify.send-test`](notify.md) | — |
| `team/orbit-notify/command/resend-mentions` | Command | [`mention.resend`](mention.md) | — |
| `team/orbit-notify/command/retry-banners` | Command | [`notify.send-test`](notify.md) | — |
| `team/orbit-notify/command/send-test-banner` | Command | [`notify.send-test`](notify.md) | — |
| `team/orbit-notify/operation/notify.ack` | Operation | [`inbox.update`](inbox.md) | — |
| `team/orbit-notify/operation/notify.archive` | Operation | [`inbox.update`](inbox.md) | — |
| `team/orbit-notify/operation/notify.board` | Operation | [`message.list`](message.md) | — |
| `team/orbit-notify/operation/notify.get` | Operation | [`message.get`](message.md) | — |
| `team/orbit-notify/operation/notify.identities` | Operation | [`identity.list-agents`](identity.md) | — |
| `team/orbit-notify/operation/notify.list` | Operation | [`inbox.list`](inbox.md) | — |
| `team/orbit-notify/operation/notify.notice` | Operation | [`message.create`](message.md) | — |
| `team/orbit-notify/operation/notify.read` | Operation | [`inbox.update`](inbox.md) | — |
| `team/orbit-notify/operation/notify.resend` | Operation | [`mention.resend`](mention.md) | — |
| `team/orbit-notify/operation/notify.restore` | Operation | [`inbox.update`](inbox.md) | — |
| `team/orbit-notify/operation/notify.review` | Operation | [`review.hand-in`](review.md) | — |
| `team/orbit-notify/operation/notify.stats` | Operation | [`metrics.list`](metrics.md) | — |
| `team/orbit-notify/operation/notify.withdraw` | Operation | [`message.withdraw`](message.md) | — |
| `team/orbit-notify/record/<config>/plugins/orbit-notify/delivery/<device>/state.json` | Record | [`inbox.marks`](inbox.md) | — |
| `team/orbit-notify/record/Collaboration/records/notice-addresses/<uuid>.json` | Record | [`message.messages`](message.md) | — |
| `team/orbit-notify/record/Collaboration/records/notices/<uuid>.json` | Record | [`message.messages`](message.md) | — |
| `team/orbit-notify/setting/enabled` | Setting | [`notify.system-banners`](notify.md) | — |
| `team/orbit-notify/setting/foldMinutes` | Setting | [`notify.group-minutes`](notify.md) | — |
| `team/orbit-notify/setting/kinds.agent` | Setting | [`notify.agents`](notify.md) | — |
| `team/orbit-notify/setting/kinds.comment` | Setting | [`notify.comments`](notify.md) | — |
| `team/orbit-notify/setting/kinds.decision` | Setting | [`notify.decisions`](notify.md) | — |
| `team/orbit-notify/setting/kinds.edit` | Setting | [`notify.edits`](notify.md) | — |
| `team/orbit-notify/setting/kinds.mention` | Setting | [`notify.mentions`](notify.md) | — |
| `team/orbit-notify/setting/kinds.review` | Setting | [`notify.reviews`](notify.md) | — |
| `team/orbit-notify/setting/kinds.task` | Setting | [`notify.tasks`](notify.md) | — |
| `team/orbit-notify/setting/openIn` | Setting | [`detail.open-notes`](detail.md) | — |
| `team/orbit-notify/setting/previews` | Setting | [`notify.system-banners`](notify.md) | — |
| `team/orbit-notify/view/orbit-changes` | View | [`history.note`](history.md) | — |
| `team/orbit-notify/view/orbit-notify-bulletin` | View | [`activity.main`](activity.md) | — |
| `team/orbit-notify/view/orbit-notify-inbox` | View | [`inbox.main`](inbox.md) | — |
| `team/orbit-projects/command/bind-folder` | Command | Retired | In the dialog of the project or the menu of the folder. |
| `team/orbit-projects/command/clear-cache` | Command | Retired | Settings, Maintenance, Repair Orbit. |
| `team/orbit-projects/command/connect` | Command | Retired | Settings, GitHub. |
| `team/orbit-projects/command/open` | Command | [`forge.open`](forge.md) | — |
| `team/orbit-projects/command/publish` | Command | [`forge.publish-note`](forge.md) | — |
| `team/orbit-projects/command/refresh` | Command | Retired | The projects view stays fresh; it has Reload inside. |
| `team/orbit-projects/operation/projects.list` | Operation | [`project.list`](project.md) | — |
| `team/orbit-projects/operation/projects.set` | Operation | [`project.connect`](project.md) | — |
| `team/orbit-projects/operation/projects.status` | Operation | [`project.list`](project.md) | — |
| `team/orbit-projects/record/Collaboration/records/publications/<uuid>.json` | Record | [`forge.publications`](forge.md) | — |
| `team/orbit-projects/record/Tools/obsidian/projects.json` | Record | [`project.projects`](project.md) | — |
| `team/orbit-projects/setting/apiBase` | Setting | [`forge.api-address`](forge.md) | — |
| `team/orbit-projects/setting/source` | Setting | [`forge.auth-source`](forge.md) | — |
| `team/orbit-projects/view/orbit-projects` | View | [`forge.github`](forge.md) | — |
| `team/orbit-split-explorer/command/move-to-agent` | Command | [`split.move-to-agent`](split.md) | — |
| `team/orbit-split-explorer/command/move-to-folder` | Command | [`split.open-folder-picker`](split.md) | — |
| `team/orbit-split-explorer/command/move-to-human` | Command | [`split.move-to-human`](split.md) | — |
| `team/orbit-split-explorer/command/save-split` | Command | [`split.create-snapshot`](split.md) | — |
| `team/orbit-split-explorer/command/show-agent-section` | Command | [`split.open-agent`](split.md) | — |
| `team/orbit-split-explorer/command/show-audits` | Command | [`split.toggle-agent-notes`](split.md) | — |
| `team/orbit-split-explorer/command/show-history` | Command | [`split.open-history`](split.md) | — |
| `team/orbit-split-explorer/command/show-records` | Command | [`split.toggle-logs`](split.md) | — |
| `team/orbit-split-explorer/command/show-review` | Command | [`review.open-list`](review.md) | — |
| `team/orbit-split-explorer/command/toggle-section-agent` | Command | [`split.toggle-agent`](split.md) | — |
| `team/orbit-split-explorer/command/toggle-section-middle` | Command | [`split.toggle-middle`](split.md) | — |
| `team/orbit-split-explorer/command/toggle-section-upper` | Command | [`split.toggle-upper`](split.md) | — |
| `team/orbit-split-explorer/command/toggle-unified-view` | Command | [`split.toggle-unified`](split.md) | — |
| `team/orbit-split-explorer/command/undo-last-change` | Command | [`split.undo-last-change`](split.md) | — |
| `team/orbit-split-explorer/record/.split-explorer` | Record | [`split.vault-rules`](split.md) | — |
| `team/orbit-split-explorer/setting/archive` | Setting | [`lifecycle.archive-folder`](lifecycle.md) | — |
| `team/orbit-split-explorer/setting/hidden` | Setting | [`split.hidden-exceptions`](split.md) | — |
| `team/orbit-split-explorer/setting/hiddenExtensions` | Setting | [`split.hidden-extensions`](split.md) | — |
| `team/orbit-split-explorer/setting/hiddenSection` | Setting | [`split.hidden-section`](split.md) | — |
| `team/orbit-split-explorer/setting/history` | Setting | [`split.keep-history`](split.md) | — |
| `team/orbit-split-explorer/setting/language` | Setting | [`ui.language`](ui.md) | — |
| `team/orbit-split-explorer/setting/layout` | Setting | [`split.layout`](split.md) | — |
| `team/orbit-split-explorer/setting/memberRoot` | Setting | [`identity.member-folder`](identity.md) | — |
| `team/orbit-split-explorer/setting/moves` | Setting | [`split.default-move-scope`](split.md) | — |
| `team/orbit-split-explorer/setting/newestFirst` | Setting | [`split.newest-first`](split.md) | — |
| `team/orbit-split-explorer/setting/property` | Setting | [`split.section-property`](split.md) | — |
| `team/orbit-split-explorer/setting/rules` | Setting | [`split.device-rules`](split.md) | — |
| `team/orbit-split-explorer/setting/showHidden` | Setting | [`split.show-hidden`](split.md) | — |
| `team/orbit-split-explorer/setting/splitActive` | Setting | [`split.layout`](split.md) | — |
| `team/orbit-split-explorer/view/split-explorer-agent` | View | [`split.previous-agent`](split.md) | — |
| `team/orbit-split-explorer/view/split-explorer-middle` | View | [`split.previous-middle`](split.md) | — |
| `team/orbit-sync/command/apply-team-layout` | Command | Retired | Settings, Team, The team's layout. |
| `team/orbit-sync/command/clean-up` | Command | Retired | Settings, Maintenance, Repair Orbit. |
| `team/orbit-sync/command/open-status` | Command | [`sync.open`](sync.md) | — |
| `team/orbit-sync/command/pause-sync` | Command | [`sync.pause`](sync.md) | — |
| `team/orbit-sync/command/resume-sync` | Command | [`sync.resume`](sync.md) | — |
| `team/orbit-sync/command/sync-now` | Command | [`sync.run`](sync.md) | — |
| `team/orbit-sync/event/orbit-sync:changed` | Signal | [`sync.changed`](sync.md) | — |
| `team/orbit-sync/operation/sync.deletions` | Operation | [`guard.deletions`](guard.md) | — |
| `team/orbit-sync/operation/sync.now` | Operation | [`sync.now`](sync.md) | — |
| `team/orbit-sync/operation/sync.pause` | Operation | [`sync.pause`](sync.md) | — |
| `team/orbit-sync/operation/sync.resume` | Operation | [`sync.resume`](sync.md) | — |
| `team/orbit-sync/operation/sync.signers` | Operation | [`guard.pin-signers`](guard.md) | — |
| `team/orbit-sync/operation/sync.status` | Operation | [`sync.status`](sync.md) | — |
| `team/orbit-sync/record/.git/orbit-sync.pause` | Record | [`sync.stops`](sync.md) | — |
| `team/orbit-sync/record/.git/orbit-sync/signers-pin.json` | Record | [`guard.signer-pin`](guard.md) | — |
| `team/orbit-sync/record/<config>/plugins/orbit-sync/device.json` | Record | [`sync.decisions`](sync.md) | — |
| `team/orbit-sync/record/Collaboration/state/conflicts/<uuid>.json` | Record | [`sync.conflicts`](sync.md) | — |
| `team/orbit-sync/record/Tools/obsidian/layout.json` | Record | [`layout.team-template`](layout.md) | — |
| `team/orbit-sync/record/Tools/obsidian/protection.json` | Record | [`guard.protected`](guard.md) | — |
| `team/orbit-sync/record/Tools/obsidian/sync.json` | Record | [`guard.maintainers`](guard.md) | — |
| `team/orbit-sync/setting/branch` | Setting | [`git.branch`](git.md) | — |
| `team/orbit-sync/setting/enabled` | Setting | [`sync.method`](sync.md) | — |
| `team/orbit-sync/setting/fetchSeconds` | Setting | [`git.check-interval`](git.md) | — |
| `team/orbit-sync/setting/gitBinary` | Setting | [`git.program`](git.md) | — |
| `team/orbit-sync/setting/keepsAppearance` | Setting | [`config.keep-own-appearance`](config.md) | — |
| `team/orbit-sync/setting/letObsidianGit` | Setting | [`git.runner`](git.md) | — |
| `team/orbit-sync/setting/protection.privateFolder` | Setting | [`guard.private-folder`](guard.md) | — |
| `team/orbit-sync/setting/remoteHeadProbe` | Setting | [`git.ask-github-first`](git.md) | — |
| `team/orbit-tweet-card/command/line-card-menu` | Command | [`card.open-menu`](card.md) | — |
| `team/orbit-tweet-card/command/refresh-cards` | Command | [`card.refresh`](card.md) | — |
| `team/orbit-tweet-card/command/toggle-line-card` | Command | [`card.toggle`](card.md) | — |
| `team/orbit-tweet-card/operation/cards.refresh` | Operation | [`card.refresh`](card.md) | — |
| `team/orbit-tweet-card/operation/cards.resize` | Operation | [`card.update`](card.md) | — |
| `team/orbit-tweet-card/operation/cards.switch` | Operation | [`card.update`](card.md) | — |
| `team/orbit-tweet-card/record/<config>/plugins/orbit-tweet-card/cache.json` | Record | [`card.cache`](card.md) | — |
| `team/orbit-tweet-card/setting/align` | Setting | [`card.align`](card.md) | — |
| `team/orbit-tweet-card/setting/blurSensitive` | Setting | [`card.x-cover-sensitive`](card.md) | — |
| `team/orbit-tweet-card/setting/cacheSize` | Setting | [`card.cache-limit`](card.md) | — |
| `team/orbit-tweet-card/setting/dateStyle` | Setting | [`card.date-format`](card.md) | — |
| `team/orbit-tweet-card/setting/density` | Setting | [`card.density`](card.md) | — |
| `team/orbit-tweet-card/setting/language` | Setting | [`ui.language`](ui.md) | — |
| `team/orbit-tweet-card/setting/livePreview` | Setting | [`card.show-in`](card.md) | — |
| `team/orbit-tweet-card/setting/mediaHeight` | Setting | [`card.media-height`](card.md) | — |
| `team/orbit-tweet-card/setting/namedLinks` | Setting | [`card.named-links`](card.md) | — |
| `team/orbit-tweet-card/setting/offline` | Setting | [`card.fetch-online`](card.md) | — |
| `team/orbit-tweet-card/setting/pasteLinks` | Setting | [`card.paste-as-card`](card.md) | — |
| `team/orbit-tweet-card/setting/playInline` | Setting | [`card.x-play-here`](card.md) | — |
| `team/orbit-tweet-card/setting/readingView` | Setting | [`card.show-in`](card.md) | — |
| `team/orbit-tweet-card/setting/refreshHours` | Setting | [`card.refresh-hours`](card.md) | — |
| `team/orbit-tweet-card/setting/scheme` | Setting | [`card.color-scheme`](card.md) | — |
| `team/orbit-tweet-card/setting/showMedia` | Setting | [`card.x-media`](card.md) | — |
| `team/orbit-tweet-card/setting/showMetrics` | Setting | [`card.x-counts`](card.md) | — |
| `team/orbit-tweet-card/setting/showNotes` | Setting | [`card.x-community-notes`](card.md) | — |
| `team/orbit-tweet-card/setting/showPreviews` | Setting | [`card.x-previews`](card.md) | — |
| `team/orbit-tweet-card/setting/showQuotes` | Setting | [`card.x-quotes`](card.md) | — |
| `team/orbit-tweet-card/setting/showReplyTo` | Setting | [`card.x-reply-to`](card.md) | — |
| `team/orbit-tweet-card/setting/skipArchive` | Setting | [`card.show-in-archive`](card.md) | — |
| `team/orbit-tweet-card/setting/width` | Setting | [`card.width`](card.md) | — |
| `team/orbit-tweet-card/view/settings:orbit-tweet-card` | settings | [`card.kept`](card.md) | — |

## Retired settings

| Edition | Plugin | Key | Fate |
| --- | --- | --- | --- |
| Team and Personal | `orbit-board` | `projectRoot` | Stored as record |
| Team and Personal | `orbit-notify` | `schema` | Stored as state |
| Team and Personal | `orbit-split-explorer` | `labels` | Decided by Orbit |
| Team and Personal | `orbit-split-explorer` | `position` | Decided by Orbit |
| Team and Personal | `orbit-split-explorer` | `switcher` | Stored as record |
| Personal | `orbit-board` | `view.choiceScope` | Remembered by view |
| Personal | `orbit-board` | `view.todos` | Remembered by view |
| Personal | `orbit-board` | `view.waiting` | Remembered by view |
| Personal | `orbit-pdf` | `avoidBreaks` | Remembered by view |
| Personal | `orbit-pdf` | `breakBefore` | Remembered by view |
| Personal | `orbit-pdf` | `cjkFont` | Remembered by view |
| Personal | `orbit-pdf` | `customHeight` | Remembered by view |
| Personal | `orbit-pdf` | `customWidth` | Remembered by view |
| Personal | `orbit-pdf` | `expandCallouts` | Remembered by view |
| Personal | `orbit-pdf` | `fitWide` | Remembered by view |
| Personal | `orbit-pdf` | `fontFamily` | Remembered by view |
| Personal | `orbit-pdf` | `fontSize` | Remembered by view |
| Personal | `orbit-pdf` | `footerCenter` | Remembered by view |
| Personal | `orbit-pdf` | `footerLeft` | Remembered by view |
| Personal | `orbit-pdf` | `footerRight` | Remembered by view |
| Personal | `orbit-pdf` | `headerCenter` | Remembered by view |
| Personal | `orbit-pdf` | `headerLeft` | Remembered by view |
| Personal | `orbit-pdf` | `headerRight` | Remembered by view |
| Personal | `orbit-pdf` | `hfFontSize` | Remembered by view |
| Personal | `orbit-pdf` | `includeTitle` | Remembered by view |
| Personal | `orbit-pdf` | `internalLinks` | Remembered by view |
| Personal | `orbit-pdf` | `landscape` | Remembered by view |
| Personal | `orbit-pdf` | `lastDir` | Stored as state |
| Personal | `orbit-pdf` | `margin` | Remembered by view |
| Personal | `orbit-pdf` | `marginBottom` | Remembered by view |
| Personal | `orbit-pdf` | `marginLeft` | Remembered by view |
| Personal | `orbit-pdf` | `marginRight` | Remembered by view |
| Personal | `orbit-pdf` | `marginTop` | Remembered by view |
| Personal | `orbit-pdf` | `multiMode` | Remembered by view |
| Personal | `orbit-pdf` | `openAfterExport` | Remembered by view |
| Personal | `orbit-pdf` | `outline` | Remembered by view |
| Personal | `orbit-pdf` | `pageBackground` | Remembered by view |
| Personal | `orbit-pdf` | `pageSize` | Remembered by view |
| Personal | `orbit-pdf` | `scale` | Remembered by view |
| Personal | `orbit-pdf` | `showProperties` | Remembered by view |
| Personal | `orbit-pdf` | `theme` | Remembered by view |
| Personal | `orbit-pdf` | `usePrintStyles` | Remembered by view |
| Personal | `orbit-pdf` | `wrapCode` | Remembered by view |
| Personal | `orbit-pdf` | `zoomMode` | Remembered by view |
| Personal | `orbit-personal` | `comments.showResolved` | Remembered by view |
| Personal | `orbit-personal` | `guide` | Stored as state |
| Personal | `orbit-personal` | `textWidthSliderLength` | Decided by Orbit |
| Team | `orbit-board` | `archivedOpen` | Remembered by view |
| Team | `orbit-board` | `compactMentions` | Removed |
| Team | `orbit-board` | `density` | Remembered automatically |
| Team | `orbit-board` | `directions` | Remembered by view |
| Team | `orbit-board` | `fields` | Remembered by view |
| Team | `orbit-board` | `groupBy` | Remembered automatically |
| Team | `orbit-board` | `includeBroadcast` | Remembered by view |
| Team | `orbit-board` | `layout` | Remembered automatically |
| Team | `orbit-board` | `postsKind` | Remembered by view |
| Team | `orbit-board` | `postsStatus` | Remembered by view |
| Team | `orbit-board` | `scope.maxFileBytes` | Decided by Orbit |
| Team | `orbit-board` | `scope.maxFiles` | Decided by Orbit |
| Team | `orbit-board` | `showCanceled` | Remembered automatically |
| Team | `orbit-board` | `showDone` | Remembered automatically |
| Team | `orbit-board` | `showSecondary` | Remembered automatically |
| Team | `orbit-board` | `sorts` | Remembered by view |
| Team | `orbit-identity` | `decisionFormat` | Decided by Orbit |
| Team | `orbit-identity` | `defaultFolder` | Decided by Orbit |
| Team | `orbit-identity` | `enableFolderAttribution` | Removed |
| Team | `orbit-identity` | `storeLayout` | Decided by Orbit |
| Team | `orbit-identity` | `textWidthSliderLength` | Decided by Orbit |
| Team | `orbit-notify` | `actors` | Stored as state |
| Team | `orbit-notify` | `bulletinOnStart` | Remembered automatically |
| Team | `orbit-notify` | `check` | Stored as state |
| Team | `orbit-notify` | `threadFoldMinutes` | Decided by Orbit |
| Team | `orbit-projects` | `lastProject` | Stored as state |
| Team | `orbit-projects` | `openIn` | Remembered automatically |
| Team | `orbit-projects` | `projects.json` | Stored as record |
| Team | `orbit-split-explorer` | `author` | Removed |
| Team | `orbit-sync` | `obsidianGit` | Stored as state |
| Team | `orbit-sync` | `signersPin` | Stored as record |
| Team | `orbit-sync` | `sync.json:plugins.*.defaults` | Merged into `config.team-policy` |
| Team | `orbit-sync` | `sync.json:plugins.*.keys` | Merged into `config.team-policy` |
| Team | `orbit-sync` | `sync.json:plugins.*.local` | Merged into `config.team-policy` |
| Team | `orbit-sync` | `sync.json:plugins.*.policy` | Merged into `config.team-policy` |
| Team | `orbit-sync` | `sync.json:startup` | Stored as record |
| Team | `orbit-sync` | `upstream` | Stored as state |

## Feature mappings

| Previous origin | Now |
| --- | --- |
| `content/card.agent` | [`card.agent`](card.md) |
| `content/card.cache` | [`card.cache`](card.md) |
| `content/card.diagnostics` | [`card.diagnostics`](card.md) |
| `content/card.github` | [`card.github`](card.md) |
| `content/card.github-private` | [`card.github-private`](card.md) |
| `content/card.language` | [`card.language`](card.md) |
| `content/card.link-rule` | [`card.link-rule`](card.md) |
| `content/card.load-policy` | [`card.load-policy`](card.md) |
| `content/card.look` | [`card.look`](card.md) |
| `content/card.menu` | [`card.menu`](card.md) |
| `content/card.offline` | [`card.offline`](card.md) |
| `content/card.paste` | [`card.paste`](card.md) |
| `content/card.refresh` | [`card.refresh`](card.md) |
| `content/card.refused-reason` | [`card.refused-reason`](card.md) |
| `content/card.respect-rules` | [`card.respect-rules`](card.md) |
| `content/card.safe-fetch` | [`card.safe-fetch`](card.md) |
| `content/card.show` | [`card.show`](card.md) |
| `content/card.skip-archive` | [`card.skip-archive`](card.md) |
| `content/card.team-settings` | [`card.team-settings`](card.md) |
| `content/card.web` | [`card.web`](card.md) |
| `content/card.width` | [`card.width`](card.md) |
| `content/card.x-article` | [`card.x-article`](card.md) |
| `content/card.x-fetch` | [`card.x-fetch`](card.md) |
| `content/card.x-post` | [`card.x-post`](card.md) |
| `content/component.choice-block` | [`component.decision-block`](component.md) |
| `content/component.vote-block` | [`component.decision-block`](component.md) |
| `content/diagram.buttons` | [`diagram.buttons`](diagram.md) |
| `content/diagram.cache` | [`diagram.cache`](diagram.md) |
| `content/diagram.check` | [`diagram.check`](diagram.md) |
| `content/diagram.classes` | [`diagram.classes`](diagram.md) |
| `content/diagram.copy-any-image` | [`diagram.copy-any-image`](diagram.md) |
| `content/diagram.copy-image` | [`diagram.copy-image`](diagram.md) |
| `content/diagram.diagnostics` | [`diagram.diagnostics`](diagram.md) |
| `content/diagram.fit` | [`diagram.fit`](diagram.md) |
| `content/diagram.folders` | [`diagram.folders`](diagram.md) |
| `content/diagram.full-view` | [`diagram.full-view`](diagram.md) |
| `content/diagram.heatmap` | [`diagram.heatmap`](diagram.md) |
| `content/diagram.language` | Retired |
| `content/diagram.lazy` | [`diagram.lazy`](diagram.md) |
| `content/diagram.mermaid-114` | Retired |
| `content/diagram.no-trace` | [`diagram.no-trace`](diagram.md) |
| `content/diagram.old-crop` | Retired |
| `content/diagram.pele` | [`diagram.pele`](diagram.md) |
| `content/diagram.redraw` | [`diagram.settings`](diagram.md) |
| `content/diagram.team-settings` | [`diagram.team-settings`](diagram.md) |
| `content/diagram.theme` | [`diagram.theme`](diagram.md) |
| `content/docmodel.block-id` | [`docmodel.block-id`](docmodel.md) |
| `content/docmodel.block-parse` | [`docmodel.block-parse`](docmodel.md) |
| `content/docmodel.block-tree` | [`docmodel.block-parse`](docmodel.md) |
| `content/docmodel.excerpt` | [`docmodel.excerpt`](docmodel.md) |
| `content/docmodel.render-guard` | [`docmodel.render-guard`](docmodel.md) |
| `content/docmodel.safe-render` | [`docmodel.safe-render`](docmodel.md) |
| `content/docmodel.structure-cache` | [`docmodel.block-parse`](docmodel.md) |
| `content/document.agent-create` | [`document.agent-create-update`](document.md) |
| `content/document.auto-attribution` | [`document.auto-attribution`](document.md) |
| `content/document.create-attributed` | [`document.create-attributed`](document.md) |
| `content/document.links-follow` | [`document.links-follow`](document.md) |
| `content/document.move-tracking` | [`document.move-tracking`](document.md) |
| `content/document.pulled-renames` | [`document.pulled-renames`](document.md) |
| `content/document.state` | [`document.lifecycle-status`](document.md) |
| `content/editor.agent-insert` | [`docmodel.insert`](docmodel.md) |
| `content/editor.composer` | [`editor.composer`](editor.md) |
| `content/editor.live-field` | [`editor.live-field`](editor.md) |
| `content/editor.live-field-fallback` | [`editor.live-field-fallback`](editor.md) |
| `content/editor.paste-in-field` | [`editor.paste-in-field`](editor.md) |
| `content/editor.submit-keys` | [`editor.submit-keys`](editor.md) |
| `content/editor.undo-own` | [`docmodel.undo-own`](docmodel.md) |
| `content/export.clean-text` | [`export.redact`](export.md) |
| `content/export.pdf-batch` | [`export.pdf-batch`](export.md) |
| `content/export.pdf-css` | [`export.pdf-css`](export.md) |
| `content/export.pdf-dialog` | [`export.pdf-dialog`](export.md) |
| `content/export.pdf-engine` | [`export.pdf-engine`](export.md) |
| `content/export.pdf-fonts` | [`export.pdf-fonts`](export.md) |
| `content/export.pdf-header` | [`export.pdf-header`](export.md) |
| `content/export.pdf-links` | [`export.pdf-links`](export.md) |
| `content/export.pdf-paper` | [`export.pdf-paper`](export.md) |
| `content/export.pdf-properties` | [`export.pdf-properties`](export.md) |
| `content/export.pdf-quick` | [`export.pdf-quick`](export.md) |
| `content/export.pdf-replace` | [`export.pdf-replace`](export.md) |
| `content/export.pdf-standalone` | Retired |
| `content/export.publish-issue` | [`forge.publish-issue`](forge.md) |
| `content/export.publish-page` | [`forge.publish-pr`](forge.md) |
| `content/export.publish-record` | [`forge.publish-record`](forge.md) |
| `content/export.published-list` | [`forge.published-list`](forge.md) |
| `content/lint.conflict-guard` | [`lint.conflict-guard`](lint.md) |
| `content/property.edit-credit` | [`property.edit-credit`](property.md) |
| `content/property.model` | [`property.model`](property.md) |
| `content/property.normalize-all` | [`property.normalize-all`](property.md) |
| `content/property.normalize-note` | [`property.normalize-note`](property.md) |
| `content/property.people-fields` | [`property.people-fields`](property.md) |
| `content/property.safe-edit` | [`property.safe-edit`](property.md) |
| `content/property.tidy-choices` | [`property.tidy-choices`](property.md) |
| `content/property.transfer-owner` | [`property.transfer-owner`](property.md) |
| `content/property.type-names` | [`property.type-names`](property.md) |
| `content/property.undo` | [`property.undo`](property.md) |
| `discuss/access.comment-moderation` | [`access.admin-threads`](access.md) |
| `discuss/activity.aggregate` | [`activity.aggregate`](activity.md) |
| `discuss/activity.delivery-retry` | [`activity.delivery-retry`](activity.md) |
| `discuss/activity.edit-notifications` | [`activity.edit-notifications`](activity.md) |
| `discuss/activity.filters` | [`activity.filters`](activity.md) |
| `discuss/activity.history-catchup` | [`activity.history-catchup`](activity.md) |
| `discuss/activity.outside-feed` | [`activity.outside-feed`](activity.md) |
| `discuss/activity.partial-history` | [`activity.partial-history`](activity.md) |
| `discuss/activity.personal-log` | [`activity.personal-log`](activity.md) |
| `discuss/activity.personal-source` | [`activity.personal-source`](activity.md) |
| `discuss/activity.personal-timeline` | [`activity.timeline`](activity.md) |
| `discuss/activity.retired-startup` | [`activity.startup`](activity.md) |
| `discuss/activity.startup` | [`activity.startup`](activity.md) |
| `discuss/activity.timeline` | [`activity.timeline`](activity.md) |
| `discuss/activity.visit` | [`activity.visit`](activity.md) |
| `discuss/agent.notification-attribution` | [`agent.notification-attribution`](agent.md) |
| `discuss/anchor.cached-locations` | [`anchor.restart`](anchor.md) |
| `discuss/anchor.compare` | [`anchor.compare`](anchor.md) |
| `discuss/anchor.confirm-move` | [`anchor.share-step`](anchor.md) |
| `discuss/anchor.detached` | [`anchor.not-found`](anchor.md) |
| `discuss/anchor.device-hints` | [`anchor.share-step`](anchor.md) |
| `discuss/anchor.editor-choice` | [`anchor.choose-again`](anchor.md) |
| `discuss/anchor.history-work` | [`anchor.follow-versions`](anchor.md) |
| `discuss/anchor.late-quote` | [`anchor.agent-read`](anchor.md) |
| `discuss/anchor.live-motion` | [`anchor.follow-typing`](anchor.md) |
| `discuss/anchor.long-range` | [`anchor.long-range`](anchor.md) |
| `discuss/anchor.personal-history-retry` | [`anchor.follow-versions`](anchor.md) |
| `discuss/anchor.quote-context` | [`anchor.find`](anchor.md) |
| `discuss/anchor.reselect` | [`anchor.choose-again`](anchor.md) |
| `discuss/anchor.retired-reattach` | [`anchor.choose-again`](anchor.md) |
| `discuss/anchor.structure` | [`anchor.find`](anchor.md) |
| `discuss/anchor.version-follow` | [`anchor.follow-versions`](anchor.md) |
| `discuss/board.discussions` | [`comment.all-threads`](comment.md) |
| `discuss/board.mention-requests` | [`inbox.mentions-view`](inbox.md) |
| `discuss/board.shared-activity` | [`ui.places`](ui.md) |
| `discuss/calendar.agent-reminders` | [`calendar.acknowledge`](calendar.md) |
| `discuss/calendar.choice-revisit` | [`calendar.choice-revisit`](calendar.md) |
| `discuss/calendar.reminder-rules` | [`calendar.reminders`](calendar.md) |
| `discuss/comment.agent-author` | [`comment.authorship`](comment.md) |
| `discuss/comment.agent-select` | [`comment.agent-read`](comment.md) |
| `discuss/comment.agent-write` | [`comment.agent-write`](comment.md) |
| `discuss/comment.authorship` | [`comment.authorship`](comment.md) |
| `discuss/comment.body-fold` | [`comment.long-text`](comment.md) |
| `discuss/comment.bridge-add` | [`comment.send-once`](comment.md) |
| `discuss/comment.bridge-basic` | [`comment.agent-read`](comment.md) |
| `discuss/comment.bridge-errors` | [`comment.agent-write`](comment.md) |
| `discuss/comment.close-object` | [`comment.resolve`](comment.md) |
| `discuss/comment.conflicting-edits` | [`comment.edit`](comment.md) |
| `discuss/comment.copy` | [`comment.copy`](comment.md) |
| `discuss/comment.draft-handoff` | [`comment.drafts`](comment.md) |
| `discuss/comment.draft-replay` | [`comment.send-once`](comment.md) |
| `discuss/comment.draft-target` | [`comment.drafts`](comment.md) |
| `discuss/comment.edit-own` | [`comment.edit`](comment.md) |
| `discuss/comment.held-records` | [`comment.unreadable`](comment.md) |
| `discuss/comment.host-api` | [`comment.in-item`](comment.md) |
| `discuss/comment.keep-drafts` | [`comment.drafts`](comment.md) |
| `discuss/comment.live-markdown` | [`comment.reply`](comment.md) |
| `discuss/comment.live-refresh` | [`comment.side-view`](comment.md) |
| `discuss/comment.margin` | [`comment.margin`](comment.md) |
| `discuss/comment.margin-fold` | [`comment.margin`](comment.md) |
| `discuss/comment.margin-settings` | [`comment.margin`](comment.md) |
| `discuss/comment.margin-tools` | [`comment.margin`](comment.md) |
| `discuss/comment.note-lifecycle` | [`comment.follow-note`](comment.md) |
| `discuss/comment.note-scope` | [`comment.write`](comment.md) |
| `discuss/comment.object-discussion` | [`comment.in-item`](comment.md) |
| `discuss/comment.older-resolved` | [`comment.side-view`](comment.md) |
| `discuss/comment.page-actions` | [`comment.side-view`](comment.md) |
| `discuss/comment.personal-events` | [`comment.unreadable`](comment.md) |
| `discuss/comment.popover` | [`comment.margin`](comment.md) |
| `discuss/comment.provider` | Retired |
| `discuss/comment.purge-receipt` | [`comment.delete`](comment.md) |
| `discuss/comment.quote` | [`comment.long-text`](comment.md) |
| `discuss/comment.react` | [`comment.react`](comment.md) |
| `discuss/comment.read-deleted` | [`comment.agent-read`](comment.md) |
| `discuss/comment.read-redaction` | [`comment.agent-read`](comment.md) |
| `discuss/comment.reading-boundaries` | [`comment.exact-selection`](comment.md) |
| `discuss/comment.reading-selection` | [`comment.write`](comment.md) |
| `discuss/comment.recover-edit` | [`comment.edit`](comment.md) |
| `discuss/comment.relevance` | [`inbox.comment-relevance`](inbox.md) |
| `discuss/comment.reload-guard` | [`comment.drafts`](comment.md) |
| `discuss/comment.replies` | [`comment.reply`](comment.md) |
| `discuss/comment.resolve` | [`comment.resolve`](comment.md) |
| `discuss/comment.retired-sidebar` | Retired |
| `discuss/comment.retry-receipt` | [`comment.send-once`](comment.md) |
| `discuss/comment.retry-send` | [`comment.send-once`](comment.md) |
| `discuss/comment.reveal` | [`comment.jump`](comment.md) |
| `discuss/comment.ribbon` | [`comment.side-view`](comment.md) |
| `discuss/comment.sidebar` | [`comment.side-view`](comment.md) |
| `discuss/comment.sidebar-filters` | [`comment.find`](comment.md) |
| `discuss/comment.soft-delete` | [`comment.delete`](comment.md) |
| `discuss/comment.source-capture` | [`comment.exact-selection`](comment.md) |
| `discuss/comment.source-selection` | [`comment.write`](comment.md) |
| `discuss/comment.structure-select` | [`comment.write`](comment.md) |
| `discuss/comment.task-projection` | [`task.comments-copy`](task.md) |
| `discuss/comment.thread-read` | [`comment.agent-read`](comment.md) |
| `discuss/comment.underline` | [`comment.marks`](comment.md) |
| `discuss/comment.whole-document` | [`comment.write`](comment.md) |
| `discuss/config.comment-policy` | [`config.team-policy`](config.md) |
| `discuss/conflict.inbox` | [`sync.conflict-todo`](sync.md) |
| `discuss/dashboard.active-folders` | [`metrics.active-folders`](metrics.md) |
| `discuss/dashboard.agent-writing` | [`metrics.agent-writing`](metrics.md) |
| `discuss/dashboard.attachments` | [`metrics.attachments`](metrics.md) |
| `discuss/dashboard.bulk-writing` | [`metrics.bulk-writing`](metrics.md) |
| `discuss/dashboard.chart-table` | [`metrics.chart-table`](metrics.md) |
| `discuss/dashboard.collaboration` | [`metrics.collaboration`](metrics.md) |
| `discuss/dashboard.comment-count` | [`metrics.comment-count`](metrics.md) |
| `discuss/dashboard.commits` | [`metrics.commits`](metrics.md) |
| `discuss/dashboard.completed` | [`metrics.completed`](metrics.md) |
| `discuss/dashboard.daily` | [`metrics.daily`](metrics.md) |
| `discuss/dashboard.day-focus` | [`metrics.day-focus`](metrics.md) |
| `discuss/dashboard.decisions` | [`metrics.decisions`](metrics.md) |
| `discuss/dashboard.folder-links` | [`metrics.folder-links`](metrics.md) |
| `discuss/dashboard.heatmap` | [`metrics.heatmap`](metrics.md) |
| `discuss/dashboard.hours` | [`metrics.hours`](metrics.md) |
| `discuss/dashboard.keywords` | [`metrics.keywords`](metrics.md) |
| `discuss/dashboard.layout` | [`metrics.layout`](metrics.md) |
| `discuss/dashboard.member-scope` | [`metrics.member-scope`](metrics.md) |
| `discuss/dashboard.notification-count` | [`metrics.notification-count`](metrics.md) |
| `discuss/dashboard.outside-words` | [`metrics.outside-words`](metrics.md) |
| `discuss/dashboard.overview` | [`metrics.overview`](metrics.md) |
| `discuss/dashboard.pages` | [`metrics.pages`](metrics.md) |
| `discuss/dashboard.personal-changes` | [`metrics.personal-changes`](metrics.md) |
| `discuss/dashboard.personal-reviews` | [`metrics.personal-reviews`](metrics.md) |
| `discuss/dashboard.ranking` | [`metrics.ranking`](metrics.md) |
| `discuss/dashboard.score` | [`metrics.score`](metrics.md) |
| `discuss/dashboard.score-breakdown` | [`metrics.score`](metrics.md) |
| `discuss/dashboard.sources` | [`metrics.sources`](metrics.md) |
| `discuss/dashboard.statistics` | [`metrics.statistics`](metrics.md) |
| `discuss/dashboard.trend` | [`metrics.trend`](metrics.md) |
| `discuss/dashboard.words` | [`metrics.words`](metrics.md) |
| `discuss/decision.vote-reminders` | [`decision.reminders`](decision.md) |
| `discuss/detail.inbox-object` | [`detail.item`](detail.md) |
| `discuss/detail.notify-navigation` | [`detail.place`](detail.md) |
| `discuss/detail.notify-open-mode` | [`detail.open-mode`](detail.md) |
| `discuss/forge.pull-request-alerts` | [`forge.alerts`](forge.md) |
| `discuss/history.comment-markers` | [`history.comment-versions`](history.md) |
| `discuss/history.highlight-diff` | [`history.highlight-diff`](history.md) |
| `discuss/history.late-edits` | [`history.since-last-look`](history.md) |
| `discuss/history.note-changes` | [`history.note-timeline`](history.md) |
| `discuss/inbox.account-marks` | [`inbox.account-marks`](inbox.md) |
| `discuss/inbox.activity-read` | [`inbox.todo-read`](inbox.md) |
| `discuss/inbox.agent-ack` | [`inbox.agent-ack`](inbox.md) |
| `discuss/inbox.agent-list` | [`inbox.agent-list`](inbox.md) |
| `discuss/inbox.agent-organize` | [`inbox.agent-organize`](inbox.md) |
| `discuss/inbox.auto-settle` | [`inbox.auto-settle`](inbox.md) |
| `discuss/inbox.badge` | [`inbox.badge`](inbox.md) |
| `discuss/inbox.board-counts` | [`inbox.board-counts`](inbox.md) |
| `discuss/inbox.cached-view` | [`inbox.cached-view`](inbox.md) |
| `discuss/inbox.diagnostics` | [`inbox.diagnostics`](inbox.md) |
| `discuss/inbox.excerpts` | [`inbox.excerpts`](inbox.md) |
| `discuss/inbox.identity-change` | Retired |
| `discuss/inbox.integration` | [`inbox.integration`](inbox.md) |
| `discuss/inbox.local-reminder-status` | [`calendar.reminders`](calendar.md) |
| `discuss/inbox.mentions` | [`inbox.mentions-view`](inbox.md) |
| `discuss/inbox.new-rows` | [`inbox.stability`](inbox.md) |
| `discuss/inbox.note-lifecycle` | Retired |
| `discuss/inbox.open` | [`inbox.open`](inbox.md) |
| `discuss/inbox.pane-size` | Retired |
| `discuss/inbox.personal-agent-comments` | [`inbox.comment-relevance`](inbox.md) |
| `discuss/inbox.personal-agent-report` | [`inbox.agent-report`](inbox.md) |
| `discuss/inbox.personal-flush` | Retired |
| `discuss/inbox.personal-mark-all` | [`inbox.todo-read`](inbox.md) |
| `discuss/inbox.personal-review-marks` | Retired |
| `discuss/inbox.personal-tabs` | [`inbox.open`](inbox.md) |
| `discuss/inbox.progress` | [`inbox.progress`](inbox.md) |
| `discuss/inbox.providers` | Retired |
| `discuss/inbox.quit-flush` | Retired |
| `discuss/inbox.read-versions` | [`inbox.read-versions`](inbox.md) |
| `discuss/inbox.reminder-ack` | [`inbox.account-marks`](inbox.md) |
| `discuss/inbox.reminder-dialog` | [`calendar.dialog`](calendar.md) |
| `discuss/inbox.reminder-import` | [`inbox.reminder-import`](inbox.md) |
| `discuss/inbox.reply` | [`inbox.reply`](inbox.md) |
| `discuss/inbox.retired-date-groups` | [`activity.filters`](activity.md) |
| `discuss/inbox.retired-mention-todo` | [`inbox.mentions-view`](inbox.md) |
| `discuss/inbox.review-actions` | [`inbox.review-actions`](inbox.md) |
| `discuss/inbox.sections` | [`inbox.open`](inbox.md) |
| `discuss/inbox.snooze` | [`inbox.snooze`](inbox.md) |
| `discuss/inbox.task-card` | [`inbox.task-card`](inbox.md) |
| `discuss/inbox.task-deadline` | [`inbox.task-deadline`](inbox.md) |
| `discuss/inbox.thread-card` | [`inbox.comment-relevance`](inbox.md) |
| `discuss/inbox.todo-archive` | [`inbox.todo-archive`](inbox.md) |
| `discuss/inbox.todo-read` | [`inbox.todo-read`](inbox.md) |
| `discuss/inbox.vote-inline` | [`inbox.vote-inline`](inbox.md) |
| `discuss/inbox.vote-open` | [`inbox.vote-open`](inbox.md) |
| `discuss/layout.discussion-tabs` | [`layout.sidebar-defaults`](layout.md) |
| `discuss/lifecycle.notice-digest` | [`lifecycle.notice-digest`](lifecycle.md) |
| `discuss/mention.accept-task` | [`mention.convert`](mention.md) |
| `discuss/mention.comment` | [`mention.called`](mention.md) |
| `discuss/mention.everyone` | [`mention.everyone`](mention.md) |
| `discuss/mention.link-reminder` | [`mention.convert`](mention.md) |
| `discuss/mention.literal-personal` | [`mention.names`](mention.md) |
| `discuss/mention.note-rewrites` | [`mention.called`](mention.md) |
| `discuss/mention.notify-round` | [`mention.resend`](mention.md) |
| `discuss/mention.resend-comment` | [`mention.resend`](mention.md) |
| `discuss/mention.start-decision` | [`decision.request`](decision.md) |
| `discuss/mention.suggest` | [`mention.choose`](mention.md) |
| `discuss/message.addresses` | [`message.recipients`](message.md) |
| `discuss/message.agent-board` | [`message.agent-reads`](message.md) |
| `discuss/message.agent-detail` | [`message.with-context`](message.md) |
| `discuss/message.agent-identities` | [`message.recipients`](message.md) |
| `discuss/message.agent-only` | [`message.for-agents`](message.md) |
| `discuss/message.agent-post` | [`message.write`](message.md) |
| `discuss/message.board` | [`message.board`](message.md) |
| `discuss/message.board-read` | [`message.archive`](message.md) |
| `discuss/message.deduplicate` | [`message.once`](message.md) |
| `discuss/message.expand` | [`message.board`](message.md) |
| `discuss/message.filters` | [`message.find`](message.md) |
| `discuss/message.inbox-notices` | [`message.in-inbox`](message.md) |
| `discuss/message.late-addresses` | [`message.old-messages`](message.md) |
| `discuss/message.notice-form` | [`message.write`](message.md) |
| `discuss/message.notice-links` | [`message.with-context`](message.md) |
| `discuss/message.pending` | [`message.outcome`](message.md) |
| `discuss/message.retention` | [`message.shown-until`](message.md) |
| `discuss/message.system` | [`message.from-orbit`](message.md) |
| `discuss/message.withdraw-record` | [`message.withdraw`](message.md) |
| `discuss/metrics.agent-read` | [`metrics.agent-read`](metrics.md) |
| `discuss/metrics.attribution` | [`metrics.sources`](metrics.md) |
| `discuss/metrics.cache-invalidation` | [`metrics.incremental`](metrics.md) |
| `discuss/metrics.daily-score` | [`metrics.daily-score`](metrics.md) |
| `discuss/metrics.git-word-delta` | [`metrics.git-word-delta`](metrics.md) |
| `discuss/metrics.heat-history` | [`metrics.heatmap`](metrics.md) |
| `discuss/metrics.incremental` | [`metrics.incremental`](metrics.md) |
| `discuss/metrics.keywords` | [`metrics.keywords`](metrics.md) |
| `discuss/metrics.partial-results` | [`metrics.partial-results`](metrics.md) |
| `discuss/metrics.period-score` | [`metrics.period-score`](metrics.md) |
| `discuss/metrics.personal-score` | [`metrics.personal-score`](metrics.md) |
| `discuss/metrics.personal-word-delta` | [`metrics.personal-word-delta`](metrics.md) |
| `discuss/metrics.score-population` | [`metrics.score-population`](metrics.md) |
| `discuss/metrics.team-facts` | [`metrics.team-facts`](metrics.md) |
| `discuss/notify.banner-preview` | [`notify.banner-preview`](notify.md) |
| `discuss/notify.banner-test` | [`notify.banner-test`](notify.md) |
| `discuss/notify.blocked-storage` | [`notify.blocked-storage`](notify.md) |
| `discuss/notify.enable-native` | [`notify.enable-native`](notify.md) |
| `discuss/notify.folding` | [`notify.folding`](notify.md) |
| `discuss/notify.held-vote` | [`notify.held-vote`](notify.md) |
| `discuss/notify.initial-baseline` | [`notify.initial-baseline`](notify.md) |
| `discuss/notify.kind-settings` | [`notify.kind-settings`](notify.md) |
| `discuss/notify.managed-settings` | [`notify.managed-settings`](notify.md) |
| `discuss/notify.native-open-focus` | [`notify.native-open-focus`](notify.md) |
| `discuss/notify.personal-device-migration` | [`notify.personal-device-migration`](notify.md) |
| `discuss/notify.receipts` | [`notify.receipts`](notify.md) |
| `discuss/notify.retry-native` | [`notify.retry-native`](notify.md) |
| `discuss/notify.review-delay` | [`notify.review-delay`](notify.md) |
| `discuss/notify.system-banners` | [`notify.system-banners`](notify.md) |
| `discuss/notify.test-confirmation` | [`notify.banner-test`](notify.md) |
| `discuss/notify.vote-end` | [`notify.vote-end`](notify.md) |
| `discuss/presence.editor-indicators` | [`sync.presence-editing`](sync.md) |
| `discuss/review.agent-request` | [`review.agent-notice`](review.md) |
| `discuss/review.comment-timeline` | [`review.trajectory`](review.md) |
| `discuss/review.reminder-routing` | [`review.reminders`](review.md) |
| `discuss/runtime.held-inbox` | [`inbox.held-rows`](inbox.md) |
| `discuss/runtime.inbox-action-error` | [`inbox.action-error`](inbox.md) |
| `discuss/runtime.inbox-scroll-focus` | [`inbox.stability`](inbox.md) |
| `discuss/runtime.visible-comments` | [`comment.marks`](comment.md) |
| `discuss/system.inbox-update-controls` | [`system.release-announcements`](system.md) |
| `discuss/system.install-comments` | Retired |
| `discuss/system.trusted-release` | [`system.release-announcements`](system.md) |
| `discuss/task.submit-acceptance` | [`task.acceptance`](task.md) |
| `discuss/ui.comment-language` | [`ui.language`](ui.md) |
| `discuss/ui.comment-safe-markdown` | [`ui.safe-markdown`](ui.md) |
| `discuss/ui.notify-language` | [`ui.language`](ui.md) |
| `identity/access.admin-threads` | [`access.admin-threads`](access.md) |
| `identity/access.admin-work` | [`access.admin-work`](access.md) |
| `identity/access.ask` | [`access.ask`](access.md) |
| `identity/access.card-publish` | [`access.card-publish`](access.md) |
| `identity/access.change-rule` | [`access.change-rule`](access.md) |
| `identity/access.check` | [`access.check`](access.md) |
| `identity/access.commit-exceptions` | [`access.commit-exceptions`](access.md) |
| `identity/access.commit-hold` | [`access.commit-hold`](access.md) |
| `identity/access.conflict-right` | [`access.conflict-right`](access.md) |
| `identity/access.crossings` | [`access.crossings`](access.md) |
| `identity/access.enforce` | [`access.enforce`](access.md) |
| `identity/access.explorer-changes` | [`access.explorer-changes`](access.md) |
| `identity/access.explorer-hints` | [`access.explorer-hints`](access.md) |
| `identity/access.held-actions` | [`access.held-actions`](access.md) |
| `identity/access.history` | [`access.history`](access.md) |
| `identity/access.lifecycle-right` | [`access.lifecycle-right`](access.md) |
| `identity/access.lock` | [`access.lock`](access.md) |
| `identity/access.maintainers` | [`access.maintainers`](access.md) |
| `identity/access.member-page-exemption` | [`access.member-page-exemption`](access.md) |
| `identity/access.note-policy` | [`access.note-policy`](access.md) |
| `identity/access.policy-lines` | [`access.policy-lines`](access.md) |
| `identity/access.policy-moves` | [`access.policy-moves`](access.md) |
| `identity/access.previous-assignments` | [`access.previous-assignments`](access.md) |
| `identity/access.read-recovery` | [`access.read-recovery`](access.md) |
| `identity/access.rule-rename` | [`access.rule-rename`](access.md) |
| `identity/access.rules` | [`access.rules`](access.md) |
| `identity/access.rules-block` | [`access.rules-block`](access.md) |
| `identity/access.source-policy` | [`access.note-policy`](access.md) |
| `identity/access.store-authority` | [`access.store-authority`](access.md) |
| `identity/access.task-guards` | [`access.task-guards`](access.md) |
| `identity/access.team-admin-tasks` | [`access.team-admin-tasks`](access.md) |
| `identity/access.vote-block` | [`access.vote-block`](access.md) |
| `identity/activity.people` | [`activity.filters`](activity.md) |
| `identity/activity.solo-provenance` | [`activity.personal-source`](activity.md) |
| `identity/agent.activity-credit` | [`agent.activity-credit`](agent.md) |
| `identity/auth.github-consumers` | [`auth.github-consumers`](auth.md) |
| `identity/auth.github-match` | [`auth.github-match`](auth.md) |
| `identity/auth.github-options` | [`auth.github-connect`](auth.md) |
| `identity/auth.github-retry` | [`auth.github-retry`](auth.md) |
| `identity/auth.personal-github` | [`auth.github-connect`](auth.md) |
| `identity/board.author-view` | [`board.shared-views`](board.md) |
| `identity/board.canvas-credit` | [`graph.canvas-export`](graph.md) |
| `identity/board.filter-people` | [`board.filter`](board.md) |
| `identity/board.group-person` | [`board.drag-groups`](board.md) |
| `identity/board.member-link` | [`board.visit-view`](board.md) |
| `identity/board.mention-list` | [`inbox.mentions-view`](inbox.md) |
| `identity/board.position-writer` | [`graph.positions`](graph.md) |
| `identity/comment.author-colour` | [`comment.authorship`](comment.md) |
| `identity/comment.author-draft` | [`comment.drafts`](comment.md) |
| `identity/comment.close-responsible` | [`comment.resolve`](comment.md) |
| `identity/comment.move-credit` | [`comment.passage-state`](comment.md) |
| `identity/comment.reaction-owner` | [`comment.react`](comment.md) |
| `identity/comment.solo-reply-id` | [`comment.send-once`](comment.md) |
| `identity/comment.solo-ui-author` | [`comment.authorship`](comment.md) |
| `identity/comment.topic-right` | [`comment.write`](comment.md) |
| `identity/config.board-person` | [`board.device-view`](board.md) |
| `identity/config.project-account` | [`config.per-person-device`](config.md) |
| `identity/config.shared-role` | [`config.team-policy`](config.md) |
| `identity/dashboard.member-insights` | [`metrics.ranking`](metrics.md) |
| `identity/decision.electorate` | [`decision.voters`](decision.md) |
| `identity/decision.final-operator` | [`decision.tie`](decision.md) |
| `identity/decision.owner-gate` | [`decision.rights`](decision.md) |
| `identity/decision.personal-ballot` | [`decision.vote`](decision.md) |
| `identity/decision.team-authority` | [`decision.tie-breaker`](decision.md) |
| `identity/document.agent-authorship` | [`document.agent-create-update`](document.md) |
| `identity/document.attributed-new` | [`document.create-attributed`](document.md) |
| `identity/document.local-attribution` | [`document.auto-attribution`](document.md) |
| `identity/forge.account-relevance` | [`forge.scope`](forge.md) |
| `identity/forge.external-reviewers` | [`forge.actions`](forge.md) |
| `identity/guard.attributes` | [`guard.git-attributes`](guard.md) |
| `identity/guard.authority-history` | [`guard.maintainer-chain`](guard.md) |
| `identity/guard.exclusions` | [`guard.excluded-folders`](guard.md) |
| `identity/guard.hook` | [`guard.git-hook`](guard.md) |
| `identity/guard.private-files` | [`guard.private-sort`](guard.md) |
| `identity/guard.protected-paths` | [`guard.protected-paths`](guard.md) |
| `identity/guard.share-paths` | [`guard.private-folder`](guard.md) |
| `identity/guard.signed-settings` | [`guard.maintainer-signatures`](guard.md) |
| `identity/guard.signers` | [`guard.maintainer-signatures`](guard.md) |
| `identity/guard.team-install` | [`guard.install-team-vault`](guard.md) |
| `identity/identity.agent-address` | [`message.recipients`](message.md) |
| `identity/identity.agent-credit` | [`identity.writer`](identity.md) |
| `identity/identity.agent-directory` | [`identity.agents`](identity.md) |
| `identity/identity.agent-filter` | [`comment.find`](comment.md) |
| `identity/identity.agent-tags` | [`identity.writer`](identity.md) |
| `identity/identity.alias` | [`identity.alias`](identity.md) |
| `identity/identity.avatar` | [`identity.avatar`](identity.md) |
| `identity/identity.device-retention` | [`identity.silent-devices`](identity.md) |
| `identity/identity.directory` | [`identity.members`](identity.md) |
| `identity/identity.folder-rename` | [`identity.member-folders`](identity.md) |
| `identity/identity.folder-repair` | [`identity.member-folders`](identity.md) |
| `identity/identity.folders` | [`identity.member-folders`](identity.md) |
| `identity/identity.git-login` | [`identity.me`](identity.md) |
| `identity/identity.join` | [`identity.join`](identity.md) |
| `identity/identity.overview` | [`identity.overview`](identity.md) |
| `identity/identity.personal-board` | [`board.visit-view`](board.md) |
| `identity/identity.profile` | [`identity.member-card`](identity.md) |
| `identity/identity.resolve-alias` | [`identity.alias`](identity.md) |
| `identity/identity.resume-login` | [`identity.me`](identity.md) |
| `identity/identity.roster-page` | [`identity.expected-members`](identity.md) |
| `identity/identity.solo-agent` | [`identity.writer`](identity.md) |
| `identity/identity.solo-local` | [`identity.me`](identity.md) |
| `identity/identity.solo-people-free` | [`identity.me`](identity.md) |
| `identity/identity.status` | [`identity.status`](identity.md) |
| `identity/identity.team-info` | [`transfer.device-readiness`](transfer.md) |
| `identity/inbox.assignment-events` | [`inbox.progress`](inbox.md) |
| `identity/inbox.personal-device-state` | [`inbox.account-marks`](inbox.md) |
| `identity/inbox.solo-agent-notice` | [`inbox.agent-report`](inbox.md) |
| `identity/lifecycle.maintenance-device` | [`lifecycle.notice-digest`](lifecycle.md) |
| `identity/mention.activity` | [`inbox.mentions-view`](inbox.md) |
| `identity/mention.block` | [`mention.places`](mention.md) |
| `identity/mention.broadcast` | [`mention.everyone`](mention.md) |
| `identity/mention.complete` | [`mention.choose`](mention.md) |
| `identity/mention.concurrent-conversion` | [`mention.convert`](mention.md) |
| `identity/mention.convert` | [`mention.convert`](mention.md) |
| `identity/mention.delivery` | [`notify.mention-delivery`](notify.md) |
| `identity/mention.discussion` | [`comment.find`](comment.md) |
| `identity/mention.document-assignment` | [`task.note-assignment`](task.md) |
| `identity/mention.editor-chip` | [`mention.name-button`](mention.md) |
| `identity/mention.inline-assignment` | [`task.checkbox-signs`](task.md) |
| `identity/mention.link` | [`mention.convert`](mention.md) |
| `identity/mention.literal-text` | [`mention.names`](mention.md) |
| `identity/mention.live-fields` | [`mention.choose`](mention.md) |
| `identity/mention.pin` | [`mention.convert`](mention.md) |
| `identity/mention.reading-chip` | [`mention.name-button`](mention.md) |
| `identity/mention.reminder` | [`inbox.mentions-view`](inbox.md) |
| `identity/mention.repair-conversion` | [`transfer.keep-both-tasks`](transfer.md) |
| `identity/mention.request` | [`decision.request`](decision.md) |
| `identity/mention.resend` | [`mention.resend`](mention.md) |
| `identity/mention.resolve-name` | [`mention.names`](mention.md) |
| `identity/mention.rewritten` | [`mention.called`](mention.md) |
| `identity/mention.round` | [`mention.resend`](mention.md) |
| `identity/mention.solo-text` | [`mention.names`](mention.md) |
| `identity/mention.vote-line` | [`decision.voters`](decision.md) |
| `identity/message.address-record` | [`message.old-messages`](message.md) |
| `identity/message.agent-context` | [`message.with-context`](message.md) |
| `identity/message.agent-inbox` | [`message.agent-reads`](message.md) |
| `identity/message.agent-read` | [`message.archive`](message.md) |
| `identity/message.agent-send` | [`message.write`](message.md) |
| `identity/message.agent-withdraw` | [`message.withdraw`](message.md) |
| `identity/message.co-senders` | [`message.co-senders`](message.md) |
| `identity/message.recipient-picker` | [`message.recipients`](message.md) |
| `identity/notify.device-receipts` | [`notify.receipts`](notify.md) |
| `identity/ops.operator` | [`ops.operator-attribution`](ops.md) |
| `identity/ops.writer-history` | [`ops.audit-writes`](ops.md) |
| `identity/policy.admin-receipt` | [`ops.admin-receipt`](ops.md) |
| `identity/policy.agent-rights` | [`ops.check-access`](ops.md) |
| `identity/policy.edit-verdict` | [`ops.edit-verdict`](ops.md) |
| `identity/presence.editing-identity` | [`sync.presence-editing`](sync.md) |
| `identity/project.binding-role` | [`project.binding`](project.md) |
| `identity/property.change-authors` | [`property.change-authors`](property.md) |
| `identity/property.change-reviewers` | [`property.change-reviewers`](property.md) |
| `identity/property.net-author` | [`property.edit-credit`](property.md) |
| `identity/property.normalize-current` | [`property.normalize-note`](property.md) |
| `identity/property.normalize-many` | [`property.normalize-all`](property.md) |
| `identity/property.owner-transfer` | [`property.transfer-owner`](property.md) |
| `identity/property.people-circles` | [`property.people-fields`](property.md) |
| `identity/property.people-model` | [`property.model`](property.md) |
| `identity/property.solo-credits` | [`property.model`](property.md) |
| `identity/review.people` | [`review.flow`](review.md) |
| `identity/review.solo-verdict` | [`review.approve`](review.md) |
| `identity/runtime.projects-actor` | [`auth.wait-identity`](auth.md) |
| `identity/store.profile-state` | [`store.account-state`](store.md) |
| `identity/sync.account-tabs` | [`layout.account-tabs`](layout.md) |
| `identity/system.guide-identity` | [`system.getting-started-guide`](system.md) |
| `identity/task.pick-assignees` | [`task.people`](task.md) |
| `identity/task.writer-fields` | [`transfer.legacy-task-fields`](transfer.md) |
| `identity/transfer.device-build` | [`transfer.announce-build`](transfer.md) |
| `identity/transfer.device-readiness` | [`transfer.device-readiness`](transfer.md) |
| `identity/transfer.personal-device` | [`transfer.personal-device-id`](transfer.md) |
| `identity/ui.member-picker` | [`ui.member-picker`](ui.md) |
| `identity/ui.members-picker` | [`ui.members-picker`](ui.md) |
| `inventory/CORE-010` | [`ui.components`](ui.md) |
| `inventory/CORE-011` | [`ui.date-picker`](ui.md) |
| `inventory/CORE-012` | [`ui.field-pickers`](ui.md) |
| `inventory/CORE-019` | [`ui.chunked-lists`](ui.md) |
| `inventory/IDN-057` | Retired |
| `kernel/access.bridge-policy` | [`access.change-rule`](access.md) |
| `kernel/board.bridge-layout` | [`graph.positions`](graph.md) |
| `kernel/calendar.bridge-ack` | [`calendar.acknowledge`](calendar.md) |
| `kernel/calendar.bridge-reminders` | [`calendar.reminders`](calendar.md) |
| `kernel/card.bridge-control` | [`card.agent`](card.md) |
| `kernel/comment.bridge-attributed` | [`comment.agent-write`](comment.md) |
| `kernel/comment.bridge-reactions` | [`comment.react`](comment.md) |
| `kernel/comment.bridge-receipt` | [`comment.send-once`](comment.md) |
| `kernel/comment.bridge-threads` | [`comment.agent-read`](comment.md) |
| `kernel/comment.bridge-ui-contract` | [`comment.agent-read`](comment.md) |
| `kernel/config.safe-settings` | [`config.team-policy`](config.md) |
| `kernel/config.settings-recovery` | [`config.corrupt-guard`](config.md) |
| `kernel/decision.bridge-choices` | [`decision.edit`](decision.md) |
| `kernel/decision.bridge-draft` | [`decision.create`](decision.md) |
| `kernel/decision.bridge-inspect` | [`decision.query`](decision.md) |
| `kernel/decision.bridge-tiebreak` | [`decision.tie`](decision.md) |
| `kernel/decision.bridge-vote` | [`decision.start-end`](decision.md) |
| `kernel/detail.internal-navigation` | [`detail.item`](detail.md) |
| `kernel/document.bridge-edit` | [`document.agent-create-update`](document.md) |
| `kernel/document.bridge-people` | [`document.set-people`](document.md) |
| `kernel/events.changed-paths` | `events.changed-paths` |
| `kernel/events.frame-render` | `jobs.frame-batch` |
| `kernel/events.workspace-notices` | `events.workspace-stream` |
| `kernel/guard.install-team` | [`guard.install-team-vault`](guard.md) |
| `kernel/guard.personal-preflight` | [`guard.install-personal-preflight`](guard.md) |
| `kernel/host.agent-cli` | `host.cli-request` |
| `kernel/host.board-uri` | `host.uri-open` |
| `kernel/host.bridge-integrity` | `host.cli-request` |
| `kernel/host.bridge-vault` | `host.cli-request` |
| `kernel/host.card-fetch-policy` | `host.safe-fetch` |
| `kernel/host.personal-offline` | `host.offline-default` |
| `kernel/host.safe-files` | `host.atomic-write` |
| `kernel/host.unknown-outcome` | `host.unknown-outcome` |
| `kernel/identity.bridge-actor` | [`identity.me`](identity.md) |
| `kernel/identity.bridge-team` | [`decision.tie-breaker`](decision.md) |
| `kernel/inbox.bridge-archive` | [`inbox.todo-archive`](inbox.md) |
| `kernel/inbox.bridge-read` | [`inbox.agent-list`](inbox.md) |
| `kernel/jobs.frame-failure` | `jobs.contain-failures` |
| `kernel/jobs.startup-limits` | `jobs.git-budget` |
| `kernel/jobs.sync-hold` | [`sync.holds`](sync.md) |
| `kernel/jobs.visible-work` | `jobs.visible-work` |
| `kernel/layout.sidebar-seed` | [`layout.sidebar-defaults`](layout.md) |
| `kernel/lifecycle.bridge-aliases` | [`lifecycle.archive`](lifecycle.md) |
| `kernel/lifecycle.bridge-check` | [`lifecycle.attachments`](lifecycle.md) |
| `kernel/lifecycle.bridge-files` | [`lifecycle.archive`](lifecycle.md) |
| `kernel/lifecycle.bridge-preview` | [`lifecycle.preview-impact`](lifecycle.md) |
| `kernel/lifecycle.bridge-repair` | [`lifecycle.settle-and-retry`](lifecycle.md) |
| `kernel/message.bridge-board` | [`message.agent-reads`](message.md) |
| `kernel/message.bridge-notice` | [`message.write`](message.md) |
| `kernel/message.bridge-review` | [`message.report`](message.md) |
| `kernel/metrics.bridge-stats` | [`metrics.agent-read`](metrics.md) |
| `kernel/notify.bridge-resend` | [`mention.resend`](mention.md) |
| `kernel/ops.bridge-routing` | [`ops.dispatch`](ops.md) |
| `kernel/ops.identity-router` | [`ops.dispatch`](ops.md) |
| `kernel/ops.operator-attribution` | [`ops.operator-attribution`](ops.md) |
| `kernel/ops.parameter-contract` | [`ops.validate-parameters`](ops.md) |
| `kernel/ops.request-errors` | [`ops.request-errors`](ops.md) |
| `kernel/ops.write-audit` | [`ops.audit-writes`](ops.md) |
| `kernel/policy.agent-access` | [`ops.check-access`](ops.md) |
| `kernel/policy.kernel-admin-override` | [`ops.admin-receipt`](ops.md) |
| `kernel/project.bridge-bindings` | [`project.binding`](project.md) |
| `kernel/property.bridge-normalize` | [`property.normalize-note`](property.md) |
| `kernel/property.bridge-undo` | [`property.undo`](property.md) |
| `kernel/review.bridge-personal` | [`review.approve`](review.md) |
| `kernel/review.bridge-round` | [`review.request`](review.md) |
| `kernel/review.bridge-timeline` | [`review.trajectory`](review.md) |
| `kernel/runtime.actor-preview` | [`identity.me`](identity.md) |
| `kernel/runtime.identity-contract` | [`runtime.service-registry`](runtime.md) |
| `kernel/runtime.inbox-stability` | [`inbox.stability`](inbox.md) |
| `kernel/runtime.incremental-comments` | [`comment.marks`](comment.md) |
| `kernel/runtime.local-service` | [`runtime.local-readiness`](runtime.md) |
| `kernel/runtime.native-sync-start` | [`obsidian-sync.first-start-wait`](obsidian-sync.md) |
| `kernel/runtime.project-gate` | [`auth.wait-identity`](auth.md) |
| `kernel/runtime.provider-absence` | [`runtime.missing-provider`](runtime.md) |
| `kernel/runtime.provider-ownership` | [`runtime.provider-ownership`](runtime.md) |
| `kernel/runtime.quit-flush` | [`runtime.quit-flush`](runtime.md) |
| `kernel/runtime.shared-engines` | [`runtime.shared-engines`](runtime.md) |
| `kernel/runtime.shared-slots` | [`runtime.service-registry`](runtime.md) |
| `kernel/runtime.shared-source` | Retired |
| `kernel/runtime.solo-surface` | [`runtime.solo-workspace-mode`](runtime.md) |
| `kernel/runtime.stage-start` | [`runtime.staged-startup`](runtime.md) |
| `kernel/runtime.unreadable-row` | [`inbox.held-rows`](inbox.md) |
| `kernel/store.bridge-health` | [`store.held-records`](store.md) |
| `kernel/store.bridge-layout` | [`store.layout-status`](store.md) |
| `kernel/store.bridge-maintain` | [`store.event-packs`](store.md) |
| `kernel/sync.bootstrap-plugin` | Retired |
| `kernel/sync.bridge-control` | [`sync.control-commands`](sync.md) |
| `kernel/sync.bridge-holds` | [`guard.mass-deletion`](guard.md) |
| `kernel/sync.build-distribution` | [`system.verified-build-delivery`](system.md) |
| `kernel/sync.recover-external-git` | [`git.obsidian-git-handover`](git.md) |
| `kernel/sync.service-status` | [`sync.events-and-api`](sync.md) |
| `kernel/system.bridge-diagnostics` | [`system.diagnostics-query`](system.md) |
| `kernel/system.bridge-maintain` | [`system.clean-device-and-rebuild`](system.md) |
| `kernel/system.bridge-rebuild` | [`system.clean-device-and-rebuild`](system.md) |
| `kernel/system.bundle-js` | [`system.bundle-build`](system.md) |
| `kernel/system.bundle-proof` | [`system.bundle-build`](system.md) |
| `kernel/system.bundle-styles` | [`system.bundle-build`](system.md) |
| `kernel/system.card-errors` | [`system.card-diagnostics`](system.md) |
| `kernel/system.cleanup-shared` | [`system.clean-shared`](system.md) |
| `kernel/system.dev-install` | [`system.install-dev`](system.md) |
| `kernel/system.diagram-errors` | [`system.diagram-diagnostics`](system.md) |
| `kernel/system.guide-steps` | [`system.getting-started-guide`](system.md) |
| `kernel/system.guide-tour` | [`system.interface-tour`](system.md) |
| `kernel/system.health-indicator` | [`system.health-indicator`](system.md) |
| `kernel/system.install-downgrade` | [`system.install-downgrade`](system.md) |
| `kernel/system.install-dry-run` | [`system.install-dry-run`](system.md) |
| `kernel/system.install-edition` | [`system.install-mixed-guard`](system.md) |
| `kernel/system.install-integrity` | [`system.install-integrity`](system.md) |
| `kernel/system.install-launcher` | [`system.install-launcher`](system.md) |
| `kernel/system.install-offline` | [`system.install-offline`](system.md) |
| `kernel/system.install-recovery` | [`system.install-recovery`](system.md) |
| `kernel/system.install-version` | [`system.install-version`](system.md) |
| `kernel/system.isolated-host-test` | [`system.test-runners`](system.md) |
| `kernel/system.legacy-installer-hint` | [`system.install-legacy-single-archive`](system.md) |
| `kernel/system.log-sink` | [`system.diagnostics-log`](system.md) |
| `kernel/system.network-selection` | [`system.install-network-opt-in`](system.md) |
| `kernel/system.offline-runner` | [`system.test-runners`](system.md) |
| `kernel/system.personal-guide` | [`system.getting-started-guide`](system.md) |
| `kernel/system.personal-install` | [`system.install-network-opt-in`](system.md) |
| `kernel/system.personal-network-update` | [`system.install-network-opt-in`](system.md) |
| `kernel/system.personal-output` | [`system.bundle-build`](system.md) |
| `kernel/system.plugin-wrapper` | Retired |
| `kernel/system.project-errors` | [`system.project-diagnostics`](system.md) |
| `kernel/system.rebuild-local` | [`system.clean-device-and-rebuild`](system.md) |
| `kernel/system.recover-build` | [`system.build-rollback`](system.md) |
| `kernel/system.release-actions` | [`system.release-announcements`](system.md) |
| `kernel/system.release-assets` | [`system.release-packaging`](system.md) |
| `kernel/system.release-inbox` | [`system.release-announcements`](system.md) |
| `kernel/system.release-policy` | [`system.release-packaging`](system.md) |
| `kernel/system.release-trust` | [`system.release-announcements`](system.md) |
| `kernel/system.reload-retry` | [`system.deferred-reload`](system.md) |
| `kernel/system.reload-when-idle` | [`system.deferred-reload`](system.md) |
| `kernel/system.retired-snapshot` | Retired |
| `kernel/system.suite-versions` | [`system.bundle-build`](system.md) |
| `kernel/system.sync-clean` | [`system.clean-device-and-rebuild`](system.md) |
| `kernel/system.uninstall-retain` | [`system.uninstall-retain`](system.md) |
| `kernel/system.update-configuration` | [`config.team-policy`](config.md) |
| `kernel/system.verified-activation` | [`system.verified-build-delivery`](system.md) |
| `kernel/task.bridge-accept` | [`mention.convert`](mention.md) |
| `kernel/task.bridge-canvas` | [`graph.canvas-export`](graph.md) |
| `kernel/task.bridge-change` | [`task.edit`](task.md) |
| `kernel/task.bridge-history` | [`task.history`](task.md) |
| `kernel/task.bridge-links` | [`task.edit`](task.md) |
| `kernel/task.bridge-pack` | [`store.task-history-pack`](store.md) |
| `kernel/task.bridge-read` | [`task.query`](task.md) |
| `kernel/task.bridge-scope` | [`document.scan-scope`](document.md) |
| `kernel/transfer.announce-build` | [`transfer.announce-build`](transfer.md) |
| `kernel/transfer.decision-readiness` | [`transfer.decision-format-readiness`](transfer.md) |
| `kernel/transfer.layout-readiness` | [`transfer.device-readiness`](transfer.md) |
| `kernel/transfer.legacy-personal-stop` | [`transfer.legacy-personal-preflight`](transfer.md) |
| `kernel/transfer.personal-install-journal` | [`transfer.handoff-journal`](transfer.md) |
| `kernel/transfer.personal-task-upgrade` | [`transfer.import-task-list`](transfer.md) |
| `kernel/ui.initial-view` | [`ui.initial-view`](ui.md) |
| `kernel/ui.owner-overlays` | [`ui.owner-overlays`](ui.md) |
| `kernel/ui.window-styles` | [`ui.window-styles`](ui.md) |
| `settings/board.commands-and-menus` | [`board.open`](board.md) |
| `settings/card.commands-and-menus` | [`card.menu`](card.md) |
| `settings/comment.commands-hotkeys-menus` | [`comment.write`](comment.md) |
| `settings/config.appearance-keep` | [`config.own-appearance`](config.md) |
| `settings/config.board-project-root` | [`config.project-root`](config.md) |
| `settings/config.board-scan-scope` | [`document.scan-scope`](document.md) |
| `settings/config.board-team-defaults` | [`board.shared-views`](board.md) |
| `settings/config.cards-settings` | [`card.look`](card.md) |
| `settings/config.comments-settings` | [`comment.margin`](comment.md) |
| `settings/config.corrupt-settings-guard` | [`config.corrupt-guard`](config.md) |
| `settings/config.diagrams-settings` | [`diagram.settings`](diagram.md) |
| `settings/config.identity-access-enforce` | [`access.enforce`](access.md) |
| `settings/config.identity-member-folders` | [`config.member-folders`](config.md) |
| `settings/config.identity-new-note-settings` | [`document.auto-attribution`](document.md) |
| `settings/config.identity-settings-tab` | [`config.unified-settings`](config.md) |
| `settings/config.identity-team-decisions` | [`decision.tie-breaker`](decision.md) |
| `settings/config.notify-settings` | [`notify.kind-settings`](notify.md) |
| `settings/config.pdf-settings` | [`export.pdf-replace`](export.md) |
| `settings/config.personal-settings-tab` | [`config.unified-settings`](config.md) |
| `settings/config.projects-settings` | [`forge.settings`](forge.md) |
| `settings/config.setting-flip-guard` | [`config.loop-stop`](config.md) |
| `settings/config.split-view-settings` | [`config.unified-settings`](config.md) |
| `settings/config.sync-settings` | [`sync.method-choice`](sync.md) |
| `settings/config.team-plugin-sharing` | [`config.team-policy`](config.md) |
| `settings/decision.commands-and-menus` | [`decision.quick`](decision.md) |
| `settings/diagram.commands-and-menus` | [`diagram.buttons`](diagram.md) |
| `settings/export.pdf-commands-and-menus` | [`export.pdf-replace`](export.md) |
| `settings/forge.commands-and-menus` | [`forge.view`](forge.md) |
| `settings/history.personal-history-entry` | [`history.note-timeline`](history.md) |
| `settings/identity.commands-and-menus` | [`identity.overview`](identity.md) |
| `settings/layout.account-open-tabs` | [`layout.account-tabs`](layout.md) |
| `settings/layout.ribbon-entries` | [`layout.ribbon`](layout.md) |
| `settings/layout.right-sidebar-defaults` | [`layout.sidebar-defaults`](layout.md) |
| `settings/layout.status-bar-entries` | [`layout.status-bar`](layout.md) |
| `settings/layout.team-sidebar-layout` | [`layout.team-sidebars`](layout.md) |
| `settings/layout.team-startup-views` | [`layout.startup-views`](layout.md) |
| `settings/layout.text-width` | [`layout.text-width`](layout.md) |
| `settings/lifecycle.archive-restore-menus` | [`lifecycle.archive`](lifecycle.md) |
| `settings/notify.commands-and-menus` | [`notify.commands`](notify.md) |
| `settings/property.personal-normalize-commands` | [`property.normalize-all`](property.md) |
| `settings/split.commands-and-menus` | [`split.pane-options`](split.md) |
| `settings/sync.commands` | [`sync.control-commands`](sync.md) |
| `settings/system.getting-started-guide` | [`system.getting-started-guide`](system.md) |
| `settings/system.interface-tour` | [`system.interface-tour`](system.md) |
| `settings/system.maintenance-commands` | [`system.clean-device-and-rebuild`](system.md) |
| `settings/system.plugin-hot-reload-hints` | [`system.verified-build-delivery`](system.md) |
| `settings/system.release-update-hints` | [`system.release-announcements`](system.md) |
| `settings/ui.solo-copy-guard` | [`ui.solo-copy-guard`](ui.md) |
| `settings/ui.suite-language` | [`ui.language`](ui.md) |
| `split/access.split-folder-owners` | [`access.explorer-hints`](access.md) |
| `split/config.split-settings-tab` | [`config.unified-settings`](config.md) |
| `split/config.split-team-sync` | [`config.team-policy`](config.md) |
| `split/document.split-pulled-renames` | [`document.pulled-renames`](document.md) |
| `split/guard.split-top-folders` | [`guard.top-level-folders`](guard.md) |
| `split/lifecycle.split-archive-safely` | [`lifecycle.archive`](lifecycle.md) |
| `split/lifecycle.split-archive-tree` | [`lifecycle.archive`](lifecycle.md) |
| `split/project.split-folder-menus` | [`project.open-from-folder`](project.md) |
| `split/review.split-pane-list` | [`review.explorer-list`](review.md) |
| `split/split.atomic-rule-writes` | [`split.section-rules`](split.md) |
| `split/split.batch-actions` | [`split.batch-actions`](split.md) |
| `split/split.change-history-undo` | [`split.section-history`](split.md) |
| `split/split.drag-drop-relink` | [`split.drag-drop`](split.md) |
| `split/split.drop-crash-recovery` | [`split.drag-drop`](split.md) |
| `split/split.fold-and-heights` | [`split.collapse-panes`](split.md) |
| `split/split.folder-switcher` | [`split.folder-switcher`](split.md) |
| `split/split.hidden-items` | [`split.hidden-items`](split.md) |
| `split/split.hidden-types-newest-first` | [`split.hidden-extensions-and-sort`](split.md) |
| `split/split.human-agent-sections` | [`split.sections`](split.md) |
| `split/split.iconic-compat` | [`split.iconic-icons`](split.md) |
| `split/split.incremental-refresh` | [`split.incremental-refresh`](split.md) |
| `split/split.inspect-item` | [`split.inspect-path`](split.md) |
| `split/split.keyboard-resize-a11y` | [`split.keyboard-resize`](split.md) |
| `split/split.legacy-header-controls` | Retired |
| `split/split.logs-and-agent-notes-view` | [`split.logs-and-agent-notes`](split.md) |
| `split/split.mark-logs-and-agent-notes` | [`split.mark-logs-and-agent-notes`](split.md) |
| `split/split.member-folders` | [`split.member-folders`](split.md) |
| `split/split.move-section` | [`split.move-section`](split.md) |
| `split/split.move-to-picker` | [`split.move-to-folder`](split.md) |
| `split/split.new-item-routing` | [`split.new-item-routing`](split.md) |
| `split/split.pane-options-menu` | [`split.pane-options`](split.md) |
| `split/split.paste-and-import` | [`split.paste-and-import`](split.md) |
| `split/split.private-history-redaction` | [`split.section-history`](split.md) |
| `split/split.public-api-events` | [`split.api`](split.md) |
| `split/split.reveal-in-pane` | [`split.reveal-in-pane`](split.md) |
| `split/split.rules-git-collab` | Retired |
| `split/split.section-rules` | [`split.section-rules`](split.md) |
| `split/split.three-pane-layout` | [`split.three-panes`](split.md) |
| `split/split.unified-view` | [`split.unified-view`](split.md) |
| `store/auth.token-store` | [`auth.github-secret`](auth.md) |
| `store/config.device-sync-choice` | [`config.device-sync-choice`](config.md) |
| `store/config.per-member` | [`config.per-person-device`](config.md) |
| `store/config.settings-file` | [`config.corrupt-guard`](config.md) |
| `store/config.team-values` | [`config.team-policy`](config.md) |
| `store/conflict.records` | [`sync.conflict-records`](sync.md) |
| `store/document.moves` | [`document.move-tracking`](document.md) |
| `store/document.state` | [`document.lifecycle-status`](document.md) |
| `store/history.comment-versions` | [`history.comment-versions`](history.md) |
| `store/history.git` | [`history.git-source`](history.md) |
| `store/history.pack` | [`store.task-history-pack`](store.md) |
| `store/history.page` | [`history.note-timeline`](history.md) |
| `store/history.sync-and-recovery` | [`history.sync-and-recovery-source`](history.md) |
| `store/history.task-changes` | [`history.task-changes`](history.md) |
| `store/host.safe-path` | `host.safe-path` |
| `store/host.whole-file` | `host.atomic-write` |
| `store/lifecycle.archive` | [`lifecycle.archive`](lifecycle.md) |
| `store/lifecycle.attachments` | [`lifecycle.attachments`](lifecycle.md) |
| `store/lifecycle.delete` | [`lifecycle.delete`](lifecycle.md) |
| `store/lifecycle.health` | [`lifecycle.health-check`](lifecycle.md) |
| `store/lifecycle.keep-folders` | [`lifecycle.archive`](lifecycle.md) |
| `store/lifecycle.link-marks` | [`lifecycle.link-marks`](lifecycle.md) |
| `store/lifecycle.recorded-first` | [`lifecycle.crash-safe`](lifecycle.md) |
| `store/lifecycle.references` | [`lifecycle.reference-registry`](lifecycle.md) |
| `store/lifecycle.restore` | [`lifecycle.restore`](lifecycle.md) |
| `store/lifecycle.settle` | [`lifecycle.settle-and-retry`](lifecycle.md) |
| `store/store.admin-receipts` | [`ops.admin-receipt`](ops.md) |
| `store/store.catalog` | [`store.catalog`](store.md) |
| `store/store.choice-files` | [`store.choice-records`](store.md) |
| `store/store.conflicts-by-field` | [`store.field-merge`](store.md) |
| `store/store.deletion-receipts` | [`store.deletion-receipts`](store.md) |
| `store/store.delivery` | [`store.delivery-receipts`](store.md) |
| `store/store.device-caches` | [`store.device-caches`](store.md) |
| `store/store.device-id` | [`store.device-id`](store.md) |
| `store/store.drafts` | [`store.drafts`](store.md) |
| `store/store.events` | [`store.event-log`](store.md) |
| `store/store.explorer-log` | [`split.section-history`](split.md) |
| `store/store.file-per-device` | [`store.file-per-device`](store.md) |
| `store/store.find` | [`store.locate-folder`](store.md) |
| `store/store.flags` | [`store.record-flags`](store.md) |
| `store/store.folder` | [`store.locate-folder`](store.md) |
| `store/store.held` | [`store.held-records`](store.md) |
| `store/store.last-view` | [`store.view-snapshots`](store.md) |
| `store/store.late-files` | [`store.late-files`](store.md) |
| `store/store.limits` | [`store.capacity-limits`](store.md) |
| `store/store.log-cache` | [`store.parsed-index`](store.md) |
| `store/store.move` | [`transfer.import-records`](transfer.md) |
| `store/store.notes-cache` | [`store.parsed-index`](store.md) |
| `store/store.packs` | [`store.event-packs`](store.md) |
| `store/store.page-settings` | [`store.note-metadata-log`](store.md) |
| `store/store.quit` | [`runtime.quit-flush`](runtime.md) |
| `store/store.read-again` | [`store.busy-retry`](store.md) |
| `store/store.readme` | [`store.readme`](store.md) |
| `store/store.record-service` | [`store.collection-readiness`](store.md) |
| `store/store.removals` | [`store.intentional-removals`](store.md) |
| `store/store.solo-comments` | [`store.event-log`](store.md) |
| `store/store.solo-tasks` | [`store.task-event-log`](store.md) |
| `store/store.state-of-a-person` | [`store.account-state`](store.md) |
| `store/store.wait-for-sync` | [`obsidian-sync.first-start-wait`](obsidian-sync.md) |
| `store/store.whiteboard-places` | [`graph.positions`](graph.md) |
| `store/store.whole-writes` | [`store.atomic-staging`](store.md) |
| `store/system.clean-device` | [`system.clean-device-and-rebuild`](system.md) |
| `store/system.clean-shared` | [`system.clean-shared`](system.md) |
| `store/system.clean-sync-files` | [`system.clean-device-and-rebuild`](system.md) |
| `store/system.clear-github-cache` | [`system.clean-device-and-rebuild`](system.md) |
| `store/system.log` | [`system.diagnostics-log`](system.md) |
| `store/system.problems` | [`system.health-indicator`](system.md) |
| `store/system.read-log` | [`system.diagnostics-query`](system.md) |
| `store/system.rebuild` | [`system.clean-device-and-rebuild`](system.md) |
| `store/transfer.first-personal-store` | Retired |
| `store/transfer.first-team-events` | Retired |
| `store/transfer.import-task-list` | [`transfer.import-task-list`](transfer.md) |
| `store/transfer.old-service-id` | Retired |
| `store/transfer.readiness` | [`transfer.device-readiness`](transfer.md) |
| `store/transfer.upgrade-steps` | [`transfer.plugin-takeover`](transfer.md) |
| `sync/access.ask-to-edit` | [`access.ask`](access.md) |
| `sync/access.audit` | [`access.crossings`](access.md) |
| `sync/access.commit-rules` | [`access.commit-hold`](access.md) |
| `sync/access.discard-held` | [`access.held-actions`](access.md) |
| `sync/access.wait-together` | [`access.wait-together`](access.md) |
| `sync/config.apply-now` | [`config.team-policy`](config.md) |
| `sync/config.loop-stop` | [`config.loop-stop`](config.md) |
| `sync/config.maintainers-join` | [`config.maintainers-join`](config.md) |
| `sync/config.no-secrets` | [`config.no-secrets`](config.md) |
| `sync/config.own-appearance` | [`config.own-appearance`](config.md) |
| `sync/config.share-now` | [`config.team-policy`](config.md) |
| `sync/config.team-plugin-settings` | [`config.team-policy`](config.md) |
| `sync/conflict.card` | [`sync.conflict-card`](sync.md) |
| `sync/conflict.copies` | [`sync.conflict-copies`](sync.md) |
| `sync/conflict.follows-page` | [`sync.conflict-follows-note`](sync.md) |
| `sync/conflict.record` | [`sync.conflict-records`](sync.md) |
| `sync/conflict.rights` | [`access.conflict-right`](access.md) |
| `sync/conflict.safe-choice` | [`sync.conflict-safe-choice`](sync.md) |
| `sync/conflict.todo` | [`sync.conflict-todo`](sync.md) |
| `sync/guard.excluded-folders` | [`guard.excluded-folders`](guard.md) |
| `sync/guard.git-attributes` | [`guard.git-attributes`](guard.md) |
| `sync/guard.git-hook` | [`guard.git-hook`](guard.md) |
| `sync/guard.hand-over` | [`guard.hand-over-maintainers`](guard.md) |
| `sync/guard.installer` | [`guard.install-team-vault`](guard.md) |
| `sync/guard.kept-back` | [`guard.hold-unverified-config`](guard.md) |
| `sync/guard.kept-versions` | [`guard.kept-versions`](guard.md) |
| `sync/guard.maintainer-chain` | [`guard.maintainer-chain`](guard.md) |
| `sync/guard.private-folder` | [`guard.private-folder`](guard.md) |
| `sync/guard.private-sort` | [`guard.private-sort`](guard.md) |
| `sync/guard.protected-paths` | [`guard.protected-paths`](guard.md) |
| `sync/guard.signatures` | [`guard.maintainer-signatures`](guard.md) |
| `sync/guard.top-level` | [`guard.top-level-folders`](guard.md) |
| `sync/guard.unapproved-plugins` | [`guard.unapproved-plugins`](guard.md) |
| `sync/guard.unverified-device` | [`guard.unverified-device`](guard.md) |
| `sync/history.sync-versions` | [`history.sync-and-recovery-source`](history.md) |
| `sync/layout.account-tabs` | [`layout.account-tabs`](layout.md) |
| `sync/layout.startup-views` | [`layout.startup-views`](layout.md) |
| `sync/layout.team-sidebars` | [`layout.team-sidebars`](layout.md) |
| `sync/presence.editing` | [`sync.presence-editing`](sync.md) |
| `sync/store.device-files` | [`store.file-per-device`](store.md) |
| `sync/sync.api` | [`sync.events-and-api`](sync.md) |
| `sync/sync.ask-github` | [`git.ask-github`](git.md) |
| `sync/sync.auto-cycle` | [`git.auto-cycle`](git.md) |
| `sync/sync.auto-enable` | Retired |
| `sync/sync.build-rollback` | [`system.build-rollback`](system.md) |
| `sync/sync.busy-files` | [`git.busy-files`](git.md) |
| `sync/sync.check-interval` | [`git.check-interval`](git.md) |
| `sync/sync.check-rhythm` | [`git.check-interval`](git.md) |
| `sync/sync.commit-message` | [`git.commit-message`](git.md) |
| `sync/sync.cut-pull` | [`git.interrupted-pull`](git.md) |
| `sync/sync.damaged-device-choice` | [`sync.damaged-device-choice`](sync.md) |
| `sync/sync.delivery` | [`sync.delivery-status`](sync.md) |
| `sync/sync.device-switch` | [`sync.method-choice`](sync.md) |
| `sync/sync.emptied-files` | [`sync.emptied-files`](sync.md) |
| `sync/sync.events` | [`sync.events-and-api`](sync.md) |
| `sync/sync.exact-commit` | [`sync.exact-commit`](sync.md) |
| `sync/sync.fast-records` | [`git.fast-records`](git.md) |
| `sync/sync.first-download` | [`obsidian-sync.first-start-wait`](obsidian-sync.md) |
| `sync/sync.first-push` | [`git.first-push`](git.md) |
| `sync/sync.fixed-branch` | [`git.fixed-branch`](git.md) |
| `sync/sync.git-program` | [`git.program`](git.md) |
| `sync/sync.gitignore-block` | [`git.gitignore-block`](git.md) |
| `sync/sync.half-moves` | [`git.half-moves`](git.md) |
| `sync/sync.holds` | [`sync.holds`](sync.md) |
| `sync/sync.idle-cost` | [`git.idle-cost`](git.md) |
| `sync/sync.letter-case` | [`git.letter-case-rename`](git.md) |
| `sync/sync.linked-folder` | [`git.linked-folder`](git.md) |
| `sync/sync.long-pause-reminder` | [`sync.long-pause-reminder`](sync.md) |
| `sync/sync.mass-deletion` | [`guard.mass-deletion`](guard.md) |
| `sync/sync.merge-json` | [`sync.merge-json`](sync.md) |
| `sync/sync.merge-lists` | [`sync.merge-lists`](sync.md) |
| `sync/sync.merge-properties` | [`sync.merge-properties`](sync.md) |
| `sync/sync.merge-reviews` | [`sync.merge-reviews`](sync.md) |
| `sync/sync.merge-store` | [`sync.merge-store`](sync.md) |
| `sync/sync.merge-tasks` | [`sync.merge-tasks`](sync.md) |
| `sync/sync.merge-text` | [`sync.merge-text`](sync.md) |
| `sync/sync.name-clash` | [`git.name-clash`](git.md) |
| `sync/sync.now` | [`sync.control-commands`](sync.md) |
| `sync/sync.obsidian-git` | [`git.obsidian-git-handover`](git.md) |
| `sync/sync.obsidian-settings` | [`config.obsidian-shared`](config.md) |
| `sync/sync.offline-retry` | [`sync.offline-retry`](sync.md) |
| `sync/sync.open-canvas` | [`sync.open-canvas-merge`](sync.md) |
| `sync/sync.open-note` | [`editor.join-changes`](editor.md) |
| `sync/sync.own-repository` | [`git.own-repository`](git.md) |
| `sync/sync.panel` | [`sync.panel`](sync.md) |
| `sync/sync.pause` | [`sync.control-commands`](sync.md) |
| `sync/sync.plugin-builds` | [`system.verified-build-delivery`](system.md) |
| `sync/sync.quiet-state` | [`git.quiet-state`](git.md) |
| `sync/sync.renames-known` | [`git.renames-known`](git.md) |
| `sync/sync.repository-forms` | [`git.repository-forms`](git.md) |
| `sync/sync.resume` | [`sync.control-commands`](sync.md) |
| `sync/sync.safe-stops` | [`git.safe-stops`](git.md) |
| `sync/sync.second-window` | [`sync.second-window-lock`](sync.md) |
| `sync/sync.set-aside-copies` | [`git.set-aside-copies`](git.md) |
| `sync/sync.settled-check` | [`sync.settled-check`](sync.md) |
| `sync/sync.skipped-files` | [`sync.skipped-files`](sync.md) |
| `sync/sync.stale-lock` | [`git.stale-lock`](git.md) |
| `sync/sync.status-bar` | [`sync.status-bar`](sync.md) |
| `sync/sync.status-op` | [`sync.status-op`](sync.md) |
| `sync/sync.tabs-follow` | [`document.tabs-follow`](document.md) |
| `sync/sync.wake` | [`sync.wake`](sync.md) |
| `sync/system.sync-cleanup` | [`system.clean-device-and-rebuild`](system.md) |
| `sync/system.sync-diagnostics` | [`system.diagnostics-log`](system.md) |
| `work/access.admin-items` | [`access.admin-work`](access.md) |
| `work/access.folder-rules` | [`access.task-guards`](access.md) |
| `work/access.page-properties` | [`access.note-policy`](access.md) |
| `work/auth.auto` | [`auth.github-auto`](auth.md) |
| `work/auth.connect` | [`auth.github-connect`](auth.md) |
| `work/auth.disconnect` | [`auth.github-disconnect`](auth.md) |
| `work/auth.other-account` | [`auth.github-match`](auth.md) |
| `work/auth.per-member` | [`auth.per-member`](auth.md) |
| `work/auth.retry` | [`auth.github-retry`](auth.md) |
| `work/auth.secret` | [`auth.github-secret`](auth.md) |
| `work/auth.wait-identity` | [`auth.wait-identity`](auth.md) |
| `work/board.api` | [`board.list`](board.md) |
| `work/board.bases-view` | Retired |
| `work/board.choices-tab` | [`board.kinds`](board.md) |
| `work/board.day-change` | [`board.day-change`](board.md) |
| `work/board.decisions-tab` | [`board.kinds`](board.md) |
| `work/board.density` | [`board.density`](board.md) |
| `work/board.device-view` | [`board.device-view`](board.md) |
| `work/board.diagnostics` | [`system.health-indicator`](system.md) |
| `work/board.discussions-tab` | [`comment.all-threads`](comment.md) |
| `work/board.drag-groups` | [`board.drag-groups`](board.md) |
| `work/board.fast-start` | [`board.fast-start`](board.md) |
| `work/board.fields` | [`board.fields`](board.md) |
| `work/board.filter` | [`board.filter`](board.md) |
| `work/board.filter-chips` | [`board.filter`](board.md) |
| `work/board.fold-groups` | [`board.fold-groups`](board.md) |
| `work/board.group-by` | [`board.group-by`](board.md) |
| `work/board.here-filter` | [`comment.find`](comment.md) |
| `work/board.in-place` | [`board.in-place`](board.md) |
| `work/board.include-all` | [`inbox.include-all`](inbox.md) |
| `work/board.keyboard` | [`board.keyboard`](board.md) |
| `work/board.late-refusal` | [`ui.late-refusal`](ui.md) |
| `work/board.layout-lanes` | [`board.layout-lanes`](board.md) |
| `work/board.layout-list` | [`board.layout-list`](board.md) |
| `work/board.layout-table` | [`board.layout-table`](board.md) |
| `work/board.member-link` | [`board.visit-view`](board.md) |
| `work/board.members` | [`board.filter`](board.md) |
| `work/board.menu` | [`board.menu`](board.md) |
| `work/board.move-window` | [`ui.move-window`](ui.md) |
| `work/board.narrow` | [`board.narrow`](board.md) |
| `work/board.notice-actions` | [`message.archive`](message.md) |
| `work/board.notices-tab` | [`message.board`](message.md) |
| `work/board.old-display` | Retired |
| `work/board.older` | [`board.show-closed`](board.md) |
| `work/board.open` | [`board.open`](board.md) |
| `work/board.progress` | [`board.progress`](board.md) |
| `work/board.projection-warning` | [`store.projection-warning`](store.md) |
| `work/board.refresh` | [`board.refresh`](board.md) |
| `work/board.related` | [`board.today`](board.md) |
| `work/board.render-guard` | [`ui.render-guard`](ui.md) |
| `work/board.reviews-tab` | [`board.kinds`](board.md) |
| `work/board.search` | [`board.search`](board.md) |
| `work/board.shared-tab` | [`ui.places`](ui.md) |
| `work/board.shared-views` | [`board.shared-views`](board.md) |
| `work/board.show-closed` | [`board.show-closed`](board.md) |
| `work/board.sort` | [`board.sort`](board.md) |
| `work/board.status-line` | [`board.faults`](board.md) |
| `work/board.tabs` | [`board.kinds`](board.md) |
| `work/board.unsaved-guard` | [`board.unsaved-guard`](board.md) |
| `work/board.visit-view` | [`board.visit-view`](board.md) |
| `work/board.waiting` | [`board.waiting`](board.md) |
| `work/board.waiting-marks` | [`board.waiting`](board.md) |
| `work/calendar.acknowledge` | [`calendar.acknowledge`](calendar.md) |
| `work/calendar.dialog` | [`calendar.dialog`](calendar.md) |
| `work/calendar.due` | [`calendar.due`](calendar.md) |
| `work/calendar.exact-moment` | [`calendar.exact-moment`](calendar.md) |
| `work/calendar.open` | [`calendar.open`](calendar.md) |
| `work/calendar.reminders` | [`calendar.reminders`](calendar.md) |
| `work/calendar.returns` | [`calendar.returns`](calendar.md) |
| `work/comment.resolve-all` | [`comment.resolve`](comment.md) |
| `work/config.project-root` | [`config.project-root`](config.md) |
| `work/config.scan-scope` | [`document.scan-scope`](document.md) |
| `work/config.team-default-view` | [`board.shared-views`](board.md) |
| `work/decision.admin` | [`decision.rights`](decision.md) |
| `work/decision.agent-conclude` | [`decision.start-end`](decision.md) |
| `work/decision.agent-write` | [`decision.create`](decision.md) |
| `work/decision.api` | [`decision.create`](decision.md) |
| `work/decision.apply` | [`decision.apply`](decision.md) |
| `work/decision.archive` | [`decision.archive`](decision.md) |
| `work/decision.archived-card` | [`decision.card`](decision.md) |
| `work/decision.ballot-safety` | [`decision.vote`](decision.md) |
| `work/decision.board-summary` | [`decision.browse`](decision.md) |
| `work/decision.browse` | [`decision.browse`](decision.md) |
| `work/decision.choice-block` | [`decision.card`](decision.md) |
| `work/decision.choice-ops` | [`decision.edit`](decision.md) |
| `work/decision.choice-record` | [`decision.record`](decision.md) |
| `work/decision.choice-restore` | [`decision.delete`](decision.md) |
| `work/decision.choice-revisit` | [`decision.again`](decision.md) |
| `work/decision.choice-safe` | [`decision.conflict`](decision.md) |
| `work/decision.conflict` | [`decision.conflict`](decision.md) |
| `work/decision.context` | [`decision.background`](decision.md) |
| `work/decision.counted-ballots` | [`decision.counted`](decision.md) |
| `work/decision.create` | [`decision.voters`](decision.md) |
| `work/decision.delete` | [`decision.delete`](decision.md) |
| `work/decision.details` | [`decision.details`](decision.md) |
| `work/decision.discussion` | [`decision.discussion`](decision.md) |
| `work/decision.draft` | [`decision.start-end`](decision.md) |
| `work/decision.edit` | [`decision.wording`](decision.md) |
| `work/decision.extension` | [`decision.more-time`](decision.md) |
| `work/decision.format` | [`decision.tie-breaker`](decision.md) |
| `work/decision.from-list` | [`decision.quick`](decision.md) |
| `work/decision.from-task` | [`decision.request`](decision.md) |
| `work/decision.grace` | [`decision.counted`](decision.md) |
| `work/decision.history` | [`decision.history`](decision.md) |
| `work/decision.link-from-task` | [`decision.relations`](decision.md) |
| `work/decision.links` | [`decision.relations`](decision.md) |
| `work/decision.manual-result` | Retired |
| `work/decision.older` | [`store.event-packs`](store.md) |
| `work/decision.open-source` | [`decision.places`](decision.md) |
| `work/decision.other` | [`decision.own-answer`](decision.md) |
| `work/decision.other-result` | [`decision.tie`](decision.md) |
| `work/decision.page-card` | [`decision.card`](decision.md) |
| `work/decision.page-deleted` | [`decision.places`](decision.md) |
| `work/decision.page-rights` | [`decision.place`](decision.md) |
| `work/decision.permission` | [`decision.discussion`](decision.md) |
| `work/decision.placement` | [`decision.place`](decision.md) |
| `work/decision.places` | [`decision.places`](decision.md) |
| `work/decision.priority` | [`decision.priority`](decision.md) |
| `work/decision.public-ballots` | [`decision.vote`](decision.md) |
| `work/decision.query` | [`decision.query`](decision.md) |
| `work/decision.quick-vote` | [`decision.quick`](decision.md) |
| `work/decision.read-only` | [`decision.rights`](decision.md) |
| `work/decision.real-dates` | [`decision.create`](decision.md) |
| `work/decision.recheck` | [`decision.wording`](decision.md) |
| `work/decision.redraw` | [`decision.card`](decision.md) |
| `work/decision.reference` | [`decision.place`](decision.md) |
| `work/decision.reference-note` | [`decision.places`](decision.md) |
| `work/decision.reminders` | [`decision.reminders`](decision.md) |
| `work/decision.seen-wording` | [`decision.wording`](decision.md) |
| `work/decision.slash` | [`decision.quick`](decision.md) |
| `work/decision.start-end` | [`decision.start-end`](decision.md) |
| `work/decision.state` | [`decision.state`](decision.md) |
| `work/decision.tie` | [`decision.tie`](decision.md) |
| `work/decision.undo-start` | [`decision.quick`](decision.md) |
| `work/decision.unread-vote` | [`decision.counted`](decision.md) |
| `work/decision.unsaved-words` | [`decision.unsaved`](decision.md) |
| `work/decision.vote` | [`decision.vote`](decision.md) |
| `work/decision.vote-in-inbox` | [`decision.reminders`](decision.md) |
| `work/decision.voters-quorum` | [`decision.voters`](decision.md) |
| `work/decision.withdraw` | [`decision.withdraw`](decision.md) |
| `work/detail.dialog` | [`detail.item`](detail.md) |
| `work/detail.discussion` | [`comment.in-item`](comment.md) |
| `work/detail.focus-comment` | [`detail.place`](detail.md) |
| `work/detail.from-notice` | [`detail.item`](detail.md) |
| `work/detail.old-dialog` | Retired |
| `work/detail.open-mode` | [`detail.open-mode`](detail.md) |
| `work/detail.pane` | [`detail.side`](detail.md) |
| `work/detail.router` | [`detail.item`](detail.md) |
| `work/detail.show-place` | [`detail.place`](detail.md) |
| `work/detail.task` | [`detail.item`](detail.md) |
| `work/export.guard` | [`forge.publish-guard`](forge.md) |
| `work/export.publish` | [`forge.publish-pr`](forge.md) |
| `work/export.publish-issue` | [`forge.publish-issue`](forge.md) |
| `work/export.published-list` | [`forge.published-list`](forge.md) |
| `work/export.record-follows` | [`forge.publish-record`](forge.md) |
| `work/export.redact` | [`export.redact`](export.md) |
| `work/export.resume` | [`forge.publish-resume`](forge.md) |
| `work/forge.account-pinned` | [`forge.account-pinned`](forge.md) |
| `work/forge.actions` | [`forge.actions`](forge.md) |
| `work/forge.api` | [`forge.api`](forge.md) |
| `work/forge.back-links` | [`forge.back-links`](forge.md) |
| `work/forge.cards` | [`forge.cards`](forge.md) |
| `work/forge.clear-cache` | [`forge.clear-cache`](forge.md) |
| `work/forge.comment` | [`forge.comment`](forge.md) |
| `work/forge.commit-pinned` | [`forge.commit-pinned`](forge.md) |
| `work/forge.copy-open` | [`forge.copy-open`](forge.md) |
| `work/forge.create-task` | [`forge.create-task`](forge.md) |
| `work/forge.enterprise` | [`forge.settings`](forge.md) |
| `work/forge.health` | [`forge.health`](forge.md) |
| `work/forge.item` | [`forge.item`](forge.md) |
| `work/forge.keyboard` | [`forge.keyboard`](forge.md) |
| `work/forge.lazy-start` | [`forge.lazy-start`](forge.md) |
| `work/forge.lists` | [`forge.lists`](forge.md) |
| `work/forge.merge` | [`forge.merge`](forge.md) |
| `work/forge.new-item` | [`forge.new-item`](forge.md) |
| `work/forge.news` | [`forge.alerts`](forge.md) |
| `work/forge.no-agent-posts` | [`forge.no-agent-posts`](forge.md) |
| `work/forge.offline` | [`forge.offline`](forge.md) |
| `work/forge.outbox` | [`forge.outbox`](forge.md) |
| `work/forge.partial-lists` | [`forge.partial-lists`](forge.md) |
| `work/forge.reactions` | [`forge.reactions`](forge.md) |
| `work/forge.remote-head` | [`forge.remote-head`](forge.md) |
| `work/forge.review` | [`forge.review`](forge.md) |
| `work/forge.review-todos` | [`forge.alerts`](forge.md) |
| `work/forge.safe-text` | [`forge.safe-text`](forge.md) |
| `work/forge.scope` | [`forge.scope`](forge.md) |
| `work/forge.snapshots` | [`forge.snapshots`](forge.md) |
| `work/forge.switch-project` | [`forge.switch-project`](forge.md) |
| `work/forge.threads` | [`forge.threads`](forge.md) |
| `work/forge.view` | [`forge.view`](forge.md) |
| `work/graph.canvas-export` | [`graph.canvas-export`](graph.md) |
| `work/graph.connect-by-line` | [`graph.connect-by-line`](graph.md) |
| `work/graph.cycle-mark` | [`graph.cycle-mark`](graph.md) |
| `work/graph.engine` | [`graph.engine`](graph.md) |
| `work/graph.followers` | [`task.followers`](task.md) |
| `work/graph.many-at-once` | [`task.many-at-once`](task.md) |
| `work/graph.order-lists` | [`detail.order`](detail.md) |
| `work/graph.parent` | [`task.parent`](task.md) |
| `work/graph.positions` | [`graph.positions`](graph.md) |
| `work/graph.prerequisites` | [`task.prerequisites`](task.md) |
| `work/graph.progress` | [`task.progress`](task.md) |
| `work/graph.refusals` | [`task.refusals`](task.md) |
| `work/graph.related` | [`task.related`](task.md) |
| `work/graph.remove-line` | [`graph.remove-line`](graph.md) |
| `work/graph.subtask-inline` | [`detail.subtasks`](detail.md) |
| `work/graph.tick-subtask` | [`detail.subtasks`](detail.md) |
| `work/graph.tidy` | [`graph.whiteboard`](graph.md) |
| `work/graph.whiteboard` | [`graph.whiteboard`](graph.md) |
| `work/mention.convert` | [`mention.convert`](mention.md) |
| `work/mention.dismiss` | [`inbox.mention-dismiss`](inbox.md) |
| `work/mention.document-tasks` | [`board.about-note`](board.md) |
| `work/mention.link-task` | [`mention.convert`](mention.md) |
| `work/mention.read-when-done` | [`inbox.mention-read-when-done`](inbox.md) |
| `work/mention.request-tag` | [`decision.request`](decision.md) |
| `work/mention.tab` | [`inbox.mentions-view`](inbox.md) |
| `work/message.compose` | [`message.write`](message.md) |
| `work/message.withdraw` | [`message.withdraw`](message.md) |
| `work/project.bind` | [`project.binding`](project.md) |
| `work/project.binding` | [`project.binding`](project.md) |
| `work/project.default-binding` | [`project.binding`](project.md) |
| `work/project.follow-folder` | [`project.follow-folder`](project.md) |
| `work/project.fresh-table` | [`project.fresh-table`](project.md) |
| `work/project.invalid-file` | [`project.binding`](project.md) |
| `work/project.open-from-folder` | [`project.open-from-folder`](project.md) |
| `work/project.ops` | [`project.binding`](project.md) |
| `work/project.safe-folders` | [`project.safe-folders`](project.md) |
| `work/project.suggest` | [`project.suggest`](project.md) |
| `work/project.unbind` | [`project.binding`](project.md) |
| `work/review.agent-notice` | [`review.agent-notice`](review.md) |
| `work/review.agent-verdict` | Retired |
| `work/review.approve` | [`review.approve`](review.md) |
| `work/review.changes` | [`review.changes`](review.md) |
| `work/review.check` | [`review.check`](review.md) |
| `work/review.copy-link` | [`review.copy-link`](review.md) |
| `work/review.explorer-list` | [`review.explorer-list`](review.md) |
| `work/review.flow` | [`review.flow`](review.md) |
| `work/review.follows-page` | [`review.follows-page`](review.md) |
| `work/review.in-order` | [`review.in-order`](review.md) |
| `work/review.legacy` | [`review.legacy`](review.md) |
| `work/review.line` | [`review.line`](review.md) |
| `work/review.line-follows` | [`review.line`](review.md) |
| `work/review.list` | [`review.list`](review.md) |
| `work/review.new-reviewer` | [`review.new-reviewer`](review.md) |
| `work/review.people-decide` | [`review.people-decide`](review.md) |
| `work/review.pull-requests` | [`review.pull-requests`](review.md) |
| `work/review.reminders` | [`review.reminders`](review.md) |
| `work/review.reopen` | [`review.reopen`](review.md) |
| `work/review.request` | [`review.request`](review.md) |
| `work/review.revised` | [`review.revised`](review.md) |
| `work/review.trajectory` | [`review.trajectory`](review.md) |
| `work/review.two-devices` | [`review.two-devices`](review.md) |
| `work/system.projects-diagnostics` | [`system.project-diagnostics`](system.md) |
| `work/task.acceptance` | [`task.acceptance`](task.md) |
| `work/task.agent-create` | [`task.create`](task.md) |
| `work/task.agent-link-page` | [`task.edit`](task.md) |
| `work/task.agent-update` | [`task.edit`](task.md) |
| `work/task.archive` | [`task.archive`](task.md) |
| `work/task.author-stays` | [`task.author-stays`](task.md) |
| `work/task.change-queue` | [`task.change-queue`](task.md) |
| `work/task.checkbox` | [`task.checkbox`](task.md) |
| `work/task.checkbox-repeat` | [`task.checkbox-repeat`](task.md) |
| `work/task.checkbox-signs` | [`task.checkbox-signs`](task.md) |
| `work/task.checkbox-switch` | [`board.checkboxes`](board.md) |
| `work/task.comments-copy` | [`task.comments-copy`](task.md) |
| `work/task.conflict` | [`task.edit`](task.md) |
| `work/task.copy-link` | [`task.copy-link`](task.md) |
| `work/task.create` | [`task.create`](task.md) |
| `work/task.create-in-group` | [`task.create-in-group`](task.md) |
| `work/task.cycle` | [`task.repeat`](task.md) |
| `work/task.db-copy` | Retired |
| `work/task.default-due` | [`task.default-due`](task.md) |
| `work/task.delete` | [`task.delete`](task.md) |
| `work/task.description` | [`task.description`](task.md) |
| `work/task.destination` | [`task.create`](task.md) |
| `work/task.document-task` | [`task.document-task`](task.md) |
| `work/task.documents` | [`task.documents`](task.md) |
| `work/task.documents-follow` | [`task.documents-follow`](task.md) |
| `work/task.draft-author` | [`detail.draft`](detail.md) |
| `work/task.draft-undo` | [`detail.draft`](detail.md) |
| `work/task.due` | [`task.due`](task.md) |
| `work/task.earlier-assignee` | [`access.previous-assignments`](access.md) |
| `work/task.edit` | [`task.edit`](task.md) |
| `work/task.editors` | [`task.permission`](task.md) |
| `work/task.event-store` | [`store.task-event-log`](store.md) |
| `work/task.follows-page` | [`task.follows-page`](task.md) |
| `work/task.hand-edit` | [`task.hand-edit`](task.md) |
| `work/task.history` | [`task.history`](task.md) |
| `work/task.history-pack` | [`store.task-history-pack`](store.md) |
| `work/task.index` | [`store.parsed-index`](store.md) |
| `work/task.keep-both` | [`transfer.keep-both-tasks`](transfer.md) |
| `work/task.labels` | [`task.tags`](task.md) |
| `work/task.large-lists` | [`board.long-lists`](board.md) |
| `work/task.latest-values` | [`detail.draft`](detail.md) |
| `work/task.legacy-list` | [`transfer.import-task-list`](transfer.md) |
| `work/task.list-merge` | [`task.list-merge`](task.md) |
| `work/task.member-page` | [`task.readable-copy`](task.md) |
| `work/task.menu` | [`board.menu`](board.md) |
| `work/task.merge-devices` | [`sync.merge-tasks`](sync.md) |
| `work/task.nest` | [`board.nest`](board.md) |
| `work/task.open-source` | [`task.open-source`](task.md) |
| `work/task.optimistic` | [`task.optimistic`](task.md) |
| `work/task.order` | [`board.order`](board.md) |
| `work/task.page-untouched` | [`task.minimal-rewrite`](task.md) |
| `work/task.people` | [`task.people`](task.md) |
| `work/task.permission` | [`task.permission`](task.md) |
| `work/task.priority` | [`task.priority`](task.md) |
| `work/task.project` | [`task.project`](task.md) |
| `work/task.quarter-page` | [`transfer.quarterly-task-archive`](transfer.md) |
| `work/task.query` | [`task.query`](task.md) |
| `work/task.record` | [`task.record`](task.md) |
| `work/task.refusal-reasons` | [`task.refusal-reasons`](task.md) |
| `work/task.safe-write` | [`task.safe-write`](task.md) |
| `work/task.set-aside` | [`transfer.quarantine-unreadable-note`](transfer.md) |
| `work/task.status` | [`task.status`](task.md) |
| `work/task.unconfirmed-words` | [`detail.draft`](detail.md) |
| `work/task.unfinished-code` | [`task.close-fence`](task.md) |
| `work/ui.projects-language` | [`ui.language`](ui.md) |
