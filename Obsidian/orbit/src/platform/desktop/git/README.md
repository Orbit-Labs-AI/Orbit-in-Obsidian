# Git on desktop

English | [简体中文](README.zh-CN.md)

> [!CAUTION]
> This developer guide was written by an agent and awaits human review.

Import [openGit](index.ts) only from desktop platform code. Share one handle per repository root. Git 2.46 or newer is required for NUL-delimited object reads and root refs. Linked worktrees, packed refs, reftable, SHA-1 and SHA-256 are supported. A shallow clone fails with `shallow`: its oldest visible version may not be the first one.

```ts
const repo = await openGit(root, signal);
try {
  const head = await repo.head(signal);
  if (head) {
    for await (const commit of repo.history(head, { lines: new Map([["Plan.md", [1, 4]]]), signal })) {
      receive(commit, commit.credits ?? []);
    }
  }
} finally {
  await repo.dispose();
}
```

## Read and record

- `watch` signals possible ref changes without polling. Read `head` or stream `refs` again. Pass full immutable IDs to `tree`, `diff`, `mergeBase` and `history`. History is newest first, with one diff per parent. Use `after` for a range, `paths` to follow names backward, or `lines` for one-based authorship in a full walk. `lineAuthors` stops when all requested lines are accounted for. At a merge the first parent that preserves a line supplies its earlier version. Binary line queries fail with `unsupported`.
- Send all `{ oid, path }` requests together to `objects`; it yields bytes or `null` in order. Check `ignored` before sharing files. Give `changed` the saved bytes even when Git status is clean. Use `null` for a deletion.
- `fetch` returns a commit ID. `build(parent, pages, info, signal)` applies only the supplied snapshots to that tree in a private Git fast-import session. It returns a new ID or `null` for no change. It never moves a vault ref, writes a vault file or stages a change. `push` never forces. On `rejected`, fetch again and let the caller decide what to rebuild. Only `updateRef` moves an explicit local ref, with its expected old value. Git waits for locks; Orbit never removes another writer’s lock.
- `worktrees` lists copies. `addWorktree` creates a detached copy in a new folder outside the vault. A failed checkout may leave a partial copy for inspection. Removal is left to the owner.

## Limits and trust

Each command accepts an abort signal. A handle runs up to three commands at once. The combined output limit is 256 MiB per command. Reads and builds have 60 seconds; transfers have 15 minutes, at most two without progress. `GitError.kind` distinguishes missing or old Git, authentication, network, hook refusals, stale pushes, locks, damage, cancellation and limits. Progress reports percentages, never Git’s text.

Git runs without prompts, hooks, fsmonitor, text conversion commands, credential helpers or automatic signing. Recording and checkout use private configuration so repository filters cannot run. Transfers accept an absolute local path or a credential-free HTTPS or SSH URL. SSH uses known hosts and an existing agent, without a repository SSH command. A team requiring checks or signing must enforce them separately before sending.

## Older builds

Mac mini, one offline run per task: dev.23 / this library. The [fixture](../../../../test/platform/desktop/git/scale.ts) has 20,000 commits and 1,501 two-line notes. Launches count direct Git commands, bytes count standard input, output and error, CPU includes the Node worker and children. Only cold history and restart include opening in the command and byte counts. History trades more bytes for fewer launches; smaller reads did not save CPU. [Budget tests](../../../../test/platform/desktop/git/budgets.test.ts) also require zero launches in a simulated quiet hour.

| Task | Launches | CPU seconds | Pipe bytes |
| --- | ---: | ---: | ---: |
| History and 3,002 line credits | 1503 / 4 | 26.29 / 0.77 | 4214723 / 12104159 |
| Catch up 100 commits | 1 / 2 | 0.08 / 0.13 | 16077 / 58225 |
| Read 1,000 objects | 1 / 1 | 0.1 / 0.15 | 146280 / 146280 |
| Restart at the same tip | 2 / 4 | 0.08 / 0.13 | 106 / 316 |
| Record and push one page | 7 / 4 | 0.22 / 0.18 | 1324 / 1389 |
