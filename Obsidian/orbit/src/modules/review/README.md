# Reviews (`review`)

English | [简体中文](README.zh-CN.md)

Tracks whether one version of a note has been signed off or sent back with a reason, tied to the note's lasting file key from [`document`](../document/README.md) so renames and name swaps preserve each note's review while copies start fresh.

## Cut 1 (solo workspace)

- States: `waiting`, `sent-back`, `revised`, `approved`, `changed` ("Approved, changed since").
- Version snapshots without Git: `review.approve` records the full note text in `review.reviews.snapshot`; any later edit—including outside Obsidian—automatically shows as `changed` and opens `ui`'s `Diff` component (`reviewDiff` via `h(Diff, { before, after, names })`) to inspect changes and sign off again.
- Human final word: `review.approve`, `review.send-back` and `review.reopen` are `agent: "never"` and require a personal press on every path (click, Enter/Space, `Mod+Enter`). Agents may call `review.submit`, `review.revise`, `review.list` and `review.check`.
- Two devices: concurrent decisions both remain in `decisions`; the decision about the newer version holds, the other is shown, and on the exact same version send-back stands over sign-off.
- Interface: one hairline row at the top of a reviewed note (no box, via `Screens.noteTop`), plus the `review` item in `detail`. Inbox waiting entries (`inbox.waiting`) follow as the next step once `inbox` lands.
