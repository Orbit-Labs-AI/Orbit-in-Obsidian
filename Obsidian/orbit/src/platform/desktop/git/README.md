# Git on desktop

English | [简体中文](README.zh-CN.md)

> [!CAUTION]
> This developer guide was written by an agent and awaits human review.

Import [openGit](index.ts) from desktop code only. Share a handle per root. Git 2.46 or newer provides `for-each-ref --include-root-refs` for HEAD alongside ordinary refs. Orbit checks the caller’s preferred Git path (e.g. from obsidian-git) in PATH or standard install folders, skips old versions and never selects Git inside the vault. Linked worktrees, packed refs, reftable, SHA-1 and SHA-256 work. A missing or unusable explicit program stops the check. Clear the setting for automatic discovery. A shallow clone fails with `shallow` unless `historyOnly` is set. The [note source](../history/git.ts) lists and reads the available versions as partial history without claiming original line authors. A bare repository or the Git directory itself is not a vault root.

```ts
const repo = await openGit(root, signal, { deviceDir, gitPath });
try {
  const head = await repo.head(signal);
  if (head) {
    const lines = new Map([["Plan.md", [1, 4]]]);
    for await (const commit of repo.history(head, { lines, signal })) {
      receive(commit, commit.credits ?? []);
    }
  }
} finally {
  await repo.dispose();
}
```

## Read and record

- `watch` signals possible ref changes without polling. Read `head` or `refs` again. Pass full immutable IDs to `tree`, `diff`, `mergeBase` and `history`. History is newest first, with a diff per parent. Use `after` for a range. To resume an unfiltered walk, keep the same head and range and set `offset` to the number of commits consumed.
- `paths` follows renames. Unlike `git log --follow`, a copy starts its own history. To show earlier versions, offer the source separately using `oldPath` on a copy. If Git reports the source rewritten in the same commit and similarity reaches 75%, the destination inherits that history instead.
- `lines` requests line authors, counting from 1. Check each credit’s `error`; the first parent preserving the line wins. `lineAuthors` stops when every line resolves. Both start with a rename walk and one text-diff pass per batch of requested names (96,000 bytes, 24,000 on Windows). A relevant addition or rename alongside edits can cost another comparison per parent to distinguish a copy from a rewrite. Earlier names and edited rename pairs may need another pass each. Failed batches split to isolate a page.
- `author.unusual` flags a nonstandard author line. Missing fields become empty strings or a zero timestamp. If a name is not UTF-8, each high byte becomes an unpaired low surrogate. Recover the original bytes with `Buffer.from(name, "latin1")` only for these names. They cannot be passed back as input.
- Send all `{ oid, path }` requests to `objects` together. Only an absent name gives `null`. Missing objects, including unfetched data in partial clones, give `damaged`; no lazy download. Give `changed` saved bytes even if status is clean. Use `null` only for confirmed deletions.
- Recording and transfer require a trusted, unsynced `deviceDir` outside the vault. One private directory per common repository shares the object store and survives disposal. A fetch retries a competing ref update once. Without another live user, Orbit can discard crash reports and rebuild damaged private metadata or stale locks. An old Git `index.lock` is a separate decision. Only a regular, singly linked file owned by this user and older than ten minutes, with no running Git, can be offered for removal. `clearStaleLock` checks the exact version and activity again. Fetch again if Git pruned a private base.
- `fetch` returns a commit or `null` for an absent branch. `build(parent, pages, info, signal)` returns a new ID or `null` if unchanged, without moving vault refs or touching the index or files. With `expected`, `push` leases the exact upstream tip and accepts only its direct, single-parent child. The carrier can instead give `build` a checked `include` tip in its offer. It becomes a second parent without changing the tree. The same lease protects the first parent. On `rejected`, fetch and rebuild. `updateRef` checks the expected old value and refuses checked-out branches.
- `worktrees` lists copies. `addWorktree` creates a detached copy outside the vault. Its owner handles removal, including partial copies.

## Limits and trust

Use `checkpoint` to move private `refs/orbit/` together with expected old values. `project` records existing blobs by ID for a private tree; never publish that tree. `unresolved` checks for unmerged index entries.

Before sharing, call `ignored` with the fetched ignore blobs and check `converted` in both trees for attributes that change content. Collect line-ending rules separately. For bytes with CRLF, `normalizes` compares Git’s filtered object ID with the raw ID without writing an object. A warning is not permission to share. Callers must cap snapshot size, skip links, submodules and LFS paths, and report unreadable files. Checkout leaves LFS pointers intact. Recording expanded bytes would store the whole file.

A handle allows four commands at once. A read finishes Git before yielding its first result, so nested reads can run and a slow consumer spends none of Git’s time limit. Each history page (up to 20,480 commits) or object page (up to 1,024 requests) starts a new process. Pages shrink on output overflow. Single commands, including each tree, diff, ref list or worktree list, allow 256 MiB and 60 seconds. Transfers allow 15 minutes, at most two without progress. `GitError.kind` distinguishes offline, authentication, forbidden push, locks and damage. Diagnostics omit Git output and arguments.

Git checks ownership against the person’s `safe.directory`. Each handle then links a temporary `GIT_COMMON_DIR` to the real refs and objects, with only storage formats in its config. On Windows it uses directory junctions and refreshes copies of the reference files before commands. It does not need permission to create symbolic links. Disposal or normal process exit removes this view. `settings` reads branch, upstream, author, signing and hook metadata as text, following personal includes only. Never log the addresses. Orbit runs no client hooks, filters, signing programs or interactive prompts.

Network transfers take one extra Git call to read personal and system SSH, credential, proxy and URL rewrite settings, including `core.sshCommand`. Use password-free HTTPS, SSH or SCP-style addresses such as `work:org/repo.git`. SSH needs a known host and noninteractive sign-in. Prefer a credential helper: if a personal `insteadOf` rewrite embeds a token, Git itself can expose it in a helper’s arguments. An absolute local remote must be trusted because it controls its own server hooks.

## Offline comparison

Mac mini, one run per task, the previous Team edition / this library. The [fixture](../../../../test/platform/desktop/git/scale.ts) has 20,000 commits and 1,501 two-line notes. CPU includes Node and children. Launches count direct Git commands; pipe bytes count all three streams. Both counts include opening only for cold history and restart. [Budget tests](../../../../test/platform/desktop/git/budgets.test.ts) also require zero launches in a simulated quiet hour.

| Task | Launches | CPU seconds | Pipe bytes |
| --- | ---: | ---: | ---: |
| History and 3,002 line credits | 1503 / 5 | 26.29 / 6.32 | 4214723 / 13417159 |
| Catch up 100 commits | 1 / 2 | 0.08 / 0.33 | 16077 / 39517 |
| Read 1,000 objects | 1 / 1 | 0.1 / 0.35 | 146280 / 220072 |
| Restart at the same tip | 2 / 4 | 0.08 / 0.27 | 106 / 316 |
| Record and push one page | 7 / 3 | 0.22 / 0.35 | 1324 / 1389 |
