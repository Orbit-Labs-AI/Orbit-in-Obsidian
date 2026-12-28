import { commentPart, comments, sections, settleWithTask } from "../../contracts/comments.ts";
import { createTask } from "../../contracts/tasks.ts";
import { implement } from "../../../../../src/kernel/index.ts";

export default implement(commentPart, context => {
  let open = 0;
  context.live(comments, { where: one => !one.solved }, rows => { open = rows.length; });
  context.give(sections, { title: "Open", place: 2, count: () => open });
  return {
    operations: {
      postComment: { do(tx, values) {
        if (values.answers) tx.need(comments, values.answers);
        return { id: tx.create(comments, values) };
      } },
      solveComment: { do: (tx, { id, solved }) => tx.change(comments, id, { solved }) },
      reactToComment: { do(tx, { id, mood }) {
        tx.change(comments, id, { mood: { [tx.by.person]: mood ?? null } });
      } },
      commentToTask: { do(tx, { id }) {
        const { id: task } = tx.do(createTask, { title: tx.need(comments, id).text.slice(0, 300) });
        tx.change(comments, id, { task });
        return { task };
      } },
      settleWithTask: { do(tx, { task }) {
        for (const one of tx.all(comments)) if (one.task === task && !one.solved) tx.change(comments, one.id, { solved: true });
      } },
    },
    follows: {
      async solveWithTask({ id }, speaker) { await speaker.call(settleWithTask, { task: id }); },
    },
  };
});
