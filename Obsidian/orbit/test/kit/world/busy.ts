import { Orbit } from "../../../src/kernel/index.ts";
import { changeTask, createTask } from "./contracts/tasks.ts";
import { commentToTask, postComment } from "./contracts/comments.ts";
import { modules } from "./modules/index.ts";
import { host, setup } from "./platform/desktop/node.ts";

const [vault, local] = process.argv.slice(2) as [string, string];
const orbit = await Orbit.open(host(vault, local), modules, setup(vault));
await orbit.caughtUp();
const say = (line: string): void => { process.stdout.write(`${line}\n`); };
for (let i = 0; ; i++) {
  const { out: { id } } = await orbit.me.call(postComment, { on: "page:x", text: `Remark ${i}` });
  const { out: { task } } = await orbit.me.call(commentToTask, { id });
  say(`linked ${id} ${task}`);
  await orbit.me.call(changeTask, { id: task, status: "done" });
  say(`done ${task}`);
  await orbit.me.call(createTask, { title: `Loose ${i}` });
  if (i % 5 === 4) await orbit.store.saveNow();
}
