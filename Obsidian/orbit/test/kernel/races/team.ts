import { createComment } from "../../../src/contracts/comment.ts";
import { ensureFile, type FileKey } from "../../../src/contracts/document.ts";
import { privateFolder } from "../../../src/contracts/guard.ts";
import { updateSettings, type Setup } from "../../../src/kernel/index.ts";
import { modules } from "../../../src/modules/index.ts";
import { merge } from "../../../src/shared/merge/index.ts";
import { Hub, type Kind } from "../../kit/world/carriers.ts";
import { World, type Cut } from "../../kit/world/world.ts";
import { VaultDevice } from "../../modules/document/harness.ts";
import { taskModules } from "../../modules/task/fixture.ts";

export const minutes = "Minutes.md";
const blank = "# Minutes\n\n## Ann\n\n## Bob\n";
const parts = [...taskModules, ...modules.filter(m => ["comment", "decision", "guard"].includes(m.of.id))];

export class Desk extends VaultDevice {
  override setup(): Setup {
    return { ...super.setup(), workspace: { kind: "team", name: "Press" } };
  }

  override async open() {
    const orbit = await super.open();
    for (const part of ["guard", "decision", "comment"]) await this.world.finish(orbit.part(part).start());
    return orbit;
  }

  async restart(cut: Cut) {
    this.cut(cut);
    this.orbit.host.clock.wait = this.clock.wait;
    await this.close();
    await this.open();
  }

  comment(file: FileKey, text: string) {
    return this.orbit.me.call(createComment, { on: { item: file }, text });
  }
}

export async function team(seed: number, size: number, lastWins = false) {
  const world = new World(seed);
  const hub = new Hub(world, (base, ours, theirs) => lastWins ? ours : merge("note", { base, ours, theirs }).text);
  const desks = ["ann", "bob", "ann"].slice(0, size).map(person => new Desk(world, parts, person));
  const first = desks[0]!;
  const meet = async (desk: Desk, kind: Kind) => {
    await world.finish(hub.meet(desk, kind));
    const text = desk.disk.peek(minutes)!;
    if (await desk.vault.service.read(minutes) !== text) desk.vault.edit(minutes, text, { is: "other" });
    await world.finish(desk.orbit.still());
  };
  let file: FileKey;
  for (const desk of desks) {
    desk.vault.seed(minutes, blank);
    if (desk === first) desk.disk.put(minutes, blank);
    else await world.finish(hub.meet(desk, "git"));
    await desk.open();
    if (desk === first) {
      desk.orbit.setRole("maintainer");
      await world.finish(desk.orbit.me.call(updateSettings, { for: "team", set: { [privateFolder.id]: "Diary" } }));
      file = (await world.finish(desk.orbit.me.call(ensureFile, { path: minutes }))).out.file;
      await meet(desk, "git");
    }
  }
  const close = async () => {
    for (const desk of desks) await desk.close();
  };
  return { world, desks, hub, meet, file: file!, close };
}
