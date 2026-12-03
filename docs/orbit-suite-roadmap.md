# Orbit in Obsidian Team edition: integration roadmap (proposal)

Status: **proposal, not decided**. Written on 2026-10-21 at the request of `yhyfhgs` ("building on reviews, to-dos and
decisions, brainstorm more useful features and a more consistent interface"). `yhyfhgs` picks what to build; nothing
here is scheduled.

## Where the suite stands

Five Obsidian plugins share one journal and one UI kit: Identity (people, journal, reminders, reviews), Board (tasks,
mentions, reviews, decisions, discussions), Decisions (votes), Comments (threads, margin notes) and Notify (Git activity
and to-dos). As of 2026-10-21 a review of an agent page is one object across all of them: front matter state, banner,
review decision, to-dos, Board lane and a Git-backed trajectory.

The ideas below follow one principle: **every actionable thing is the same kind of object everywhere**, with the same
anatomy (state chip, title, meta, people, actions) and the same verbs (open, read, snooze, complete), whether it shows up
in a Board lane, a Notify row, a dialog or a note.

## Integration ideas, in proposed order

### Next round (small, high value)

1. **"What changed" diff for re-review.** In the trajectory, select two rounds (or a commit) to see the page diff
   rendered as Markdown with inline insertions and deletions. The reviewer reads only what changed since their last
   verdict. Source: the same Git history the trajectory already reads.
2. **My Work (我的工作).** One Board view that merges everything waiting for me: assigned tasks by due date, reviews
   (pending or revised), votes, mentions and comment replies. It is the Board counterpart of Notify's to-dos, with the
   same actions. Linear's "My issues" + Inbox.
3. **Decision outcome → follow-up tasks.** When a decision closes, offer prefilled tasks for the chosen option, linked
   back to the decision (`decisionId`), and show them on the decision card. Review decisions get the same: "changes
   requested" can create a revision task for the page's author.
4. **Comment → task.** Convert any comment (or a selection in a note) into a task through the same conversion dialog as
   mentions, keeping a link to the thread.
5. **Quick capture (快速记一笔).** One command and hotkey that opens the conversion dialog from anywhere: the current
   selection becomes the description, the note becomes the source.

### Later (bigger)

6. **Review checklists.** Per page kind (meeting summary, design note, weekly report) a short checklist the reviewer
   ticks; approval asks for it. Stored in front matter, shown on the review card.
7. **Weekly digest page.** An agent page generated each week per project: completed tasks, decisions made, reviews
   approved, overdue work, per member; it goes through the normal review flow.
8. **Cycles.** The task model already has `cycle`: a cycle view with scope, progress and carry-over, like Linear cycles.
9. **Dependency graph.** `blockedBy` drawn with the trajectory renderer: chains, blocked work, the critical path.
10. **One search (Cmd+K).** A palette over tasks, reviews, decisions, comments and notes, with actions (assign, set due,
    approve) inline.
11. **Notification digest.** Optional quiet hours and a daily digest banner instead of individual banners.
12. **Workload view.** Open tasks and due dates per member, to balance assignments before they are made.

### Agent workflow

13. **Agent work receipts.** An agent session ends with a structured receipt (pages changed, reviews requested, tasks
    created) that appears in Board activity and in the trajectory, instead of inferring agent work from Assisted-by.
14. **Review routing.** `review.request` suggests reviewers from the project's owners in `memory/projects/` and reminds
    reviewers again after a set time.

## A more consistent interface

- **One object anatomy.** State chip → title → one meta line → people → actions, in that order, in cards, rows and
  dialog heroes. Details always open from `panel-right-open`; history from `git-graph`; read state from `check`.
- **One state palette.** Waiting for me = accent; needs changes = orange; revised = blue; done/approved = green;
  overdue/conflict = red; draft/neutral = gray. Tasks, reviews and decisions use the same tones.
- **Keyboard first.** j/k between items, Enter opens, e edits, d sets the due date, a assigns, r replies; every action
  also in the command palette.
- **A home view.** An "Orbit" sidebar home with three blocks: Today (due and overdue), Waiting for me (reviews, votes),
  Recent activity. Notify's inbox and the Board both link to it.
- **One settings page.** A single Orbit settings tab with sections for the five plugins, instead of five tabs.
- **Density.** A compact/comfortable toggle shared by Board and Notify.

## How to decide

Pick items by number. The next-round group fits one round of the current working style (parallel workers with
disjoint files, isolated-host screenshots, then install).
