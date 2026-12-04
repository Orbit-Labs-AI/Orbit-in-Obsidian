## Summary

Describe the change and the problem it solves. Name the edition (Team, `orbit-collab`, or Personal, `orbit-personal`).

## Verification

List the commands you ran and their results, and anything skipped or still unverified (for example Windows, or behaviour checked only in the isolated end-to-end harness).

## Checklist

- [ ] The pull request targets the right branch: a topic branch into its line, or a version release from `orbit-collab` or `orbit-personal` into `main`, merged with a merge commit.
- [ ] The edition's offline checks pass (`node Obsidian/orbit-collab-core/build.mjs --check` and `node Obsidian/orbit-collab-core/test/run-suites.mjs`, or `npm run check` and `npm test` in `Obsidian/orbit-personal`), and so does `node --test scripts/release-policy.test.mjs`.
- [ ] For a release: only the patch number rises (or an exact maintainer approval exists for a milestone), every manifest of the edition matches, and both changelogs have dated notes.
- [ ] The change is recorded once in the edition's changelog in both languages, under `## Unreleased`.
- [ ] Documentation for people (`docs/human/en-US` and `docs/human/zh-CN`), for agents (`docs/agent`) and the affected README pairs are updated in this pull request.
- [ ] A new record, store path or agent operation is described in the protocol, and older builds ignore it without errors.
- [ ] No credentials, personal configuration, vault contents, prompt history, session logs or generated artifacts are included.
