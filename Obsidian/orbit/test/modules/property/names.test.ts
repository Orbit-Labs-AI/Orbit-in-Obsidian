import assert from "node:assert/strict";
import test from "node:test";
import { pageTypes } from "../../../src/contracts/property.ts";
import {
  agentLabel, boardKindOf, dateOf, hasTemplate, isDrawing, isInUse, isKnown, login,
  ORDER, PAGE_TYPES, pageType, person, rankOf, SCHEME_FIELDS, tagKey, tagText,
} from "../../../src/modules/property/names.ts";

test("names keep all canonical page types from the contract and preserve Team and Personal order", { tags: ["property.model"] }, () => {
  assert.deepEqual(PAGE_TYPES, Object.keys(pageTypes));
  const teamOrder = [
    "added", "updated", "created",
    "Author", "Owner", "Agent", "Reviewer", "Types",
    "origin", "status",
    "orbit_reviewers", "orbit_review", "orbit_review_round", "orbit_review_decision",
    "orbit_kind", "orbit_owner", "orbit_member", "orbit_folder_token",
    "orbit_permission", "orbit_editors", "orbit_assignees", "orbit_status", "orbit_priority", "orbit_due", "orbit_decision",
    "orbit_document_id",
    "orbit_notify_round", "orbit_notify_senders", "orbit_notify_rewrites",
    "workspace",
    "aliases", "tags", "cssclasses",
    "sources",
    "editor-width",
    "orbit_related", "orbit_published",
  ];
  const personalOrder = [
    "added", "updated", "Agent", "Types",
    "origin", "status",
    "orbit_review", "orbit_reviewed",
    "orbit_kind", "orbit_period",
    "workspace",
    "aliases", "tags", "cssclasses",
    "sources",
    "editor-width",
  ];
  for (const list of [teamOrder, personalOrder]) {
    for (let i = 0; i < list.length; i++) {
      assert.equal(isKnown(list[i]!), true, list[i]);
      if (i > 0) assert.ok(rankOf(list[i - 1]!) < rankOf(list[i]!), `${list[i - 1]} before ${list[i]}`);
    }
  }
  assert.ok(rankOf("custom") === ORDER.length);
  assert.equal(isInUse("status"), true);
  assert.equal(isInUse("orbit_future"), true);
  assert.equal(isInUse("ORBIT_CUSTOM"), true);
  assert.equal(isInUse("version"), false);
  assert.deepEqual(SCHEME_FIELDS.none, []);
  assert.deepEqual(SCHEME_FIELDS.dates, ["added", "updated"]);
  assert.deepEqual(SCHEME_FIELDS.four, ["added", "updated", "Agent", "Types"]);
  assert.deepEqual(SCHEME_FIELDS.seven, ["added", "updated", "Author", "Owner", "Agent", "Reviewer", "Types"]);
});

test("logins, people, dates, page types, agents, drawings and member boards are normalized strictly", { tags: ["property.model"] }, () => {
  assert.equal(login("@OctoCat03"), "octocat03");
  assert.equal(login("agent"), "agent");
  assert.equal(login("Alice Chen"), null);
  assert.equal(login("a--b"), null);
  assert.equal(login("-a"), null);
  assert.equal(login("a-"), null);
  assert.equal(login(""), null);
  assert.equal(person("@Ada"), "ada");
  assert.equal(person("agent"), null);
  assert.equal(person("Agent"), null);

  assert.equal(dateOf("2026-10-01"), "2026-10-01");
  assert.equal(dateOf("2026/10/01"), "2026-10-01");
  assert.equal(dateOf("2026.09.30"), "2026-09-30");
  assert.equal(dateOf("2026-11-10T08:15:00+08:00"), "2026-11-10");
  assert.equal(dateOf("2026-12-01 18:00"), "2026-12-01");
  assert.equal(dateOf("2026-12-13 9:05 PM"), "2026-12-13");
  assert.equal(dateOf(new Date("2026-11-05T00:00:00.000Z")), "2026-11-05");
  assert.equal(dateOf("11/10/2026"), null);
  assert.equal(dateOf("2026-02-30"), null);
  assert.equal(dateOf("0000-01-01"), null);
  assert.equal(dateOf("2026-12-13 to 2026-12-20"), null);
  assert.equal(dateOf("2026-12-14 (on the train)"), null);
  assert.equal(dateOf("2026-10/01"), null);
  assert.equal(dateOf(20261001), null);

  assert.equal(pageType("meeting"), "Meeting");
  assert.equal(pageType("#Research"), "Research");
  assert.equal(pageType("adr"), null);

  assert.equal(agentLabel("claude-code:claude-opus-5-6"), "Claude Code · Opus 5.6");
  assert.equal(agentLabel("claude:opus-5.5"), "claude · opus-5.5");
  assert.equal(agentLabel("pi:gemini-4-neon"), "Pi · Neon");
  assert.equal(agentLabel("pi:gpt-6.3"), "Pi · GPT-6.3");
  assert.equal(agentLabel("codex:orchestrator"), "Codex");
  assert.equal(agentLabel("Pi · Opus 5.6"), "Pi · Opus 5.6");
  assert.equal(agentLabel("agy:deepseek-v3.2-flash"), "Antigravity · DeepSeek V3.2 Flash");
  assert.equal(agentLabel("  "), null);
  assert.equal(agentLabel("bad\nline"), null);
  assert.equal(agentLabel("<% tp.user %>"), null);
  assert.equal(agentLabel("x".repeat(201)), null);

  assert.equal(tagText("##Idea "), "Idea");
  assert.equal(tagKey("#Cafe\u0301"), "caf\u00e9");
  assert.equal(hasTemplate("<% tp.date.now() %>"), true);
  assert.equal(hasTemplate("{{date}}"), true);
  assert.equal(hasTemplate("plain"), false);

  assert.equal(isDrawing("Sketches/Flow.excalidraw.md", []), true);
  assert.equal(isDrawing("Notes/Flow.md", ["excalidraw-plugin"]), true);
  assert.equal(isDrawing("Notes/Flow.md", ["tags"]), false);

  assert.equal(boardKindOf("Team/Alice (@alice)/个人看板.md"), "personal-board");
  assert.equal(boardKindOf("Team/Alice (@alice)/任务与待办.md"), "personal-tasks");
  assert.equal(boardKindOf("Team/Alice (@alice)/已完成任务 2026 Q4.md"), "personal-tasks");
  assert.equal(boardKindOf("Notes/Page.md", { orbit_kind: "personal-board" }), "personal-board");
  assert.equal(boardKindOf("Notes/Page.md", { orbit_kind: "document-task" }), null);
});
