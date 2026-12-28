# Git on desktop

English | [简体中文](README.zh-CN.md)

> [!CAUTION]
> This developer guide was written by an agent and awaits human review.

Import [openGit](index.ts) from desktop code only. Share a handle per root. Git 2.46 or newer provides `for-each-ref --include-root-refs` for HEAD alongside ordinary refs. Orbit checks the caller’s preferred Git path (e.g. from obsidian-git) in PATH or standard install folders, skips old versions and never selects Git inside the vault. Linked worktrees, packed refs, reftable, SHA-1 and SHA-256 work. A shallow clone fails with `shallow`.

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

- `watch` signals possible ref changes without polling. Read `head` or stream `refs` again. Pass full immutable IDs to `tree`, `diff`, `mergeBase` and `history`. History is newest first, with one diff per parent. Use `after` for a range or `paths` to follow renames. A copy starts its own history unless Git also reports the source rewritten and similarity reaches 75%.
- `lines` requests one-based line authors. Check each credit’s `error` before using its author. The first parent preserving the line wins. `lineAuthors` stops the history walk once all lines resolve. One raw walk plus one text-diff pass per batch of requested names (96,000 bytes, 24,000 on Windows) replaces vault-wide patches. Earlier names and edited rename pairs can require another pass each. Failed batches split to isolate the page.
- Send all `{ oid, path }` requests to `objects` together. Only an absent name gives `null`. Missing objects, including unfetched data in partial clones, give `damaged`; no lazy download. Give `changed` saved bytes even if status is clean. Use `null` only for confirmed deletions.
- Recording, transfer and checkout require an existing, trusted, unsynced `deviceDir` outside the vault. One private Git folder per common repository survives disposal and repairs its metadata on reuse. It shares the object store. Fetch again if the user’s GC pruned a private base. `fetch` returns a commit or `null` for an absent branch. `build(parent, pages, info, signal)` returns a new ID or `null` if unchanged, without moving vault refs or touching the index or files. `push` never forces. On `rejected`, fetch and rebuild. `updateRef` checks the expected old value and refuses checked-out branches.
- `worktrees` lists copies. `addWorktree` creates a detached copy outside the vault. Its owner handles removal, including partial copies.

## Limits and trust

Call `ignored` before sharing. Callers must cap snapshot size, skip links, submodules and LFS paths, and report unreadable files. No filters run: checkout keeps LFS pointers, and supplying expanded bytes would record the whole file.

A handle allows three walks, one object batch and one other command at once. Each accepts cancellation and caps output at 256 MiB. Commands have 60 seconds; transfers get 15 minutes, at most two without progress. `GitError.kind` distinguishes offline, authentication, forbidden push, locks and damage. Diagnostics omit Git output and arguments.

Git runs without prompts, vault hooks, fsmonitor, text converters or signing. Only private network transfers use the person’s credential helpers, proxies, URL rewrites and SSH configuration. Use credential-free HTTPS, SSH or `git@host:org/repo.git` addresses. SSH needs a known host and noninteractive sign-in. An absolute local remote must be trusted: its own hooks can run.

## Offline comparison

Mac mini, one run per task, dev.23 / this library. The [fixture](../../../../test/platform/desktop/git/scale.ts) has 20,000 commits and 1,501 two-line notes. CPU includes Node and children. Launches count direct Git commands; pipe bytes count all three streams. Both counts include opening only for cold history and restart. [Budget tests](../../../../test/platform/desktop/git/budgets.test.ts) also require zero launches in a simulated quiet hour.

| Task | Launches | CPU seconds | Pipe bytes |
| --- | ---: | ---: | ---: |
| History and 3,002 line credits | 1503 / 5 | 26.29 / 5.76 | 4214723 / 13417159 |
| Catch up 100 commits | 1 / 2 | 0.08 / 0.12 | 16077 / 39517 |
| Read 1,000 objects | 1 / 1 | 0.1 / 0.14 | 146280 / 220072 |
| Restart at the same tip | 2 / 4 | 0.08 / 0.12 | 106 / 316 |
| Record and push one page | 7 / 3 | 0.22 / 0.16 | 1324 / 1389 |
