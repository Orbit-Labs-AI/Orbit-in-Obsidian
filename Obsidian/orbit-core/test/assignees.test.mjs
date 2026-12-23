import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { discussionTopics } = require("../comments/comment-topics.js");

const task = people => ({ id: "t1", kind: "task", nativeKind: "todo", heads: ["h"], conflicts: {}, values: { title: "Check", owner: "bob", status: "todo" }, source: { path: "Notes/Plan.md", text: "- [ ] Check" }, ...people });
const comment = { id: "c1", kind: "comment", heads: ["h"], conflicts: {}, history: [{ at: "2026-12-20T08:00:00.000Z" }], values: { owner: "bob", text: "Done?", taskId: "t1" } };
const topics = (people, member) => discussionTopics({ tasks: [task(people)], comments: [comment], actor: "dave" }, { member });

describe("the discussion of a to-do", () => {
  const waiting = { assignees: [], waiting: ["dave"] };

  it("is among those of its assignees and of the members who wait for the page's new owner", () => {
    for (const people of [{ assignees: ["dave"] }, waiting]) for (const member of ["@me", "dave"]) {
      assert.deepEqual(topics(people, member).map(topic => topic.relevance), [["assignee"]], JSON.stringify([people, member]));
    }
    assert.deepEqual(topics(waiting, "erin"), []);
  });

  it("counts a member who waits neither as its assignee nor as one who may close it", () => {
    const [topic] = topics(waiting, "@unassigned");
    assert.deepEqual([topic.participants, topic.responsible], [[], ["bob"]]);
  });
});
