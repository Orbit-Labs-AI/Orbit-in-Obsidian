import { pastFirstPage } from "../hand.ts";
import { installInto } from "../walk-kit.ts";
import { person, previous } from "./kit.ts";

const it = await person("upgrade", {});
const description = "Bring 40 copies";
await it.all(async () => {
  it.install(previous());
  await it.start(true);
  await pastFirstPage(it.hand);
  await it.call("task.create", { title: "Print the harbour guide", description });
  const hasTask = async () => Object.values((await it.state()).words!).includes(description);
  await it.until("the previous package saved the task", hasTask);
  await it.session.quit();
  await installInto(it.session.root, it.session.vault);
  for (const phase of ["after the update", "after reopening"]) {
    await it.start();
    await it.until("the task survives " + phase, hasTask);
    it.errors(phase);
    await it.session.quit();
  }
});
