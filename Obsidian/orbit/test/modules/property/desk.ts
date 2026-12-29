import { accessModule } from "../../../src/contracts/access.ts";
import { docmodelModule, type ManagedNotes } from "../../../src/contracts/docmodel.ts";
import { propertyModule } from "../../../src/contracts/property.ts";
import { implement } from "../../../src/kernel/index.ts";
import type { Context, Implementation, Module, Setup } from "../../../src/kernel/index.ts";
import { ownerRegions } from "../../../src/modules/property/owner.ts";
import { World } from "../../kit/world/world.ts";
import { Desk } from "../docmodel/desk.ts";
import { sharedRegister } from "../document/harness.ts";

type Built = Implementation<typeof propertyModule>;
export type Doing = Built["operations"];
/** The parts that a test brings along; every other operation says that nobody has built it. */
export type Bring = (context: Context, notes: Promise<ManagedNotes>) => Partial<Doing>;

export function property(bring: Bring = () => ({})): Module {
  const unbuilt = Object.fromEntries(Object.entries(propertyModule.operations).map(([name, { id }]) => [name, { run() { throw new Error(`${id} is not built yet`); } }]));
  return {
    of: propertyModule,
    load: async () => ({ default: implement(propertyModule, context => {
      const door = Promise.withResolvers<ManagedNotes>();
      return {
        operations: { ...unbuilt, ...bring(context, door.promise) } as unknown as Doing,
        gives: { "property.notes": notes => door.resolve(notes), "property.owner": ownerRegions, "property.reads": { of: () => null }, "property.maintenance": () => {}, "property.tidy-window": () => {} },
      } satisfies Built;
    }) }),
  };
}

/** The real kernel, docmodel and contract of property, alone or in a team. */
export class PropertyDesk extends Desk {
  readonly kind: "solo" | "team";
  constructor(bring?: Bring, kind: "solo" | "team" = "solo", world = new World(), more: readonly Module[] = []) { super(world, undefined, true, [{ of: accessModule, load: () => import("../../../src/modules/access/index.ts") }, property(bring), ...(kind === "team" ? [sharedRegister] : []), ...more]); this.kind = kind; }
  override setup(): Setup { return { ...super.setup(), workspace: { kind: this.kind, name: "Lab" } }; }
  /** Opens it, and starts what a person would have started by then. */
  async start(texts: Readonly<Record<string, string>> = {}): Promise<this> {
    for (const [path, text] of Object.entries(texts)) this.pages.files.set(path, text);
    await this.open();
    for (const { id } of [docmodelModule, propertyModule]) await this.world.finish(this.orbit.part(id).start());
    await this.world.run();
    return this;
  }
  text(path: string): string { return this.pages.files.get(path)!; }
}
