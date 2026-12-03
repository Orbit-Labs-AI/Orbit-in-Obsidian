import { createHash } from "node:crypto";

export const TEAMHUB_MEMBER_LOGINS = Object.freeze(["alice", "bob", "carol", "dave", "erin"]);
export const TEAMHUB_BOARD_SCALE = Object.freeze({ tasks: 250, decisions: 290, ballots: 230, comments: 217 });
export const FIXTURE_TODAY = "2026-11-20";
export const FIXTURE_NOW_MS = Date.UTC(2026, 10, 20, 9, 0, 0);
export const DAY_MS = 86_400_000;
export const HOUR_MS = 3_600_000;
export const DASHBOARD_RANGE_DAYS = 30;
export const DASHBOARD_NOTES_PER_MEMBER_DAY = 12;
export const DASHBOARD_FACTS_PER_DAY = 30;
export const INBOX_ROWS_PER_SECTION = 30;
export const INBOX_ROW_SPACING_MS = 2 * HOUR_MS;

const TASK_STATUSES = Object.freeze(["backlog", "todo", "in-progress", "in-review", "done", "canceled"]);
const PRIORITIES = Object.freeze(["urgent", "high", "medium", "low", "none"]);

function label(login) {
  return login[0].toUpperCase() + login.slice(1);
}

export function teamhubMembers() {
  return TEAMHUB_MEMBER_LOGINS.map(id => ({ id, values: { label: label(id) } }));
}

export function teamhubBoardRecords(makeRecord, scale = TEAMHUB_BOARD_SCALE) {
  const logins = TEAMHUB_MEMBER_LOGINS;
  const tasks = [];
  for (let index = 0; index < scale.tasks; index += 1) {
    const assignee = logins[(index * 7) % logins.length];
    const values = {
      title: `Task ${index} with a moderately long title for realism`,
      status: TASK_STATUSES[index % TASK_STATUSES.length],
      priority: PRIORITIES[index % PRIORITIES.length],
      owner: logins[index % logins.length],
      assignee,
      assignees: [assignee],
      labels: index % 3 ? ["ops", "ui"] : ["docs"],
      project: `proj-${index % 7}`,
      due: index % 4 ? `2026-12-${String(1 + (index % 28)).padStart(2, "0")}` : "",
      rank: index * 1000,
      createdAt: new Date(FIXTURE_NOW_MS - (index % 50) * DAY_MS).toISOString(),
    };
    if (index % 9 === 0 && index > 0) values.parentId = `t${index - 1}`;
    if (index % 11 === 0 && index > 2) values.blockedBy = [`t${index - 2}`];
    tasks.push(makeRecord("task", `t${index}`, values));
  }
  const decisions = [];
  for (let index = 0; index < scale.decisions; index += 1) {
    decisions.push(makeRecord("decision", `d${index}`, {
      title: `Decision ${index}`,
      status: index % 4 ? "open" : "closed",
      options: [{ id: "approve", label: "Approve" }, { id: "reject", label: "Reject" }],
      owner: logins[index % logins.length],
      eligible: [...logins],
      priority: PRIORITIES[index % PRIORITIES.length],
      deadline: new Date(FIXTURE_NOW_MS + ((index % 10) - 5) * DAY_MS).toISOString(),
      mode: "single",
    }));
  }
  const ballots = [];
  for (let index = 0; index < scale.ballots; index += 1) {
    const decisionId = `d${index % scale.decisions}`;
    const voter = logins[index % logins.length];
    ballots.push(makeRecord("ballot", `${decisionId}--${voter}`, { decisionId, choice: "approve", owner: voter }));
  }
  const comments = [];
  for (let index = 0; index < scale.comments; index += 1) {
    const topicId = `t${index % scale.tasks}`;
    comments.push(makeRecord("comment", `c${index}`, { topicId, topic: { kind: "task", id: topicId }, topicKind: "task", text: `A comment @bob number ${index}`, owner: logins[index % logins.length], createdAt: new Date(FIXTURE_NOW_MS - index * HOUR_MS).toISOString() }));
  }
  return { members: teamhubMembers(), tasks, decisions, ballots, comments };
}

export function teamhubDashboardInput({ addDays, pathKey }, { days = DASHBOARD_RANGE_DAYS, today = FIXTURE_TODAY } = {}) {
  const logins = TEAMHUB_MEMBER_LOGINS;
  const records = {};
  for (let offset = 0; offset < days * 2; offset += 1) {
    const day = addDays(today, -offset);
    const series = {};
    for (const [memberIndex, login] of logins.entries()) {
      const pages = {};
      for (let page = 0; page < DASHBOARD_NOTES_PER_MEMBER_DAY; page += 1) {
        pages[`Folder ${page % 4}/Note ${(offset * 7 + page + memberIndex) % 400}.md`] = [40 + page * 3, page % 2, 0, 0, 0, 0, 0, 0, 8];
      }
      const hours = new Array(24).fill(0);
      hours[(9 + memberIndex + offset) % 24] = 3;
      hours[(14 + offset) % 24] = 2;
      series[login] = {
        commits: 3 + ((offset + memberIndex) % 5),
        files: offset % 3,
        hours,
        pages,
        terms: [["orbit", 3 + memberIndex, 0, pathKey("Folder 0/Note 1.md")], ["sync", 2, 0, ""]],
        mentions: [],
      };
    }
    records[day] = { day, key: `1:${day}`, commits: 20, series };
  }
  const facts = [];
  for (let index = 0; index < days * DASHBOARD_FACTS_PER_DAY; index += 1) {
    facts.push({ kind: ["comment", "vote", "task", "review"][index % 4], actor: logins[index % logins.length], day: addDays(today, -(index % days)), at: FIXTURE_NOW_MS - index * HOUR_MS });
  }
  const roster = logins.map((id, index) => ({ id, label: label(id), hue: index * 60 }));
  return { records, facts, roster, range: { days, to: today } };
}

const INBOX_SECTION_ROWS = Object.freeze([
  { section: "mentions", kind: "mention", reason: "mention" },
  { section: "discussions", kind: "comment", reason: "commented-your-task" },
  { section: "edits", kind: "edit", reason: "edited-your-page" },
  { section: "progress", kind: "assignment", reason: "assigned-task" },
]);

export function teamhubInboxRows(reader, { perSection = INBOX_ROWS_PER_SECTION, nowMs = FIXTURE_NOW_MS } = {}) {
  const senders = TEAMHUB_MEMBER_LOGINS.filter(login => login !== reader);
  const rows = [];
  let index = 0;
  for (let position = 0; position < perSection; position += 1) {
    for (const { kind, reason } of INBOX_SECTION_ROWS) {
      const sender = senders[index % senders.length];
      const path = `Folder ${index % 4}/Note ${index}.md`;
      const row = {
        id: createHash("sha256").update(`inbox-row-${index}`).digest("hex"),
        group: `${kind}:${path}:${index}`,
        kind,
        reason,
        sender,
        senders: [sender],
        path,
        at: nowMs - index * INBOX_ROW_SPACING_MS,
        count: 1,
        read: false,
      };
      if (kind === "mention") row.line = 1 + (index % 40);
      if (kind === "comment") Object.assign(row, { topicKind: "task", topicId: `t${index}`, commentId: `c${index}` });
      if (kind === "edit") Object.assign(row, { summary: `Edited section ${index}`, added: 1 + (index % 9), removed: index % 3 });
      if (kind === "assignment") Object.assign(row, { topicKind: "task", topicId: `t${index}` });
      rows.push(row);
      index += 1;
    }
  }
  return rows;
}
