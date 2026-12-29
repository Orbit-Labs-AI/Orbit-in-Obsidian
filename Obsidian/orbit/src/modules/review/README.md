# Reviews (`review`)

English | [简体中文](README.zh-CN.md)

Says for which version of a note somebody has given his word, whose turn it is and what has changed since. A review is tied to the note's lasting file key from [`document`](../document/README.md), so it follows renames and name swaps, and copies start fresh.

- States: `waiting`, `sent-back` ("Changes requested"), `revised`, `approved`, `changed` ("Approved, changed since"), `withdrawn`. They are computed from the steps and answers in `review.reviews` (`evaluateReview`), the same on every device. Only a request begins a round.
- Versions without Git: every answer keeps the text it was about (`review.texts`). A version is the whole note with its properties, without line ends, the byte order mark and the coloured line that earlier builds keep in a note (`countedText`). Any later edit, also outside Obsidian, shows by itself.
- One reading: the line, the dialog, lists, the Inbox, statistics and agents all ask `Reviews` in `read.ts`; who may do what is the one table `reviewRights` in the contract.
- The final word is a person's: `review.approve`, `review.send-back` and `review.reopen` are `agent: "never"` and need a press on every way: click, Enter, `Mod+Enter`. Agents submit, revise, list and check.
- Two devices: both answers stay. The one about the newer version holds, the other is shown; on the same version a request for changes stands over an approval. Of two records of one note the stricter rule and the earlier day hold.
- The line above a note (`line.ts`): one sentence for the one who looks (`told.ts`), the one act that is waited for, and the rest behind one sign. It starts with Orbit, is always equally high, and hides the line of earlier builds where that says no more than its own words. The same steps (`steps.ts`) stand in the dialog.
- The dialog: in its middle what was asked, what should change or what has changed since this person's last answer; reviewers, comments and history are folded lines.

Until the pieces that guard a verdict in a team have landed, the module is on for one person only (`when: { workspace: "solo" }`). What is still to build stands in `toBuild` in `src/contracts/review.ts`.
