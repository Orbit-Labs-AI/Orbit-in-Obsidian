# Error codes

English | [简体中文](errors.zh-CN.md) | [Reference index](README.md)

Refusal codes declared by the kernel and by module operations.

## Kernel codes

| Code | Meaning | Declared by operations |
| --- | --- | ---: |
| `ask-first` | Confirm the proposed action in Orbit before it runs. | 0 |
| `busy` | Several runs are active. Try again when one finishes. | 18 |
| `cancelled` | The request was cancelled before it started or while it was running. | 0 |
| `changed` | The record or the selected version has changed since you reviewed it. | 42 |
| `conflict` | Choose between the competing values before approving this record. | 3 |
| `erased` | This record was erased for good and cannot be restored. | 1 |
| `failed` | Orbit could not save this private file. | 4 |
| `forbidden` | rights cannot be checked | 0 |
| `full` | There is not enough storage space on this device to save this file. Free space and try again. | 2 |
| `incomplete` | Part of this record is missing. Wait for it before deciding. | 0 |
| `invalid` | Only team settings can be locked or unlocked. | 6 |
| `loop` | This setting is held locally after repeated conflicting writes. | 0 |
| `missing` | The record is not here. | 43 |
| `mixed-scope` | Only private records can be erased together in this operation. | 4 |
| `not-allowed` | This setting is locked by the team. | 26 |
| `off` | Orbit cannot check what may be shared yet. | 5 |
| `on-its-way` | The record or part of its content has not reached this device yet. | 5 |
| `over` | This operation ended. | 25 |
| `person-only` | Only the owner pressing in the window can lend a private record. | 8 |
| `plan-changed` | The plan changed or expired. Check it again. | 0 |
| `private` | Orbit cannot check access again. Change the record directly instead of undoing this action. | 48 |
| `reused` | Another request already used this key. | 5 |
| `stale` | The action no longer matches the current state. Check the latest version and try again. | 16 |
| `too-large` | This file is larger than 20 MB and cannot be attached. | 3 |
| `too-long` | The operation exceeded its time limit. | 5 |
| `too-many` | This run has reached the limit for private proposals. | 18 |
| `uncertain` | This may have happened; check before trying again. | 3 |
| `unknown` | Orbit cannot find the requested operation, view, part or collection. | 8 |
| `unreadable` | A newer Orbit wrote this field. Update Orbit to read it before deciding. | 2 |
| `unseen` | Review the record or the conflicting versions before deciding. | 2 |

## Operation refusal codes

| Code | Operation | Meaning |
| --- | --- | --- |
| `account` | [`forge.create-comment`](forge.md) | The GitHub account changed or is no longer connected. Nothing was sent. |
| `account` | [`forge.create-issue`](forge.md) | The GitHub account changed or is no longer connected. Nothing was sent. |
| `account` | [`forge.merge-pull`](forge.md) | The GitHub account changed or is no longer connected. Nothing was sent. |
| `account` | [`forge.publish-note`](forge.md) | The GitHub account changed or is no longer connected. Nothing was sent. |
| `account` | [`forge.react`](forge.md) | The GitHub account changed or is no longer connected. Nothing was sent. |
| `account` | [`forge.resolve-thread`](forge.md) | The GitHub account changed or is no longer connected. Nothing was sent. |
| `account` | [`forge.review-pull`](forge.md) | The GitHub account changed or is no longer connected. Nothing was sent. |
| `account` | [`forge.update-item`](forge.md) | The GitHub account changed or is no longer connected. Nothing was sent. |
| `address` | [`model.create-server`](model.md) | This address can't be used. Write it like http://localhost:11434 or https://models.example.org/v1. |
| `address` | [`model.update-server`](model.md) | This address can't be used. Write it like http://localhost:11434 or https://models.example.org/v1. |
| `agent-unredacted` | [`logs.export-report`](logs.md) | An agent may only read a redacted report, never names or contents. |
| `all` | [`project.connect`](project.md) | In a team a project can't have the whole vault |
| `all` | [`project.create`](project.md) | In a team a project can't have the whole vault |
| `all` | [`project.get-destination`](project.md) | In a team a project can't have the whole vault |
| `all` | [`project.open-new`](project.md) | In a team a project can't have the whole vault |
| `alone` | [`memory.create`](memory.md) | You are alone in this workspace, so there is nobody to share it with |
| `alone` | [`memory.share`](memory.md) | You are alone in this workspace, so there is nobody to share it with |
| `already-applied` | [`agent.apply-proposal`](agent.md) | This proposed change was already handled |
| `already-applied` | [`agent.dismiss-proposal`](agent.md) | This proposed change was already handled |
| `already-approved` | [`flow.approve`](flow.md) | This step is already satisfied |
| `already-approved` | [`review.approve`](review.md) | This version is already approved. Only a person can reopen an unchanged note. |
| `already-approved` | [`review.submit`](review.md) | This version is already approved. Only a person can reopen an unchanged note. |
| `already-asked` | [`review.submit`](review.md) | This note is under review already. Whoever asked can change the people and the day. |
| `already-asking` | [`agent.ask-back`](agent.md) | This request already has a question waiting for an answer |
| `already-bound` | [`flow.bind-template`](flow.md) | The project is bound to another version; choose upgrade to move it |
| `already-submitted` | [`task.submit`](task.md) | It already awaits acceptance, so this report wasn't saved. Send it back first, then submit it again. |
| `already-team` | [`guard.found-team`](guard.md) | This Git repository already is a team workspace. Clone it and choose “Somebody new” when you open it. |
| `always-asks` | [`tool.create-approval`](tool.md) | This kind of change needs your yes every time |
| `anchors-off` | [`task.add-passages`](task.md) | Passages can’t be read or kept now. Nothing was written. |
| `anchors-off` | [`task.create`](task.md) | Passages can’t be read or kept now. Nothing was written. |
| `anchors-off` | [`task.from-selection`](task.md) | Passages can’t be read or kept now. Nothing was written. |
| `another-waits` | [`split.continue-move`](split.md) | An interrupted move is still being checked. Try again in a moment. |
| `another-waits` | [`split.copy`](split.md) | An interrupted move is still being checked. Try again in a moment. |
| `another-waits` | [`split.move`](split.md) | An interrupted move is still being checked. Try again in a moment. |
| `another-waits` | [`split.undo-last`](split.md) | An interrupted move is still being checked. Try again in a moment. |
| `another-waits` | [`split.undo-move`](split.md) | An interrupted move is still being checked. Try again in a moment. |
| `answer-full` | [`model.reserve-request`](model.md) | This answer has used all the tokens that one answer may have. |
| `answered` | [`review.give-back`](review.md) | Somebody who has answered can’t be taken off. The answer stays until the next round. |
| `answered` | [`review.update`](review.md) | Somebody who has answered can’t be taken off. The answer stays until the next round. |
| `archived` | [`board.move-card`](board.md) | It is archived; take it out of the archive first |
| `archived` | [`component.to-text`](component.md) | This note is archived and cannot be changed. |
| `archived` | [`decision.conclude`](decision.md) | Restore this decision from the archive first. |
| `archived` | [`decision.propose`](decision.md) | Restore this decision from the archive first. |
| `archived` | [`decision.reopen`](decision.md) | Restore this decision from the archive first. |
| `archived` | [`decision.update`](decision.md) | Restore this decision from the archive first. |
| `at-once-limit` | [`agent.start-part`](agent.md) | The maximum number of concurrently running subtasks is reached; wait for one to finish. |
| `at-work` | [`alphaino.delete-chat`](alphaino.md) | AlphainO is still working in this chat; stop it first |
| `audience` | [`alphaino.create-question`](alphaino.md) | Only the member who started a team chat can send text to it. Keep private context, attachments and credentials out of team chats. |
| `backwards` | [`memory.create`](memory.md) | It can't end before it begins |
| `backwards` | [`memory.replace`](memory.md) | It can't end before it begins |
| `backwards` | [`memory.update`](memory.md) | It can't end before it begins |
| `bad-id` | [`docmodel.patch`](docmodel.md) | use 1 to 128 English letters, digits or hyphens for a block ID, without ^. |
| `bad-words` | [`search.copy`](search.md) | This search is incomplete or holds something that can't be read |
| `bad-words` | [`search.find`](search.md) | This search is incomplete or holds something that can't be read |
| `ballots-cast` | [`decision.correct`](decision.md) | People have voted. Say whether this is only a correction, or a new question that everybody answers again. |
| `being-undone` | [`agent.confirm-answer`](agent.md) | This answer is being taken back |
| `being-undone` | [`agent.drop-answer`](agent.md) | This answer is being taken back |
| `being-undone` | [`agent.place-answer`](agent.md) | This answer is being taken back |
| `being-written` | [`agent.confirm-answer`](agent.md) | This answer is being written |
| `being-written` | [`agent.drop-answer`](agent.md) | This answer is being written |
| `being-written` | [`agent.place-answer`](agent.md) | This answer is being written |
| `being-written` | [`agent.view-answer`](agent.md) | This answer is being written |
| `blanks` | [`template.create-note`](template.md) | A blank that has to be filled in is empty. |
| `blanks` | [`template.insert`](template.md) | A blank that has to be filled in is empty. |
| `broken` | [`compose.join`](compose.md) | A note can’t be restored. Fix its formatting or keep the originals. |
| `broken` | [`docmodel.patch`](docmodel.md) | The text would break the note. |
| `busy` | [`cite.add-citation`](cite.md) | The note can't be changed at this moment. |
| `busy` | [`cite.update-bibliography`](cite.md) | The note can't be changed at this moment. |
| `busy` | [`cite.update-citation`](cite.md) | The note can't be changed at this moment. |
| `busy` | [`compose.edit-through`](compose.md) | Wait for the current move to finish. |
| `busy` | [`compose.join`](compose.md) | Wait for the current move to finish. |
| `busy` | [`compose.move`](compose.md) | Wait for the current move to finish. |
| `busy` | [`compose.show`](compose.md) | Wait for the current move to finish. |
| `busy` | [`compose.split`](compose.md) | Wait for the current move to finish. |
| `busy` | [`compose.take-out`](compose.md) | Wait for the current move to finish. |
| `busy` | [`docmodel.get`](docmodel.md) | The note cannot be read at this moment. |
| `busy` | [`docmodel.patch`](docmodel.md) | The note cannot be changed at this moment. |
| `busy` | [`sync.resolve-conflict`](sync.md) | Finish editing this file and try again. |
| `busy` | [`system.clean-shared`](system.md) | Finish migration and sync, then check device versions. |
| `busy` | [`system.inspect-shared`](system.md) | Finish migration and sync, then check device versions. |
| `busy` | [`template.create`](template.md) | The note can't be written at this moment. |
| `busy` | [`template.create-note`](template.md) | The note can't be written at this moment. |
| `busy` | [`template.insert`](template.md) | The note can't be written at this moment. |
| `busy` | [`template.undo`](template.md) | The note can't be written at this moment. |
| `changed` | [`access.confirm-people`](access.md) | The rule changed. Read it again. |
| `changed` | [`agent.resume-request`](agent.md) | The passage or its discussion changed; nothing was sent to the agent |
| `changed` | [`cite.add-citation`](cite.md) | The note has changed since it was read. Nothing was written. |
| `changed` | [`cite.update-bibliography`](cite.md) | The note has changed since it was read. Nothing was written. |
| `changed` | [`cite.update-citation`](cite.md) | The note has changed since it was read. Nothing was written. |
| `changed` | [`component.add-row`](component.md) | This table has changed. Nothing was written. |
| `changed` | [`component.to-text`](component.md) | This note changed meanwhile. Nothing was written. |
| `changed` | [`compose.edit-through`](compose.md) | The blocks changed. Nothing moved. |
| `changed` | [`compose.join`](compose.md) | The blocks changed. Nothing moved. |
| `changed` | [`compose.move`](compose.md) | The blocks changed. Nothing moved. |
| `changed` | [`compose.open`](compose.md) | The blocks changed. Nothing moved. |
| `changed` | [`compose.show`](compose.md) | The blocks changed. Nothing moved. |
| `changed` | [`compose.split`](compose.md) | The blocks changed. Nothing moved. |
| `changed` | [`compose.take-out`](compose.md) | The blocks changed. Nothing moved. |
| `changed` | [`decision.apply`](decision.md) | The record changed. Check it before confirming. |
| `changed` | [`decision.object`](decision.md) | The record changed. Check it before confirming. |
| `changed` | [`decision.propose`](decision.md) | The record changed. Check it before confirming. |
| `changed` | [`docmodel.patch`](docmodel.md) | The block was changed after it was read. |
| `changed` | [`forge.create-comment`](forge.md) | This changed on GitHub after you looked at it. Nothing was sent. |
| `changed` | [`forge.create-issue`](forge.md) | This changed on GitHub after you looked at it. Nothing was sent. |
| `changed` | [`forge.merge-pull`](forge.md) | This changed on GitHub after you looked at it. Nothing was sent. |
| `changed` | [`forge.publish-note`](forge.md) | This changed on GitHub after you looked at it. Nothing was sent. |
| `changed` | [`forge.react`](forge.md) | This changed on GitHub after you looked at it. Nothing was sent. |
| `changed` | [`forge.resolve-thread`](forge.md) | This changed on GitHub after you looked at it. Nothing was sent. |
| `changed` | [`forge.review-pull`](forge.md) | This changed on GitHub after you looked at it. Nothing was sent. |
| `changed` | [`forge.update-item`](forge.md) | This changed on GitHub after you looked at it. Nothing was sent. |
| `changed` | [`history.restore`](history.md) | The note changed, so nothing was brought back. Check the new comparison and try again. |
| `changed` | [`inbox.update`](inbox.md) | The inbox changed. Refresh it and try again. |
| `changed` | [`mention.ask`](mention.md) | The passage or its discussion changed; nothing was sent to the agent |
| `changed` | [`mention.convert`](mention.md) | The task changed meanwhile; check it before linking |
| `changed` | [`mention.resend`](mention.md) | The note changed meanwhile; review it and send again |
| `changed` | [`model.create-consent`](model.md) | The recipient, account, key or price has just changed. Please read it again. |
| `changed` | [`property.credit`](property.md) | This note changed a moment ago. Try again |
| `changed` | [`property.hand-over`](property.md) | This note changed a moment ago. Try again |
| `changed` | [`property.tidy`](property.md) | This note changed a moment ago. Try again |
| `changed` | [`property.update`](property.md) | This note changed a moment ago. Try again |
| `changed` | [`property.update-people`](property.md) | This note changed a moment ago. Try again |
| `changed` | [`review.approve`](review.md) | This note changed since you looked at it. Check what changed before deciding. |
| `changed` | [`review.send-back`](review.md) | This note changed since you looked at it. Check what changed before deciding. |
| `changed` | [`task.make-note`](task.md) | The note changed. Review it again. |
| `changed` | [`template.insert`](template.md) | The note has changed since it was read. Nothing was written. |
| `changed` | [`tool.allow-steps`](tool.md) | Something has changed since you looked; please decide again |
| `changed-by-person` | [`comment.update`](comment.md) | Somebody has changed the words of this comment, so an agent can’t change them any more |
| `changed-since-seen` | [`layout.delete-team-layout`](layout.md) | That team layout offer changed and no longer matches what you expected to delete. |
| `character` | [`document.create`](document.md) | A title can’t contain \ / : * ? " < > \|, which some devices refuse in file names. |
| `checkbox-line` | [`task.from-selection`](task.md) | This is a plain checkbox. In List on the board, expand “Checkboxes in notes” and give this line a date. |
| `circle` | [`decision.update`](decision.md) | A decision can't replace itself |
| `circle` | [`task.create`](task.md) | The task would wait for itself |
| `circle` | [`task.move`](task.md) | The task would wait for itself |
| `circle` | [`task.split`](task.md) | The task would wait for itself |
| `circle` | [`task.update`](task.md) | The task would wait for itself |
| `cited` | [`cite.delete-reference`](cite.md) | Notes still cite it. |
| `closed` | [`comment.add-passage`](comment.md) | Discussions on this item are read-only. |
| `closed` | [`comment.create`](comment.md) | Discussions on this item are read-only. |
| `closed` | [`comment.delete`](comment.md) | Discussions on this item are read-only. |
| `closed` | [`comment.delete-thread`](comment.md) | Discussions on this item are read-only. |
| `closed` | [`comment.reopen`](comment.md) | Discussions on this item are read-only. |
| `closed` | [`comment.reply`](comment.md) | Discussions on this item are read-only. |
| `closed` | [`comment.resolve`](comment.md) | Discussions on this item are read-only. |
| `closed` | [`comment.restore`](comment.md) | Discussions on this item are read-only. |
| `closed` | [`search.list-excerpts`](search.md) | This file is in a folder that search leaves out |
| `closed` | [`task.add-passages`](task.md) | The task is closed; reopen it first |
| `closed` | [`task.cancel`](task.md) | The task is closed; reopen it first |
| `closed` | [`task.create`](task.md) | The task is closed; reopen it first |
| `closed` | [`task.finish`](task.md) | The task is closed; reopen it first |
| `closed` | [`task.move`](task.md) | The task is closed; reopen it first |
| `closed` | [`task.set-repeat`](task.md) | The task is closed; reopen it first |
| `closed` | [`task.skip`](task.md) | The task is closed; reopen it first |
| `closed` | [`task.split`](task.md) | The task is closed; reopen it first |
| `closed` | [`task.submit`](task.md) | The task is closed; reopen it first |
| `closed` | [`task.update`](task.md) | The task is closed; reopen it first |
| `competing` | [`decision.conclude`](decision.md) | There are two versions of the question or an option. Choose one first. |
| `competing` | [`decision.correct`](decision.md) | There are two versions of the question or an option. Choose one first. |
| `competing` | [`decision.propose`](decision.md) | There are two versions of the question or an option. Choose one first. |
| `competing` | [`decision.reopen`](decision.md) | There are two versions of the question or an option. Choose one first. |
| `competing` | [`decision.reword`](decision.md) | There are two versions of the question or an option. Choose one first. |
| `competing` | [`decision.update`](decision.md) | There are two versions of the question or an option. Choose one first. |
| `competing` | [`decision.vote`](decision.md) | There are two versions of the question or an option. Choose one first. |
| `conflict` | [`component.add-row`](component.md) | This row may have been added already. Look at the table before you add it again. |
| `conflict` | [`docmodel.patch`](docmodel.md) | It cannot be told whether an earlier attempt was written. |
| `conflict` | [`flow.grant-exception`](flow.md) | A conflict is open, so no exception can be granted |
| `cross-person` | [`agent.start-part`](agent.md) | A request from another person cannot be split into multiple Swarm subtasks. |
| `cut` | [`docmodel.patch`](docmodel.md) | only part of this block or section was shown. Read it alone with docmodel.get and a larger budget, or use words for text you have seen. |
| `damaged` | [`search.list-excerpts`](search.md) | This file is damaged and can't be read |
| `day-limit` | [`agent.create-request`](agent.md) | {person}'s device has taken its requests for today; try after local midnight. |
| `day-limit` | [`agent.receive-request`](agent.md) | {person}'s device has taken its requests for today; try after local midnight. |
| `day-limit` | [`agent.resume-request`](agent.md) | {person}'s device has taken its requests for today; try after local midnight. |
| `day-limit` | [`agent.start-request`](agent.md) | {person}'s device has taken its requests for today; try after local midnight. |
| `deadline` | [`decision.reopen`](decision.md) | Say until when people can vote, or that there is no deadline. |
| `decided` | [`decision.apply`](decision.md) | This decision has been made. Reopen it before making changes. |
| `decided` | [`decision.conclude`](decision.md) | This decision has been made. Reopen it before making changes. |
| `decided` | [`decision.correct`](decision.md) | This decision has been made. Reopen it before making changes. |
| `decided` | [`decision.create`](decision.md) | This decision has been made. Reopen it before making changes. |
| `decided` | [`decision.propose`](decision.md) | This decision has been made. Reopen it before making changes. |
| `decided` | [`decision.reword`](decision.md) | This decision has been made. Reopen it before making changes. |
| `decided` | [`decision.update`](decision.md) | This decision has been made. Reopen it before making changes. |
| `deleted` | [`alphaino.add-answer`](alphaino.md) | This chat was deleted, so nothing was written; your words are still here |
| `deleted` | [`alphaino.create-question`](alphaino.md) | This chat was deleted, so nothing was written; your words are still here |
| `deleted` | [`comment.add-passage`](comment.md) | This item was deleted. You can still read the discussion. |
| `deleted` | [`comment.create`](comment.md) | This item was deleted. You can still read the discussion. |
| `deleted` | [`comment.delete`](comment.md) | This item was deleted. You can still read the discussion. |
| `deleted` | [`comment.delete-thread`](comment.md) | This item was deleted. You can still read the discussion. |
| `deleted` | [`comment.get`](comment.md) | It was deleted |
| `deleted` | [`comment.list-wordings`](comment.md) | It was deleted |
| `deleted` | [`comment.reopen`](comment.md) | This item was deleted. You can still read the discussion. |
| `deleted` | [`comment.reply`](comment.md) | This item was deleted. You can still read the discussion. |
| `deleted` | [`comment.resolve`](comment.md) | This item was deleted. You can still read the discussion. |
| `deleted` | [`comment.restore`](comment.md) | This item was deleted. You can still read the discussion. |
| `deleted` | [`review.approve`](review.md) | This note has been deleted. |
| `deleted` | [`review.reopen`](review.md) | This note has been deleted. |
| `deleted` | [`review.revise`](review.md) | This note has been deleted. |
| `deleted` | [`review.send-back`](review.md) | This note has been deleted. |
| `deleted` | [`review.submit`](review.md) | This note has been deleted. |
| `denied` | [`forge.create-comment`](forge.md) | GitHub doesn’t let this account do this here. |
| `denied` | [`forge.create-issue`](forge.md) | GitHub doesn’t let this account do this here. |
| `denied` | [`forge.merge-pull`](forge.md) | GitHub doesn’t let this account do this here. |
| `denied` | [`forge.publish-note`](forge.md) | GitHub doesn’t let this account do this here. |
| `denied` | [`forge.react`](forge.md) | GitHub doesn’t let this account do this here. |
| `denied` | [`forge.resolve-thread`](forge.md) | GitHub doesn’t let this account do this here. |
| `denied` | [`forge.review-pull`](forge.md) | GitHub doesn’t let this account do this here. |
| `denied` | [`forge.update-item`](forge.md) | GitHub doesn’t let this account do this here. |
| `denied` | [`guard.hand-over-maintainers`](guard.md) | Only the verified super administrator can appoint or remove maintainers. |
| `denied` | [`guard.keep-erases`](guard.md) | Only a verified maintainer can sign accepted erases. |
| `denied` | [`metrics.page-get`](metrics.md) | A personal metric page is visible only to its owner. |
| `denied` | [`metrics.page-set`](metrics.md) | A personal metric page is visible only to its owner. |
| `denied` | [`sync.resolve-conflict`](sync.md) | You cannot change this file. Both versions are kept. |
| `depth-limit` | [`agent.start-part`](agent.md) | Swarm subtasks can be nested at most two levels deep and cannot be split further. |
| `details-changed` | [`memory.merge`](memory.md) | The details have changed since they were read. Read them again |
| `details-changed` | [`memory.update`](memory.md) | The details have changed since they were read. Read them again |
| `drag-in-progress` | [`layout.apply-team-layout`](layout.md) | A drag is in progress; change layout when it ends. |
| `drag-in-progress` | [`layout.open-device-tabs`](layout.md) | A drag is in progress; change layout when it ends. |
| `drag-in-progress` | [`layout.reset-sidebar-defaults`](layout.md) | A drag is in progress; change layout when it ends. |
| `drag-in-progress` | [`layout.restore-previous-sidebars`](layout.md) | A drag is in progress; change layout when it ends. |
| `duplicate` | [`mention.convert`](mention.md) | This mention is already linked to another task |
| `duplicate-id` | [`docmodel.patch`](docmodel.md) | this ID occurs more than once, already belongs to another block, or the block already has a different ID. Check the existing IDs before choosing a new one. |
| `empty` | [`alphaino.add-answer`](alphaino.md) | Nothing is written yet |
| `empty` | [`alphaino.create-question`](alphaino.md) | Nothing is written yet |
| `empty` | [`alphaino.update-chat`](alphaino.md) | A title needs at least one letter |
| `empty` | [`comment.create`](comment.md) | Nothing is written yet |
| `empty` | [`comment.reply`](comment.md) | Nothing is written yet |
| `empty` | [`comment.update`](comment.md) | Nothing is written yet |
| `empty` | [`component.add-row`](component.md) | Fill in at least one cell first. |
| `empty` | [`component.to-text`](component.md) | This block has no text to turn into Markdown right now. |
| `empty` | [`compose.edit-through`](compose.md) | Choose blocks to move. |
| `empty` | [`compose.join`](compose.md) | Choose blocks to move. |
| `empty` | [`compose.move`](compose.md) | Choose blocks to move. |
| `empty` | [`compose.open`](compose.md) | Select text first, or put the cursor in the paragraph. |
| `empty` | [`compose.show`](compose.md) | Choose blocks to move. |
| `empty` | [`compose.split`](compose.md) | Choose blocks to move. |
| `empty` | [`compose.take-out`](compose.md) | Choose blocks to move. |
| `empty` | [`document.create`](document.md) | Enter a title. |
| `empty` | [`flow.create`](flow.md) | Say what the agent should do |
| `empty` | [`flow.turn-on`](flow.md) | Say what the agent should do |
| `empty` | [`guard.hand-over-maintainers`](guard.md) | The maintainer list cannot be empty. Keep at least one maintainer. |
| `empty` | [`inbox.report`](inbox.md) | Write a summary for the report |
| `empty` | [`memory.create`](memory.md) | Write down what should be remembered |
| `empty` | [`memory.merge`](memory.md) | Write down what should be remembered |
| `empty` | [`memory.replace`](memory.md) | Write down what should be remembered |
| `empty` | [`memory.share`](memory.md) | Write down what should be remembered |
| `empty` | [`memory.update`](memory.md) | Write down what should be remembered |
| `empty` | [`message.create`](message.md) | Nothing is written yet |
| `empty` | [`message.create-from-orbit`](message.md) | Nothing is written yet |
| `empty` | [`review.hand-in`](review.md) | Write one sentence of summary and name what there is to look at. |
| `empty` | [`store.erase`](store.md) | Choose at least one item to erase for good. |
| `empty` | [`store.erase-preview`](store.md) | Choose at least one item to erase for good. |
| `empty` | [`store.open-erase`](store.md) | Choose at least one item to erase for good. |
| `empty` | [`store.schedule-erase`](store.md) | Choose at least one item to erase for good. |
| `empty` | [`tool.allow-steps`](tool.md) | Nothing is chosen |
| `empty` | [`tool.run-steps`](tool.md) | Nothing is chosen |
| `ending` | [`cite.export-references`](cite.md) | The name has to end in .bib or .json. |
| `ending` | [`document.create`](document.md) | A title can’t end in a period or a space, which Windows refuses. |
| `enough` | [`memory.create`](memory.md) | Enough was remembered with this answer or today |
| `enough` | [`memory.replace`](memory.md) | Enough was remembered with this answer or today |
| `erased` | [`store.erase`](store.md) | This item was already erased for good and cannot be restored. |
| `everyone` | [`identity.create-group`](identity.md) | This name is for mentioning everyone. Choose another one. |
| `everyone` | [`identity.create-member`](identity.md) | This name is for mentioning everyone. Choose another one. |
| `everyone` | [`identity.join`](identity.md) | This name is for mentioning everyone. Choose another one. |
| `everyone` | [`identity.update-group`](identity.md) | This name is for mentioning everyone. Choose another one. |
| `everyone` | [`identity.update-member`](identity.md) | This name is for mentioning everyone. Choose another one. |
| `existing` | [`guard.begin-team`](guard.md) | A maintainer list exists or could not be ruled out. Ask the team's administrator or previous maintainers to check the roster and Git history. |
| `exists` | [`cite.export-references`](cite.md) | A file of that name exists. |
| `exists` | [`template.create`](template.md) | A template of that name exists. |
| `exists` | [`template.create-note`](template.md) | A note of that name exists. |
| `expired` | [`decision.restore-draft`](decision.md) | The 10-second Undo window for this draft has passed. |
| `failed` | [`system.clean-device`](system.md) | Could not rebuild indexes. Check local records and available storage. |
| `failed` | [`system.clean-shared`](system.md) | Could not verify cleanup. Check sync, then review the files again. |
| `failed` | [`system.inspect-shared`](system.md) | Could not verify cleanup. Check sync, then review the files again. |
| `failed` | [`ui.set-look`](ui.md) | The files could not be written, or Obsidian did not put the theme on. Nothing has changed. |
| `few` | [`compose.join`](compose.md) | It takes two notes at least. |
| `folder` | [`review.approve`](review.md) | Only notes can be reviewed, not folders. |
| `folder` | [`review.open`](review.md) | Only notes can be reviewed, not folders. |
| `folder` | [`review.reopen`](review.md) | Only notes can be reviewed, not folders. |
| `folder` | [`review.revise`](review.md) | Only notes can be reviewed, not folders. |
| `folder` | [`review.send-back`](review.md) | Only notes can be reviewed, not folders. |
| `folder` | [`review.submit`](review.md) | Only notes can be reviewed, not folders. |
| `folder-taken` | [`project.connect`](project.md) | This folder belongs to another project |
| `folder-taken` | [`project.create`](project.md) | This folder belongs to another project |
| `folder-taken` | [`project.open-new`](project.md) | This folder belongs to another project |
| `folder-unset` | [`guard.sort-private`](guard.md) | The private folder is not confirmed yet. Set it in settings first. |
| `forgotten` | [`memory.confirm`](memory.md) | The person took this back or let it be forgotten |
| `forgotten` | [`memory.create`](memory.md) | The person took this back or let it be forgotten |
| `forgotten` | [`memory.merge`](memory.md) | The person took this back or let it be forgotten |
| `forgotten` | [`memory.replace`](memory.md) | The person took this back or let it be forgotten |
| `forgotten` | [`memory.update`](memory.md) | The person took this back or let it be forgotten |
| `former-name` | [`project.create`](project.md) | A project had this name before |
| `full` | [`editor.set-draft`](editor.md) | This device can't keep more drafts. |
| `full` | [`sync.resolve-conflict`](sync.md) | There is no room to keep the earlier version. Free some space and try again. |
| `ghost-leaf` | [`layout.publish-team-layout`](layout.md) | Sidebars contain an unresolved placeholder leaf; publish once views finish loading. |
| `gone` | [`agent.start-request`](agent.md) | What the request is about is no longer there |
| `gone` | [`auth.check-account`](auth.md) | This account is no longer on this device. |
| `gone` | [`auth.delete-account`](auth.md) | This account is no longer on this device. |
| `gone` | [`auth.finish-removal`](auth.md) | This account is no longer on this device. |
| `gone` | [`auth.update-account`](auth.md) | This account is no longer on this device. |
| `gone` | [`component.add-row`](component.md) | The table is gone. Nothing was written. |
| `gone` | [`component.get`](component.md) | The block is no longer in the note. |
| `gone` | [`component.to-text`](component.md) | The block is no longer in the note. |
| `gone` | [`compose.edit-through`](compose.md) | The blocks are gone. Nothing moved. |
| `gone` | [`compose.join`](compose.md) | The blocks are gone. Nothing moved. |
| `gone` | [`compose.move`](compose.md) | The blocks are gone. Nothing moved. |
| `gone` | [`compose.show`](compose.md) | The blocks are gone. Nothing moved. |
| `gone` | [`compose.split`](compose.md) | The blocks are gone. Nothing moved. |
| `gone` | [`compose.take-out`](compose.md) | The blocks are gone. Nothing moved. |
| `gone` | [`docmodel.get`](docmodel.md) | The place is no longer in the note. |
| `gone` | [`docmodel.patch`](docmodel.md) | The block is no longer in the note. |
| `gone` | [`export.copy-markdown`](export.md) | The place is no longer in the note. |
| `gone` | [`export.get-markdown`](export.md) | The place is no longer in the note. |
| `gone` | [`forge.create-comment`](forge.md) | It was deleted on GitHub. |
| `gone` | [`forge.create-issue`](forge.md) | It was deleted on GitHub. |
| `gone` | [`forge.merge-pull`](forge.md) | It was deleted on GitHub. |
| `gone` | [`forge.publish-note`](forge.md) | It was deleted on GitHub. |
| `gone` | [`forge.react`](forge.md) | It was deleted on GitHub. |
| `gone` | [`forge.resolve-thread`](forge.md) | It was deleted on GitHub. |
| `gone` | [`forge.review-pull`](forge.md) | It was deleted on GitHub. |
| `gone` | [`forge.update-item`](forge.md) | It was deleted on GitHub. |
| `gone` | [`history.get-version`](history.md) | The source no longer has this version. Refresh the list. |
| `gone` | [`history.restore`](history.md) | The source no longer has this version. Refresh the list. |
| `gone` | [`identity.link-records`](identity.md) | This device was removed for good. Start it anew over there; it gets a new comparison code |
| `gone` | [`identity.remove-device`](identity.md) | This device was removed for good. Start it anew over there; it gets a new comparison code |
| `gone` | [`identity.trust-device`](identity.md) | This device was removed for good. Start it anew over there; it gets a new comparison code |
| `gone` | [`identity.unlink-records`](identity.md) | This device was removed for good. Start it anew over there; it gets a new comparison code |
| `gone` | [`model.check-server`](model.md) | This model server is no longer on this device. |
| `gone` | [`model.choose`](model.md) | This model isn't in the list. |
| `gone` | [`model.choose-account`](model.md) | This account is no longer on this device. |
| `gone` | [`model.delete-server`](model.md) | This model server is no longer on this device. |
| `gone` | [`model.record-server-check`](model.md) | This model server is no longer on this device. |
| `gone` | [`model.update-server`](model.md) | This model server is no longer on this device. |
| `has-key` | [`model.delete-server`](model.md) | Remove its key first, then the server. |
| `here` | [`cite.add-citation`](cite.md) | Code, formulas and properties can't hold a citation. |
| `hidden` | [`project.connect`](project.md) | A hidden folder can't belong to a project |
| `hidden` | [`project.create`](project.md) | A hidden folder can't belong to a project |
| `hidden` | [`project.get-destination`](project.md) | A hidden folder can't belong to a project |
| `hidden` | [`project.open-new`](project.md) | A hidden folder can't belong to a project |
| `hidden` | [`task.create`](task.md) | A task that only you can see can't be part or prerequisite of one that the team sees |
| `hidden` | [`task.move`](task.md) | A task that only you can see can't be part or prerequisite of one that the team sees |
| `hidden` | [`task.split`](task.md) | A task that only you can see can't be part or prerequisite of one that the team sees |
| `hidden` | [`task.update`](task.md) | A task that only you can see can't be part or prerequisite of one that the team sees |
| `his-own` | [`identity.update-member`](identity.md) | He has joined himself, so only he changes his name. |
| `http` | [`model.create-server`](model.md) | An address on the internet must begin with https; http is only for this computer or your own network. |
| `http` | [`model.update-server`](model.md) | An address on the internet must begin with https; http is only for this computer or your own network. |
| `in-conflict` | [`docmodel.patch`](docmodel.md) | this note contains a merge conflict. Choose which version to keep before making other edits. |
| `in-review` | [`forge.publish-note`](forge.md) | It is waiting for review. Publish it once it is approved. |
| `invalid` | [`docmodel.patch`](docmodel.md) | An edit lacks something or says too much. |
| `invalid` | [`flow.save-template`](flow.md) | A template needs at least one step, unique step IDs, and a required count no larger than the approvers |
| `invalid` | [`flow.set-rule`](flow.md) | A template needs at least one step, unique step IDs, and a required count no larger than the approvers |
| `invalid` | [`mention.ask`](mention.md) | A request doesn’t match its digest |
| `invalid` | [`mention.store-sending`](mention.md) | A request doesn’t match its digest |
| `invalid` | [`task.add-passages`](task.md) | Select at least one passage. |
| `invalid-digest` | [`guard.approve-build`](guard.md) | Build digests must be 64-character lowercase hex digests. |
| `invalid-entry` | [`layout.set-startup-views`](layout.md) | Startup list contains an invalid view type or file path. |
| `invalid-fingerprint` | [`guard.pin-signers`](guard.md) | Invalid SSH key fingerprint format; expected SHA256:... |
| `invalid-path` | [`guard.update-protection`](guard.md) | Invalid path entry: use vault-relative paths without backslashes, control characters or .. |
| `joined` | [`identity.delete-member`](identity.md) | Somebody has joined under this name, so it can’t be deleted from the list. |
| `joined-elsewhere` | [`identity.join`](identity.md) | Somebody has joined under this name on another device. If that is you too, say first that the device is yours. |
| `kept` | [`project.connect`](project.md) | The archive and the folders of Orbit can't belong to a project |
| `kept` | [`project.create`](project.md) | The archive and the folders of Orbit can't belong to a project |
| `kept` | [`project.get-destination`](project.md) | The archive and the folders of Orbit can't belong to a project |
| `kept` | [`project.open-new`](project.md) | The archive and the folders of Orbit can't belong to a project |
| `label` | [`cite.create-reference`](cite.md) | This label belongs to another reference. |
| `label` | [`cite.update-reference`](cite.md) | This label belongs to another reference. |
| `last-catch-all` | [`split.update-pane`](split.md) | One visible Human pane must remain the catch-all pane. |
| `late` | [`agent.stop-request`](agent.md) | The answer is already being written, so it can’t be stopped |
| `left` | [`property.credit`](property.md) | Orbit leaves the properties of this file alone: it is no note, or a template, a drawing or in the archive |
| `left` | [`property.hand-over`](property.md) | Orbit leaves the properties of this file alone: it is no note, or a template, a drawing or in the archive |
| `left` | [`property.tidy`](property.md) | Orbit leaves the properties of this file alone: it is no note, or a template, a drawing or in the archive |
| `left` | [`property.update`](property.md) | Orbit leaves the properties of this file alone: it is no note, or a template, a drawing or in the archive |
| `left` | [`property.update-people`](property.md) | Orbit leaves the properties of this file alone: it is no note, or a template, a drawing or in the archive |
| `left-alone` | [`document.create`](document.md) | Orbit creates no notes in this folder. You can change the excluded folders in the settings. |
| `level` | [`model.choose`](model.md) | Choose a thinking level that this model offers. |
| `limit` | [`agent.create-request`](agent.md) | The queue is full or the limit is reached |
| `limit` | [`agent.receive-request`](agent.md) | The queue is full or the limit is reached |
| `limit` | [`agent.resume-request`](agent.md) | The queue is full or the limit is reached |
| `limit` | [`agent.start-request`](agent.md) | The queue is full or the limit is reached |
| `limited` | [`forge.create-comment`](forge.md) | GitHub is limiting requests. Nothing was sent. |
| `limited` | [`forge.create-issue`](forge.md) | GitHub is limiting requests. Nothing was sent. |
| `limited` | [`forge.merge-pull`](forge.md) | GitHub is limiting requests. Nothing was sent. |
| `limited` | [`forge.publish-note`](forge.md) | GitHub is limiting requests. Nothing was sent. |
| `limited` | [`forge.react`](forge.md) | GitHub is limiting requests. Nothing was sent. |
| `limited` | [`forge.resolve-thread`](forge.md) | GitHub is limiting requests. Nothing was sent. |
| `limited` | [`forge.review-pull`](forge.md) | GitHub is limiting requests. Nothing was sent. |
| `limited` | [`forge.update-item`](forge.md) | GitHub is limiting requests. Nothing was sent. |
| `locked` | [`search.list-excerpts`](search.md) | This file is locked with a password |
| `long` | [`document.create`](document.md) | The title is too long. Shorten it. |
| `look-again` | [`identity.confirm-device`](identity.md) | Another device of yours says that it isn’t yours any more. Look at that first |
| `look-again` | [`identity.link-records`](identity.md) | Another device of yours says that it isn’t yours any more. Look at that first |
| `look-again` | [`identity.remove-device`](identity.md) | Another device of yours says that it isn’t yours any more. Look at that first |
| `look-again` | [`identity.trust-device`](identity.md) | Another device of yours says that it isn’t yours any more. Look at that first |
| `look-again` | [`identity.unlink-records`](identity.md) | Another device of yours says that it isn’t yours any more. Look at that first |
| `look-again` | [`property.list-changes`](property.md) | This look is over, or the choice is another one than it showed. Look again |
| `look-again` | [`property.tidy-all`](property.md) | This look is over, or the choice is another one than it showed. Look again |
| `look-up` | [`cite.create-reference`](cite.md) | Look this number up with cite.list-candidates first; an answer is remembered until Obsidian closes. |
| `maintainer` | [`identity.update-member`](identity.md) | Only he himself or a maintainer can do this. |
| `maintainer-first` | [`transfer.start`](transfer.md) | A maintainer brings the team’s old records over, once for everybody. |
| `maintainer-only` | [`layout.set-startup-views`](layout.md) | Only team maintainers can update the team startup list. |
| `maintainers-only` | [`board.update-view`](board.md) | A maintainer decides which view the team sees first, and there is none yet |
| `managed` | [`compose.edit-through`](compose.md) | Move Orbit-managed content on its own page. |
| `managed` | [`compose.join`](compose.md) | Move Orbit-managed content on its own page. |
| `managed` | [`compose.move`](compose.md) | Move Orbit-managed content on its own page. |
| `managed` | [`compose.show`](compose.md) | Move Orbit-managed content on its own page. |
| `managed` | [`compose.split`](compose.md) | Move Orbit-managed content on its own page. |
| `managed` | [`compose.take-out`](compose.md) | Move Orbit-managed content on its own page. |
| `managed` | [`docmodel.patch`](docmodel.md) | Orbit keeps this part of the note by itself. |
| `may-already` | [`access.ask`](access.md) | You can edit it already. |
| `members-unavailable` | [`review.hand-in`](review.md) | The member list is unavailable. Try again in a moment. |
| `members-unavailable` | [`review.reopen`](review.md) | The member list is unavailable. Try again in a moment. |
| `members-unavailable` | [`review.submit`](review.md) | The member list is unavailable. Try again in a moment. |
| `members-unavailable` | [`review.update`](review.md) | The member list is unavailable. Try again in a moment. |
| `mention-missing` | [`task.create`](task.md) | The mention anchor must be included in passages. |
| `missing` | [`access.delete-rule`](access.md) | No rule is set here. |
| `missing` | [`board.create-member-note`](board.md) | Specify a member |
| `missing` | [`board.delete-own-view`](board.md) | This view can't be found |
| `missing` | [`board.delete-view`](board.md) | This view can't be found |
| `missing` | [`board.update-view`](board.md) | This view can't be found |
| `missing` | [`comment.add-passage`](comment.md) | Item not found. |
| `missing` | [`comment.create`](comment.md) | Item not found. |
| `missing` | [`comment.delete`](comment.md) | Item not found. |
| `missing` | [`comment.delete-thread`](comment.md) | Item not found. |
| `missing` | [`comment.get`](comment.md) | This thread can’t be found |
| `missing` | [`comment.list-wordings`](comment.md) | This comment can’t be found |
| `missing` | [`comment.reopen`](comment.md) | Item not found. |
| `missing` | [`comment.reply`](comment.md) | Item not found. |
| `missing` | [`comment.resolve`](comment.md) | Item not found. |
| `missing` | [`comment.restore`](comment.md) | Item not found. |
| `missing` | [`decision.discard-draft`](decision.md) | This draft cannot be found. |
| `missing` | [`decision.get`](decision.md) | Decision not found |
| `missing` | [`decision.history`](decision.md) | This decision cannot be found. |
| `missing` | [`decision.restore-draft`](decision.md) | This draft cannot be found. |
| `missing` | [`detail.list-changes`](detail.md) | This item can't be found |
| `missing` | [`detail.open-note`](detail.md) | This note isn't on this device |
| `missing` | [`editor.delete-draft`](editor.md) | That draft does not exist. |
| `missing` | [`forge.create-comment`](forge.md) | GitHub doesn’t find it, or this account may not see it. |
| `missing` | [`forge.create-issue`](forge.md) | GitHub doesn’t find it, or this account may not see it. |
| `missing` | [`forge.merge-pull`](forge.md) | GitHub doesn’t find it, or this account may not see it. |
| `missing` | [`forge.publish-note`](forge.md) | GitHub doesn’t find it, or this account may not see it. |
| `missing` | [`forge.react`](forge.md) | GitHub doesn’t find it, or this account may not see it. |
| `missing` | [`forge.resolve-thread`](forge.md) | GitHub doesn’t find it, or this account may not see it. |
| `missing` | [`forge.review-pull`](forge.md) | GitHub doesn’t find it, or this account may not see it. |
| `missing` | [`forge.update-item`](forge.md) | GitHub doesn’t find it, or this account may not see it. |
| `missing` | [`graph.explain`](graph.md) | This task is no longer here |
| `missing` | [`memory.get`](memory.md) | This memory can't be found |
| `missing` | [`mention.open`](mention.md) | Open a note first |
| `missing` | [`mention.open-name`](mention.md) | This name is no longer available here. |
| `missing` | [`mention.show-place`](mention.md) | The original passage could not be found. |
| `missing` | [`message.ask-people`](message.md) | This message can’t be found |
| `missing` | [`message.confirm-co-sender`](message.md) | This message can’t be found |
| `missing` | [`message.end-waiting`](message.md) | This message can’t be found |
| `missing` | [`message.get`](message.md) | This message can’t be found |
| `missing` | [`message.got-it`](message.md) | This message can’t be found |
| `missing` | [`notify.subscribe`](notify.md) | This item cannot be read now. |
| `missing` | [`sync.compare-held`](sync.md) | There is no held incoming change at this path. |
| `missing` | [`sync.status`](sync.md) | There is no such file. |
| `missing-snapshot` | [`layout.open-device-tabs`](layout.md) | No tab handoff record found for that device. |
| `missing-target` | [`guard.pin-signers`](guard.md) | Specify the candidate commit to trust or a key fingerprint from the team's records. |
| `missing-template` | [`layout.delete-team-layout`](layout.md) | The team layout offer to delete was not found. |
| `mixed-scope` | [`store.erase`](store.md) | Erase private and shared items in separate steps. |
| `mixed-scope` | [`store.erase-preview`](store.md) | Erase private and shared items in separate steps. |
| `mixed-scope` | [`store.open-erase`](store.md) | Erase private and shared items in separate steps. |
| `mixed-scope` | [`store.schedule-erase`](store.md) | Erase private and shared items in separate steps. |
| `model` | [`agent.start-part`](agent.md) | This program doesn’t offer this model or thinking level now. Choose another. |
| `month-limit` | [`model.reserve-request`](model.md) | This request could go beyond the limit for the month, so it wasn't sent. |
| `more` | [`memory.forget`](memory.md) | Something more was made from it meanwhile. Look at it again before you forget it |
| `moved` | [`agent.confirm-answer`](agent.md) | The passage or the answer has changed since you looked; look at what stands there now and decide again |
| `moved` | [`agent.drop-answer`](agent.md) | The passage or the answer has changed since you looked; look at what stands there now and decide again |
| `moved` | [`agent.place-answer`](agent.md) | The passage or the answer has changed since you looked; look at what stands there now and decide again |
| `moved` | [`card.update`](card.md) | The note has changed and no single link fits, so nothing was changed. |
| `moved` | [`embed.update`](embed.md) | The item no longer stands there. Nothing was changed. |
| `name-is-key` | [`auth.create-account`](auth.md) | The name seems to contain a key, and names are shown. Choose another. |
| `name-is-key` | [`auth.update-account`](auth.md) | The name seems to contain a key, and names are shown. Choose another. |
| `name-taken` | [`auth.create-account`](auth.md) | An account at this provider already has this name. Choose another. |
| `name-taken` | [`auth.update-account`](auth.md) | An account at this provider already has this name. Choose another. |
| `name-taken` | [`project.create`](project.md) | A project has this name already |
| `name-taken` | [`project.update`](project.md) | A project has this name already |
| `names-inside` | [`memory.rename-subject`](memory.md) | There are names in this dimension, so it can only become another dimension |
| `need-question` | [`agent.resume-request`](agent.md) | The original question isn’t kept across restarts; re-enter it to resume |
| `needs-key` | [`comment.open-new`](comment.md) | Register the note as the agent before opening comments. |
| `no` | [`mention.ask`](mention.md) | The request was cancelled. |
| `no-agent-pane` | [`split.mark-kind`](split.md) | No Agent pane is visible; cannot mark items as Agent logs or Agent notes. |
| `no-agent-pane` | [`split.switch-section`](split.md) | No Agent pane is visible; cannot switch items out of view. |
| `no-answer` | [`agent.confirm-answer`](agent.md) | This answer is in its place already, or no longer on this device |
| `no-answer` | [`agent.drop-answer`](agent.md) | This answer is in its place already, or no longer on this device |
| `no-answer` | [`agent.keep-answer`](agent.md) | This answer is in its place already, or no longer on this device |
| `no-answer` | [`agent.place-answer`](agent.md) | This answer is in its place already, or no longer on this device |
| `no-answer` | [`agent.view-answer`](agent.md) | This answer is in its place already, or no longer on this device |
| `no-backup` | [`layout.restore-previous-sidebars`](layout.md) | No previous sidebar backup is stored on this device. |
| `no-block` | [`component.get`](component.md) | There is no interactive block at this place. |
| `no-block` | [`component.to-text`](component.md) | There is no interactive block at this place. |
| `no-block` | [`embed.get`](embed.md) | This kind of item has no live block. |
| `no-block` | [`embed.update`](embed.md) | This kind of item has no live block. |
| `no-card` | [`card.open-menu`](card.md) | This line shows no link card. |
| `no-card` | [`card.update`](card.md) | This line is shown as a plain link, which has no width. |
| `no-change` | [`board.move-card`](board.md) | It is here already |
| `no-column` | [`component.add-row`](component.md) | The table has no such column. |
| `no-cursor` | [`embed.open-picker`](embed.md) | Place the cursor in an open editable note first. |
| `no-destination` | [`calendar.export`](calendar.md) | This device cannot save a calendar file. |
| `no-destination` | [`forge.publish-note`](forge.md) | Its project has no GitHub repository yet. |
| `no-destination` | [`project.get-destination`](project.md) | It belongs to no project, or its project has no repository |
| `no-file` | [`access.protect`](access.md) | There is no such folder or note. |
| `no-file` | [`access.set-priority`](access.md) | There is no such folder or note. |
| `no-file` | [`access.update`](access.md) | There is no such folder or note. |
| `no-file` | [`search.list-excerpts`](search.md) | There is no such file |
| `no-file` | [`search.open-place`](search.md) | There is no such file |
| `no-folder` | [`document.create`](document.md) | There is no such folder. |
| `no-folder` | [`lint.check`](lint.md) | There is no such folder. |
| `no-folder` | [`project.connect`](project.md) | There is no such folder |
| `no-folder` | [`project.create`](project.md) | There is no such folder |
| `no-folder` | [`project.open-new`](project.md) | There is no such folder |
| `no-footnote` | [`cite.update-citation`](cite.md) | The note has no such footnote. |
| `no-git` | [`guard.found-team`](guard.md) | A team workspace needs a Git remote, and this vault has none yet. Create a Git repository and connect a remote first. |
| `no-group` | [`identity.delete-group`](identity.md) | There is no such group, or its record hasn’t arrived. |
| `no-group` | [`identity.update-group`](identity.md) | There is no such group, or its record hasn’t arrived. |
| `no-headings` | [`compose.open`](compose.md) | This note has no headings to split at. |
| `no-headings` | [`compose.split`](compose.md) | This note has no headings to split at. |
| `no-home` | [`agent.create-request`](agent.md) | This agent isn’t on this device |
| `no-home` | [`agent.receive-request`](agent.md) | This agent isn’t on this device |
| `no-home` | [`agent.resume-request`](agent.md) | This agent isn’t on this device |
| `no-home` | [`agent.start-request`](agent.md) | This agent isn’t on this device |
| `no-id-place` | [`docmodel.patch`](docmodel.md) | the ID cannot be added or removed here without changing the Markdown. Read one complete block and check its existing ID. |
| `no-item` | [`embed.open-here`](embed.md) | There is no item at the cursor. |
| `no-item` | [`embed.open-picker`](embed.md) | This item cannot be inserted into this note. |
| `no-item` | [`message.create`](message.md) | A note or item that the message names can’t be found |
| `no-item` | [`message.create-from-orbit`](message.md) | A note or item that the message names can’t be found |
| `no-key` | [`model.check-server`](model.md) | Enter the key of this server first. |
| `no-kind` | [`board.create-view`](board.md) | No module that shows it is on |
| `no-kind` | [`board.list`](board.md) | No module that shows it is on |
| `no-kind` | [`board.open`](board.md) | No module that shows it is on |
| `no-label` | [`forge.update-item`](forge.md) | The repository has no such label. |
| `no-link` | [`card.update`](card.md) | This line is not a link that stands alone. |
| `no-metric` | [`metrics.explain`](metrics.md) | There is no such metric. See metrics.list-definitions. |
| `no-metric` | [`metrics.forecast`](metrics.md) | There is no such metric. See metrics.list-definitions. |
| `no-metric` | [`metrics.list`](metrics.md) | There is no such metric. See metrics.list-definitions. |
| `no-metric` | [`metrics.query`](metrics.md) | There is no such metric. See metrics.list-definitions. |
| `no-name` | [`auth.create-account`](auth.md) | Give the account a name. |
| `no-name` | [`auth.update-account`](auth.md) | Give the account a name. |
| `no-name` | [`memory.create`](memory.md) | Say what it is about |
| `no-name` | [`memory.rename-subject`](memory.md) | Say what it is about |
| `no-name` | [`memory.replace`](memory.md) | Say what it is about |
| `no-name` | [`memory.update`](memory.md) | Say what it is about |
| `no-name` | [`search.save`](search.md) | Give this search a name. |
| `no-note` | [`board.open`](board.md) | There is no such note or folder here |
| `no-note` | [`card.check`](card.md) | There is no such note. |
| `no-note` | [`card.refresh`](card.md) | There is no such note. |
| `no-note` | [`card.update`](card.md) | There is no such note. |
| `no-note` | [`cite.add-citation`](cite.md) | There is no such note. |
| `no-note` | [`cite.create-reference`](cite.md) | There is no such note. |
| `no-note` | [`cite.export-references`](cite.md) | There is no such note. |
| `no-note` | [`cite.list-citations`](cite.md) | There is no such note. |
| `no-note` | [`cite.open-cite`](cite.md) | There is no such note. |
| `no-note` | [`cite.update-bibliography`](cite.md) | There is no such note. |
| `no-note` | [`cite.update-citation`](cite.md) | There is no such note. |
| `no-note` | [`comment.open-new`](comment.md) | Open a note first |
| `no-note` | [`comment.open-on-block`](comment.md) | Open a note first |
| `no-note` | [`comment.toggle-margin`](comment.md) | Open a note first |
| `no-note` | [`component.add-row`](component.md) | There is no such note. |
| `no-note` | [`component.check`](component.md) | There is no such note. |
| `no-note` | [`component.get`](component.md) | There is no such note. |
| `no-note` | [`component.to-text`](component.md) | There is no such note. |
| `no-note` | [`compose.edit-through`](compose.md) | There is no such note. |
| `no-note` | [`compose.join`](compose.md) | There is no such note. |
| `no-note` | [`compose.move`](compose.md) | There is no such note. |
| `no-note` | [`compose.open`](compose.md) | There is no such note. |
| `no-note` | [`compose.show`](compose.md) | There is no such note. |
| `no-note` | [`compose.split`](compose.md) | There is no such note. |
| `no-note` | [`compose.take-out`](compose.md) | There is no such note. |
| `no-note` | [`docmodel.excerpt`](docmodel.md) | There is no such note. |
| `no-note` | [`docmodel.get`](docmodel.md) | There is no such note. |
| `no-note` | [`docmodel.get-outline`](docmodel.md) | There is no such note. |
| `no-note` | [`docmodel.patch`](docmodel.md) | There is no such note. |
| `no-note` | [`embed.list`](embed.md) | There is no such note. |
| `no-note` | [`embed.update`](embed.md) | There is no such note. |
| `no-note` | [`embed.update-titles`](embed.md) | There is no such note. |
| `no-note` | [`export.copy-markdown`](export.md) | There is no such note. |
| `no-note` | [`export.get-markdown`](export.md) | There is no such note. |
| `no-note` | [`forge.publish-note`](forge.md) | Only Markdown notes can be published. |
| `no-note` | [`history.get-version`](history.md) | There is no such note. |
| `no-note` | [`history.list-versions`](history.md) | There is no such note. |
| `no-note` | [`history.open`](history.md) | There is no such note. |
| `no-note` | [`history.restore`](history.md) | There is no such note. |
| `no-note` | [`lint.check`](lint.md) | There is no such note. |
| `no-note` | [`lint.open`](lint.md) | There is no such note. |
| `no-note` | [`property.credit`](property.md) | There is no such note |
| `no-note` | [`property.get`](property.md) | There is no such note |
| `no-note` | [`property.hand-over`](property.md) | There is no such note |
| `no-note` | [`property.tidy`](property.md) | There is no such note |
| `no-note` | [`property.update`](property.md) | There is no such note |
| `no-note` | [`property.update-people`](property.md) | There is no such note |
| `no-note` | [`review.approve`](review.md) | This note cannot be found. |
| `no-note` | [`review.give-back`](review.md) | This note cannot be found. |
| `no-note` | [`review.list-steps`](review.md) | This note cannot be found. |
| `no-note` | [`review.open`](review.md) | This note cannot be found. |
| `no-note` | [`review.open-new`](review.md) | This note cannot be found. |
| `no-note` | [`review.reopen`](review.md) | This note cannot be found. |
| `no-note` | [`review.revise`](review.md) | This note cannot be found. |
| `no-note` | [`review.send-back`](review.md) | This note cannot be found. |
| `no-note` | [`review.submit`](review.md) | This note cannot be found. |
| `no-note` | [`review.update`](review.md) | This note cannot be found. |
| `no-note` | [`review.withdraw`](review.md) | This note cannot be found. |
| `no-note` | [`task.from-selection`](task.md) | Open a note first |
| `no-note` | [`template.create`](template.md) | There is no such note. |
| `no-note` | [`template.insert`](template.md) | There is no such note. |
| `no-notes` | [`export.open`](export.md) | There are no notes to export. |
| `no-option` | [`decision.conclude`](decision.md) | There is no such option |
| `no-option` | [`decision.correct`](decision.md) | There is no such option |
| `no-option` | [`decision.propose`](decision.md) | There is no such option |
| `no-option` | [`decision.reword`](decision.md) | There is no such option |
| `no-option` | [`decision.update`](decision.md) | There is no such option |
| `no-option` | [`decision.vote`](decision.md) | There is no such option |
| `no-own-words` | [`decision.vote`](decision.md) | Answers in one's own words aren't allowed here |
| `no-page` | [`detail.open-new`](detail.md) | No page belongs to this operation |
| `no-page` | [`metrics.page-get`](metrics.md) | There is no such metric page. |
| `no-page` | [`metrics.page-set`](metrics.md) | There is no such metric page. |
| `no-passage` | [`comment.add-passage`](comment.md) | The passage that was chosen isn’t on this device any more; choose it again |
| `no-passage` | [`comment.create`](comment.md) | The passage that was chosen isn’t on this device any more; choose it again |
| `no-person` | [`memory.create`](memory.md) | Nobody is known by that ID. For somebody without an account write people/NAME |
| `no-person` | [`memory.rename-subject`](memory.md) | Nobody is known by that ID. For somebody without an account write people/NAME |
| `no-person` | [`memory.replace`](memory.md) | Nobody is known by that ID. For somebody without an account write people/NAME |
| `no-person` | [`memory.update`](memory.md) | Nobody is known by that ID. For somebody without an account write people/NAME |
| `no-person` | [`metrics.list`](metrics.md) | Nobody in the team has this name. |
| `no-person` | [`property.hand-over`](property.md) | Nobody is known by that name. Choose a member |
| `no-person` | [`property.update-people`](property.md) | Nobody is known by that name. Choose a member |
| `no-picture` | [`card.load`](card.md) | This link card has no such picture. |
| `no-place` | [`access.protect`](access.md) | The whole vault, hidden folders and Orbit's own folder take no rule. Choose a folder or a note. |
| `no-place` | [`access.set-priority`](access.md) | Only notes have a priority. |
| `no-place` | [`access.update`](access.md) | The whole vault, hidden folders and Orbit's own folder take no rule. Choose a folder or a note. |
| `no-place` | [`agent.confirm-answer`](agent.md) | There is no certain place for it; you can copy the answer |
| `no-place` | [`agent.drop-answer`](agent.md) | There is no certain place for it; you can copy the answer |
| `no-place` | [`agent.place-answer`](agent.md) | There is no certain place for it; you can copy the answer |
| `no-place` | [`board.list`](board.md) | The last item of the page before is gone; read from the beginning |
| `no-place` | [`detail.open-new`](detail.md) | The empty page has no place for this |
| `no-plan` | [`alphaino.undo-run`](alphaino.md) | These changes aren’t on this device |
| `no-plan` | [`tool.get-steps`](tool.md) | These changes aren’t on this device |
| `no-plan` | [`tool.open-plan`](tool.md) | These changes aren’t on this device |
| `no-plan` | [`tool.undo-steps`](tool.md) | These changes aren’t on this device |
| `no-project` | [`calendar.export`](calendar.md) | Choose a project. |
| `no-project` | [`flow.bind-template`](flow.md) | The project cannot be found |
| `no-project` | [`flow.set-rule`](flow.md) | The project cannot be found |
| `no-project` | [`memory.create`](memory.md) | This project can't be found |
| `no-project` | [`memory.rename-subject`](memory.md) | This project can't be found |
| `no-project` | [`memory.replace`](memory.md) | This project can't be found |
| `no-project` | [`memory.update`](memory.md) | This project can't be found |
| `no-project` | [`project.open`](project.md) | It belongs to no project |
| `no-properties` | [`property.continue-tidy`](property.md) | This workspace writes no properties into notes |
| `no-properties` | [`property.credit`](property.md) | This workspace writes no properties into notes |
| `no-properties` | [`property.hand-over`](property.md) | This workspace writes no properties into notes |
| `no-properties` | [`property.tidy`](property.md) | This workspace writes no properties into notes |
| `no-properties` | [`property.tidy-all`](property.md) | This workspace writes no properties into notes |
| `no-properties` | [`property.undo-tidy`](property.md) | This workspace writes no properties into notes |
| `no-properties` | [`property.update`](property.md) | This workspace writes no properties into notes |
| `no-properties` | [`property.update-people`](property.md) | This workspace writes no properties into notes |
| `no-reader` | [`search.list-excerpts`](search.md) | Orbit can't read this kind of file yet |
| `no-reason` | [`flow.grant-exception`](flow.md) | An exception needs a reason |
| `no-reason` | [`review.send-back`](review.md) | Say what should change when you request changes. |
| `no-reference` | [`cite.add-citation`](cite.md) | There is no such reference. |
| `no-reference` | [`cite.delete-reference`](cite.md) | There is no such reference. |
| `no-reference` | [`cite.get-reference`](cite.md) | There is no such reference. |
| `no-reference` | [`cite.merge-references`](cite.md) | There is no such reference. |
| `no-reference` | [`cite.open`](cite.md) | There is no such reference. |
| `no-reference` | [`cite.update-citation`](cite.md) | There is no such reference. |
| `no-reference` | [`cite.update-reference`](cite.md) | There is no such reference. |
| `no-review` | [`review.give-back`](review.md) | This note has no review yet. |
| `no-review` | [`review.reopen`](review.md) | This note has no review yet. |
| `no-review` | [`review.revise`](review.md) | This note has no review yet. |
| `no-review` | [`review.update`](review.md) | This note has no review yet. |
| `no-review` | [`review.withdraw`](review.md) | This note has no review yet. |
| `no-run` | [`property.continue-tidy`](property.md) | This device doesn't know of this tidying |
| `no-run` | [`property.get-run`](property.md) | This device doesn't know of this tidying |
| `no-run` | [`property.undo-tidy`](property.md) | This device doesn't know of this tidying |
| `no-run` | [`template.undo`](template.md) | This device doesn't know of this use. |
| `no-samples` | [`metrics.forecast`](metrics.md) | There are no positive throughput samples to forecast from. |
| `no-selection` | [`task.from-selection`](task.md) | Select a passage in the note first |
| `no-source` | [`memory.create`](memory.md) | Say where it comes from, with the exact words that stand there |
| `no-source` | [`memory.replace`](memory.md) | Say where it comes from, with the exact words that stand there |
| `no-step` | [`flow.approve`](flow.md) | This template has no such step |
| `no-step` | [`flow.send-back`](flow.md) | This template has no such step |
| `no-target` | [`review.approve`](review.md) | Name a note path, file key or review key. |
| `no-target` | [`review.check`](review.md) | Name a note path, file key or review key. |
| `no-target` | [`review.give-back`](review.md) | Name a note path, file key or review key. |
| `no-target` | [`review.list-steps`](review.md) | Name a note path, file key or review key. |
| `no-target` | [`review.open-new`](review.md) | Name a note path, file key or review key. |
| `no-target` | [`review.reopen`](review.md) | Name a note path, file key or review key. |
| `no-target` | [`review.revise`](review.md) | Name a note path, file key or review key. |
| `no-target` | [`review.send-back`](review.md) | Name a note path, file key or review key. |
| `no-target` | [`review.submit`](review.md) | Name a note path, file key or review key. |
| `no-target` | [`review.update`](review.md) | Name a note path, file key or review key. |
| `no-target` | [`review.withdraw`](review.md) | Name a note path, file key or review key. |
| `no-template` | [`flow.approve`](flow.md) | There is no such flow template |
| `no-template` | [`flow.bind-template`](flow.md) | There is no such flow template |
| `no-template` | [`flow.grant-exception`](flow.md) | There is no such flow template |
| `no-template` | [`flow.send-back`](flow.md) | There is no such flow template |
| `no-template` | [`layout.apply-team-layout`](layout.md) | No team sidebar layout offer has been published yet. |
| `no-template` | [`template.create-note`](template.md) | There is no such template. |
| `no-template` | [`template.get`](template.md) | There is no such template. |
| `no-template` | [`template.insert`](template.md) | There is no such template. |
| `no-text` | [`search.list-excerpts`](search.md) | No searchable text was found in this file. |
| `no-time` | [`memory.create`](memory.md) | Write a stretch of time as time/2026-12, time/2026-W52 or time/2026-12-29 |
| `no-time` | [`memory.rename-subject`](memory.md) | Write a stretch of time as time/2026-12, time/2026-W52 or time/2026-12-29 |
| `no-time` | [`memory.replace`](memory.md) | Write a stretch of time as time/2026-12, time/2026-W52 or time/2026-12-29 |
| `no-time` | [`memory.update`](memory.md) | Write a stretch of time as time/2026-12, time/2026-W52 or time/2026-12-29 |
| `no-user` | [`forge.update-item`](forge.md) | GitHub knows no such user. Nobody was asked. |
| `no-version` | [`metrics.explain`](metrics.md) | This metric has no such version. |
| `no-version` | [`metrics.query`](metrics.md) | This metric has no such version. |
| `no-view` | [`board.list`](board.md) | This view can't be found |
| `no-view` | [`board.open`](board.md) | This view can't be found |
| `no-view` | [`detail.open`](detail.md) | No module that shows it is on |
| `no-way-back` | [`property.continue-tidy`](property.md) | The way back could not be saved, so no note was changed |
| `no-way-back` | [`property.tidy`](property.md) | The way back could not be saved, so no note was changed |
| `no-way-back` | [`property.tidy-all`](property.md) | The way back could not be saved, so no note was changed |
| `no-way-back` | [`property.undo-tidy`](property.md) | The way back could not be saved, so no note was changed |
| `no-window` | [`metrics.forecast`](metrics.md) | The sample window must be 28 or 56 days. |
| `no-words` | [`forge.review-pull`](forge.md) | Say what should change. |
| `no-work` | [`compose.undo`](compose.md) | No record on this device. |
| `nobody` | [`access.ask`](access.md) | Nobody is in charge here, and no maintainer is known. |
| `nobody` | [`mention.resend`](mention.md) | Nobody else is named in this note |
| `nobody` | [`message.ask-people`](message.md) | No recipient is chosen yet |
| `nobody` | [`message.create`](message.md) | No recipient is chosen yet |
| `nobody-asked` | [`review.reopen`](review.md) | Choose who should review it. |
| `nobody-asked` | [`review.submit`](review.md) | Choose who should review it. |
| `nobody-asked` | [`review.update`](review.md) | Choose who should review it. |
| `none` | [`cite.export-references`](cite.md) | There are no references to write. |
| `none` | [`cite.update-bibliography`](cite.md) | This note cites nothing. |
| `not-a-change` | [`tool.run-steps`](tool.md) | This operation only reads, or no agent may call it |
| `not-a-voter` | [`decision.vote`](decision.md) | You aren't among the voters |
| `not-agreed` | [`agent.start-request`](agent.md) | The person hasn’t agreed to this request |
| `not-allowed` | [`agent.confirm-answer`](agent.md) | Only Orbit itself records this |
| `not-allowed` | [`agent.drop-answer`](agent.md) | Only Orbit itself records this |
| `not-allowed` | [`agent.keep-answer`](agent.md) | Only Orbit itself records this |
| `not-allowed` | [`agent.place-answer`](agent.md) | Only Orbit itself records this |
| `not-allowed` | [`alphaino.keep-reading`](alphaino.md) | Only Orbit itself records this |
| `not-allowed` | [`anchor.scrub-seen`](anchor.md) | Only Orbit itself removes remembered passage places. |
| `not-allowed` | [`comment.resolve`](comment.md) | You cannot resolve these threads together. |
| `not-allowed` | [`inbox.scrub-reports`](inbox.md) | Only Orbit itself removes completion reports. |
| `not-allowed` | [`inbox.scrub-snapshots`](inbox.md) | Only Orbit itself cleans cached inbox views. |
| `not-allowed` | [`logs.record-incident`](logs.md) | Only Orbit itself records program log entries. |
| `not-allowed` | [`logs.record-run`](logs.md) | Only Orbit itself records program log entries. |
| `not-allowed` | [`logs.scrub-incidents`](logs.md) | Only Orbit itself records program log entries. |
| `not-allowed` | [`logs.scrub-runs`](logs.md) | Only Orbit itself records program log entries. |
| `not-allowed` | [`memory.set-look`](memory.md) | Only this device can record source checks |
| `not-allowed` | [`mention.resend`](mention.md) | You don’t have permission to send mentions on this note again |
| `not-allowed` | [`model.record-server-check`](model.md) | Only Orbit can save a check result. |
| `not-allowed` | [`model.reserve-request`](model.md) | Only Orbit itself records use, when it sends a request. |
| `not-allowed` | [`model.settle-request`](model.md) | Only Orbit itself records use, when it sends a request. |
| `not-allowed` | [`store.erase`](store.md) | Only the author or a verified maintainer may erase a shared item for good. |
| `not-allowed` | [`store.erase-preview`](store.md) | Only the author or a verified maintainer may erase a shared item for good. |
| `not-allowed` | [`store.open-erase`](store.md) | Only the author or a verified maintainer may erase a shared item for good. |
| `not-allowed` | [`store.schedule-erase`](store.md) | Only the author or a verified maintainer may erase a shared item for good. |
| `not-allowed` | [`tool.allow-steps`](tool.md) | Only Orbit itself records this |
| `not-allowed` | [`tool.forget-plan`](tool.md) | Only Orbit itself records this |
| `not-allowed` | [`tool.keep-plan`](tool.md) | Only Orbit itself records this |
| `not-allowed` | [`tool.mark-access`](tool.md) | Only Orbit itself records this |
| `not-allowed-here` | [`split.continue-move`](split.md) | Something in it may not be moved by you, so everything stays where it is. |
| `not-allowed-here` | [`split.copy`](split.md) | Something in it may not be moved by you, so everything stays where it is. |
| `not-allowed-here` | [`split.move`](split.md) | Something in it may not be moved by you, so everything stays where it is. |
| `not-allowed-here` | [`split.undo-last`](split.md) | Something in it may not be moved by you, so everything stays where it is. |
| `not-allowed-here` | [`split.undo-move`](split.md) | Something in it may not be moved by you, so everything stays where it is. |
| `not-alone` | [`embed.update`](embed.md) | It stands in a sentence, a heading or a table, where it can only be a link. |
| `not-approval-step` | [`flow.approve`](flow.md) | This step is decided by a review or a decision; it cannot be approved directly |
| `not-approval-step` | [`flow.send-back`](flow.md) | This step is decided by a review or a decision; it cannot be approved directly |
| `not-approved` | [`review.reopen`](review.md) | Only an approved note can be reopened. |
| `not-approver` | [`flow.approve`](flow.md) | You are not among the approvers of this step |
| `not-approver` | [`flow.send-back`](flow.md) | You are not among the approvers of this step |
| `not-asked` | [`memory.create`](memory.md) | Somebody else asked this, so nothing goes into the person's memory |
| `not-asked` | [`memory.replace`](memory.md) | Somebody else asked this, so nothing goes into the person's memory |
| `not-asked` | [`review.approve`](review.md) | You weren’t asked to review this note. |
| `not-asked` | [`review.give-back`](review.md) | You weren’t asked to review this note. |
| `not-asked` | [`review.send-back`](review.md) | You weren’t asked to review this note. |
| `not-author` | [`memory.forget`](memory.md) | Only the author can forget, merge or take back a shared memory. |
| `not-author` | [`memory.merge`](memory.md) | Only the author can forget, merge or take back a shared memory. |
| `not-author` | [`memory.unshare`](memory.md) | Only the author can forget, merge or take back a shared memory. |
| `not-before` | [`memory.replace`](memory.md) | The old entry begins on that day or later, so nothing held before it. Correct it instead |
| `not-by-member` | [`metrics.list`](metrics.md) | This team counts sums only. A maintainer can allow statistics by member in the settings. |
| `not-connected` | [`agent.connect-program`](agent.md) | Check this program first, then connect it. |
| `not-connected` | [`agent.start-part`](agent.md) | Check this program first, then connect it. |
| `not-deleted` | [`alphaino.restore-chat`](alphaino.md) | This chat is not deleted |
| `not-emergency` | [`flow.grant-exception`](flow.md) | Only the emergency member named in the template can grant an exception |
| `not-found` | [`agent.apply-proposal`](agent.md) | This proposed change wasn’t found |
| `not-found` | [`agent.undo-proposal`](agent.md) | This proposed change wasn’t found |
| `not-found` | [`logs.get-run`](logs.md) | This run trace was not found on this device. |
| `not-found` | [`mention.convert`](mention.md) | That task can’t be found or was deleted |
| `not-found` | [`store.cancel-erase`](store.md) | That scheduled erasure was already finished or canceled. |
| `not-here` | [`message.ask-people`](message.md) | This recipient isn’t in this workspace |
| `not-here` | [`message.create`](message.md) | This recipient isn’t in this workspace |
| `not-in-note` | [`card.fetch`](card.md) | An agent can load only a link that stands in the note it names. |
| `not-in-note` | [`card.get`](card.md) | An agent can load only a link that stands in the note it names. |
| `not-invited` | [`message.confirm-co-sender`](message.md) | You are not listed as a co-sender on this message |
| `not-lead` | [`flow.bind-template`](flow.md) | Only the project lead or a maintainer can set rules or bind a template |
| `not-lead` | [`flow.set-rule`](flow.md) | Only the project lead or a maintainer can set rules or bind a template |
| `not-looked` | [`activity.mark-seen`](activity.md) | Only what the person has looked at themselves counts as seen |
| `not-maintainer` | [`flow.save-template`](flow.md) | Only a maintainer can write a flow template |
| `not-maintainer` | [`metrics.page-set`](metrics.md) | Shared pages are published by a maintainer. |
| `not-moved` | [`memory.end-copy`](memory.md) | The other copy isn't written yet, so this one stays |
| `not-moved` | [`memory.share`](memory.md) | The other copy isn't written yet, so this one stays |
| `not-moved` | [`memory.unshare`](memory.md) | The other copy isn't written yet, so this one stays |
| `not-on-phone` | [`model.create-server`](model.md) | Add a model server of your own on a computer. |
| `not-open` | [`flow.approve`](flow.md) | Earlier steps are not done yet; finish them first |
| `not-open` | [`flow.send-back`](flow.md) | Earlier steps are not done yet; finish them first |
| `not-owner` | [`decision.apply`](decision.md) | Only the owner can do that. |
| `not-prepared` | [`anchor.follow-move`](anchor.md) | No verified move is available. |
| `not-prepared` | [`comment.follow-move`](comment.md) | No verified move is available. |
| `not-prepared` | [`compose.set-work`](compose.md) | Only work in progress can be recorded. |
| `not-prepared` | [`compose.tell-moved`](compose.md) | Verify both changes before recording the move. |
| `not-prepared` | [`property.save-handover`](property.md) | Only Orbit itself calls this |
| `not-prepared` | [`task.follow-move`](task.md) | No verified move is available. |
| `not-ready` | [`transfer.check-format`](transfer.md) | Devices are not ready. Check versions and unreadable files in migration details. |
| `not-repeating` | [`task.skip`](task.md) | Only a repeating task can skip an occurrence. |
| `not-running` | [`agent.start-part`](agent.md) | Only an active run can start or stop a subtask. |
| `not-running` | [`agent.stop-part`](agent.md) | Only an active run can start or stop a subtask. |
| `not-running` | [`agent.update-part`](agent.md) | Only an active run can start or stop a subtask. |
| `not-seen` | [`anchor.set-seen`](anchor.md) | This device didn't see that edit |
| `not-seen` | [`anchor.set-step`](anchor.md) | This device didn't see that edit |
| `not-sent-back` | [`review.revise`](review.md) | Nobody has requested changes to this note, so it can’t be marked as revised. |
| `not-several` | [`memory.forget`](memory.md) | Choose two or more, all of them private or all of them shared |
| `not-several` | [`memory.merge`](memory.md) | Choose two or more, all of them private or all of them shared |
| `not-shared` | [`board.create-view`](board.md) | A personal workspace has no shared team views |
| `not-shared` | [`layout.set-startup-views`](layout.md) | Orbit can't tell yet that the team may see these notes, so the team's startup list was not saved. |
| `not-shared` | [`metrics.page-set`](metrics.md) | A personal workspace has no shared metric pages. |
| `not-there` | [`identity.delete-member`](identity.md) | Nobody of that ID is in the list, or the record hasn’t arrived. |
| `not-there` | [`identity.join`](identity.md) | Nobody of that ID is in the list, or the record hasn’t arrived. |
| `not-there` | [`identity.take-folder`](identity.md) | Join the team first. |
| `not-there` | [`identity.update-member`](identity.md) | Nobody of that ID is in the list, or the record hasn’t arrived. |
| `not-there` | [`memory.create`](memory.md) | These words don't stand at that place |
| `not-there` | [`memory.replace`](memory.md) | These words don't stand at that place |
| `not-trusted` | [`agent.answer-ask-back`](agent.md) | Only the person on this device can answer |
| `not-trusted` | [`agent.apply-proposal`](agent.md) | Only the person can apply a proposed change |
| `not-trusted` | [`agent.create-request`](agent.md) | This device hasn’t authorized the request |
| `not-trusted` | [`agent.dismiss-proposal`](agent.md) | Only the person can dismiss a proposed change |
| `not-trusted` | [`agent.purge-answers`](agent.md) | This device hasn’t authorized the request |
| `not-trusted` | [`agent.purge-ask-back`](agent.md) | This device hasn’t authorized the request |
| `not-trusted` | [`agent.purge-proposal`](agent.md) | This device hasn’t authorized the request |
| `not-trusted` | [`agent.purge-requests`](agent.md) | This device hasn’t authorized the request |
| `not-trusted` | [`agent.receive-request`](agent.md) | This device hasn’t authorized the request |
| `not-trusted` | [`agent.resume-request`](agent.md) | This device hasn’t authorized the request |
| `not-trusted` | [`agent.start-part`](agent.md) | Only the person using this device can manage external agent programs or stop Swarm subtasks. |
| `not-trusted` | [`agent.start-request`](agent.md) | This device hasn’t authorized the request |
| `not-trusted` | [`agent.stop-part`](agent.md) | Only the person using this device can manage external agent programs or stop Swarm subtasks. |
| `not-trusted` | [`agent.stop-request`](agent.md) | Only the person of this device can stop a request |
| `not-trusted` | [`agent.undo-proposal`](agent.md) | Only the person can undo a proposed change |
| `not-trusted` | [`flow.disable-rule`](flow.md) | Only the rule itself can record its messages and why it switched off |
| `not-trusted` | [`flow.record-notice`](flow.md) | Only the rule itself can record its messages and why it switched off |
| `not-voting` | [`decision.apply`](decision.md) | It isn't open for votes |
| `not-voting` | [`decision.create`](decision.md) | It isn't open for votes |
| `not-voting` | [`decision.object`](decision.md) | It isn't open for votes |
| `not-voting` | [`decision.reopen`](decision.md) | It isn't open for votes |
| `not-voting` | [`decision.reword`](decision.md) | It isn't open for votes |
| `not-voting` | [`decision.update`](decision.md) | It isn't open for votes |
| `not-voting` | [`decision.vote`](decision.md) | It isn't open for votes |
| `not-voting` | [`decision.withdraw-vote`](decision.md) | It isn't open for votes |
| `not-waiting` | [`message.end-waiting`](message.md) | This message is not waiting for a reply from this person |
| `not-waivable` | [`flow.grant-exception`](flow.md) | Basic rights and human-only approvals cannot be waived |
| `not-wanted` | [`memory.create`](memory.md) | The person has switched off that agents remember. Tell him the sentence, and he can keep it himself |
| `not-wanted` | [`memory.replace`](memory.md) | The person has switched off that agents remember. Tell him the sentence, and he can keep it himself |
| `not-written` | [`board.create-member-note`](board.md) | Could not write the member board note; check the folder and try again |
| `not-written` | [`calendar.export`](calendar.md) | Could not save the calendar file. Try again. |
| `not-written` | [`graph.create-canvas`](graph.md) | It could not be written; try again |
| `not-yours` | [`alphaino.add-answer`](alphaino.md) | Only the run that works on this request may write its answer |
| `not-yours` | [`board.delete-own-view`](board.md) | You cannot delete this view |
| `not-yours` | [`board.delete-view`](board.md) | You cannot delete this view |
| `not-yours` | [`board.update-view`](board.md) | You cannot change this view; save a copy of your own instead |
| `not-yours` | [`comment.delete`](comment.md) | Only the author or the owner of the agent that wrote it can delete or restore this |
| `not-yours` | [`comment.delete-thread`](comment.md) | Only the author or the owner of the agent that wrote it can delete or restore this |
| `not-yours` | [`comment.restore`](comment.md) | Only the author or the owner of the agent that wrote it can delete or restore this |
| `not-yours` | [`comment.update`](comment.md) | Only its author, or the owner of the agent that wrote it, can change this |
| `not-yours` | [`forge.publish-note`](forge.md) | You can’t edit this note, so you can’t publish it. |
| `not-yours` | [`message.ask-people`](message.md) | Only its author withdraws a message, or the person whose agent wrote it; messages of earlier versions can only be read |
| `not-yours` | [`message.end-waiting`](message.md) | Only its author withdraws a message, or the person whose agent wrote it; messages of earlier versions can only be read |
| `not-yours` | [`message.withdraw`](message.md) | Only its author withdraws a message, or the person whose agent wrote it; messages of earlier versions can only be read |
| `not-yours` | [`metrics.page-set`](metrics.md) | That personal page belongs to somebody else. |
| `not-yours` | [`property.continue-tidy`](property.md) | Only a maintainer can tidy all notes |
| `not-yours` | [`property.hand-over`](property.md) | Only the owner of this note or a maintainer can hand it over |
| `not-yours` | [`property.tidy`](property.md) | Tidying would change who can hand over the note. Ask a maintainer to tidy it in person. |
| `not-yours` | [`property.tidy-all`](property.md) | Only a maintainer can tidy all notes |
| `not-yours` | [`property.undo-tidy`](property.md) | Only a maintainer can tidy all notes |
| `not-yours` | [`property.update-people`](property.md) | You cannot give yourself the right to hand over an unowned note by adding yourself as an author |
| `not-yours` | [`review.update`](review.md) | Only whoever asked for the review, or a maintainer, can do that. |
| `not-yours` | [`review.withdraw`](review.md) | Only whoever asked for the review, or a maintainer, can do that. |
| `nothing` | [`cite.list-candidates`](cite.md) | Nothing was found. Check the number, or type the facts in. |
| `nothing` | [`graph.create-canvas`](graph.md) | Choose at least one |
| `nothing` | [`memory.open-new`](memory.md) | There are no words here to remember |
| `nothing` | [`property.credit`](property.md) | Nothing was named that should change |
| `nothing` | [`property.hand-over`](property.md) | Nothing was named that should change |
| `nothing` | [`property.tidy`](property.md) | Nothing was named that should change |
| `nothing` | [`property.update`](property.md) | Nothing was named that should change |
| `nothing` | [`property.update-people`](property.md) | Nothing was named that should change |
| `nothing-chosen` | [`decision.conclude`](decision.md) | Choose an option or write what you decided |
| `nothing-chosen` | [`decision.propose`](decision.md) | Choose an option or write what you decided |
| `nothing-chosen` | [`decision.vote`](decision.md) | Choose an option or write what you decided |
| `nothing-old` | [`transfer.start`](transfer.md) | This vault has no records of an old Orbit. |
| `nothing-to-move` | [`split.continue-move`](split.md) | There is nothing to move. |
| `nothing-to-move` | [`split.copy`](split.md) | There is nothing to move. |
| `nothing-to-move` | [`split.move`](split.md) | There is nothing to move. |
| `nothing-to-move` | [`split.undo-last`](split.md) | There is nothing to move. |
| `nothing-to-move` | [`split.undo-move`](split.md) | There is nothing to move. |
| `nothing-to-undo` | [`agent.undo-proposal`](agent.md) | This proposed change has nothing to undo |
| `nothing-to-undo` | [`split.undo-last`](split.md) | There is nothing to undo on this device. |
| `notice-changed` | [`agent.connect-program`](agent.md) | The description has just changed. Please read it again. |
| `off` | [`cite.check-references`](cite.md) | Asking registers is switched off in the settings. |
| `off` | [`cite.list-candidates`](cite.md) | Asking registers is switched off in the settings. |
| `off` | [`mention.open`](mention.md) | The interface is not open |
| `off` | [`task.create`](task.md) | Private storage isn't available yet. Nothing was written. |
| `off` | [`ui.set-look`](ui.md) | This version of Obsidian doesn't let Orbit change the theme; it is chosen in its settings. |
| `offline` | [`forge.create-comment`](forge.md) | You’re offline. Nothing was sent. |
| `offline` | [`forge.create-issue`](forge.md) | You’re offline. Nothing was sent. |
| `offline` | [`forge.merge-pull`](forge.md) | You’re offline. Nothing was sent. |
| `offline` | [`forge.publish-note`](forge.md) | You’re offline. Nothing was sent. |
| `offline` | [`forge.react`](forge.md) | You’re offline. Nothing was sent. |
| `offline` | [`forge.resolve-thread`](forge.md) | You’re offline. Nothing was sent. |
| `offline` | [`forge.review-pull`](forge.md) | You’re offline. Nothing was sent. |
| `offline` | [`forge.update-item`](forge.md) | You’re offline. Nothing was sent. |
| `old-record` | [`comment.delete`](comment.md) | Comments from older Orbit versions cannot be deleted or restored yet |
| `old-record` | [`comment.delete-thread`](comment.md) | Comments from older Orbit versions cannot be deleted or restored yet |
| `old-record` | [`comment.restore`](comment.md) | Comments from older Orbit versions cannot be deleted or restored yet |
| `old-record` | [`comment.update`](comment.md) | Comments from older Orbit versions can’t be changed; you can reply |
| `on-its-way` | [`review.approve`](review.md) | This note is still syncing. Try again in a moment. |
| `on-its-way` | [`review.reopen`](review.md) | This note is still syncing. Try again in a moment. |
| `on-its-way` | [`review.revise`](review.md) | This note is still syncing. Try again in a moment. |
| `on-its-way` | [`review.send-back`](review.md) | This note is still syncing. Try again in a moment. |
| `on-its-way` | [`review.submit`](review.md) | This note is still syncing. Try again in a moment. |
| `one-answer` | [`decision.vote`](decision.md) | Only one answer is allowed |
| `one-block` | [`compose.open`](compose.md) | Only one paragraph can be shown at a time. Select just one. |
| `only-pull` | [`forge.update-item`](forge.md) | Only a pull request can do this. |
| `only-self` | [`metrics.explain`](metrics.md) | Individual metrics are visible only to that person; ask for everyone for a team total. |
| `only-self` | [`metrics.forecast`](metrics.md) | Individual metrics are visible only to that person; ask for everyone for a team total. |
| `only-self` | [`metrics.query`](metrics.md) | Individual metrics are visible only to that person; ask for everyone for a team total. |
| `open` | [`mention.ask`](mention.md) | A request is still open, so the sending stays |
| `open` | [`mention.delete-sending`](mention.md) | A request is still open, so the sending stays |
| `open` | [`mention.settle-sending`](mention.md) | A request is still open, so the sending stays |
| `open-below` | [`task.finish`](task.md) | Review the open subtasks before finishing. |
| `open-failed` | [`layout.open-device-tabs`](layout.md) | Could not open the selected notes; try again later. |
| `orbit-only` | [`message.create-from-orbit`](message.md) | Only Orbit itself posts this way |
| `other-item` | [`comment.resolve`](comment.md) | Only threads on the same item can be resolved together. |
| `other-note` | [`anchor.create`](anchor.md) | The passage evidence belongs to another note |
| `other-note` | [`anchor.move`](anchor.md) | Only a passage of the same note can be chosen |
| `other-note` | [`comment.add-passage`](comment.md) | All passages of a thread stand in one note |
| `other-note` | [`comment.create`](comment.md) | All passages of a thread stand in one note |
| `other-passage` | [`comment.reply`](comment.md) | This thread doesn’t point at that passage |
| `other-person` | [`mention.ask`](mention.md) | This belongs to another person; nothing was sent to the agent |
| `other-person` | [`mention.convert`](mention.md) | You can only act on your own mentions. |
| `other-person` | [`mention.delete-sending`](mention.md) | This belongs to another person; nothing was sent to the agent |
| `other-person` | [`mention.resend`](mention.md) | This belongs to another person; nothing was sent to the agent |
| `other-person` | [`mention.settle-sending`](mention.md) | This belongs to another person; nothing was sent to the agent |
| `other-person` | [`mention.store-sending`](mention.md) | This belongs to another person; nothing was sent to the agent |
| `other-person` | [`mention.unlink`](mention.md) | You can only act on your own mentions. |
| `other-thread` | [`comment.open`](comment.md) | That comment isn’t in this thread |
| `other-thread` | [`comment.reply`](comment.md) | That comment isn’t in this thread |
| `outdated` | [`lifecycle.archive`](lifecycle.md) | Something changed since the preview. Look at it again. |
| `outdated` | [`lifecycle.delete`](lifecycle.md) | Something changed since the preview. Look at it again. |
| `outdated` | [`lifecycle.impact`](lifecycle.md) | Something changed since the preview. Look at it again. |
| `outdated` | [`lifecycle.restore`](lifecycle.md) | Something changed since the preview. Look at it again. |
| `outdated` | [`lifecycle.settle`](lifecycle.md) | Something changed since the preview. Look at it again. |
| `over` | [`agent.answer-ask-back`](agent.md) | The request was withdrawn or its time has passed |
| `over` | [`agent.ask-back`](agent.md) | The request was withdrawn or its time has passed |
| `over` | [`agent.ask-program`](agent.md) | The request was withdrawn or its time has passed |
| `over` | [`agent.cancel-ask-back`](agent.md) | The request was withdrawn or its time has passed |
| `over` | [`agent.create-request`](agent.md) | The request was withdrawn or its time has passed |
| `over` | [`agent.move-request`](agent.md) | The request was withdrawn or its time has passed |
| `over` | [`agent.note-models`](agent.md) | The request was withdrawn or its time has passed |
| `over` | [`agent.receive-request`](agent.md) | The request was withdrawn or its time has passed |
| `over` | [`agent.record-proposal`](agent.md) | The request was withdrawn or its time has passed |
| `over` | [`agent.resume-request`](agent.md) | The request was withdrawn or its time has passed |
| `over` | [`agent.settle-request`](agent.md) | The request was withdrawn or its time has passed |
| `over` | [`agent.start-request`](agent.md) | The request was withdrawn or its time has passed |
| `over` | [`alphaino.add-answer`](alphaino.md) | The request was withdrawn or its time has passed |
| `over` | [`alphaino.send-question`](alphaino.md) | The request was withdrawn or its time has passed |
| `over` | [`identity.confirm-device`](identity.md) | Orbit is about to start anew on this device. Try again in a moment |
| `over` | [`identity.link-records`](identity.md) | Orbit is about to start anew on this device. Try again in a moment |
| `over` | [`identity.remove-device`](identity.md) | Orbit is about to start anew on this device. Try again in a moment |
| `over` | [`identity.renew-device`](identity.md) | Orbit is about to start anew on this device. Try again in a moment |
| `over` | [`identity.trust-device`](identity.md) | Orbit is about to start anew on this device. Try again in a moment |
| `over` | [`identity.unlink-records`](identity.md) | Orbit is about to start anew on this device. Try again in a moment |
| `over` | [`identity.update`](identity.md) | Orbit is about to start anew on this device. Try again in a moment |
| `over` | [`identity.update-agent`](identity.md) | Orbit is about to start anew on this device. Try again in a moment |
| `over` | [`tool.allow-steps`](tool.md) | These changes are over; there is nothing left to decide |
| `over` | [`tool.choose-steps`](tool.md) | These changes are over; there is nothing left to decide |
| `over` | [`tool.decline-steps`](tool.md) | These changes are over; there is nothing left to decide |
| `overlap` | [`compose.edit-through`](compose.md) | Some of the selected blocks overlap. |
| `overlap` | [`compose.join`](compose.md) | Some of the selected blocks overlap. |
| `overlap` | [`compose.move`](compose.md) | Some of the selected blocks overlap. |
| `overlap` | [`compose.show`](compose.md) | Some of the selected blocks overlap. |
| `overlap` | [`compose.split`](compose.md) | Some of the selected blocks overlap. |
| `overlap` | [`compose.take-out`](compose.md) | Some of the selected blocks overlap. |
| `overlap` | [`docmodel.patch`](docmodel.md) | Two edits touch the same text. |
| `own` | [`forge.review-pull`](forge.md) | This is your own pull request. |
| `own-act` | [`memory.create`](memory.md) | Sharing is up to the person himself |
| `own-act` | [`memory.share`](memory.md) | Sharing is up to the person himself |
| `own-act` | [`memory.unshare`](memory.md) | Sharing is up to the person himself |
| `own-name` | [`memory.rename-subject`](memory.md) | People, projects and time keep their names |
| `own-page` | [`memory.rename-subject`](memory.md) | Members and projects are renamed on their own pages |
| `parent-archived` | [`task.restore`](task.md) | The parent “{parent}” is archived. Take it out of the archive first, or ask someone with access to restore this subtask. |
| `parent-closed` | [`task.restore`](task.md) | Reopen the parent “{parent}” first, or ask someone with access to restore this subtask. |
| `parts-limit` | [`agent.start-part`](agent.md) | One request can be split into at most 12 subtasks. |
| `passage-not-found` | [`task.edit-description`](task.md) | The passage does not stand exactly once in the description |
| `past` | [`decision.create`](decision.md) | The deadline has passed |
| `past` | [`decision.reopen`](decision.md) | The deadline has passed |
| `past` | [`decision.reword`](decision.md) | The deadline has passed |
| `past` | [`decision.start`](decision.md) | The deadline has passed |
| `past` | [`decision.update`](decision.md) | The deadline has passed |
| `past` | [`flow.grant-exception`](flow.md) | An exception must expire in the future |
| `past-due` | [`review.reopen`](review.md) | Choose today or a later date. |
| `past-due` | [`review.submit`](review.md) | Choose today or a later date. |
| `past-due` | [`review.update`](review.md) | Choose today or a later date. |
| `pending` | [`component.add-row`](component.md) | The row stands in the open note and isn't in the file yet. It is saved with the note; don't add it again. |
| `person-only` | [`board.move-card`](board.md) | Moving a card to Done finishes or accepts the task and can only be done by a person. |
| `person-only` | [`identity.link-records`](identity.md) | Only you can stop trusting this device. |
| `person-only` | [`identity.remove-device`](identity.md) | Only you can stop trusting this device. |
| `person-only` | [`identity.trust-device`](identity.md) | Only you can stop trusting this device. |
| `person-only` | [`identity.unlink-records`](identity.md) | Only you can stop trusting this device. |
| `person-only` | [`logs.clear-incidents`](logs.md) | Only the person in the window can clear this device’s error log. |
| `person-only` | [`logs.clear-runs`](logs.md) | Only the person in the window can clear this device’s run traces. |
| `person-only` | [`mention.ask`](mention.md) | Only the person in the window can confirm a request. |
| `phone-unsupported` | [`layout.apply-team-layout`](layout.md) | Desktop sidebar templates do not apply on phones. |
| `private` | [`anchor.create`](anchor.md) | The passage was not saved because the note’s sharing scope could not be verified. |
| `private` | [`anchor.move`](anchor.md) | The passage was not saved because the note’s sharing scope could not be verified. |
| `private` | [`anchor.remove`](anchor.md) | The passage was not saved because the note’s sharing scope could not be verified. |
| `private` | [`anchor.set-step`](anchor.md) | The passage was not saved because the note’s sharing scope could not be verified. |
| `private` | [`board.create-view`](board.md) | This view names something that only you can see, so it can’t be shared; take out that filter, or keep the view for yourself |
| `private` | [`board.update-view`](board.md) | This view names something that only you can see, so it can’t be shared; take out that filter, or keep the view for yourself |
| `private` | [`comment.add-passage`](comment.md) | Orbit can’t confirm who can see this discussion on this note. Notes in a private folder or ignored by Git stay private. Nothing was sent. Your draft stays on this device. |
| `private` | [`comment.create`](comment.md) | Orbit can’t confirm who can see this discussion on this note. Notes in a private folder or ignored by Git stay private. Nothing was sent. Your draft stays on this device. |
| `private` | [`comment.delete`](comment.md) | Orbit can’t confirm who can see this discussion on this note. Notes in a private folder or ignored by Git stay private. Nothing was sent. Your draft stays on this device. |
| `private` | [`comment.delete-thread`](comment.md) | Orbit can’t confirm who can see this discussion on this note. Notes in a private folder or ignored by Git stay private. Nothing was sent. Your draft stays on this device. |
| `private` | [`comment.list-wordings`](comment.md) | Earlier wordings of a private comment are shown to you only. |
| `private` | [`comment.open`](comment.md) | Orbit can’t confirm who can see this discussion on this note. Notes in a private folder or ignored by Git stay private. Nothing was sent. Your draft stays on this device. |
| `private` | [`comment.open-new`](comment.md) | Orbit can’t confirm who can see this discussion on this note. Notes in a private folder or ignored by Git stay private. Nothing was sent. Your draft stays on this device. |
| `private` | [`comment.react`](comment.md) | Orbit can’t confirm who can see this discussion on this note. Notes in a private folder or ignored by Git stay private. Nothing was sent. Your draft stays on this device. |
| `private` | [`comment.reopen`](comment.md) | Orbit can’t confirm who can see this discussion on this note. Notes in a private folder or ignored by Git stay private. Nothing was sent. Your draft stays on this device. |
| `private` | [`comment.reply`](comment.md) | Orbit can’t confirm who can see this discussion on this note. Notes in a private folder or ignored by Git stay private. Nothing was sent. Your draft stays on this device. |
| `private` | [`comment.resolve`](comment.md) | Orbit can’t confirm who can see this discussion on this note. Notes in a private folder or ignored by Git stay private. Nothing was sent. Your draft stays on this device. |
| `private` | [`comment.restore`](comment.md) | Orbit can’t confirm who can see this discussion on this note. Notes in a private folder or ignored by Git stay private. Nothing was sent. Your draft stays on this device. |
| `private` | [`comment.restore-thread`](comment.md) | Orbit can’t confirm who can see this discussion on this note. Notes in a private folder or ignored by Git stay private. Nothing was sent. Your draft stays on this device. |
| `private` | [`comment.update`](comment.md) | Orbit can’t confirm who can see this discussion on this note. Notes in a private folder or ignored by Git stay private. Nothing was sent. Your draft stays on this device. |
| `private` | [`compose.edit-through`](compose.md) | This run read private content and can’t write to shared notes. |
| `private` | [`compose.join`](compose.md) | This run read private content and can’t write to shared notes. |
| `private` | [`compose.move`](compose.md) | This run read private content and can’t write to shared notes. |
| `private` | [`compose.show`](compose.md) | This run read private content and can’t write to shared notes. |
| `private` | [`compose.split`](compose.md) | This run read private content and can’t write to shared notes. |
| `private` | [`compose.take-out`](compose.md) | This run read private content and can’t write to shared notes. |
| `private` | [`docmodel.patch`](docmodel.md) | This run has read something private, so it can only write into notes that the same person alone reads. |
| `private` | [`document.ensure-key`](document.md) | Orbit cannot safely register this file. Check where the file is stored and who shares it. |
| `private` | [`graph.create-canvas`](graph.md) | Only you can see these, so they can't go into a file that others read |
| `private` | [`inbox.update`](inbox.md) | Mark private and shared entries separately. |
| `private` | [`message.create`](message.md) | The message names something private, so it can’t go on the message board |
| `private` | [`message.create-from-orbit`](message.md) | The message names something private, so it can’t go on the message board |
| `private` | [`project.connect`](project.md) | Only a confirmed shared folder can belong to a project |
| `private` | [`project.create`](project.md) | Only a confirmed shared folder can belong to a project |
| `private` | [`project.get-destination`](project.md) | Only a confirmed shared folder can belong to a project |
| `private` | [`project.open-new`](project.md) | Only a confirmed shared folder can belong to a project |
| `private` | [`review.approve`](review.md) | A private note stays with you, so nobody else can review it. |
| `private` | [`review.open-new`](review.md) | A private note stays with you, so nobody else can review it. |
| `private` | [`review.reopen`](review.md) | A private note stays with you, so nobody else can review it. |
| `private` | [`review.send-back`](review.md) | A private note stays with you, so nobody else can review it. |
| `private` | [`review.submit`](review.md) | A private note stays with you, so nobody else can review it. |
| `private` | [`review.update`](review.md) | A private note stays with you, so nobody else can review it. |
| `private` | [`task.add-passages`](task.md) | A passage from a private note can’t go into a shared task. |
| `private` | [`task.create`](task.md) | A passage from a private note can’t go into a shared task. |
| `private` | [`task.from-selection`](task.md) | A passage from a private note can’t go into a shared task. |
| `private` | [`template.create`](template.md) | This note is not known to be shared. Choose a private template folder. |
| `private` | [`template.create-note`](template.md) | The template or an included note is not shared. Choose a private note and deselect team tasks. |
| `private` | [`template.insert`](template.md) | The template or an included note is not shared. Choose a private note and deselect team tasks. |
| `private-in-git` | [`guard.found-team`](guard.md) | Git already holds private files, and everybody who joins would get them. Remove them from Git and its history first, or start with a new, empty repository. |
| `private-source` | [`memory.confirm`](memory.md) | A shared memory can only cite sources that everybody can read. |
| `private-source` | [`memory.create`](memory.md) | A shared memory can only cite sources that everybody can read. |
| `private-source` | [`memory.replace`](memory.md) | A shared memory can only cite sources that everybody can read. |
| `private-source` | [`memory.update`](memory.md) | A shared memory can only cite sources that everybody can read. |
| `program-missing` | [`agent.start-part`](agent.md) | This agent program was not found on this computer. |
| `provider` | [`auth.create-account`](auth.md) | Orbit can't connect to this provider with an API key yet. |
| `read-only` | [`forge.publish-note`](forge.md) | This GitHub account may not write to the repository. |
| `refused` | [`forge.create-comment`](forge.md) | GitHub refused this. |
| `refused` | [`forge.create-issue`](forge.md) | GitHub refused this. |
| `refused` | [`forge.merge-pull`](forge.md) | GitHub refused this. |
| `refused` | [`forge.publish-note`](forge.md) | GitHub refused this. |
| `refused` | [`forge.react`](forge.md) | GitHub refused this. |
| `refused` | [`forge.resolve-thread`](forge.md) | GitHub refused this. |
| `refused` | [`forge.review-pull`](forge.md) | GitHub refused this. |
| `refused` | [`forge.update-item`](forge.md) | GitHub refused this. |
| `regex-unsupported` | [`split.update-rules`](split.md) | Section rules support globs only, not regular expressions. |
| `replaced` | [`decision.conclude`](decision.md) | This decision has been replaced. Open its successor instead. |
| `replaced` | [`decision.propose`](decision.md) | This decision has been replaced. Open its successor instead. |
| `replaced` | [`decision.reopen`](decision.md) | This decision has been replaced. Open its successor instead. |
| `reserved` | [`document.create`](document.md) | Windows reserves this name. Choose another title. |
| `reused` | [`agent.create-request`](agent.md) | The agent already has this request; it can’t be changed |
| `reused` | [`agent.receive-request`](agent.md) | The agent already has this request; it can’t be changed |
| `reused` | [`agent.resume-request`](agent.md) | The agent already has this request; it can’t be changed |
| `reused` | [`agent.start-request`](agent.md) | The agent already has this request; it can’t be changed |
| `reused` | [`docmodel.patch`](docmodel.md) | The key belongs to another call. |
| `reworded` | [`decision.conclude`](decision.md) | The question or an option has changed. Read it before you choose. |
| `reworded` | [`decision.correct`](decision.md) | The question or an option has changed. Read it before you choose. |
| `reworded` | [`decision.object`](decision.md) | The question or an option has changed. Read it before you choose. |
| `reworded` | [`decision.propose`](decision.md) | The question or an option has changed. Read it before you choose. |
| `reworded` | [`decision.reword`](decision.md) | The question or an option has changed. Read it before you choose. |
| `reworded` | [`decision.vote`](decision.md) | The question or an option has changed. Read it before you choose. |
| `rights-unknown` | [`split.continue-move`](split.md) | Orbit doesn't know yet which folders you may change. Try again in a moment. |
| `rights-unknown` | [`split.copy`](split.md) | Orbit doesn't know yet which folders you may change. Try again in a moment. |
| `rights-unknown` | [`split.move`](split.md) | Orbit doesn't know yet which folders you may change. Try again in a moment. |
| `rights-unknown` | [`split.undo-last`](split.md) | Orbit doesn't know yet which folders you may change. Try again in a moment. |
| `rights-unknown` | [`split.undo-move`](split.md) | Orbit doesn't know yet which folders you may change. Try again in a moment. |
| `rule` | [`agent.create-request`](agent.md) | Your settings don’t allow this request |
| `rule` | [`agent.receive-request`](agent.md) | Your settings don’t allow this request |
| `rule` | [`agent.resume-request`](agent.md) | Your settings don’t allow this request |
| `rule` | [`agent.start-request`](agent.md) | Your settings don’t allow this request |
| `running` | [`property.continue-tidy`](property.md) | Orbit is tidying already |
| `running` | [`property.tidy`](property.md) | Orbit is tidying already |
| `running` | [`property.tidy-all`](property.md) | Orbit is tidying already |
| `running` | [`property.undo-tidy`](property.md) | Orbit is tidying already |
| `running` | [`transfer.start`](transfer.md) | The move is already going on. |
| `same` | [`cite.merge-references`](cite.md) | Choose two different references. |
| `same` | [`compose.edit-through`](compose.md) | They stand there already. |
| `same` | [`compose.join`](compose.md) | They stand there already. |
| `same` | [`compose.move`](compose.md) | They stand there already. |
| `same` | [`compose.show`](compose.md) | They stand there already. |
| `same` | [`compose.split`](compose.md) | They stand there already. |
| `same` | [`compose.take-out`](compose.md) | They stand there already. |
| `same-option` | [`decision.correct`](decision.md) | This option is there already |
| `same-option` | [`decision.create`](decision.md) | This option is there already |
| `same-option` | [`decision.reword`](decision.md) | This option is there already |
| `same-option` | [`decision.update`](decision.md) | This option is there already |
| `save-failed` | [`layout.apply-team-layout`](layout.md) | Could not save open notes, so the current window was left unchanged to avoid losing work. |
| `save-failed` | [`layout.open-device-tabs`](layout.md) | Could not save open notes, so the current window was left unchanged to avoid losing work. |
| `save-failed` | [`layout.reset-sidebar-defaults`](layout.md) | Could not save open notes, so the current window was left unchanged to avoid losing work. |
| `save-failed` | [`layout.restore-previous-sidebars`](layout.md) | Could not save open notes, so the current window was left unchanged to avoid losing work. |
| `seat-empty` | [`review.reopen`](review.md) | Each seat needs people, a group or the maintainers who may fill it. |
| `seat-empty` | [`review.submit`](review.md) | Each seat needs people, a group or the maintainers who may fill it. |
| `seat-empty` | [`review.update`](review.md) | Each seat needs people, a group or the maintainers who may fill it. |
| `seat-role` | [`review.reopen`](review.md) | Each seat needs a name. |
| `seat-role` | [`review.submit`](review.md) | Each seat needs a name. |
| `seat-role` | [`review.update`](review.md) | Each seat needs a name. |
| `seats-solo` | [`review.reopen`](review.md) | Seats are for team reviews. |
| `seats-solo` | [`review.submit`](review.md) | Seats are for team reviews. |
| `seats-solo` | [`review.update`](review.md) | Seats are for team reviews. |
| `secret` | [`agent.start-part`](agent.md) | This text may hold a key or sign-in credential, so it can’t be handed to a Swarm part. |
| `secret` | [`alphaino.add-answer`](alphaino.md) | This reply may contain a key or sign-in credential. It was not added to the team chat. |
| `secret` | [`memory.confirm`](memory.md) | This looks like a password or key. Memories go to a model with your questions, so it was not kept |
| `secret` | [`memory.create`](memory.md) | This looks like a password or key. Memories go to a model with your questions, so it was not kept |
| `secret` | [`memory.merge`](memory.md) | This looks like a password or key. Memories go to a model with your questions, so it was not kept |
| `secret` | [`memory.rename-subject`](memory.md) | This looks like a password or key. Memories go to a model with your questions, so it was not kept |
| `secret` | [`memory.replace`](memory.md) | This looks like a password or key. Memories go to a model with your questions, so it was not kept |
| `secret` | [`memory.update`](memory.md) | This looks like a password or key. Memories go to a model with your questions, so it was not kept |
| `self` | [`identity.link-records`](identity.md) | This is the device you are using |
| `self` | [`identity.remove-device`](identity.md) | This is the device you are using |
| `self` | [`identity.trust-device`](identity.md) | This is the device you are using |
| `self` | [`identity.unlink-records`](identity.md) | This is the device you are using |
| `self-review` | [`review.approve`](review.md) | In a team, the person who asked cannot review or approve their own request; choose other reviewers. |
| `self-review` | [`review.reopen`](review.md) | In a team, the person who asked cannot review or approve their own request; choose other reviewers. |
| `self-review` | [`review.send-back`](review.md) | In a team, the person who asked cannot review or approve their own request; choose other reviewers. |
| `self-review` | [`review.submit`](review.md) | In a team, the person who asked cannot review or approve their own request; choose other reviewers. |
| `self-review` | [`review.update`](review.md) | In a team, the person who asked cannot review or approve their own request; choose other reviewers. |
| `sent` | [`mention.ask`](mention.md) | This was already sent; no agent was asked again |
| `sent` | [`mention.store-sending`](mention.md) | This was already sent; no agent was asked again |
| `separation` | [`flow.approve`](flow.md) | Whoever did it cannot approve this step |
| `separation` | [`flow.send-back`](flow.md) | Whoever did it cannot approve this step |
| `several` | [`template.create-note`](template.md) | Several templates have this name; give the path. |
| `several` | [`template.insert`](template.md) | Several templates have this name; give the path. |
| `shallow` | [`guard.found-team`](guard.md) | This computer has only part of the Git history, so it cannot be checked. Fetch all of it first. |
| `shape` | [`identity.create-group`](identity.md) | A name has 1 to 60 characters and begins with a letter or digit. Spaces, dots, underscores and hyphens may stand inside, no space or dot at the end. |
| `shape` | [`identity.create-member`](identity.md) | A name has 1 to 60 characters and begins with a letter or digit. Spaces, dots, underscores and hyphens may stand inside, no space or dot at the end. |
| `shape` | [`identity.join`](identity.md) | A name has 1 to 60 characters and begins with a letter or digit. Spaces, dots, underscores and hyphens may stand inside, no space or dot at the end. |
| `shape` | [`identity.update-group`](identity.md) | A name has 1 to 60 characters and begins with a letter or digit. Spaces, dots, underscores and hyphens may stand inside, no space or dot at the end. |
| `shape` | [`identity.update-member`](identity.md) | A name has 1 to 60 characters and begins with a letter or digit. Spaces, dots, underscores and hyphens may stand inside, no space or dot at the end. |
| `signed-out` | [`forge.publish-note`](forge.md) | Connect to GitHub first. |
| `solo` | [`transfer.check-format`](transfer.md) | Personal vaults have no team decision format. |
| `span` | [`calendar.list`](calendar.md) | The last day can't come before the first, and 400 days are listed at most. |
| `spills` | [`docmodel.patch`](docmodel.md) | The change would alter blocks that were not named. |
| `stale` | [`anchor.move`](anchor.md) | The note has changed; read it again |
| `stale` | [`anchor.remove`](anchor.md) | The note has changed; read it again |
| `stale` | [`comment.add-passage`](comment.md) | The note has changed; read it again |
| `stale` | [`comment.create`](comment.md) | The note has changed; read it again |
| `stale` | [`comment.get`](comment.md) | This page cursor is no longer in the list. Request again from the start without after. |
| `stale` | [`comment.list`](comment.md) | This page cursor is no longer in the list. Request again from the start without after. |
| `stale` | [`docmodel.get`](docmodel.md) | The note has changed since the first page of this reading. |
| `stale` | [`guard.deletions`](guard.md) | The waiting deletions changed. Check them again. |
| `stale` | [`message.list`](message.md) | This page cursor is no longer in the list; start again from the beginning |
| `stale` | [`metrics.page-set`](metrics.md) | Somebody changed this page; open it again before saving. |
| `stale` | [`store.erase`](store.md) | Something changed after the preview. Check the list again before erasing for good. |
| `stale` | [`store.schedule-erase`](store.md) | Something changed after the preview. Check the list again before erasing for good. |
| `stale` | [`sync.resolve-conflict`](sync.md) | This passage changed. Compare it again before choosing. |
| `stale` | [`system.clean-device`](system.md) | Rebuild stopped because records changed or were incomplete. |
| `stale` | [`system.clean-shared`](system.md) | This preview is no longer valid. Review the files again. |
| `stale` | [`system.inspect-shared`](system.md) | This preview is no longer valid. Review the files again. |
| `stays-here` | [`forge.create-comment`](forge.md) | Orbit can send to GitHub only when the note, attachments and linked files are confirmed shared and unchanged. |
| `stays-here` | [`forge.create-issue`](forge.md) | Orbit can send to GitHub only when the note, attachments and linked files are confirmed shared and unchanged. |
| `stays-here` | [`forge.merge-pull`](forge.md) | Orbit can send to GitHub only when the note, attachments and linked files are confirmed shared and unchanged. |
| `stays-here` | [`forge.publish-note`](forge.md) | Orbit can send to GitHub only when the note, attachments and linked files are confirmed shared and unchanged. |
| `stays-here` | [`forge.react`](forge.md) | Orbit can send to GitHub only when the note, attachments and linked files are confirmed shared and unchanged. |
| `stays-here` | [`forge.resolve-thread`](forge.md) | Orbit can send to GitHub only when the note, attachments and linked files are confirmed shared and unchanged. |
| `stays-here` | [`forge.review-pull`](forge.md) | Orbit can send to GitHub only when the note, attachments and linked files are confirmed shared and unchanged. |
| `stays-here` | [`forge.update-item`](forge.md) | Orbit can send to GitHub only when the note, attachments and linked files are confirmed shared and unchanged. |
| `step-changed` | [`task.edit-description`](task.md) | The checklist line is missing or ambiguous |
| `step-changed` | [`task.split`](task.md) | The checklist line is missing or ambiguous |
| `stopped` | [`model.reserve-request`](model.md) | This request has gone out before and isn't sent again. |
| `stored` | [`mention.ask`](mention.md) | This sending is already stored and can’t be changed |
| `stored` | [`mention.store-sending`](mention.md) | This sending is already stored and can’t be changed |
| `successor` | [`guard.hand-over-maintainers`](guard.md) | Choose one of the remaining maintainers as super administrator. |
| `sync-pending` | [`transfer.start`](transfer.md) | Files of the old version are still on their way. Try again when they are here. |
| `taken` | [`alphaino.create-question`](alphaino.md) | Something else stands under this key. Nothing was written, and your words are still here |
| `taken` | [`anchor.create`](anchor.md) | Another passage stands under this key |
| `taken` | [`board.create-view`](board.md) | A view has this name already |
| `taken` | [`board.update-view`](board.md) | A view has this name already |
| `taken` | [`comment.create`](comment.md) | Another comment stands under this key. Nothing was written, and your words are still here |
| `taken` | [`comment.reply`](comment.md) | Another comment stands under this key. Nothing was written, and your words are still here |
| `taken` | [`document.create`](document.md) | This folder already has a note with this title. |
| `taken` | [`identity.create-group`](identity.md) | Another member has this name now or had it before. Choose another one. |
| `taken` | [`identity.create-member`](identity.md) | Another member has this name now or had it before. Choose another one. |
| `taken` | [`identity.join`](identity.md) | Another member has this name now or had it before. Choose another one. |
| `taken` | [`identity.link-records`](identity.md) | Another device already goes by this ID. Don’t say yes to it |
| `taken` | [`identity.remove-device`](identity.md) | Another device already goes by this ID. Don’t say yes to it |
| `taken` | [`identity.trust-device`](identity.md) | Another device already goes by this ID. Don’t say yes to it |
| `taken` | [`identity.unlink-records`](identity.md) | Another device already goes by this ID. Don’t say yes to it |
| `taken` | [`identity.update-group`](identity.md) | Another member has this name now or had it before. Choose another one. |
| `taken` | [`identity.update-member`](identity.md) | Another member has this name now or had it before. Choose another one. |
| `taken` | [`message.create`](message.md) | This sending already made a message with other content; nothing was written |
| `taken` | [`task.create`](task.md) | This mention already points to another task you can’t see. |
| `taken` | [`tool.create-access`](tool.md) | There is a program of this name already |
| `task-changed` | [`decision.apply`](decision.md) | A related task changed or is no longer available. Check the updated effects before deciding. |
| `task-changed` | [`decision.conclude`](decision.md) | A related task changed or is no longer available. Check the updated effects before deciding. |
| `task-changed` | [`decision.propose`](decision.md) | A related task changed or is no longer available. Check the updated effects before deciding. |
| `tasks` | [`template.create-note`](template.md) | The note is there, but its tasks weren't made. Trying again only adds the tasks. |
| `tasks` | [`template.insert`](template.md) | The note is there, but its tasks weren't made. Trying again only adds the tasks. |
| `team-only` | [`board.create-member-note`](board.md) | Member board notes are only available in a team workspace |
| `team-only` | [`message.ask-people`](message.md) | This is only available in a team workspace |
| `team-only` | [`message.confirm-co-sender`](message.md) | This is only available in a team workspace |
| `team-only` | [`message.create`](message.md) | This is only available in a team workspace |
| `team-only` | [`message.end-waiting`](message.md) | This is only available in a team workspace |
| `team-only` | [`message.got-it`](message.md) | This is only available in a team workspace |
| `terms` | [`mention.ask`](mention.md) | The present model, account and destination weren’t shown yet when you pressed, so nothing was sent. Look at them, then send again |
| `theirs` | [`identity.take-folder`](identity.md) | This is the folder of another member. |
| `title` | [`template.create-note`](template.md) | The new note needs a title. |
| `titled` | [`card.update`](card.md) | This link already has a title of its own, so nothing was changed. |
| `today` | [`board.create-view`](board.md) | Today is a page of its own and can't be saved as a view; use list, table or columns |
| `today` | [`board.update-view`](board.md) | Today is a page of its own and can't be saved as a view; use list, table or columns |
| `too-deep` | [`task.create`](task.md) | Eight levels at most |
| `too-deep` | [`task.move`](task.md) | Eight levels at most |
| `too-deep` | [`task.split`](task.md) | Eight levels at most |
| `too-large` | [`history.get-version`](history.md) | The note is larger than 1 MB, so this version can’t be shown or brought back. |
| `too-large` | [`history.restore`](history.md) | The note is larger than 1 MB, so this version can’t be shown or brought back. |
| `too-large` | [`search.list-excerpts`](search.md) | This file is too large to read |
| `too-long` | [`agent.create-request`](agent.md) | This is too long for the agent |
| `too-long` | [`agent.receive-request`](agent.md) | This is too long for the agent |
| `too-long` | [`agent.resume-request`](agent.md) | This is too long for the agent |
| `too-long` | [`agent.start-request`](agent.md) | This is too long for the agent |
| `too-long` | [`forge.publish-note`](forge.md) | An issue holds 65,536 characters. Publish it as a pull request. |
| `too-loose` | [`review.reopen`](review.md) | Your team requires everybody’s approval. |
| `too-loose` | [`review.submit`](review.md) | Your team requires everybody’s approval. |
| `too-loose` | [`review.update`](review.md) | Your team requires everybody’s approval. |
| `too-many` | [`auth.create-account`](auth.md) | There are too many accounts. Remove one that you don't use first. |
| `too-many` | [`comment.add-passage`](comment.md) | A thread points at 20 passages at most |
| `too-many` | [`comment.create`](comment.md) | A thread points at 20 passages at most |
| `too-many` | [`memory.check-forget`](memory.md) | Too many memories depend on this one. Forget some of the summaries first. |
| `too-many` | [`memory.forget`](memory.md) | Too many memories depend on this one. Forget some of the summaries first. |
| `too-many` | [`mention.resend`](mention.md) | These names do not fit in one comment. Nothing was sent. |
| `too-many` | [`message.create`](message.md) | A message goes to 50 recipients at most |
| `too-many` | [`model.create-server`](model.md) | There are too many model servers. Remove one that you don't use first. |
| `too-many` | [`project.connect`](project.md) | A project has 50 folders at most |
| `too-many` | [`project.create`](project.md) | A project has 50 folders at most |
| `too-many` | [`project.open-new`](project.md) | A project has 50 folders at most |
| `too-many` | [`review.reopen`](review.md) | Ask fewer reviewers. |
| `too-many` | [`review.submit`](review.md) | Ask fewer reviewers. |
| `too-many` | [`review.update`](review.md) | Ask fewer reviewers. |
| `too-many` | [`store.erase`](store.md) | At most 500 items can be erased at once. Erase comments in smaller batches first, then erase the item. |
| `too-many` | [`store.erase-preview`](store.md) | At most 500 items can be erased at once. Erase comments in smaller batches first, then erase the item. |
| `too-many` | [`store.open-erase`](store.md) | At most 500 items can be erased at once. Erase comments in smaller batches first, then erase the item. |
| `too-many` | [`tool.create-access`](tool.md) | 20 programs can be connected at most; disconnect one that you don’t use |
| `too-many-senders` | [`message.create`](message.md) | Up to 9 co-senders can join (10 senders in all) |
| `too-much` | [`memory.merge`](memory.md) | Together they have more subjects, sources or details than one memory can hold. Merge fewer, or read them with memory.get and write shorter details |
| `too-slow` | [`search.find`](search.md) | This regular expression took too long and was stopped |
| `trusted` | [`identity.link-records`](identity.md) | This device is still trusted and can’t be marked as not mine. Remove it instead. |
| `trusted` | [`identity.remove-device`](identity.md) | This device is still trusted and can’t be marked as not mine. Remove it instead. |
| `trusted` | [`identity.trust-device`](identity.md) | This device is still trusted and can’t be marked as not mine. Remove it instead. |
| `trusted` | [`identity.unlink-records`](identity.md) | This device is still trusted and can’t be marked as not mine. Remove it instead. |
| `two-options` | [`decision.create`](decision.md) | A vote needs two options |
| `two-options` | [`decision.reopen`](decision.md) | A vote needs two options |
| `two-options` | [`decision.reword`](decision.md) | A vote needs two options |
| `two-options` | [`decision.start`](decision.md) | A vote needs two options |
| `two-versions` | [`memory.confirm`](memory.md) | There are two versions of this memory. Choose one first |
| `two-versions` | [`memory.merge`](memory.md) | There are two versions of this memory. Choose one first |
| `two-versions` | [`memory.replace`](memory.md) | There are two versions of this memory. Choose one first |
| `two-versions` | [`memory.share`](memory.md) | There are two versions of this memory. Choose one first |
| `two-versions` | [`memory.unshare`](memory.md) | There are two versions of this memory. Choose one first |
| `two-versions` | [`memory.update`](memory.md) | There are two versions of this memory. Choose one first |
| `unavailable` | [`access.protect`](access.md) | It is so already. |
| `unavailable` | [`agent.create-request`](agent.md) | The agent can’t work here now; nothing was sent to it |
| `unavailable` | [`agent.receive-request`](agent.md) | The agent can’t work here now; nothing was sent to it |
| `unavailable` | [`agent.resume-request`](agent.md) | The agent can’t work here now; nothing was sent to it |
| `unavailable` | [`agent.start-request`](agent.md) | The agent can’t work here now; nothing was sent to it |
| `unavailable` | [`mention.ask`](mention.md) | This agent can’t be asked |
| `unbounded` | [`agent.start-part`](agent.md) | This program’s own permissions cannot be limited to Orbit’s operations, so it only answers for its own person. |
| `uncertain` | [`agent.confirm-answer`](agent.md) | The answer may already be there. Check the original place or copy the answer. |
| `uncertain` | [`agent.drop-answer`](agent.md) | The answer may already be there. Check the original place or copy the answer. |
| `uncertain` | [`agent.place-answer`](agent.md) | The answer may already be there. Check the original place or copy the answer. |
| `unchecked` | [`guard.found-team`](guard.md) | The Git history could not be checked, so no team workspace was set up. Try again later. |
| `unclear` | [`access.confirm-people`](access.md) | A name is unknown or shared by two people. Check their identities before confirming access. |
| `unclear` | [`property.credit`](property.md) | It is not certain how the properties of this note are meant, so they stay as they are |
| `unclear` | [`property.hand-over`](property.md) | It is not certain how the properties of this note are meant, so they stay as they are |
| `unclear` | [`property.tidy`](property.md) | It is not certain how the properties of this note are meant, so they stay as they are |
| `unclear` | [`property.update`](property.md) | It is not certain how the properties of this note are meant, so they stay as they are |
| `unclear` | [`property.update-people`](property.md) | It is not certain how the properties of this note are meant, so they stay as they are |
| `unconfirmed` | [`forge.publish-note`](forge.md) | Somebody who is no maintainer changed where it goes. A maintainer has to confirm that first. |
| `unconfirmed` | [`project.get-destination`](project.md) | The project folder, repository, branch or publishing path is unverified. A maintainer must confirm the destination. |
| `undo-uncertain` | [`agent.confirm-answer`](agent.md) | The answer may still be in the note. Check the original place or copy the answer. |
| `undo-uncertain` | [`agent.drop-answer`](agent.md) | The answer may still be in the note. Check the original place or copy the answer. |
| `undo-uncertain` | [`agent.place-answer`](agent.md) | The answer may still be in the note. Check the original place or copy the answer. |
| `unknown` | [`flow.create`](flow.md) | This can’t start an automation |
| `unknown` | [`flow.turn-on`](flow.md) | This can’t start an automation |
| `unknown` | [`identity.link-records`](identity.md) | The record of this device hasn’t arrived, or its signature doesn’t fit |
| `unknown` | [`identity.remove-device`](identity.md) | The record of this device hasn’t arrived, or its signature doesn’t fit |
| `unknown` | [`identity.renew-device`](identity.md) | That person is not in this device’s list. |
| `unknown` | [`identity.trust-device`](identity.md) | The record of this device hasn’t arrived, or its signature doesn’t fit |
| `unknown` | [`identity.unlink-records`](identity.md) | The record of this device hasn’t arrived, or its signature doesn’t fit |
| `unknown` | [`identity.update-agent`](identity.md) | Give it a name first |
| `unknown-author` | [`comment.delete`](comment.md) | Comments without a known author cannot be deleted or restored yet |
| `unknown-author` | [`comment.delete-thread`](comment.md) | Comments without a known author cannot be deleted or restored yet |
| `unknown-author` | [`comment.restore`](comment.md) | Comments without a known author cannot be deleted or restored yet |
| `unknown-author` | [`comment.update`](comment.md) | Comments without a known author can’t be changed; you can reply |
| `unknown-candidate` | [`guard.pin-signers`](guard.md) | That candidate key version was not found. Refresh and try again. |
| `unknown-group` | [`review.reopen`](review.md) | This group cannot be found. |
| `unknown-group` | [`review.submit`](review.md) | This group cannot be found. |
| `unknown-group` | [`review.update`](review.md) | This group cannot be found. |
| `unknown-kind` | [`search.find`](search.md) | There is no such kind, or its module is off |
| `unknown-person` | [`guard.hand-over-maintainers`](guard.md) | One or more people in this list are not recognized yet. |
| `unknown-person` | [`project.set-people`](project.md) | Nobody is known by that name. Choose a member. |
| `unknown-person` | [`review.hand-in`](review.md) | This member can’t be found, or has left the team. |
| `unknown-person` | [`review.reopen`](review.md) | This member can’t be found, or has left the team. |
| `unknown-person` | [`review.submit`](review.md) | This member can’t be found, or has left the team. |
| `unknown-person` | [`review.update`](review.md) | This member can’t be found, or has left the team. |
| `unknown-person` | [`task.assign`](task.md) | Nobody is known by that name. Choose a member. |
| `unknown-person` | [`task.create`](task.md) | Nobody is known by that name. Choose a member. |
| `unknown-person` | [`task.set-acceptor`](task.md) | Nobody is known by that name. Choose a member. |
| `unknown-person` | [`task.set-permission`](task.md) | Nobody is known by that name. Choose a member. |
| `unknown-person` | [`task.split`](task.md) | Nobody is known by that name. Choose a member. |
| `unnamed` | [`board.create-view`](board.md) | It needs a name |
| `unnamed` | [`board.update-view`](board.md) | It needs a name |
| `unnamed` | [`graph.create-canvas`](graph.md) | It needs a name |
| `unnamed` | [`metrics.page-set`](metrics.md) | It needs a name. |
| `unplaced` | [`agent.confirm-answer`](agent.md) | It was not written; the answer is still kept for you |
| `unplaced` | [`agent.drop-answer`](agent.md) | It was not written; the answer is still kept for you |
| `unplaced` | [`agent.place-answer`](agent.md) | It was not written; the answer is still kept for you |
| `unproven` | [`anchor.move`](anchor.md) | This place is no longer certain; choose again |
| `unproven` | [`anchor.remove`](anchor.md) | This place is no longer certain; choose again |
| `unproven` | [`comment.add-passage`](comment.md) | This place is no longer certain; choose again |
| `unproven` | [`comment.create`](comment.md) | This place is no longer certain; choose again |
| `unreachable` | [`guard.found-team`](guard.md) | The Git remote could not be reached. Check your connection and sign-in, then try again. |
| `unread` | [`memory.merge`](memory.md) | There are details here that weren't read. Read them with memory.get first and pass its detailsDigest back |
| `unread` | [`memory.update`](memory.md) | There are details here that weren't read. Read them with memory.get first and pass its detailsDigest back |
| `unread` | [`metrics.run-count`](metrics.md) | Git’s history can’t be read right now. The numbers stay as they are; try again later. |
| `unread` | [`task.update`](task.md) | The description is longer than the preview. Read it whole with task.get-description first and pass back its digest to replace it, or use task.edit-description to add/tick a step or change one passage. |
| `unreadable` | [`history.get-version`](history.md) | This version can’t be read right now. Try again. |
| `unreadable` | [`history.restore`](history.md) | This version can’t be read right now. Try again. |
| `unready` | [`model.choose`](model.md) | The list of models can't be read now. |
| `unready` | [`model.create-consent`](model.md) | The list of models can't be read now. |
| `unrelated` | [`decision.apply`](decision.md) | Choose a task related to this decision or waiting for it. |
| `unrelated` | [`decision.conclude`](decision.md) | Choose a task related to this decision or waiting for it. |
| `unrelated` | [`decision.propose`](decision.md) | Choose a task related to this decision or waiting for it. |
| `unsafe` | [`export.copy-markdown`](export.md) | Orbit could not verify what would leave the vault. Nothing was exported. |
| `unsafe` | [`export.get-markdown`](export.md) | Orbit could not verify what would leave the vault. Nothing was exported. |
| `unsaved` | [`review.approve`](review.md) | This note has changes that aren’t saved yet. Wait a moment, then decide. |
| `unsaved` | [`review.send-back`](review.md) | This note has changes that aren’t saved yet. Wait a moment, then decide. |
| `unsaved-draft` | [`layout.apply-team-layout`](layout.md) | Unsaved text is open outside a note; save or close it first. |
| `unsaved-draft` | [`layout.open-device-tabs`](layout.md) | Unsaved text is open outside a note; save or close it first. |
| `unsaved-draft` | [`layout.reset-sidebar-defaults`](layout.md) | Unsaved text is open outside a note; save or close it first. |
| `unsaved-draft` | [`layout.restore-previous-sidebars`](layout.md) | Unsaved text is open outside a note; save or close it first. |
| `unseen` | [`review.approve`](review.md) | You haven’t seen this version yet. Open the note first. |
| `unseen` | [`review.send-back`](review.md) | You haven’t seen this version yet. Open the note first. |
| `unsure` | [`component.add-row`](component.md) | Several tables could be the one that was meant. Nothing was written. |
| `unsure` | [`component.to-text`](component.md) | Several blocks could be the one that was meant. Nothing was written. |
| `unsure` | [`compose.edit-through`](compose.md) | The block is ambiguous. Nothing moved. |
| `unsure` | [`compose.join`](compose.md) | The block is ambiguous. Nothing moved. |
| `unsure` | [`compose.move`](compose.md) | The block is ambiguous. Nothing moved. |
| `unsure` | [`compose.show`](compose.md) | The block is ambiguous. Nothing moved. |
| `unsure` | [`compose.split`](compose.md) | The block is ambiguous. Nothing moved. |
| `unsure` | [`compose.take-out`](compose.md) | The block is ambiguous. Nothing moved. |
| `unsure` | [`docmodel.get`](docmodel.md) | The place can no longer be told apart from others. |
| `unsure` | [`docmodel.patch`](docmodel.md) | It is not certain which block is meant. |
| `unsure` | [`forge.create-comment`](forge.md) | GitHub didn’t answer, so this may have been done. Trying again looks there first. |
| `unsure` | [`forge.create-issue`](forge.md) | GitHub didn’t answer, so this may have been done. Trying again looks there first. |
| `unsure` | [`forge.merge-pull`](forge.md) | GitHub didn’t answer, so this may have been done. Trying again looks there first. |
| `unsure` | [`forge.publish-note`](forge.md) | GitHub didn’t answer, so this may have been done. Trying again looks there first. |
| `unsure` | [`forge.react`](forge.md) | GitHub didn’t answer, so this may have been done. Trying again looks there first. |
| `unsure` | [`forge.resolve-thread`](forge.md) | GitHub didn’t answer, so this may have been done. Trying again looks there first. |
| `unsure` | [`forge.review-pull`](forge.md) | GitHub didn’t answer, so this may have been done. Trying again looks there first. |
| `unsure` | [`forge.update-item`](forge.md) | GitHub didn’t answer, so this may have been done. Trying again looks there first. |
| `unsure` | [`mention.ask`](mention.md) | Orbit is still checking what was sent before; try again in a moment |
| `unsure` | [`mention.delete-sending`](mention.md) | Orbit is still checking what was sent before; try again in a moment |
| `unsure` | [`mention.store-sending`](mention.md) | Orbit is still checking what was sent before; try again in a moment |
| `untitled` | [`cite.create-reference`](cite.md) | It needs a title. |
| `untitled` | [`cite.update-reference`](cite.md) | It needs a title. |
| `untitled` | [`decision.correct`](decision.md) | It needs a question |
| `untitled` | [`decision.create`](decision.md) | It needs a question |
| `untitled` | [`decision.reword`](decision.md) | It needs a question |
| `untitled` | [`decision.update`](decision.md) | It needs a question |
| `untitled` | [`task.create`](task.md) | It needs a title |
| `untitled` | [`task.split`](task.md) | It needs a title |
| `untitled` | [`task.update`](task.md) | It needs a title |
| `unverified` | [`guard.approve-build`](guard.md) | This device has not verified maintainer authority yet. |
| `unverified` | [`guard.hand-over-maintainers`](guard.md) | This device has not verified the current maintainers yet. |
| `unverified` | [`guard.update-protection`](guard.md) | This device has not verified maintainer authority yet. |
| `username` | [`identity.create-member`](identity.md) | A GitHub username has only letters, digits and single hyphens. |
| `voting-rules` | [`decision.create`](decision.md) | Check the voters and voting rules. |
| `voting-rules` | [`decision.set-tie-breaker`](decision.md) | Check the voters and voting rules. |
| `wait` | [`cite.list-candidates`](cite.md) | The register asks to wait before the next question. |
| `waiting` | [`sync.resolve-conflict`](sync.md) | The other version has not arrived yet. Keep both files until it does. |
| `waiting` | [`task.create`](task.md) | The task still waits |
| `waiting` | [`task.split`](task.md) | The task still waits |
| `waiting` | [`task.update`](task.md) | The task still waits |
| `words` | [`cite.add-citation`](cite.md) | These words don't stand exactly once in the block. |
| `words` | [`docmodel.patch`](docmodel.md) | The letters to change do not stand exactly once in the block. |
| `wrong` | [`component.to-text`](component.md) | This block has mistakes; fix them before turning it into text. |
| `wrong-account` | [`decision.restore-draft`](decision.md) | Switch back to the account that wrote this draft to restore it. |
| `wrong-time` | [`inbox.update`](inbox.md) | Entries can be snoozed for up to 30 days |
