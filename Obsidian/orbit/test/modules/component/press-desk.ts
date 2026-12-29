import { acts, addRow, blockDrafts, componentModule, type DraftKey, type FormDraft, type PressHands, type PressOutcome, type ReadyAct, type TableAt } from "../../../src/contracts/component.ts";
import type { ManagedNotes } from "../../../src/contracts/docmodel.ts";
import { collection, contract, give, implement, key, offer, operation, shape, text, writes, type Module, type NotePress, type Setup } from "../../../src/kernel/index.ts";
import { Presses } from "../../../src/modules/component/press.ts";
import { placeFor } from "../../../src/modules/component/world.ts";
import { parse } from "../../../src/shared/markdown/parser.ts";
import { hash } from "../../../src/shared/markdown/units.ts";
import { screens } from "../../../src/ui/host.ts";
import { presses } from "../../../src/ui/shell/press.ts";
import { World } from "../../kit/world/world.ts";
import { Desk } from "../docmodel/desk.ts";
import { MemoryPages, type Moment } from "../docmodel/pages.ts";

export const PAGE = "Birds.md", FORM = "```orbit\nform: Seen\ndoes: component.add-row\n```\n";
export const TEXT = `# Birds\n\n## Red\n\n| Species | Count |\n| --- | --- |\n| Godwit | 1 |\n\n${FORM}\n## Blue\n\n> | Species | Count |\n> | --- | --- |\n> | Knot | 7 |\n\n${FORM}\nEnd.\n`;
export const row = { Species: "Dunlin", Count: "2" }, LINE = "| Dunlin | 2 |";
export const count = (text: string, part = LINE) => text.split(part).length - 1;
type Cells = Readonly<Record<string, string>>;

const words = (en: string) => ({ zh: en, en }), same = { feature: "component.block", input: shape({ words: text(200) }), says: ({ words }: { words: string }) => words } as const;
export const ballots = collection({ id: "sample.ballots", feature: "component.block", key: { key: key("ballot") }, fields: { words: text(200) } });
/** Three acts like those of other modules: only a person does the first, the second leaves the vault, the third a plain change. */
export const vote = operation({ id: "sample.vote", does: "write", agent: "never", inNotes: true, name: words("Vote"), what: words("Vote"), writes: [writes(ballots, { create: true })], ...same });
export const publish = operation({ id: "sample.publish", does: "reach", agent: "may", inNotes: true, name: words("Publish"), what: words("Publish"), ...same });
export const jot = operation({ id: "sample.jot", does: "write", agent: "may", inNotes: true, name: words("Jot"), what: words("Jot"), writes: [writes(ballots, { create: true })], ...same });
export const published: string[] = [];
const of = contract({ id: "sample", name: words("Sample"), what: words("Sample"), collections: [ballots], operations: { vote, publish, jot }, gives: [vote, publish, jot].map(one => give(acts, { id: one.id, feature: "component.block", data: { operation: one, inputs: { words: { words: words("Words") } } } })) });
const sample: Module = { of, load: async () => ({ default: implement(of, () => ({ operations: {
  vote: (tx: any, { words }: any) => { tx.create(ballots, { words }); }, jot: (tx: any, { words }: any) => { tx.create(ballots, { words }); }, publish: { run: async ({ words }: any) => { published.push(words); } },
} }) as never) }) };

let given: Presses | undefined;
const component: Module = { of: componentModule, load: async () => ({ default: implement(componentModule, context => {
  const all = given = new Presses(context, () => undefined), nothing = () => {};
  return {
    alarms() { all.begin(); },
    operations: { ...all.operations, listKinds: () => ({ kinds: [], acts: [] }), checkBlocks: () => ({ blocks: [] }), getBlock: () => { throw new Error("not here"); }, toText: { run: () => { throw new Error("not here"); } } },
    gives: { "component.orbit": nothing, "component.old-access": nothing, "component.old-choice": nothing, "component.old-decision": nothing, "component.notes": (notes: ManagedNotes) => all.take(notes) },
  } as never;
}) }) };

/** Node marks only its own events as real, and the end of a signal is one. */
export function click(): Event {
  const end = new AbortController();
  let event: Event | undefined;
  end.signal.addEventListener("abort", one => { event = one; });
  end.abort();
  return event!;
}
export const hands = (more: Partial<PressHands> = {}): PressHands => ({ stands: async () => true, look: async () => { throw new Error("nobody should be asked"); }, ...more });

/** A desk with one note, two tables with a form each, and the way from a press to its effect. */
export class Bench extends Desk {
  constructor(pages = new MemoryPages(), more: readonly Module[] = []) { super(new World(), pages, true, [component, sample, ...more]); }
  override setup(): Setup {
    const base = super.setup(), pressed = presses(() => this.orbit.press());
    return { ...base, services: [...base.services!, offer(screens, { stay: (until: AbortSignal) => this.orbit.stay(this.orbit.me, until), pressed } as never)] };
  }
  now(path = PAGE): string { return this.pages.panes(path)[0]?.text ?? this.pages.files.get(path)!; }
  get file(): string { return this.pages.files.get(PAGE)!; }
  async ready(): Promise<Presses> {
    await this.world.finish(this.orbit.part("component").start());
    await this.world.run();
    return given!;
  }
  /** The table no. `nth` as the frame names it when it draws a block: short names, good for the text that it reckoned the version from. */
  async table(nth = 0, path = PAGE) { return this.aim(nth, path); }
  aim(nth = 0, path = PAGE): TableAt & { head: NonNullable<TableAt["head"]>; columns: readonly string[] } {
    const tree = parse(this.now(path)), table = [...tree.blocks()].filter(block => block.kind === "table")[nth]!, head = table.children[0]!;
    return { file: path, since: hash(tree.text, 10), at: placeFor(tree, table), head: { at: placeFor(tree, head), text: tree.source(head) }, columns: head.children.map(cell => tree.plainText(cell).trim()) };
  }
  /** The form no. `nth` as the frame draws it, for the table no. `of`. A new `owner` is another drawing of the block. */
  async form(nth = 0, owner: object = {}, path = PAGE, of = nth): Promise<FormDraft> { return this.draw(await this.ready(), nth, owner, path, of); }
  draw({ drafts }: Presses, nth = 0, owner: object = {}, path = PAGE, of = nth): FormDraft {
    const tree = parse(this.now(path)), block = [...tree.blocks()].filter(one => one.kind === "code")[nth]!, table = this.aim(of, path);
    const asked = table.columns.map(name => ({ name, label: name, needed: false, as: "text" as const, most: 5_000 }));
    return drafts.at(owner, { note: path, tree, block, table: table.at, bound: { act: { does: addRow.id, with: {} }, name: addRow.name, asked, open: [], says: "" } });
  }
  type(form: FormDraft, values: Cells = row): Promise<void> { form.keep(values); return this.world.run() as Promise<never>; }
  act(does: { readonly id: string }, input: object, more: Partial<ReadyAct> = {}): ReadyAct {
    return { does: does.id, with: input as never, on: { file: PAGE, since: "v", at: "/a", text: "" }, says: does.id, ...more };
  }
  press(): NotePress { return { by: this.orbit.as({ person: "ada" }, "note"), press: this.orbit.press() }; }
  /** Fills the form and presses its button. */
  async submit(form: FormDraft, table: TableAt & { columns?: readonly string[] }, typed: Cells = row, by: PressHands = hands()): Promise<PressOutcome> {
    const presses = await this.ready();
    return this.world.finish(this.send(presses, form, table, typed, by));
  }
  /** The same without waiting for the world, for two at once. */
  send(presses: Presses, form: FormDraft, { columns: _, ...at }: TableAt & { columns?: readonly string[] }, typed: Cells = row, by: PressHands = hands()): Promise<PressOutcome> {
    return presses.press(this.act(addRow, { table: at, row: typed }), this.press(), { at: form, typed }, by);
  }
  get left() { return [...this.orbit.me.all(blockDrafts)].map(({ values, sent }) => [values["Species"] ?? values["Kind"], sent ? sent.asked ? "asked" : "sent" : "typing"]); }
  get drafts(): readonly DraftKey[] { return [...this.orbit.me.all(blockDrafts)].map(({ key }) => key); }
  /** The app is gone. What stood only in its editor is gone with it; the files stay. */
  async reopen(): Promise<void> {
    this.cut("power");
    const pages = new MemoryPages();
    for (const [path, text] of this.pages.files) pages.files.set(path, text);
    (this as { pages: MemoryPages }).pages = pages;
    await this.open();
    await this.ready();
  }
  /** From now on the app hangs at this moment of the next write, as if it were killed there. */
  dies(moment: Extract<Moment, "decided" | "replaced">): void {
    const { pages } = this, turn = pages.turn.bind(pages);
    pages.turn = ((path: string, origin: never, work: never, signal: AbortSignal) => {
      const before = pages.files.get(path)!;
      return (turn(path, origin, work, signal) as Promise<unknown>).then(answer => {
        if (pages.files.get(path) === before) return answer;
        if (moment === "decided") pages.files.set(path, before);
        return new Promise(() => {});
      });
    }) as never;
  }
}

export async function bench(note = TEXT): Promise<Bench> {
  const one = new Bench();
  one.pages.files.set(PAGE, note);
  await one.open();
  await one.ready();
  return one;
}
