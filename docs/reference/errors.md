# Error codes

English | [简体中文](errors.zh-CN.md) | [Reference index](README.md)

Refusal codes declared by the kernel and by module operations. Where a kernel code has no bilingual text in source, its meaning is left blank rather than guessed.

## Kernel codes

| Code | Meaning | Declared by operations |
| --- | --- | ---: |
| `ask-first` | — | 0 |
| `cancelled` | — | 0 |
| `changed` | — | 14 |
| `conflict` | Choose between the competing values before approving this record. | 1 |
| `deleted` | — | 8 |
| `failed` | Orbit could not save this private file. | 1 |
| `forbidden` | rights cannot be checked | 1 |
| `full` | There is not enough storage space on this device to save this file. Free space and try again. | 1 |
| `incomplete` | Part of this record is missing. Wait for it before deciding. | 0 |
| `invalid` | Expected file bytes. | 2 |
| `loop` | — | 0 |
| `missing` | The record is not here. | 10 |
| `not-allowed` | Several runs are active. Try again when one finishes. | 9 |
| `not-saved` | — | 0 |
| `off` | Orbit cannot check what may be shared yet. | 3 |
| `on-its-way` | — | 5 |
| `over` | This operation ended. | 13 |
| `person` | — | 0 |
| `person-only` | — | 5 |
| `plan-changed` | The plan changed or expired. Review it again. | 0 |
| `private` | Orbit cannot check access again. Change the record directly instead of undoing this action. | 16 |
| `read-only` | — | 0 |
| `reused` | — | 2 |
| `stale` | — | 7 |
| `stopped` | — | 1 |
| `too-large` | This file is larger than 20 MB and cannot be attached. | 0 |
| `too-long` | — | 1 |
| `too-many` | — | 3 |
| `uncertain` | This may have happened; check before trying again. | 3 |
| `unknown` | — | 5 |
| `unreadable` | A newer Orbit wrote this field. Update Orbit to read it before deciding. | 0 |
| `unseen` | — | 0 |

## Operation refusal codes

| Code | Operation | Meaning |
| --- | --- | --- |
| `already-approved` | [`review.submit`](review.md) | This version is already approved. Only a person can reopen an unchanged note. |
| `already-submitted` | [`task.submit`](task.md) | It already awaits acceptance, so this report wasn't saved. Send it back first, then submit it again. |
| `answer-full` | [`model.reserve-request`](model.md) | This answer has used all the tokens that one answer may have. |
| `archived` | [`board.move-card`](board.md) | It is archived; take it out of the archive first |
| `archived` | [`decision.conclude`](decision.md) | Restore this decision from the archive first. |
| `archived` | [`decision.propose`](decision.md) | Restore this decision from the archive first. |
| `archived` | [`decision.reopen`](decision.md) | Restore this decision from the archive first. |
| `archived` | [`decision.update`](decision.md) | Restore this decision from the archive first. |
| `at-work` | [`alphaino.delete-chat`](alphaino.md) | AlphainO is still working in this chat; stop it first |
| `ballots-cast` | [`decision.correct`](decision.md) | People have voted. Say whether this is only a correction, or a new question that everybody answers again. |
| `being-undone` | [`agent.confirm-answer`](agent.md) | This answer is being taken back |
| `being-undone` | [`agent.drop-answer`](agent.md) | This answer is being taken back |
| `being-undone` | [`agent.place-answer`](agent.md) | This answer is being taken back |
| `being-written` | [`agent.confirm-answer`](agent.md) | This answer is being written |
| `being-written` | [`agent.drop-answer`](agent.md) | This answer is being written |
| `being-written` | [`agent.place-answer`](agent.md) | This answer is being written |
| `being-written` | [`agent.view-answer`](agent.md) | This answer is being written |
| `broken` | [`docmodel.patch`](docmodel.md) | The text would break the note. |
| `busy` | [`docmodel.get`](docmodel.md) | The note cannot be read at this moment. |
| `busy` | [`docmodel.patch`](docmodel.md) | The note cannot be changed at this moment. |
| `changed` | [`decision.apply`](decision.md) | The record changed. Review it before confirming. |
| `changed` | [`decision.object`](decision.md) | The record changed. Review it before confirming. |
| `changed` | [`decision.propose`](decision.md) | The record changed. Review it before confirming. |
| `changed` | [`docmodel.patch`](docmodel.md) | The block was changed after it was read. |
| `changed` | [`model.create-consent`](model.md) | The recipient, account, key or price has just changed. Please read it again. |
| `changed` | [`property.continue-tidy`](property.md) | This note changed a moment ago. Try again |
| `changed` | [`property.hand-over`](property.md) | This note changed a moment ago. Try again |
| `changed` | [`property.tidy`](property.md) | This note changed a moment ago. Try again |
| `changed` | [`property.tidy-all`](property.md) | This note changed a moment ago. Try again |
| `changed` | [`property.undo-tidy`](property.md) | This note changed a moment ago. Try again |
| `changed` | [`property.update`](property.md) | This note changed a moment ago. Try again |
| `changed` | [`property.update-people`](property.md) | This note changed a moment ago. Try again |
| `changed` | [`review.approve`](review.md) | This note changed since you looked at it. Check what changed before deciding. |
| `changed` | [`review.send-back`](review.md) | This note changed since you looked at it. Check what changed before deciding. |
| `changed-since-seen` | [`layout.delete-team-layout`](layout.md) | That team layout offer changed and no longer matches what you expected to delete. |
| `character` | [`document.create`](document.md) | A title can’t contain \ / : * ? " < > \|, which some devices refuse in file names. |
| `circle` | [`decision.update`](decision.md) | A decision can't replace itself |
| `circle` | [`task.create`](task.md) | The task would wait for itself |
| `circle` | [`task.move`](task.md) | The task would wait for itself |
| `circle` | [`task.split`](task.md) | The task would wait for itself |
| `circle` | [`task.update`](task.md) | The task would wait for itself |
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
| `conflict` | [`docmodel.patch`](docmodel.md) | It cannot be told whether an earlier attempt was written. |
| `cut` | [`docmodel.patch`](docmodel.md) | only part of this block or section was shown. Read it alone with docmodel.get and a larger budget, or use words for text you have seen. |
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
| `deleted` | [`comment.get`](comment.md) | It was deleted |
| `deleted` | [`review.approve`](review.md) | This note has been deleted. |
| `deleted` | [`review.reopen`](review.md) | This note has been deleted. |
| `deleted` | [`review.revise`](review.md) | This note has been deleted. |
| `deleted` | [`review.send-back`](review.md) | This note has been deleted. |
| `deleted` | [`review.submit`](review.md) | This note has been deleted. |
| `drag-in-progress` | [`layout.apply-team-layout`](layout.md) | A drag is in progress; change layout when it ends. |
| `drag-in-progress` | [`layout.open-device-tabs`](layout.md) | A drag is in progress; change layout when it ends. |
| `drag-in-progress` | [`layout.restore-previous-sidebars`](layout.md) | A drag is in progress; change layout when it ends. |
| `empty` | [`alphaino.add-answer`](alphaino.md) | Nothing is written yet |
| `empty` | [`alphaino.create-question`](alphaino.md) | Nothing is written yet |
| `empty` | [`alphaino.update-chat`](alphaino.md) | A title needs at least one letter |
| `empty` | [`comment.create`](comment.md) | Nothing is written yet |
| `empty` | [`comment.reply`](comment.md) | Nothing is written yet |
| `empty` | [`document.create`](document.md) | Enter a title. |
| `ending` | [`document.create`](document.md) | A title can’t end in a period or a space, which Windows refuses. |
| `failed` | [`ui.set-look`](ui.md) | The files could not be written, or Obsidian did not put the theme on. Nothing has changed. |
| `folder` | [`review.approve`](review.md) | Only notes can be reviewed, not folders. |
| `folder` | [`review.open`](review.md) | Only notes can be reviewed, not folders. |
| `folder` | [`review.reopen`](review.md) | Only notes can be reviewed, not folders. |
| `folder` | [`review.revise`](review.md) | Only notes can be reviewed, not folders. |
| `folder` | [`review.send-back`](review.md) | Only notes can be reviewed, not folders. |
| `folder` | [`review.submit`](review.md) | Only notes can be reviewed, not folders. |
| `forbidden` | [`identity.renew-device`](identity.md) | You can’t switch people on this device yet. |
| `former-name` | [`project.create`](project.md) | A project had this name before |
| `full` | [`editor.set-draft`](editor.md) | This device can't keep more drafts. |
| `ghost-leaf` | [`layout.publish-team-layout`](layout.md) | Sidebars contain an unresolved placeholder leaf; publish once views finish loading. |
| `gone` | [`auth.check-account`](auth.md) | This account is no longer on this device. |
| `gone` | [`auth.delete-account`](auth.md) | This account is no longer on this device. |
| `gone` | [`auth.finish-removal`](auth.md) | This account is no longer on this device. |
| `gone` | [`auth.update-account`](auth.md) | This account is no longer on this device. |
| `gone` | [`docmodel.get`](docmodel.md) | The place is no longer in the note. |
| `gone` | [`docmodel.patch`](docmodel.md) | The block is no longer in the note. |
| `gone` | [`identity.link-records`](identity.md) | This device was removed for good. Start it anew over there; it gets a new comparison code |
| `gone` | [`identity.remove-device`](identity.md) | This device was removed for good. Start it anew over there; it gets a new comparison code |
| `gone` | [`identity.trust-device`](identity.md) | This device was removed for good. Start it anew over there; it gets a new comparison code |
| `gone` | [`identity.unlink-records`](identity.md) | This device was removed for good. Start it anew over there; it gets a new comparison code |
| `gone` | [`model.choose`](model.md) | This model isn't in the list. |
| `gone` | [`model.choose-account`](model.md) | This account is no longer on this device. |
| `hidden` | [`task.create`](task.md) | A task that only you can see can't be part or prerequisite of one that the team sees |
| `hidden` | [`task.move`](task.md) | A task that only you can see can't be part or prerequisite of one that the team sees |
| `hidden` | [`task.split`](task.md) | A task that only you can see can't be part or prerequisite of one that the team sees |
| `hidden` | [`task.update`](task.md) | A task that only you can see can't be part or prerequisite of one that the team sees |
| `invalid` | [`docmodel.patch`](docmodel.md) | An edit lacks something or says too much. |
| `invalid` | [`mention.store-sending`](mention.md) | A request doesn’t match its digest |
| `invalid-entry` | [`layout.set-startup-views`](layout.md) | Startup list contains an invalid view type or file path. |
| `late` | [`agent.stop-request`](agent.md) | The answer is already being written, so it can’t be stopped |
| `left` | [`property.continue-tidy`](property.md) | Orbit leaves the properties of this file alone: it is no note, or a template, a drawing or in the archive |
| `left` | [`property.hand-over`](property.md) | Orbit leaves the properties of this file alone: it is no note, or a template, a drawing or in the archive |
| `left` | [`property.tidy`](property.md) | Orbit leaves the properties of this file alone: it is no note, or a template, a drawing or in the archive |
| `left` | [`property.tidy-all`](property.md) | Orbit leaves the properties of this file alone: it is no note, or a template, a drawing or in the archive |
| `left` | [`property.undo-tidy`](property.md) | Orbit leaves the properties of this file alone: it is no note, or a template, a drawing or in the archive |
| `left` | [`property.update`](property.md) | Orbit leaves the properties of this file alone: it is no note, or a template, a drawing or in the archive |
| `left` | [`property.update-people`](property.md) | Orbit leaves the properties of this file alone: it is no note, or a template, a drawing or in the archive |
| `left-alone` | [`document.create`](document.md) | Orbit creates no notes in this folder. You can change the excluded folders in the settings. |
| `level` | [`model.choose`](model.md) | Choose a thinking level that this model offers. |
| `limit` | [`agent.create-request`](agent.md) | Another request is being worked on, or the limit is reached |
| `long` | [`document.create`](document.md) | The title is too long. Shorten it. |
| `look-again` | [`identity.confirm-device`](identity.md) | Another device of yours says that it isn’t yours any more. Look at that first |
| `look-again` | [`identity.link-records`](identity.md) | Another device of yours says that it isn’t yours any more. Look at that first |
| `look-again` | [`identity.remove-device`](identity.md) | Another device of yours says that it isn’t yours any more. Look at that first |
| `look-again` | [`identity.trust-device`](identity.md) | Another device of yours says that it isn’t yours any more. Look at that first |
| `look-again` | [`identity.unlink-records`](identity.md) | Another device of yours says that it isn’t yours any more. Look at that first |
| `look-again` | [`property.continue-tidy`](property.md) | This look is over. Look again |
| `look-again` | [`property.list-changes`](property.md) | This look is over. Look again |
| `look-again` | [`property.tidy-all`](property.md) | This look is over. Look again |
| `look-again` | [`property.undo-tidy`](property.md) | This look is over. Look again |
| `maintainer-only` | [`layout.set-startup-views`](layout.md) | Only team maintainers can update the team startup list. |
| `maintainers-only` | [`board.update-view`](board.md) | A maintainer decides which view the team sees first, and there is none yet |
| `managed` | [`docmodel.patch`](docmodel.md) | Orbit keeps this part of the note by itself. |
| `missing` | [`board.delete-own-view`](board.md) | This view can't be found |
| `missing` | [`board.delete-view`](board.md) | This view can't be found |
| `missing` | [`board.update-view`](board.md) | This view can't be found |
| `missing` | [`comment.get`](comment.md) | This thread can’t be found |
| `missing` | [`decision.get`](decision.md) | Decision not found |
| `missing` | [`editor.delete-draft`](editor.md) | That draft does not exist. |
| `missing` | [`graph.explain`](graph.md) | This task is no longer here |
| `missing` | [`mention.open-name`](mention.md) | This name is no longer available here. |
| `missing` | [`mention.show-place`](mention.md) | The original passage could not be found. |
| `missing` | [`sync.status`](sync.md) | There is no such file. |
| `missing-snapshot` | [`layout.open-device-tabs`](layout.md) | No tab handoff record found for that device. |
| `missing-template` | [`layout.delete-team-layout`](layout.md) | The team layout offer to delete was not found. |
| `month-limit` | [`model.reserve-request`](model.md) | This request could go beyond the limit for the month, so it wasn't sent. |
| `moved` | [`agent.confirm-answer`](agent.md) | The passage or the answer has changed since you looked; look at what stands there now and decide again |
| `moved` | [`agent.drop-answer`](agent.md) | The passage or the answer has changed since you looked; look at what stands there now and decide again |
| `moved` | [`agent.place-answer`](agent.md) | The passage or the answer has changed since you looked; look at what stands there now and decide again |
| `multiple-offers` | [`layout.apply-team-layout`](layout.md) | Multiple team layout offers are available; choose which one to apply. |
| `name-is-key` | [`auth.create-account`](auth.md) | The name seems to contain a key, and names are shown. Choose another. |
| `name-is-key` | [`auth.update-account`](auth.md) | The name seems to contain a key, and names are shown. Choose another. |
| `name-taken` | [`auth.create-account`](auth.md) | An account at this provider already has this name. Choose another. |
| `name-taken` | [`auth.update-account`](auth.md) | An account at this provider already has this name. Choose another. |
| `name-taken` | [`project.create`](project.md) | A project has this name already |
| `name-taken` | [`project.update`](project.md) | A project has this name already |
| `needs-key` | [`comment.open-new`](comment.md) | Register the note as the agent before opening comments. |
| `no-answer` | [`agent.confirm-answer`](agent.md) | This answer is in its place already, or no longer on this device |
| `no-answer` | [`agent.drop-answer`](agent.md) | This answer is in its place already, or no longer on this device |
| `no-answer` | [`agent.keep-answer`](agent.md) | This answer is in its place already, or no longer on this device |
| `no-answer` | [`agent.place-answer`](agent.md) | This answer is in its place already, or no longer on this device |
| `no-answer` | [`agent.view-answer`](agent.md) | This answer is in its place already, or no longer on this device |
| `no-backup` | [`layout.restore-previous-sidebars`](layout.md) | No previous sidebar backup is stored on this device. |
| `no-block` | [`embed.get`](embed.md) | This kind of item has no live block. |
| `no-change` | [`board.move-card`](board.md) | It is here already |
| `no-folder` | [`document.create`](document.md) | There is no such folder. |
| `no-home` | [`agent.create-request`](agent.md) | This agent isn’t on this device |
| `no-kind` | [`board.create-view`](board.md) | No module that shows it is on |
| `no-kind` | [`board.list`](board.md) | No module that shows it is on |
| `no-kind` | [`board.open`](board.md) | No module that shows it is on |
| `no-name` | [`auth.create-account`](auth.md) | Give the account a name. |
| `no-name` | [`auth.update-account`](auth.md) | Give the account a name. |
| `no-note` | [`comment.open-new`](comment.md) | Open a note first |
| `no-note` | [`docmodel.get`](docmodel.md) | There is no such note. |
| `no-note` | [`docmodel.get-outline`](docmodel.md) | There is no such note. |
| `no-note` | [`docmodel.patch`](docmodel.md) | There is no such note. |
| `no-note` | [`embed.list`](embed.md) | There is no such note. |
| `no-note` | [`property.continue-tidy`](property.md) | There is no such note |
| `no-note` | [`property.get`](property.md) | There is no such note |
| `no-note` | [`property.hand-over`](property.md) | There is no such note |
| `no-note` | [`property.tidy`](property.md) | There is no such note |
| `no-note` | [`property.tidy-all`](property.md) | There is no such note |
| `no-note` | [`property.undo-tidy`](property.md) | There is no such note |
| `no-note` | [`property.update`](property.md) | There is no such note |
| `no-note` | [`property.update-people`](property.md) | There is no such note |
| `no-note` | [`review.approve`](review.md) | This note cannot be found. |
| `no-note` | [`review.open`](review.md) | This note cannot be found. |
| `no-note` | [`review.reopen`](review.md) | This note cannot be found. |
| `no-note` | [`review.revise`](review.md) | This note cannot be found. |
| `no-note` | [`review.send-back`](review.md) | This note cannot be found. |
| `no-note` | [`review.submit`](review.md) | This note cannot be found. |
| `no-notes` | [`export.open`](export.md) | There are no notes to export. |
| `no-option` | [`decision.conclude`](decision.md) | There is no such option |
| `no-option` | [`decision.correct`](decision.md) | There is no such option |
| `no-option` | [`decision.propose`](decision.md) | There is no such option |
| `no-option` | [`decision.reword`](decision.md) | There is no such option |
| `no-option` | [`decision.update`](decision.md) | There is no such option |
| `no-option` | [`decision.vote`](decision.md) | There is no such option |
| `no-own-words` | [`decision.vote`](decision.md) | Answers in one's own words aren't allowed here |
| `no-page` | [`detail.open-new`](detail.md) | No page belongs to this operation |
| `no-passage` | [`comment.add-passage`](comment.md) | The passage that was chosen isn’t on this device any more; choose it again |
| `no-passage` | [`comment.create`](comment.md) | The passage that was chosen isn’t on this device any more; choose it again |
| `no-passage` | [`comment.set-selection`](comment.md) | The passage that was chosen isn’t on this device any more; choose it again |
| `no-person` | [`property.hand-over`](property.md) | Nobody is known by that name. Choose a member |
| `no-person` | [`property.update-people`](property.md) | Nobody is known by that name. Choose a member |
| `no-place` | [`agent.confirm-answer`](agent.md) | There is no certain place for it; you can copy the answer |
| `no-place` | [`agent.drop-answer`](agent.md) | There is no certain place for it; you can copy the answer |
| `no-place` | [`agent.place-answer`](agent.md) | There is no certain place for it; you can copy the answer |
| `no-place` | [`board.list`](board.md) | The last item of the page before is gone; read from the beginning |
| `no-place` | [`detail.open-new`](detail.md) | The empty page has no place for this |
| `no-properties` | [`property.continue-tidy`](property.md) | This workspace writes no properties into notes |
| `no-properties` | [`property.hand-over`](property.md) | This workspace writes no properties into notes |
| `no-properties` | [`property.tidy`](property.md) | This workspace writes no properties into notes |
| `no-properties` | [`property.tidy-all`](property.md) | This workspace writes no properties into notes |
| `no-properties` | [`property.undo-tidy`](property.md) | This workspace writes no properties into notes |
| `no-properties` | [`property.update`](property.md) | This workspace writes no properties into notes |
| `no-properties` | [`property.update-people`](property.md) | This workspace writes no properties into notes |
| `no-reason` | [`review.send-back`](review.md) | Say what should change when you request changes. |
| `no-review` | [`review.reopen`](review.md) | This note has no review yet. |
| `no-review` | [`review.revise`](review.md) | This note has no review yet. |
| `no-target` | [`review.approve`](review.md) | Name a note path, file key or review key. |
| `no-target` | [`review.check`](review.md) | Name a note path, file key or review key. |
| `no-target` | [`review.reopen`](review.md) | Name a note path, file key or review key. |
| `no-target` | [`review.revise`](review.md) | Name a note path, file key or review key. |
| `no-target` | [`review.send-back`](review.md) | Name a note path, file key or review key. |
| `no-target` | [`review.submit`](review.md) | Name a note path, file key or review key. |
| `no-template` | [`layout.apply-team-layout`](layout.md) | No team sidebar layout offer has been published yet. |
| `no-view` | [`board.list`](board.md) | This view can't be found |
| `no-view` | [`board.open`](board.md) | This view can't be found |
| `no-view` | [`detail.open`](detail.md) | No module that shows it is on |
| `no-way-back` | [`property.continue-tidy`](property.md) | The way back could not be saved, so no note was changed |
| `no-way-back` | [`property.tidy-all`](property.md) | The way back could not be saved, so no note was changed |
| `no-way-back` | [`property.undo-tidy`](property.md) | The way back could not be saved, so no note was changed |
| `not-a-voter` | [`decision.vote`](decision.md) | You aren't among the voters |
| `not-allowed` | [`agent.confirm-answer`](agent.md) | Only Orbit itself records this |
| `not-allowed` | [`agent.drop-answer`](agent.md) | Only Orbit itself records this |
| `not-allowed` | [`agent.keep-answer`](agent.md) | Only Orbit itself records this |
| `not-allowed` | [`agent.place-answer`](agent.md) | Only Orbit itself records this |
| `not-allowed` | [`alphaino.keep-reading`](alphaino.md) | Only Orbit itself records this |
| `not-allowed` | [`logs.record-incident`](logs.md) | Only Orbit itself records program log entries. |
| `not-allowed` | [`logs.record-run`](logs.md) | Only Orbit itself records program log entries. |
| `not-allowed` | [`model.reserve-request`](model.md) | Only Orbit itself records use, when it sends a request. |
| `not-allowed` | [`model.settle-request`](model.md) | Only Orbit itself records use, when it sends a request. |
| `not-approved` | [`review.reopen`](review.md) | Only an approved note can be reopened. |
| `not-deleted` | [`alphaino.restore-chat`](alphaino.md) | This chat is not deleted |
| `not-owner` | [`decision.apply`](decision.md) | Only the owner can do that. |
| `not-repeating` | [`task.skip`](task.md) | Only a repeating task can skip an occurrence. |
| `not-seen` | [`anchor.set-seen`](anchor.md) | This device didn't see that edit |
| `not-seen` | [`anchor.set-step`](anchor.md) | This device didn't see that edit |
| `not-sent-back` | [`review.revise`](review.md) | Nobody has requested changes to this note, so it can’t be marked as revised. |
| `not-shared` | [`board.create-view`](board.md) | A personal workspace has no shared team views |
| `not-shared` | [`layout.set-startup-views`](layout.md) | Orbit can't tell yet that the team may see these notes, so the team's startup list was not saved. |
| `not-trusted` | [`agent.create-request`](agent.md) | Only your own agent can be asked for now |
| `not-trusted` | [`agent.stop-request`](agent.md) | Only the person of this device can stop a request |
| `not-voting` | [`decision.apply`](decision.md) | It isn't open for votes |
| `not-voting` | [`decision.object`](decision.md) | It isn't open for votes |
| `not-voting` | [`decision.reopen`](decision.md) | It isn't open for votes |
| `not-voting` | [`decision.reword`](decision.md) | It isn't open for votes |
| `not-voting` | [`decision.update`](decision.md) | It isn't open for votes |
| `not-voting` | [`decision.vote`](decision.md) | It isn't open for votes |
| `not-voting` | [`decision.withdraw-vote`](decision.md) | It isn't open for votes |
| `not-yours` | [`alphaino.add-answer`](alphaino.md) | Only the run that works on this request may write its answer |
| `not-yours` | [`board.delete-own-view`](board.md) | You cannot delete this view |
| `not-yours` | [`board.delete-view`](board.md) | You cannot delete this view |
| `not-yours` | [`board.update-view`](board.md) | You cannot change this view; save a copy of your own instead |
| `not-yours` | [`comment.delete`](comment.md) | Only the author or the owner of the agent that wrote it can delete or restore this |
| `not-yours` | [`comment.delete-thread`](comment.md) | Only the author or the owner of the agent that wrote it can delete or restore this |
| `not-yours` | [`comment.restore`](comment.md) | Only the author or the owner of the agent that wrote it can delete or restore this |
| `not-yours` | [`property.hand-over`](property.md) | Only the owner of this note or a maintainer can hand it over |
| `nothing-chosen` | [`decision.conclude`](decision.md) | Choose an option or write what you decided |
| `nothing-chosen` | [`decision.propose`](decision.md) | Choose an option or write what you decided |
| `nothing-chosen` | [`decision.vote`](decision.md) | Choose an option or write what you decided |
| `nothing-to-undo` | [`property.undo-tidy`](property.md) | There is no tidying to take back |
| `off` | [`task.create`](task.md) | Private storage isn't available yet. Nothing was written. |
| `off` | [`task.split`](task.md) | Private storage isn't available yet. Nothing was written. |
| `off` | [`ui.set-look`](ui.md) | This version of Obsidian doesn't let Orbit change the theme; it is chosen in its settings. |
| `old-record` | [`comment.delete`](comment.md) | Comments from older Orbit versions cannot be deleted or restored yet |
| `old-record` | [`comment.delete-thread`](comment.md) | Comments from older Orbit versions cannot be deleted or restored yet |
| `old-record` | [`comment.restore`](comment.md) | Comments from older Orbit versions cannot be deleted or restored yet |
| `on-its-way` | [`review.approve`](review.md) | This note is still syncing. Try again in a moment. |
| `on-its-way` | [`review.reopen`](review.md) | This note is still syncing. Try again in a moment. |
| `on-its-way` | [`review.revise`](review.md) | This note is still syncing. Try again in a moment. |
| `on-its-way` | [`review.send-back`](review.md) | This note is still syncing. Try again in a moment. |
| `on-its-way` | [`review.submit`](review.md) | This note is still syncing. Try again in a moment. |
| `one-answer` | [`decision.vote`](decision.md) | Only one answer is allowed |
| `open` | [`mention.settle-sending`](mention.md) | A request is still open, so the sending stays |
| `open-below` | [`task.finish`](task.md) | Review the open subtasks before finishing. |
| `other-note` | [`anchor.create`](anchor.md) | The passage evidence belongs to another note |
| `other-note` | [`anchor.move`](anchor.md) | Only a passage of the same note can be chosen |
| `other-note` | [`comment.add-passage`](comment.md) | All passages of a thread stand in one note |
| `other-note` | [`comment.create`](comment.md) | All passages of a thread stand in one note |
| `other-note` | [`comment.set-selection`](comment.md) | All passages of a thread stand in one note |
| `other-passage` | [`comment.reply`](comment.md) | This thread doesn’t point at that passage |
| `other-person` | [`mention.settle-sending`](mention.md) | This belongs to another person; nothing was sent to the agent |
| `other-person` | [`mention.store-sending`](mention.md) | This belongs to another person; nothing was sent to the agent |
| `other-thread` | [`comment.open`](comment.md) | That comment isn’t in this thread |
| `other-thread` | [`comment.reply`](comment.md) | That comment isn’t in this thread |
| `outdated` | [`lifecycle.archive`](lifecycle.md) | Something changed since the preview. Look at it again. |
| `outdated` | [`lifecycle.delete`](lifecycle.md) | Something changed since the preview. Look at it again. |
| `outdated` | [`lifecycle.impact`](lifecycle.md) | Something changed since the preview. Look at it again. |
| `over` | [`agent.create-request`](agent.md) | The request was withdrawn or its time has passed |
| `over` | [`agent.move-request`](agent.md) | The request was withdrawn or its time has passed |
| `over` | [`agent.settle-request`](agent.md) | The request was withdrawn or its time has passed |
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
| `overlap` | [`docmodel.patch`](docmodel.md) | Two edits touch the same text. |
| `parent-archived` | [`task.restore`](task.md) | The parent “{parent}” is archived. Take it out of the archive first, or ask someone with access to restore this subtask. |
| `parent-closed` | [`task.restore`](task.md) | Reopen the parent “{parent}” first, or ask someone with access to restore this subtask. |
| `passage-not-found` | [`task.edit-description`](task.md) | The passage does not stand exactly once in the description |
| `past` | [`decision.reopen`](decision.md) | The deadline has passed |
| `past` | [`decision.reword`](decision.md) | The deadline has passed |
| `past` | [`decision.start`](decision.md) | The deadline has passed |
| `past` | [`decision.update`](decision.md) | The deadline has passed |
| `person-only` | [`board.move-card`](board.md) | Moving a card to Done finishes or accepts the task and can only be done by a person. |
| `person-only` | [`comment.forget-selection`](comment.md) | Only a person chooses in the window |
| `person-only` | [`comment.set-selection`](comment.md) | Only a person chooses in the window |
| `person-only` | [`logs.clear-incidents`](logs.md) | Only the person in the window can clear local error logs. |
| `person-only` | [`logs.clear-runs`](logs.md) | Only the person in the window can clear local run traces. |
| `phone-unsupported` | [`layout.apply-team-layout`](layout.md) | Desktop sidebar templates do not apply on phones. |
| `private` | [`anchor.create`](anchor.md) | Private notes can’t keep passages yet, so that nothing leaves this device |
| `private` | [`anchor.move`](anchor.md) | Private notes can’t keep passages yet, so that nothing leaves this device |
| `private` | [`anchor.set-step`](anchor.md) | Private notes can’t keep passages yet, so that nothing leaves this device |
| `private` | [`comment.add-passage`](comment.md) | Orbit can’t confirm who can see this discussion. Check the note and its sharing settings, then try again. |
| `private` | [`comment.create`](comment.md) | Orbit can’t confirm who can see this discussion. Check the note and its sharing settings, then try again. |
| `private` | [`comment.delete`](comment.md) | Orbit can’t confirm who can see this discussion. Check the note and its sharing settings, then try again. |
| `private` | [`comment.delete-thread`](comment.md) | Orbit can’t confirm who can see this discussion. Check the note and its sharing settings, then try again. |
| `private` | [`comment.open-new`](comment.md) | Orbit can’t confirm who can see this discussion. Check the note and its sharing settings, then try again. |
| `private` | [`comment.reopen`](comment.md) | Orbit can’t confirm who can see this discussion. Check the note and its sharing settings, then try again. |
| `private` | [`comment.reply`](comment.md) | Orbit can’t confirm who can see this discussion. Check the note and its sharing settings, then try again. |
| `private` | [`comment.resolve`](comment.md) | Orbit can’t confirm who can see this discussion. Check the note and its sharing settings, then try again. |
| `private` | [`comment.restore`](comment.md) | Orbit can’t confirm who can see this discussion. Check the note and its sharing settings, then try again. |
| `private` | [`comment.restore-thread`](comment.md) | Orbit can’t confirm who can see this discussion. Check the note and its sharing settings, then try again. |
| `private` | [`comment.set-selection`](comment.md) | Orbit can’t confirm who can see this discussion. Check the note and its sharing settings, then try again. |
| `private` | [`docmodel.patch`](docmodel.md) | This run has read something private, so it can only write into notes that the same person alone reads. |
| `private` | [`document.ensure-key`](document.md) | Orbit cannot safely register this file. Check where the file is stored and who shares it. |
| `provider` | [`auth.create-account`](auth.md) | Orbit can't connect to this provider with an API key yet. |
| `replaced` | [`decision.conclude`](decision.md) | This decision has been replaced. Open its successor instead. |
| `replaced` | [`decision.propose`](decision.md) | This decision has been replaced. Open its successor instead. |
| `replaced` | [`decision.reopen`](decision.md) | This decision has been replaced. Open its successor instead. |
| `reserved` | [`document.create`](document.md) | Windows reserves this name. Choose another title. |
| `reused` | [`agent.create-request`](agent.md) | The agent already has this request; it can’t be changed |
| `reused` | [`docmodel.patch`](docmodel.md) | The key belongs to another call. |
| `reworded` | [`decision.conclude`](decision.md) | The question or an option has changed. Read it before you choose. |
| `reworded` | [`decision.correct`](decision.md) | The question or an option has changed. Read it before you choose. |
| `reworded` | [`decision.object`](decision.md) | The question or an option has changed. Read it before you choose. |
| `reworded` | [`decision.propose`](decision.md) | The question or an option has changed. Read it before you choose. |
| `reworded` | [`decision.reword`](decision.md) | The question or an option has changed. Read it before you choose. |
| `reworded` | [`decision.vote`](decision.md) | The question or an option has changed. Read it before you choose. |
| `rule` | [`agent.create-request`](agent.md) | Your settings don’t allow this request |
| `running` | [`property.continue-tidy`](property.md) | Orbit is tidying already |
| `running` | [`property.tidy-all`](property.md) | Orbit is tidying already |
| `running` | [`property.undo-tidy`](property.md) | Orbit is tidying already |
| `same-option` | [`decision.correct`](decision.md) | This option is there already |
| `same-option` | [`decision.create`](decision.md) | This option is there already |
| `same-option` | [`decision.reword`](decision.md) | This option is there already |
| `same-option` | [`decision.update`](decision.md) | This option is there already |
| `self` | [`identity.link-records`](identity.md) | This is the device you are using |
| `self` | [`identity.remove-device`](identity.md) | This is the device you are using |
| `self` | [`identity.trust-device`](identity.md) | This is the device you are using |
| `self` | [`identity.unlink-records`](identity.md) | This is the device you are using |
| `sent` | [`mention.store-sending`](mention.md) | This was already sent; no agent was asked again |
| `span` | [`calendar.list`](calendar.md) | The last day can't come before the first, and 400 days are listed at most. |
| `spills` | [`docmodel.patch`](docmodel.md) | The change would alter blocks that were not named. |
| `stale` | [`anchor.move`](anchor.md) | The note has changed; read it again |
| `stale` | [`comment.add-passage`](comment.md) | The note has changed; read it again |
| `stale` | [`comment.create`](comment.md) | The note has changed; read it again |
| `stale` | [`comment.get`](comment.md) | This page cursor is no longer in the list. Request again from the start without after. |
| `stale` | [`comment.list`](comment.md) | This page cursor is no longer in the list. Request again from the start without after. |
| `stale` | [`docmodel.get`](docmodel.md) | The note has changed since the first page of this reading. |
| `stale` | [`guard.deletions`](guard.md) | The waiting deletions changed. Review them again. |
| `step-changed` | [`task.edit-description`](task.md) | The checklist line is missing or ambiguous |
| `step-changed` | [`task.split`](task.md) | The checklist line is missing or ambiguous |
| `stopped` | [`model.reserve-request`](model.md) | This request has gone out before and isn't sent again. |
| `stored` | [`mention.store-sending`](mention.md) | This sending is already stored and can’t be changed |
| `taken` | [`alphaino.create-question`](alphaino.md) | Something else stands under this key. Nothing was written, and your words are still here |
| `taken` | [`anchor.create`](anchor.md) | Another passage stands under this key |
| `taken` | [`board.create-view`](board.md) | A view has this name already |
| `taken` | [`board.update-view`](board.md) | A view has this name already |
| `taken` | [`comment.create`](comment.md) | Another comment stands under this key. Nothing was written, and your words are still here |
| `taken` | [`comment.reply`](comment.md) | Another comment stands under this key. Nothing was written, and your words are still here |
| `taken` | [`document.create`](document.md) | This folder already has a note with this title. |
| `taken` | [`identity.link-records`](identity.md) | Another device already goes by this ID. Don’t say yes to it |
| `taken` | [`identity.remove-device`](identity.md) | Another device already goes by this ID. Don’t say yes to it |
| `taken` | [`identity.trust-device`](identity.md) | Another device already goes by this ID. Don’t say yes to it |
| `taken` | [`identity.unlink-records`](identity.md) | Another device already goes by this ID. Don’t say yes to it |
| `task-changed` | [`decision.apply`](decision.md) | A related task changed or is no longer available. Review the updated effects before deciding. |
| `task-changed` | [`decision.conclude`](decision.md) | A related task changed or is no longer available. Review the updated effects before deciding. |
| `task-changed` | [`decision.propose`](decision.md) | A related task changed or is no longer available. Review the updated effects before deciding. |
| `today` | [`board.create-view`](board.md) | Today is a page of its own and can't be saved as a view; use list, table or columns |
| `today` | [`board.update-view`](board.md) | Today is a page of its own and can't be saved as a view; use list, table or columns |
| `too-deep` | [`task.create`](task.md) | Eight levels at most |
| `too-deep` | [`task.move`](task.md) | Eight levels at most |
| `too-deep` | [`task.split`](task.md) | Eight levels at most |
| `too-long` | [`agent.create-request`](agent.md) | This is too long for the agent |
| `too-many` | [`auth.create-account`](auth.md) | There are too many accounts. Remove one that you don't use first. |
| `too-many` | [`comment.add-passage`](comment.md) | A thread points at 20 passages at most |
| `too-many` | [`comment.create`](comment.md) | A thread points at 20 passages at most |
| `two-options` | [`decision.reopen`](decision.md) | A vote needs two options |
| `two-options` | [`decision.reword`](decision.md) | A vote needs two options |
| `two-options` | [`decision.start`](decision.md) | A vote needs two options |
| `unavailable` | [`agent.create-request`](agent.md) | The agent can’t work here now; nothing was sent to it |
| `uncertain` | [`agent.confirm-answer`](agent.md) | The answer may already be there. Check the original place or copy the answer. |
| `uncertain` | [`agent.drop-answer`](agent.md) | The answer may already be there. Check the original place or copy the answer. |
| `uncertain` | [`agent.place-answer`](agent.md) | The answer may already be there. Check the original place or copy the answer. |
| `unclear` | [`property.continue-tidy`](property.md) | It is not certain how the properties of this note are meant, so they stay as they are |
| `unclear` | [`property.hand-over`](property.md) | It is not certain how the properties of this note are meant, so they stay as they are |
| `unclear` | [`property.tidy`](property.md) | It is not certain how the properties of this note are meant, so they stay as they are |
| `unclear` | [`property.tidy-all`](property.md) | It is not certain how the properties of this note are meant, so they stay as they are |
| `unclear` | [`property.undo-tidy`](property.md) | It is not certain how the properties of this note are meant, so they stay as they are |
| `unclear` | [`property.update`](property.md) | It is not certain how the properties of this note are meant, so they stay as they are |
| `unclear` | [`property.update-people`](property.md) | It is not certain how the properties of this note are meant, so they stay as they are |
| `undo-uncertain` | [`agent.confirm-answer`](agent.md) | The answer may still be in the note. Check the original place or copy the answer. |
| `undo-uncertain` | [`agent.drop-answer`](agent.md) | The answer may still be in the note. Check the original place or copy the answer. |
| `undo-uncertain` | [`agent.place-answer`](agent.md) | The answer may still be in the note. Check the original place or copy the answer. |
| `unknown` | [`identity.link-records`](identity.md) | The record of this device hasn’t arrived, or its signature doesn’t fit |
| `unknown` | [`identity.remove-device`](identity.md) | The record of this device hasn’t arrived, or its signature doesn’t fit |
| `unknown` | [`identity.trust-device`](identity.md) | The record of this device hasn’t arrived, or its signature doesn’t fit |
| `unknown` | [`identity.unlink-records`](identity.md) | The record of this device hasn’t arrived, or its signature doesn’t fit |
| `unknown` | [`identity.update-agent`](identity.md) | Give it a name first |
| `unknown-author` | [`comment.delete`](comment.md) | Comments without a known author cannot be deleted or restored yet |
| `unknown-author` | [`comment.delete-thread`](comment.md) | Comments without a known author cannot be deleted or restored yet |
| `unknown-author` | [`comment.restore`](comment.md) | Comments without a known author cannot be deleted or restored yet |
| `unknown-person` | [`project.set-people`](project.md) | Nobody is known by that name. Choose a member. |
| `unknown-person` | [`task.assign`](task.md) | Nobody is known by that name. Choose a member. |
| `unknown-person` | [`task.create`](task.md) | Nobody is known by that name. Choose a member. |
| `unknown-person` | [`task.set-acceptor`](task.md) | Nobody is known by that name. Choose a member. |
| `unknown-person` | [`task.set-permission`](task.md) | Nobody is known by that name. Choose a member. |
| `unknown-person` | [`task.split`](task.md) | Nobody is known by that name. Choose a member. |
| `unnamed` | [`board.create-view`](board.md) | It needs a name |
| `unnamed` | [`board.update-view`](board.md) | It needs a name |
| `unplaced` | [`agent.confirm-answer`](agent.md) | It was not written; the answer is still kept for you |
| `unplaced` | [`agent.drop-answer`](agent.md) | It was not written; the answer is still kept for you |
| `unplaced` | [`agent.place-answer`](agent.md) | It was not written; the answer is still kept for you |
| `unproven` | [`anchor.move`](anchor.md) | This place is no longer certain; choose again |
| `unproven` | [`comment.add-passage`](comment.md) | This place is no longer certain; choose again |
| `unproven` | [`comment.create`](comment.md) | This place is no longer certain; choose again |
| `unread` | [`task.update`](task.md) | The description is longer than the preview. Read it whole with task.get-description first and pass back its digest to replace it, or use task.edit-description to add/tick a step or change one passage. |
| `unready` | [`model.choose`](model.md) | The list of models can't be read now. |
| `unready` | [`model.create-consent`](model.md) | The list of models can't be read now. |
| `unrelated` | [`decision.apply`](decision.md) | Choose a task related to this decision or waiting for it. |
| `unrelated` | [`decision.conclude`](decision.md) | Choose a task related to this decision or waiting for it. |
| `unrelated` | [`decision.propose`](decision.md) | Choose a task related to this decision or waiting for it. |
| `unsaved-draft` | [`layout.apply-team-layout`](layout.md) | Unsaved text is open outside a note; save or close it first. |
| `unsaved-draft` | [`layout.open-device-tabs`](layout.md) | Unsaved text is open outside a note; save or close it first. |
| `unsaved-draft` | [`layout.restore-previous-sidebars`](layout.md) | Unsaved text is open outside a note; save or close it first. |
| `unsure` | [`docmodel.get`](docmodel.md) | The place can no longer be told apart from others. |
| `unsure` | [`docmodel.patch`](docmodel.md) | It is not certain which block is meant. |
| `unsure` | [`mention.store-sending`](mention.md) | Orbit is still checking what was sent before; try again in a moment |
| `untitled` | [`decision.correct`](decision.md) | It needs a question |
| `untitled` | [`decision.create`](decision.md) | It needs a question |
| `untitled` | [`decision.reword`](decision.md) | It needs a question |
| `untitled` | [`decision.update`](decision.md) | It needs a question |
| `untitled` | [`task.create`](task.md) | It needs a title |
| `untitled` | [`task.split`](task.md) | It needs a title |
| `untitled` | [`task.update`](task.md) | It needs a title |
| `waiting` | [`task.create`](task.md) | The task still waits |
| `waiting` | [`task.split`](task.md) | The task still waits |
| `waiting` | [`task.update`](task.md) | The task still waits |
| `words` | [`docmodel.patch`](docmodel.md) | The letters to change do not stand exactly once in the block. |
| `wrong-time` | [`inbox.update`](inbox.md) | It can be put off for up to 30 days |
