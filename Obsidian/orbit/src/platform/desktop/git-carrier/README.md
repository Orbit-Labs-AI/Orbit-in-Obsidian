# Git as the carrier of a vault

English | [简体中文](README.zh-CN.md)

> [!CAUTION]
> This developer guide was written by an agent and awaits human review.

[GitCarrier](index.ts) keeps the files of a vault in step with the remote branch of its Git repository, on a computer, through the [Git library](../git/README.md). The host makes one for each window ([obsidian.ts](obsidian.ts)); the module `sync` switches it on, hands it the guard and offers the operations `sync.now` and `sync.status`.

## One rule

Every file has three versions: *here* (the bytes on the disk), *there* (the branch as the server last gave or took it) and *base* (what both had in common). They are compared by content.

| Here | There | What happens |
| --- | --- | --- |
| changed | as base | It goes out |
| as base | changed | It comes in |
| changed | changed to the same | Settled |
| changed | deleted | It goes out again: whoever goes on writing keeps the page |
| deleted | changed | It comes in again |
| changed | changed to something else | Both versions are kept, the one here stays, and the person is told |

Base is one commit and a short list of files that stand apart from it. It lies outside the vault, in the folder `orbit` of Obsidian's profile, and is replaced whole. If it is missing, base is the newest commit that HEAD and the server share, and a file that is absent here comes in instead of being deleted there.

## Cut off at any step

There is no journal. The next start compares again and finds each step done or not done. [cut.test.ts](../../../../test/platform/desktop/git-carrier/cut.test.ts) kills the process at every row.

| Ended after | On the disk | In Git | The next start |
| --- | --- | --- | --- |
| `fetched`: the server has answered | Nothing new | New objects, no branch moved | Asks again |
| `written`: a new version lies beside its place | One hidden `.orbit-git-….part` | The same | Removes it and brings the file in |
| `landed`: a file is in its place, flushed | Some files new, the others old | The same | Finds the new ones equal and brings in the rest |
| `brought`: all files are in their places | All files new, base old | The same | Finds all equal and saves base |
| `built`: the commit exists | Nothing new | A commit that no branch names | Builds it again; Git clears the old one away |
| `pushed`: the server has taken it | Base old | The branch on the server is new | Finds here and there equal and sends nothing twice |
| `saved`: base is new | Base new | The same | Goes on |

A file is read once, between two equal looks at its size and times. Those bytes are hashed and committed. A push is never forced; when somebody else was first, the carrier fetches, compares and builds anew, six times at most, and then pauses. Index, HEAD and the branches of the vault's repository stay untouched.

## When it asks

Git can't tell a device that somebody has pushed, so the carrier asks when a person is there: when something waits to go out (records after 0.4 seconds, other files 3 seconds after the last change and 15 at most), when the window comes to the front, when the network or the device is back, on `sync.now`, and while somebody uses the keys or the pointer. Those last questions begin 10 seconds apart; each one without news doubles the pause, up to 5 minutes. Something that waits is tried again after 30 seconds, then ever more rarely, up to 10 minutes.

Measured on 29 December 2026 on a Mac with a repository on the same disk, so without a network: a quiet hour starts no Git program; 20 minutes of work without news ask 7 times and start 14. A question starts 2 programs, a changed page going out 5, a new record going out 6, and either coming in 6.

## What stays here

Private folders, hidden files, links, submodules, files above 50 MB, files that a filter such as Git LFS converts, and `Collaboration/`, which comes in but never goes out. The guard ([contracts/guard.ts](../../../contracts/guard.ts)) is asked in every round what may go and what may come, deletions included. Private folders are held back once more just before the commit, whatever it answers.

The carrier refuses to start, and says why, without a guard, beside an active Orbit Sync or a connected Obsidian Sync, on another branch or address than before, and in a repository that signs its commits or has checks (hooks) of its own. While it works it holds the lock of the old Orbit Sync, `.git/orbit-sync.lock`.

## Not there yet

- In Obsidian, changes from elsewhere to notes and canvases wait until they can go through the queue in which Obsidian writes notes. The option `note` is the place for it.
- Two changes of one page aren't joined, and a person can't choose between them inside Orbit.
- HEAD and the index stay behind, so `git status` lists what the carrier has brought. Discarding those "changes" in another Git program brings old text back, and the carrier would send it.
- Repositories that rewrite line endings (`core.autocrlf`) and Windows as a whole are untested.
