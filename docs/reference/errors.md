# Error codes

English | [简体中文](errors.zh-CN.md) | [Reference index](README.md)

Refusal codes declared by the kernel and by module operations. Where a kernel code has no bilingual text in source, its meaning is left blank rather than guessed.

## Kernel codes

| Code | Meaning | Declared by operations |
| --- | --- | ---: |
| `ask-first` | — | 0 |
| `cancelled` | — | 0 |
| `changed` | — | 4 |
| `conflict` | Choose between the competing values before approving this record. | 1 |
| `deleted` | — | 5 |
| `failed` | — | 0 |
| `forbidden` | rights cannot be checked | 0 |
| `incomplete` | Part of this record is missing. Wait for it before deciding. | 0 |
| `invalid` | — | 2 |
| `loop` | — | 0 |
| `missing` | The record is not here. | 7 |
| `not-allowed` | Several runs are active. Try again when one finishes. | 0 |
| `not-saved` | — | 0 |
| `off` | — | 2 |
| `on-its-way` | — | 5 |
| `over` | This operation ended. | 0 |
| `person` | — | 0 |
| `person-only` | — | 2 |
| `plan-changed` | The plan changed or expired. Review it again. | 0 |
| `private` | Orbit cannot check access again. Change the record directly instead of undoing this action. | 14 |
| `read-only` | — | 0 |
| `reused` | — | 1 |
| `stale` | — | 5 |
| `stopped` | — | 0 |
| `too-large` | — | 0 |
| `too-long` | — | 0 |
| `too-many` | — | 3 |
| `uncertain` | This may have happened; check before trying again. | 0 |
| `unknown` | — | 5 |
| `unreadable` | A newer Orbit wrote this field. Update Orbit to read it before deciding. | 0 |
| `unseen` | — | 0 |

## Operation refusal codes

| Code | Operation | Meaning |
| --- | --- | --- |
| `already-approved` | [`review.submit`](review.md) | This version is already approved. Only a person can reopen an unchanged note. |
| `already-submitted` | [`task.submit`](task.md) | It already awaits acceptance, so this report wasn't saved. Send it back first, then submit it again. |
| `archived` | [`board.move-card`](board.md) | It is archived; take it out of the archive first |
| `archived` | [`decision.conclude`](decision.md) | Restore this decision from the archive first. |
| `archived` | [`decision.update`](decision.md) | Restore this decision from the archive first. |
| `broken` | [`docmodel.patch`](docmodel.md) | The text would break the note. |
| `busy` | [`docmodel.get`](docmodel.md) | The note cannot be read at this moment. |
| `busy` | [`docmodel.patch`](docmodel.md) | The note cannot be changed at this moment. |
| `changed` | [`docmodel.patch`](docmodel.md) | The block was changed after it was read. |
| `changed` | [`model.create-consent`](model.md) | The recipient, account, key or price has just changed. Please read it again. |
| `changed` | [`review.approve`](review.md) | This note changed since you looked at it. Check what changed before deciding. |
| `changed` | [`review.send-back`](review.md) | This note changed since you looked at it. Check what changed before deciding. |
| `changed-since-seen` | [`layout.delete-team-layout`](layout.md) | That team layout offer changed and no longer matches what you expected to delete. |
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
| `closed` | [`task.split`](task.md) | The task is closed; reopen it first |
| `closed` | [`task.submit`](task.md) | The task is closed; reopen it first |
| `closed` | [`task.update`](task.md) | The task is closed; reopen it first |
| `competing` | [`decision.conclude`](decision.md) | There are two versions of the question or an option. Choose one first. |
| `competing` | [`decision.update`](decision.md) | There are two versions of the question or an option. Choose one first. |
| `conflict` | [`docmodel.patch`](docmodel.md) | It cannot be told whether an earlier attempt was written. |
| `decided` | [`decision.conclude`](decision.md) | This decision has been made. Reopen it before making changes. |
| `decided` | [`decision.create`](decision.md) | This decision has been made. Reopen it before making changes. |
| `decided` | [`decision.update`](decision.md) | This decision has been made. Reopen it before making changes. |
| `deleted` | [`review.approve`](review.md) | This note has been deleted. |
| `deleted` | [`review.reopen`](review.md) | This note has been deleted. |
| `deleted` | [`review.revise`](review.md) | This note has been deleted. |
| `deleted` | [`review.send-back`](review.md) | This note has been deleted. |
| `deleted` | [`review.submit`](review.md) | This note has been deleted. |
| `drag-in-progress` | [`layout.apply-team-layout`](layout.md) | A drag is in progress; change layout when it ends. |
| `drag-in-progress` | [`layout.open-device-tabs`](layout.md) | A drag is in progress; change layout when it ends. |
| `drag-in-progress` | [`layout.restore-previous-sidebars`](layout.md) | A drag is in progress; change layout when it ends. |
| `empty` | [`comment.create`](comment.md) | Nothing is written yet |
| `empty` | [`comment.reply`](comment.md) | Nothing is written yet |
| `folder` | [`review.approve`](review.md) | Only notes can be reviewed, not folders. |
| `folder` | [`review.reopen`](review.md) | Only notes can be reviewed, not folders. |
| `folder` | [`review.revise`](review.md) | Only notes can be reviewed, not folders. |
| `folder` | [`review.send-back`](review.md) | Only notes can be reviewed, not folders. |
| `folder` | [`review.submit`](review.md) | Only notes can be reviewed, not folders. |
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
| `level` | [`model.choose`](model.md) | Choose a thinking level that this model offers. |
| `look-again` | [`identity.confirm-device`](identity.md) | Another device of yours says that it isn’t yours any more. Look at that first |
| `look-again` | [`identity.link-records`](identity.md) | Another device of yours says that it isn’t yours any more. Look at that first |
| `look-again` | [`identity.remove-device`](identity.md) | Another device of yours says that it isn’t yours any more. Look at that first |
| `look-again` | [`identity.trust-device`](identity.md) | Another device of yours says that it isn’t yours any more. Look at that first |
| `look-again` | [`identity.unlink-records`](identity.md) | Another device of yours says that it isn’t yours any more. Look at that first |
| `maintainer-only` | [`layout.set-startup-views`](layout.md) | Only team maintainers can update the team startup list. |
| `maintainers-only` | [`board.update-view`](board.md) | A maintainer decides which view the team sees first, and there is none yet |
| `managed` | [`docmodel.patch`](docmodel.md) | Orbit keeps this part of the note by itself. |
| `missing` | [`board.delete-own-view`](board.md) | This view can't be found |
| `missing` | [`board.delete-view`](board.md) | This view can't be found |
| `missing` | [`board.update-view`](board.md) | This view can't be found |
| `missing` | [`decision.get`](decision.md) | Decision not found |
| `missing` | [`editor.delete-draft`](editor.md) | That draft does not exist. |
| `missing` | [`graph.explain`](graph.md) | This task is no longer here |
| `missing` | [`sync.status`](sync.md) | There is no such file. |
| `missing-snapshot` | [`layout.open-device-tabs`](layout.md) | No tab handoff record found for that device. |
| `missing-template` | [`layout.delete-team-layout`](layout.md) | The team layout offer to delete was not found. |
| `multiple-offers` | [`layout.apply-team-layout`](layout.md) | Multiple team layout offers are available; choose which one to apply. |
| `name-is-key` | [`auth.create-account`](auth.md) | The name seems to contain a key, and names are shown. Choose another. |
| `name-is-key` | [`auth.update-account`](auth.md) | The name seems to contain a key, and names are shown. Choose another. |
| `name-taken` | [`auth.create-account`](auth.md) | An account at this provider already has this name. Choose another. |
| `name-taken` | [`auth.update-account`](auth.md) | An account at this provider already has this name. Choose another. |
| `name-taken` | [`project.create`](project.md) | A project has this name already |
| `name-taken` | [`project.update`](project.md) | A project has this name already |
| `no-backup` | [`layout.restore-previous-sidebars`](layout.md) | No previous sidebar backup is stored on this device. |
| `no-change` | [`board.move-card`](board.md) | It is here already |
| `no-kind` | [`board.create-view`](board.md) | No module that shows it is on |
| `no-kind` | [`board.list`](board.md) | No module that shows it is on |
| `no-kind` | [`board.open`](board.md) | No module that shows it is on |
| `no-name` | [`auth.create-account`](auth.md) | Give the account a name. |
| `no-name` | [`auth.update-account`](auth.md) | Give the account a name. |
| `no-note` | [`comment.open-new`](comment.md) | Open a note first |
| `no-note` | [`docmodel.get`](docmodel.md) | There is no such note. |
| `no-note` | [`docmodel.patch`](docmodel.md) | There is no such note. |
| `no-note` | [`review.approve`](review.md) | This note cannot be found. |
| `no-note` | [`review.reopen`](review.md) | This note cannot be found. |
| `no-note` | [`review.revise`](review.md) | This note cannot be found. |
| `no-note` | [`review.send-back`](review.md) | This note cannot be found. |
| `no-note` | [`review.submit`](review.md) | This note cannot be found. |
| `no-option` | [`decision.conclude`](decision.md) | There is no such option |
| `no-option` | [`decision.update`](decision.md) | There is no such option |
| `no-page` | [`detail.open-new`](detail.md) | No page belongs to this operation |
| `no-passage` | [`comment.add-passage`](comment.md) | The passage that was chosen isn’t on this device any more; choose it again |
| `no-passage` | [`comment.create`](comment.md) | The passage that was chosen isn’t on this device any more; choose it again |
| `no-passage` | [`comment.set-selection`](comment.md) | The passage that was chosen isn’t on this device any more; choose it again |
| `no-place` | [`board.list`](board.md) | The last item of the page before is gone; read from the beginning |
| `no-place` | [`detail.open-new`](detail.md) | The empty page has no place for this |
| `no-reason` | [`review.send-back`](review.md) | Write a reason when sending a note back. |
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
| `not-approved` | [`review.reopen`](review.md) | Only an approved note can be reopened. |
| `not-repeating` | [`task.cancel`](task.md) | Only a repeating task can skip an occurrence. |
| `not-seen` | [`anchor.set-seen`](anchor.md) | This device didn't see that edit |
| `not-seen` | [`anchor.set-step`](anchor.md) | This device didn't see that edit |
| `not-sent-back` | [`review.revise`](review.md) | Only a sent-back note can be marked as revised. |
| `not-shared` | [`board.create-view`](board.md) | A personal workspace has no shared team views |
| `not-shared` | [`layout.set-startup-views`](layout.md) | Orbit can't tell yet that the team may see these notes, so the team's startup list was not saved. |
| `not-yours` | [`board.delete-own-view`](board.md) | You cannot delete this view |
| `not-yours` | [`board.delete-view`](board.md) | You cannot delete this view |
| `not-yours` | [`board.update-view`](board.md) | You cannot change this view; save a copy of your own instead |
| `not-yours` | [`comment.delete`](comment.md) | Only the author or the owner of the agent that wrote it can delete or restore this |
| `not-yours` | [`comment.delete-thread`](comment.md) | Only the author or the owner of the agent that wrote it can delete or restore this |
| `not-yours` | [`comment.restore`](comment.md) | Only the author or the owner of the agent that wrote it can delete or restore this |
| `nothing-chosen` | [`decision.conclude`](decision.md) | Choose an option or write what you decided |
| `off` | [`task.create`](task.md) | Private storage isn't available yet. Nothing was written. |
| `off` | [`task.split`](task.md) | Private storage isn't available yet. Nothing was written. |
| `old-record` | [`comment.delete`](comment.md) | Comments from older Orbit versions cannot be deleted or restored yet |
| `old-record` | [`comment.delete-thread`](comment.md) | Comments from older Orbit versions cannot be deleted or restored yet |
| `old-record` | [`comment.restore`](comment.md) | Comments from older Orbit versions cannot be deleted or restored yet |
| `on-its-way` | [`review.approve`](review.md) | This note is still syncing. Try again in a moment. |
| `on-its-way` | [`review.reopen`](review.md) | This note is still syncing. Try again in a moment. |
| `on-its-way` | [`review.revise`](review.md) | This note is still syncing. Try again in a moment. |
| `on-its-way` | [`review.send-back`](review.md) | This note is still syncing. Try again in a moment. |
| `on-its-way` | [`review.submit`](review.md) | This note is still syncing. Try again in a moment. |
| `open` | [`mention.settle-sending`](mention.md) | A request is still open, so the sending stays |
| `open-below` | [`task.finish`](task.md) | Review the open subtasks before finishing. |
| `other-note` | [`anchor.create`](anchor.md) | The passage evidence belongs to another note |
| `other-note` | [`anchor.move`](anchor.md) | Only a passage of the same note can be chosen |
| `other-note` | [`comment.add-passage`](comment.md) | All passages of a thread stand in one note |
| `other-note` | [`comment.create`](comment.md) | All passages of a thread stand in one note |
| `other-note` | [`comment.set-selection`](comment.md) | All passages of a thread stand in one note |
| `other-passage` | [`comment.reply`](comment.md) | This thread doesn’t point at that passage |
| `other-person` | [`mention.settle-sending`](mention.md) | This belongs to another person; nothing was sent |
| `other-person` | [`mention.store-sending`](mention.md) | This belongs to another person; nothing was sent |
| `other-thread` | [`comment.open`](comment.md) | That comment isn’t in this thread |
| `other-thread` | [`comment.reply`](comment.md) | That comment isn’t in this thread |
| `overlap` | [`docmodel.patch`](docmodel.md) | Two edits touch the same text. |
| `parent-archived` | [`task.restore`](task.md) | The parent “{parent}” is archived. Take it out of the archive first, or ask someone with access to restore this subtask. |
| `parent-closed` | [`task.restore`](task.md) | Reopen the parent “{parent}” first, or ask someone with access to restore this subtask. |
| `person-only` | [`comment.forget-selection`](comment.md) | Only a person chooses in the window |
| `person-only` | [`comment.set-selection`](comment.md) | Only a person chooses in the window |
| `phone-unsupported` | [`layout.apply-team-layout`](layout.md) | Desktop sidebar templates do not apply on phones. |
| `private` | [`anchor.create`](anchor.md) | Private notes can’t keep passages yet, so that nothing leaves this device |
| `private` | [`anchor.move`](anchor.md) | Private notes can’t keep passages yet, so that nothing leaves this device |
| `private` | [`anchor.set-step`](anchor.md) | Private notes can’t keep passages yet, so that nothing leaves this device |
| `private` | [`comment.add-passage`](comment.md) | Orbit can’t confirm who can see this discussion. Check the note and its sharing settings, then try again. |
| `private` | [`comment.create`](comment.md) | Orbit can’t confirm who can see this discussion. Check the note and its sharing settings, then try again. |
| `private` | [`comment.delete`](comment.md) | Orbit can’t confirm who can see this discussion. Check the note and its sharing settings, then try again. |
| `private` | [`comment.delete-thread`](comment.md) | Orbit can’t confirm who can see this discussion. Check the note and its sharing settings, then try again. |
| `private` | [`comment.reopen`](comment.md) | Orbit can’t confirm who can see this discussion. Check the note and its sharing settings, then try again. |
| `private` | [`comment.reply`](comment.md) | Orbit can’t confirm who can see this discussion. Check the note and its sharing settings, then try again. |
| `private` | [`comment.resolve`](comment.md) | Orbit can’t confirm who can see this discussion. Check the note and its sharing settings, then try again. |
| `private` | [`comment.restore`](comment.md) | Orbit can’t confirm who can see this discussion. Check the note and its sharing settings, then try again. |
| `private` | [`comment.restore-thread`](comment.md) | Orbit can’t confirm who can see this discussion. Check the note and its sharing settings, then try again. |
| `private` | [`comment.set-selection`](comment.md) | Orbit can’t confirm who can see this discussion. Check the note and its sharing settings, then try again. |
| `private` | [`document.ensure-key`](document.md) | Orbit cannot safely register this file. Check where the file is stored and who shares it. |
| `provider` | [`auth.create-account`](auth.md) | Orbit can't connect to this provider with an API key yet. |
| `replaced` | [`decision.conclude`](decision.md) | This decision has been replaced. Open its successor instead. |
| `reused` | [`docmodel.patch`](docmodel.md) | The key belongs to another call. |
| `reworded` | [`decision.conclude`](decision.md) | The question or an option has changed. Read it before you choose. |
| `same-option` | [`decision.create`](decision.md) | This option is there already |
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
| `stale` | [`docmodel.get`](docmodel.md) | The note has changed since the first page of this reading. |
| `stale` | [`guard.deletions`](guard.md) | The waiting deletions changed. Review them again. |
| `step-changed` | [`task.split`](task.md) | The checklist line is missing or ambiguous |
| `stored` | [`mention.store-sending`](mention.md) | This sending is already stored and can’t be changed |
| `taken` | [`anchor.create`](anchor.md) | Another passage stands under this key |
| `taken` | [`board.create-view`](board.md) | A view has this name already |
| `taken` | [`board.update-view`](board.md) | A view has this name already |
| `taken` | [`comment.create`](comment.md) | Another comment stands under this key. Nothing was written, and your words are still here |
| `taken` | [`comment.reply`](comment.md) | Another comment stands under this key. Nothing was written, and your words are still here |
| `taken` | [`identity.link-records`](identity.md) | Another device already goes by this ID. Don’t say yes to it |
| `taken` | [`identity.remove-device`](identity.md) | Another device already goes by this ID. Don’t say yes to it |
| `taken` | [`identity.trust-device`](identity.md) | Another device already goes by this ID. Don’t say yes to it |
| `taken` | [`identity.unlink-records`](identity.md) | Another device already goes by this ID. Don’t say yes to it |
| `today` | [`board.create-view`](board.md) | Today is a page of its own and can't be saved as a view; use list, table or columns |
| `today` | [`board.update-view`](board.md) | Today is a page of its own and can't be saved as a view; use list, table or columns |
| `too-deep` | [`task.create`](task.md) | Eight levels at most |
| `too-deep` | [`task.move`](task.md) | Eight levels at most |
| `too-deep` | [`task.split`](task.md) | Eight levels at most |
| `too-many` | [`auth.create-account`](auth.md) | There are too many accounts. Remove one that you don't use first. |
| `too-many` | [`comment.add-passage`](comment.md) | A thread points at 20 passages at most |
| `too-many` | [`comment.create`](comment.md) | A thread points at 20 passages at most |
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
| `unproven` | [`anchor.move`](anchor.md) | This place is no longer certain; choose again |
| `unproven` | [`comment.add-passage`](comment.md) | This place is no longer certain; choose again |
| `unproven` | [`comment.create`](comment.md) | This place is no longer certain; choose again |
| `unready` | [`model.choose`](model.md) | The list of models can't be read now. |
| `unready` | [`model.create-consent`](model.md) | The list of models can't be read now. |
| `unsaved-draft` | [`layout.apply-team-layout`](layout.md) | Unsaved text is open outside a note; save or close it first. |
| `unsaved-draft` | [`layout.open-device-tabs`](layout.md) | Unsaved text is open outside a note; save or close it first. |
| `unsaved-draft` | [`layout.restore-previous-sidebars`](layout.md) | Unsaved text is open outside a note; save or close it first. |
| `unsure` | [`docmodel.get`](docmodel.md) | The place can no longer be told apart from others. |
| `unsure` | [`docmodel.patch`](docmodel.md) | It is not certain which block is meant. |
| `unsure` | [`mention.store-sending`](mention.md) | Orbit is still checking what was sent before; try again in a moment |
| `untitled` | [`decision.create`](decision.md) | It needs a question |
| `untitled` | [`decision.update`](decision.md) | It needs a question |
| `untitled` | [`task.create`](task.md) | It needs a title |
| `untitled` | [`task.split`](task.md) | It needs a title |
| `untitled` | [`task.update`](task.md) | It needs a title |
| `waiting` | [`task.create`](task.md) | The task still waits |
| `waiting` | [`task.split`](task.md) | The task still waits |
| `waiting` | [`task.update`](task.md) | The task still waits |
| `words` | [`docmodel.patch`](docmodel.md) | The letters to change do not stand exactly once in the block. |
| `wrong-time` | [`inbox.update`](inbox.md) | It can be put off for up to 30 days |
