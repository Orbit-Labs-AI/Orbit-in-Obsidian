import { accessReads, noteLock, protectPlace, type AccessReads, type NoteLock } from "../../../src/contracts/access.ts";
import { maintainers } from "../../../src/contracts/maintainers.ts";
import { patchNote } from "../../../src/contracts/docmodel.ts";
import { contract, implement, offer, pages, type AnyOperation, type By, type Call, type Module, type Of, type Operation, type Options, type Origin, type Setup } from "../../../src/kernel/index.ts";
import { modules } from "../../../src/modules/index.ts";
import { createTestServices, type TestServicesKit } from "../../kit/services/index.ts";
import { Device, World } from "../../kit/world/world.ts";
import { MemoryPages } from "../docmodel/pages.ts";

export const AGENT = { id: "alphaino" } as NonNullable<By["agent"]>;
interface HomeOptions { readonly person?: string; readonly team?: boolean; readonly more?: readonly Module[]; readonly only?: readonly string[]; readonly world?: World; readonly lock?: NoteLock }

/** A vault with the real modules on the real kernel: files, notes and one person with his agent. */
export class Home extends Device {
  readonly kit: TestServicesKit;
  readonly pages = new MemoryPages();
  readonly isTeam: boolean;
  readonly lock: NoteLock | undefined;
  reads!: AccessReads;

  constructor(texts: Readonly<Record<string, string>>, { person = "me", team = false, more = [], lock, only = ["access", "document", "docmodel", "guard"], world = new World() }: HomeOptions = {}) {
    const kit = createTestServices({ clock: new Device(world, []).clock, person });
    const watcher: Module = { of: contract({ id: "watcher" }), load: async () => ({ default: context => { context.items(accessReads, items => { void items[0]?.load().then(code => { this.reads = code; }); }); return {}; } }) };
    const supplied = more.some(({ of }) => of.gives?.some(gift => gift.to === maintainers));
    const parts = modules.filter(one => only.includes(one.of.id)).map(part =>
      supplied && part.of.id === "guard" ? { ...part, of: { ...part.of, gives: (part.of.gives ?? []).filter(gift => gift.to !== maintainers) } } : part);
    super(world, [...kit.modules, ...parts, watcher, ...more], person);
    this.kit = kit;
    this.isTeam = team;
    this.lock = lock;
    for (const [path, text] of Object.entries(texts)) { kit.files.seed(path, text); this.pages.files.set(path, text); }
  }
  override setup(): Setup {
    const base = super.setup();
    return this.kit.setup({ ...base, ...(this.isTeam && { workspace: { kind: "team", name: "Press" } }), services: [...base.services!, offer(pages, this.pages), ...this.lock ? [offer(noteLock, this.lock)] : []] });
  }
  override async open() {
    const orbit = await super.open();
    await this.world.finish(this.kit.attach(orbit));
    for (const id of ["guard", "watcher"]) await this.world.finish(orbit.part(id).start());
    await this.world.run();
    return orbit;
  }
  get agent() { return this.orbit.as({ person: this.person, agent: AGENT }, "agent"); }
  finish<T>(call: Call<T, never>) { return this.world.finish(call.then(({ out }) => out)); }
  /** By a press of the person in the window. */
  press<I, O>(operation: Operation<I, O, never>, input: NoInfer<I>, options: Options = {}) { return this.world.finish(this.orbit.me.call(operation, input, { press: this.orbit.press(), ...options })); }
  protect(path: string, set: Omit<Of<typeof protectPlace.input>, "path">) { return this.press(protectPlace, { path, ...set }); }
  /** What happens when somebody writes a line at the end of a note: null, or the code of the refusal. */
  async write(file: string, by: "agent" | "me" = "agent", text = "One more line.") { return this.codeOf((by === "me" ? this.orbit.me : this.agent).call(patchNote, { file, edits: [{ do: "insert", text }] })); }
  async codeOf(call: PromiseLike<unknown>): Promise<string | null> { return this.world.finish(call).then(() => null, (error: { code?: string }) => error.code ?? String(error)); }
  offers(operation: AnyOperation, input: unknown) { return this.orbit.me.may(operation, input).yes; }
  async move(from: string, to: string, origin: Origin = { is: "other" }) {
    this.kit.files.rename(from, to, origin);
    for (const [path, text] of [...this.pages.files]) if (path === from || path.startsWith(from + "/")) { this.pages.files.delete(path); this.pages.files.set(to + path.slice(from.length), text); }
    this.kit.files.flush();
    await this.world.run();
  }
}
export async function home(texts: Readonly<Record<string, string>>, options?: HomeOptions) {
  const one = new Home(texts, options);
  await one.open();
  return one;
}
