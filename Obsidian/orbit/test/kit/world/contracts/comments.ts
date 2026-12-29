import { named, collection, contract, fact, flag, gift, key, long, maybe, operation, point, shape, text, type Type } from "../../../../src/kernel/index.ts";
import { completed, createTask, tasks } from "./tasks.ts";

const ref = text(200);
const words = text(20_000);

export const comments = collection({ id: "comments", feature: "comment.records", key: { id: key("comment") as Type<string> }, fields: {
  on: ref, text: words, answers: maybe(ref), quote: maybe(text(2000)), solved: maybe(flag()), task: maybe(ref), mood: named(text(16), 10000), page: long(200_000),
} });
export const posted = fact(comments, change => change.made);

export interface Section { readonly title: string; readonly place: number; count(on: string): number }
export const sections = point<Section>("detail.sections");

export const postComment = operation({
  name: "comments.post", does: "write", feature: "comment.post", words: { en: "Comment", zh: "评论" },
  input: shape({ on: ref, text: words, private: maybe(flag()), quote: maybe(text(2000)), answers: maybe(ref) }), output: shape({ id: ref }),
});
export const solveComment = operation({
  name: "comments.solve", does: "write", feature: "comment.solve", words: { en: "Resolve", zh: "解决" }, input: shape({ id: ref, solved: flag() }),
});
export const reactToComment = operation({
  name: "comments.react", does: "write", feature: "comment.react", words: { en: "React", zh: "回应" }, input: shape({ id: ref, mood: maybe(text(16)) }),
});
export const commentToTask = operation({
  name: "comments.toTask", does: "write", with: [createTask], feature: "comment.to-task", words: { en: "Make a task of it", zh: "转为任务" },
  input: shape({ id: ref }), output: shape({ task: ref }),
});

export const settleWithTask = operation({
  name: "comments.settle", does: "write", feature: "comment.solve-with-task", words: { en: "Resolve what a finished task came from", zh: "任务完成后解决其来源评论" }, input: shape({ task: ref }),
});

export const commentPart = contract({
  id: "comments", words: { en: "Comments", zh: "评论" },
  collections: [comments], reads: [tasks],
  operations: { postComment, solveComment, reactToComment, commentToTask, settleWithTask },
  follows: { solveWithTask: { fact: completed, from: "here", feature: "comment.solve-with-task" } },
  gives: [gift(sections, "comments.discussion", { title: "Discussion", place: 1, count: () => 0 }, "comment.section")],
});
