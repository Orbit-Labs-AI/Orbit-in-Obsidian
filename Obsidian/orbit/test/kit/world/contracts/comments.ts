import { named, collection, contract, event, flag, give, key, long, maybe, operation, point, shape, text, writes, type Type } from "../../../../src/kernel/index.ts";
import { called } from "./called.ts";
import { completed, createTask, tasks } from "./tasks.ts";

const ref = text(200);
const words = text(20_000);

export const comments = collection({ id: "comments", feature: "comment.records", key: { id: key("comment") as Type<string> }, fields: {
  on: ref, text: words, answers: maybe(ref), quote: maybe(text(2000)), solved: maybe(flag()), task: maybe(ref), mood: named(text(16), 10000), page: long(200_000),
} });
export const posted = event({ id: "comments.posted", feature: "comment.post", name: { en: "Comment posted", zh: "已发表评论" }, of: comments, is: "created" });

export interface Section { readonly title: string }
export const sections = point<Section>({ id: "detail.sections", feature: "detail.sections" });

export const postComment = operation({
  id: "comments.post", does: "write", agent: "may", feature: "comment.post", ...called("Comment", "评论"), writes: [writes(comments, { create: true })],
  input: shape({ on: ref, text: words, private: maybe(flag()), quote: maybe(text(2000)), answers: maybe(ref) }), output: shape({ id: ref }),
});
export const solveComment = operation({
  id: "comments.solve", does: "write", agent: "may", feature: "comment.solve", ...called("Resolve", "解决"), writes: [writes(comments, { fields: ["solved"] })], input: shape({ id: ref, solved: flag() }),
});
export const reactToComment = operation({
  id: "comments.react", does: "write", agent: "may", feature: "comment.react", ...called("React", "回应"), writes: [writes(comments, { fields: ["mood"] })], input: shape({ id: ref, mood: maybe(text(16)) }),
});
export const commentToTask = operation({
  id: "comments.toTask", does: "write", agent: "may", with: [createTask], feature: "comment.to-task", ...called("Make a task of it", "转为任务"), writes: [writes(comments, { fields: ["task"] })],
  input: shape({ id: ref }), output: shape({ task: ref }),
});

export const settleWithTask = operation({
  id: "comments.settle", does: "write", agent: "may", feature: "comment.solve-with-task", ...called("Resolve what a finished task came from", "任务完成后解决其来源评论"),
  writes: [writes(comments, { fields: ["solved"] })], input: shape({ task: ref }),
});

export const commentPart = contract({
  id: "comments", name: { en: "Comments", zh: "评论" },
  collections: [comments], reads: [tasks], events: [posted], points: [sections],
  operations: { postComment, solveComment, reactToComment, commentToTask, settleWithTask },
  follows: { solveWithTask: { event: completed, runs: "once", feature: "comment.solve-with-task" } },
  gives: [give(sections, { id: "comments.discussion", feature: "comment.section", data: { title: "Discussion" } })],
});
