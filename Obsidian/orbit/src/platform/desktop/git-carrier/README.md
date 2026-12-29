# Git as the carrier of a vault

English | [简体中文](README.zh-CN.md)

> [!CAUTION]
> This developer guide was written by an agent and awaits human review.

[Git sync](index.ts) runs on macOS, Linux and Windows with Git 2.46 or newer and a filesystem that supports links. On a phone or tablet, use Obsidian Sync or run Git on a computer: mobile Obsidian cannot start Git. Only macOS has been exercised here.

## What the person sees

The [sync module](../../../modules/sync/index.ts) reads `sync.status` and pages through `sync.held` after each `sync.changed`. `sync.choose` applies “Send this version” or “Use the other version” only to the two contents shown. The [guard](../../../contracts/guard.ts) still decides privacy and group reviews. Before an ordinary file is displaced the guard must keep its old bytes. Incoming notes and canvases go through the [Pages](../../pages/README.md) queue. Before replacement or deletion, Pages keeps the original on this device for 30 days and checks the file and editor again. Composition, conflicting edits, an open canvas or insufficient storage hold only the affected file. Finishing input and saving or closing the page triggers another attempt.

If an untracked file blocks a new arrival, Orbit first keeps its bytes through the guard and saves it beside the incoming file as an exclusive `Orbit kept` copy. `sync.held` lists those copies with `kept-copy`, including after restart. They never travel. A staged version or failed backup leaves the original in place.

## What Git sees

The one-time takeover reads `Collaboration/`. Ordinary sync neither scans that folder nor installs later changes there. A maintainer reviewing obsolete shared files after takeover can compare specific retired indexes and silent device markers with their tracked blobs. Review and confirmation read the roster, legacy devices and account activity from the shared Git tree, not just the local copy. Unreadable evidence or a returning old device stops cleanup. Under the sync lock, confirmation publishes only the verified deletions against the exact branch tip. It never deletes local files in `Collaboration/`. One owner binds this worktree to its local branch and upstream, not to a disk number. A lock names the boot, process and process start. `git.branch` selects the local branch; if blank, the first connection pins it. A first upload needs an upstream, a clean index, no earlier binding or tracking ref, and a server with no refs, tags included. Orbit rechecks before creating the branch under an absence lease. It never recreates a lost upstream. Otherwise the common version starts at the merge base. A missing checkout file is not a confirmed deletion. After that compare only the files and their common version. An undo, a rename or an offline deletion is a normal change. Large groups of earlier versions, including restored deletions, go to the guard together.

The [exchange](exchange.ts) freezes local bytes and fetches. Incoming log records reach the store before outbound authorization. Before each send, and before each Git backup, it runs what the store registered through the disk's `leaving` hook, which removes never-shared acts from the shared log. If that fails, nothing is sent. If a log file cannot land or be read, other arrivals continue, but nothing leaves until the store can read it. Both trees’ ignore rules and the live policy apply. A proposed commit lives in a separate object directory, outside the repository and its mirrors. The server must still hold its first parent. Only an accepted commit enters the local object store. A refusal drops the proposal; a race starts a fresh comparison.

Private references below `refs/orbit/` retain the last upstream tip, the agreed tree and the last checkout checkpoint. The device binding also records the ID of an in-flight proposal, never the common tree. Before including [local commits](../../../../test/platform/desktop/git-carrier/own.test.ts), Orbit checks every intermediate path and blob, including merged history and deleted files. If all can travel, the local tip becomes the second parent. The first parent and approved edits alone determine the tree, even when no file changed. When all incoming changes have landed, including any held note or clash, the [Git library](../git/README.md) checks the index under lock. Only a clean index and the expected branch can follow. The index goes first, then the branch with an expected old ID. Otherwise both stay put. Outgoing-only holds remain local changes. Orbit explains when the branch is behind because of a pending arrival, a local commit or a staged edit. A change back to that checkout which would undo newer upstream work waits for a choice, even after the branch follows or Orbit restarts. If one version cannot travel, none of those commits leave. “Keep my branch” remembers that choice for the current tip. “Follow again” saves that tip on a new local branch starting with `orbit-kept-` and resets the branch and index to the shared commit without writing any working file. Git creates the saved branch and moves the checked-out branch together, checking the old tip.

For [reported renames](moves.ts), the old content moves in one commit before edits or replacements at the old name. A blocked destination holds the entire connected chain, including a replacement, across restarts. Other files can still travel.

## Recovery

The [crash cases](../../../../test/platform/desktop/git-carrier/cut.test.ts) and [competing saves](../../../../test/platform/desktop/git-carrier/history.test.ts) exercise these boundaries.

| Last step | Evidence and next action |
| --- | --- |
| Fetched or built | No working file has changed. Ask again; never assume a proposal arrived. |
| Pushed | Check Git ancestry for the proposal before comparing later edits. |
| Prepared, no prior file moved | Working copy unchanged; try again. |
| Displaced, name free | Restore the prior file without replacing anything. A recorded deletion needs no replacement. |
| Installed or receipt complete | Recognize the installed file by identity and finish the checkpoint before judging later edits. |
| A third version appeared | Leave the current file alone and keep a visible `Orbit kept` copy beside it. Check for an open file before moving it and before removing the displaced version. A save racing a deletion returns to the original name. Only this path waits until a choice, even when its current contents match the server. |
| Index installed | Match Orbit’s index by file identity and compare its tree with the commits between the old branch and the shared tip. Finish that move before following newer commits. Advance the checkpoint only with the branch. Never remove another program’s lock. |

## What can stop a round

No stop is stored. Correct its cause and request “Send and fetch changes now”. A temporary lock, policy change, busy server or network outage retries with increasing pauses. An idle vault does not poll.

| Cause | Way forward |
| --- | --- |
| Off, missing guard or unreadable plugin list | Check enabled plugins and enable Git sync on this computer. |
| Old Orbit Sync or connected Obsidian Sync | Choose one carrier before enabling Git sync. |
| Missing, old or unsuitable Git; no repository, nested vault or shallow clone | Use a full working copy at its root with supported Git. Do not initialize a second repository inside it. |
| Branch checked out in another worktree | Switch that worktree to a different branch. The local index and branch stay put until the checkout is unique. |
| Missing author, detached or missing branch, no upstream, changed or different addresses | Check the branch and its upstream. For an existing repository, publish a new branch once with Git. Return to the previous binding or explicitly switch sync off and on to change it. |
| Unrelated or rewritten history | Ask the repository owner to reconcile the histories. Orbit will not overwrite the upstream. |
| Hook, signing or automatic line-ending conversion | Use Git directly; Orbit will not bypass these settings. |
| No hard links or separate volumes | Use one volume with hard link support for the vault and its Git directory. Orbit stops rather than replacing a file without exclusive access. |
| Owner unknown, lock, unfinished operation or explicit pause | Close competing windows, finish the Git operation or resume. Ask for help with an unreadable lock. |
| Offline, timeout, rejected update or policy change | Reconnect or allow a fresh check. Authentication, permission and remote hook refusals need sign-in or the repository owner. |
| Disk full, ownership, damage or other failure | Free space, check access and ask for help repairing the working copy. Keep recovery files until both versions are safe. |
