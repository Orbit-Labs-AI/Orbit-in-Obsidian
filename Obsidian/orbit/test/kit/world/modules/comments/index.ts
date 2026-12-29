import { commentPart, comments, settleWithTask } from "../../contracts/comments.ts";
import { createTask } from "../../contracts/tasks.ts";
import { implement } from "../../../../../src/kernel/index.ts";

export default implement(commentPart, context => {
  context.live(comments, { where: one => !one.solved }, () => {});
  return {
    operations: {
      postComment(tx, { private: mine, ...values }) {
        const parent = values.answers ? tx.need(comments, values.answers) : undefined;
        return { id: tx.create(comments, values, { private: mine ?? parent?.$.private ?? false }) };
      },
      solveComment(tx, { id, solved }) { tx.change(comments, id, { solved }); },
      reactToComment(tx, { id, mood }) { tx.change(comments, id, { mood: { [tx.by.person]: mood ?? null } }); },
      commentToTask(tx, { id }) {
        const comment = tx.need(comments, id);
        const { id: task } = tx.do(createTask, { title: comment.text.slice(0, 300), private: comment.$.private });
        tx.change(comments, id, { task });
        return { task };
      },
      settleWithTask(tx, { task }) {
        for (const one of tx.all(comments)) if (one.task === task && !one.solved) tx.change(comments, one.id, { solved: true });
      },
    },
    follows: {
      async solveWithTask({ id }, speaker) { await speaker.call(settleWithTask, { task: id }); },
    },
  };
});
