import { composeModule, listWorks, moveBlocks, undoWork } from "../../../src/contracts/compose.ts";
import { getBlocks } from "../../../src/contracts/docmodel.ts";
import { noteLinks, type NoteLinks } from "../../../src/contracts/lifecycle.ts";
import { files, offer, type Files, type Module, type Of, type Setup } from "../../../src/kernel/index.ts";
import { World } from "../../kit/world/world.ts";
import { Desk } from "../docmodel/desk.ts";

export const old = "Source.md", target = "Destination.md", third = "Another.md";
export const passage = "Sediment and waves. ^coast";
export const initial = { [old]: "# Field notes\n\n" + passage + "\n\nAfter.\n", [target]: "# Report\n\nEnd.\n", [third]: "[[Source#^coast|See here]]\n" };
const module = { of: composeModule, load: () => import("../../../src/modules/compose/index.ts") };

export class MoveDesk extends Desk {
  constructor(extra: readonly Module[] = [], world = new World()) { super(world, undefined, true, [module, ...extra]); }
  incoming: string[] = [third];
  complete = true;
  readonly backlinks = new Map<string, readonly string[]>();
  trashed: (path: string) => void = () => {};
  override setup(): Setup {
    const base = super.setup(), desk = this;
    const links: NoteLinks = {
      get complete() { return desk.complete; },
      leads: link => [link, link + ".md"].find(path => this.pages.files.has(path)) ?? null,
      follow: () => null,
      write: path => path,
      markdown: path => this.pages.files.has(path) ? "[[" + path.replace(/\.md$/, "") + "]]" : null,
      usedBy: path => this.backlinks.get(path) ?? (path === old ? this.incoming : []), uses: () => [], watch: () => () => {},
    };
    const vault = (base.services!.find(([service]) => service === files)![1] as { for(): Files }).for();
    const withTrash = offer(files, { for: () => ({ ...vault, trash: async (path: string) => { this.pages.files.delete(path); this.trashed(path); } }) });
    return { ...base, services: [...base.services!.filter(([service]) => service !== files), withTrash, offer(noteLinks, links)] };
  }
  async begin(files: Readonly<Record<string, string>> = initial) {
    for (const [path, text] of Object.entries(files)) this.pages.files.set(path, text);
    await this.open();
    await this.world.finish(this.orbit.part("compose").start());
    await this.world.run();
    return this;
  }
  async selection(word = "Sediment"): Promise<Of<typeof moveBlocks.input>> {
    const { version, blocks } = await this.finish(this.orbit.me.call(getBlocks, { file: old }));
    return { file: old, blocks: [blocks.find(block => block.text.includes(word))!.at], since: version, to: target, leave: "nothing" };
  }
  transfer(input: Of<typeof moveBlocks.input>, key = "one") { return this.finish(this.orbit.me.call(moveBlocks, input, { key })); }
  texts() { return Object.fromEntries(this.pages.files); }
  list() { return this.finish(this.orbit.me.call(listWorks, {})); }
  undo(work: Of<typeof undoWork.input>["work"]) { return this.finish(this.orbit.me.call(undoWork, { work })); }
}
