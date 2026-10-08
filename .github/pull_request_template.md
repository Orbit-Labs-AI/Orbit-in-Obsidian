## Summary

Describe the change and the problem it solves.

## Verification

List the commands run, their results, and any skipped or unverified behavior.

## Checklist

- [ ] This is a version-release PR from the correct long-lived tool branch, not mixed unpublished work from multiple tools; merge with a merge commit and retain the branch.
- [ ] Release-policy tests/validation and the affected tool's offline tests pass; all manifests match, and both changelogs have dated release notes.
- [ ] Only the patch is incremented; any minor/major has explicit user authorization and an exact maintainer approval comment, not an agent-invented approval.
- [ ] Source, comments and metadata use English; intentional translation fixtures and the existing Chinese WeChat interface remain intact.
- [ ] Affected `README.md` and `README.zh-CN.md` files are complete and updated together.
- [ ] New tools or adapters have both READMEs with reciprocal language links.
- [ ] Both root tool directories and local documentation links are current, when applicable.
- [ ] The tool's `CHANGELOG.md` and `CHANGELOG.zh-CN.md` describe the change; a release raises only the last version number unless a milestone release was approved.
- [ ] License notices and badges/keywords accurately describe the project.
- [ ] No credentials, personal configuration, prompt history, session logs, or generated artifacts are included.
