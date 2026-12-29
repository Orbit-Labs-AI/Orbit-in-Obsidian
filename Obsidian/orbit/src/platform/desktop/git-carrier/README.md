# Git as the carrier of a vault

English | [简体中文](README.zh-CN.md)

> [!CAUTION]
> This developer guide was written by an agent and awaits human review.

On a computer, the [host](obsidian.ts) supplies a [GitCarrier](index.ts) to the [sync module](../../../modules/sync/index.ts). Git is off until the person enables `sync.git` for this device. `sync.now` requests a round; `sync.status` reports the phase, waiting and held counts, and optionally where one file is.

## What goes where

Orbit leaves the person's branch, HEAD, index and staged changes alone. It binds to this working copy, its branch and upstream even on a clean first start. One window owns `.orbit-owner` in the Git directory until it closes. A second window waits. Each round also takes the earlier plugin's `orbit-sync.lock`. A lock is published complete; a live process never loses it for being slow.

Three refs below `refs/orbit/` belong to this working copy. The device binding outside Git identifies them; it cannot supply a common version.

| Ref | What it proves |
| --- | --- |
| `shared` | Last upstream commit accepted for comparison. A later fetch must descend from it. |
| `common` | Agreed tree. Pending files keep the blobs from before the other person changed them. |
| `local` | The exact authorized batch, or `shared` if there is no proposal. It can be published only as a direct child of the expected upstream commit. |

Only one side changed: its version travels. Identical changes settle. An edit wins over a concurrent deletion. Two different edits stay apart; the local file stays in place. A return to the old checkout or evidence of a restored backup can hold a change for review rather than publish an undo.

## A round and its recovery

[Exchange](exchange.ts) freezes local content before choosing what to send. It fetches before recording new objects: the other copy may already exclude the path. The [guard](../../../contracts/guard.ts) checks both directions, including exact deletion versions and evidence of log compaction. Private, ignored and unreadable paths never authorize a deletion. A push uses an explicit lease **and** verifies the sole parent, so neither a rewind nor a vanished branch can be overwritten. A normal race starts a new comparison, at most six attempts.

[Crash tests](../../../../test/platform/desktop/git-carrier/cut.test.ts) kill the process at the following boundaries. [Concurrent saves](../../../../test/platform/desktop/git-carrier/history.test.ts) exercise both sides of the move.

| Last step | Disk and Git | Next start |
| --- | --- | --- |
| `fetched` | Objects fetched, working files unchanged | Fetch and compare again. |
| `built` | Candidate on `local`, no worktree edit | Check ancestry and inspect current bytes again. |
| `pushed` | The remote may have accepted `local` before confirmation | Use Git ancestry to distinguish an accepted push from a refusal. |
| `written` | Temporary incoming file in `.orbit-landing` in the Git directory | Discard incomplete staging without touching the working file. |
| Displaced | Previous file moved aside before comparison | Preserve both versions. If the name is free, restore the displaced file without replacing anything. Stop for inspection if completion is uncertain. |
| `landed` | New file installed by exclusive link, or deletion completed; receipt flushed | Recognize the completed step before inspecting later edits. |
| `brought` | Completed files have receipts; common tree can still be old | Finish the checkpoint, then inspect remaining differences. |
| `saved` | Git refs updated together | Resume from Git; remove verified staging. |

## When it asks

A record waits 0.4 seconds. Other files wait 3 seconds after the last edit and at most 15 seconds. Foreground activity, wake, reconnect and explicit requests can fetch. While someone uses the window, checks without news back off from 10 seconds to 5 minutes. There is no periodic fetch on an idle device. [Timing tests](../../../../test/platform/desktop/git-carrier/when.test.ts) cover a quiet hour.

## Limits

- A missing guard, unreadable plugin list, old Orbit Sync, connected Obsidian Sync, unfinished Git operation, signing requirement or repository hook prevents transfer. Check the binding and upstream after a stop. Do not delete private refs or staging to force a retry.
- Hidden paths, private folders, links, nested repositories, unsupported or colliding names, converted files and files over 50 MB stay out. Unexpectedly empty or zero-filled replacements wait. `Collaboration/` can arrive but never leaves this carrier.
- In Obsidian, incoming notes and canvases wait visibly for the editor's writing queue. Orbit does not join two edits or offer a choice between their versions yet.
- `git status` can show incoming changes because HEAD and the index do not move. The [Git library](../git/README.md) needs filesystem links. Automatic line-ending conversion stops the carrier. Windows has not been verified.
