# Independent tool releases

## Branches and ownership of changes

| Tool | Long-lived development branch | Directory | Existing baseline |
|---|---|---|---|
| Translator | `translator` | `Hooks/translator` | 0.6.1 |
| Tweet Card | `tweet-card` | `Obsidian/tweet-card` | First release 0.0.1 (not on main until its own PR merges) |
| WeChat Gateway | `wechat-gateway` | `Gateways/wechat-gateway` | Imported local 0.2.0 |

Use one checkout of `Orbit-Labs-AI/orbit-tools`; no other organization repository is required. Before switching branches, commit completed work or explicitly preserve unfinished changes. Never discard another agent's edits. Do not mix unpublished code from other tool branches, merge those branches into each other, force-push or delete their histories. Shared repository rules may accompany a tool release; do not include another tool's source changes.

Commit small, complete improvements frequently, with English messages and offline tests. Add user-visible changes to both tool changelogs under `## Unreleased`. Development commits do not need a version bump or PR every time. When a coherent increment is ready, open a **version-release PR** from the tool branch to `main`; use a merge commit, not squash/rebase, so progress remains visible. Do not push development commits straight to `main`.

After publication, merge released `origin/main` back into the tool branch to keep ancestry current. Keep all three development branches. Other released tools may appear through this main backflow, but their unpublished changes remain isolated. Never synchronize another branch's uncommitted work or merge its pending release automatically.

## Version policy

Agents may increment **only the last component, exactly once per routine release**:

- Translator: `0.6.1 → 0.6.2`.
- WeChat Gateway: `0.2.0 → 0.2.1 → 0.2.2`.
- Tweet Card: first `0.0.1`, then `0.0.2`.

“Small version” means the patch component, not resetting an existing version to `0.0.x`. New features, refactoring, many commits or elapsed time never authorize a minor/major bump. `0.3.0`, `0.7.0`, `1.0.0`, and later minor/major releases require `yhyfhgs`' explicit authorization for the **specific tool and target version**. Do not infer authorization from this policy or from a request to improve a feature. If changes are incompatible, wait for a milestone decision rather than hiding them in a patch.

Keep all version manifests synchronized: Translator's package and Claude plugin; Tweet Card's package and Obsidian manifest; Gateway's package and both root versions in its lockfile. Turn Unreleased entries into a dated `## x.y.z — YYYY-MM-DD` section in both changelogs, retaining prior sections. No global repository version is bumped, and releasing one tool never bumps the others. npm/Obsidian registry publication is a separate explicitly authorized operation; Gateway stays npm-private.

## Release checks

From the repository root, after committing the candidate:

```sh
node --test scripts/release-policy.test.mjs
node scripts/release-policy.mjs --base origin/main --head HEAD --branch wechat-gateway
cd Gateways/wechat-gateway
npm ci --ignore-scripts
npm test
```

Use the appropriate branch/test commands for other tools. Translator's complete local check remains `npm run test:all`; CI runs its offline `npm test` subset and may skip unavailable host integrations. Report skips and untested phone/host behavior honestly; do not call paid models for release checks.

The policy rejects mixed-tool releases, unknown tool paths/branches, unchanged/downgraded/skipped-patch/prerelease versions, inconsistent manifests and missing bilingual dated release notes. It compares changed paths from the merge base but versions against current main, so an independent release does not pick up another branch's changes or reuse a stale version.

GitHub Actions tests development branch pushes without demanding a release bump. For main PRs it additionally validates the release. A main push must be the merge commit of a release PR; validation and offline tests repeat before the workflow creates the annotated `<tool>-v<version>` tag and bilingual GitHub Release at that exact merge commit. Existing tags pointing elsewhere are never moved. Re-running a successful publication is safe. Never tag unfinished development commits or publish a version before its PR merges.

### Explicit milestone approval

After the user explicitly approves a particular minor/major milestone, record that authorization on its PR with a comment from `yhyfhgs` whose entire body is, for example:

```text
Approve milestone: wechat-gateway-v0.3.0
```

The workflow reads comments through GitHub's API and accepts only that account and the exact target. Rerun the PR workflow after the comment; a comment alone does not trigger a release. The approval must exist before merging and must not be edited after the merge for publication. It authorizes no other tool or version. **Agents must never generate this approval on their own initiative or manufacture it to make CI pass.** A shared GitHub login cannot cryptographically distinguish a human from an agent using the same credentials; the explicit user instruction remains mandatory.

For an authorized local dry run only, `MILESTONE_APPROVALS='["wechat-gateway-v0.3.0"]'` can be supplied to the validator. It is not evidence of user approval and cannot authorize a release on its own. Routine agents leave it unset.

### Enforcement limits and manual recovery

At setup, GitHub returned HTTP 403 for rulesets because this private repository's plan does not support them. Therefore these are repository instructions and automated **detective checks**, not an unbypassable server-side ban on direct pushes, manual tags or administrator overrides. No visibility/plan change was made. When available, require the `verify` check and PRs for main, and restrict release tag creation. Do not claim protections are enabled until verified.

If Actions is unavailable (for example billing or permission restrictions), do not blindly merge a failed check. Diagnose the cause, distinguish infrastructure failure from test failure, run the exact release-policy/tool tests locally and record actual evidence in the PR. An explicitly authorized maintainer release can then use a merge commit, run validation against its first parent, create an annotated tag on that merged commit and publish the bilingual notes. This is a transparent recovery path, not permission to bypass a failing policy or milestone approval. Never rewrite a tag, force-push main or automatically merge another tool's PR to unblock publication.

## Running services

A branch-switching checkout is not a deployment. Gateway runs from a tested release snapshot outside Git, not a second repository clone. Keep credentials, SQLite, media, logs and sessions in their existing private locations. Back up source/plist, wait for active and queued jobs and pending replies to clear, gracefully stop, cold-back up state, and install the new release's launchd entry. Do not interrupt work, rebind accounts, reset history or change Pi settings as a side effect of repository maintenance. See the Gateway guides for commands and limitations.
