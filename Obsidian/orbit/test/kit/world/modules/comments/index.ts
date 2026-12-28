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
        return { id: tx.add(comments, { ...values, mood: {} }) };
      } },
      solveComment: { do: (tx, { id, solved }) => tx.put(comments, id, { solved }) },
      reactToComment: { do(tx, { id, mood }) {
        const { [tx.by.person]: _, ...others } = tx.need(comments, id).mood;
        tx.put(comments, id, { mood: mood ? { ...others, [tx.by.person]: mood } : others });
      } },
      commentToTask: { do(tx, { id }) {
        const { id: task } = tx.do(createTask, { title: tx.need(comments, id).text.slice(0, 300) });
        tx.put(comments, id, { task });
        return { task };
      } },
      settleWithTask: { do(tx, { task }) {
        for (const one of tx.all(comments)) if (one.task === task && !one.solved) tx.put(comments, one.id, { solved: true });
      } },
    },
    follows: {
      async solveWithTask({ id }, speaker) { await speaker.call(settleWithTask, { task: id }); },
    },
  };
});
