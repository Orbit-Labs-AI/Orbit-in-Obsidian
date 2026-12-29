import { createElement } from "preact";
import type { Example } from "../../../../src/ui/component.ts";
import { Timeline, type TimelineStep } from "../../../../src/ui/parts/timeline/timeline.ts";

const sampleSteps: readonly TimelineStep[] = [
  { id: "dec:2", actor: "bob", actorName: "Bob", actorKind: "person", mark: "approve", kindLabel: ["通过", "Approved"], words: "Looks ready for release.", at: "2026-12-03T10:15:00.000Z", round: 2, counts: true },
  { id: "req:2", actor: "alice", actorName: "Alice", actorKind: "me", mark: "revise", kindLabel: ["改好了", "Revised"], words: "Clarified the rollout dates.", at: "2026-12-03T09:10:00.000Z", round: 2, counts: true, onOpen: () => {} },
  { id: "cmt:1", actor: "carol", actorName: "Carol", actorKind: "person", mark: "comment", kindLabel: ["评论", "Commented"], words: "Please double-check step 3.", at: "2026-12-02T16:40:00.000Z", round: 1, counts: true, onOpen: () => {} },
  { id: "dec:1", actor: "bob", actorName: "Bob", actorKind: "person", mark: "send-back", kindLabel: ["要求修改", "Requested changes"], words: "Add fallback instructions.", at: "2026-12-02T15:00:00.000Z", round: 1, counts: false },
  { id: "ver:1", actor: "agent:alphaino", actorName: "AlphainO", actorKind: "agent", mark: "version", kindLabel: ["修改了笔记", "Changed the note"], words: "Initial draft committed.", at: "2026-12-02T14:00:00.000Z", round: 0, counts: true },
];

export const examples: readonly Example[] = [
  { name: ["多轮审阅时间线", "Multi-round review timeline"], shows: ["rest"], draw: () => createElement(Timeline, { label: ["审阅时间线", "Review timeline"], steps: sampleSteps }) },
  { name: ["空时间线", "Empty timeline"], shows: ["empty"], draw: () => createElement(Timeline, { label: ["审阅时间线", "Review timeline"], steps: [] }) },
  { name: ["缺少部分来源的时间线", "Timeline with missing source"], shows: ["missing"], draw: () => createElement(Timeline, { label: ["审阅时间线", "Review timeline"], steps: sampleSteps.slice(0, 2), missing: [{ source: "Git", why: "Not available on this device" }] }) },
];
