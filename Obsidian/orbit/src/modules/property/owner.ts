import type { NoteRegion } from "../../contracts/docmodel.ts";
import { handovers, saveHandover } from "../../contracts/property.ts";
import { Refusal, type Caller, type Key, type Values } from "../../kernel/index.ts";
import type { PeoplePart } from "./parts.ts";
import { parse } from "../../shared/markdown/parser.ts";
import { editYaml } from "../../shared/markdown/yaml.ts";

/** Where it is read whose note this is, the first that stands there counts. The two old names say it in notes that were never tidied. */
export const ownerNames: readonly string[] = ["Owner", "orbit_owner", "orbit_author"];
const isOwner = (name: string) => ownerNames.includes(name);

/** The lines that say whose note it is. The whole head, if it is said in a way that belongs to no line, as in `{Owner: ada}` or with a name in escapes. */
export function ownerRegions(text: string): readonly NoteRegion[] {
  const head = /^---[ \t]*\n(?:.*\n)*?---[ \t]*(?=\n|$)/.exec(text)?.[0];
  if (!head) return [];
  const lines = parse(head).properties?.keys.filter(({ key }) => isOwner(key)) ?? [], read = editYaml(head, []);
  if (read.ok && read.keys.filter(isOwner).length > lines.length) return [{ from: 0, to: head.length }];
  return lines.map(({ from, to }) => ({ from, to }));
}

type Handover = Key<"handover">;
type Intent = Omit<Values<typeof handovers>, "done">;

export function handoverHistory() {
  const prepared = new Map<Handover, { caller: Caller; key: Handover; intent?: Intent }>();
  const fresh = (): Handover => `handover:${crypto.randomUUID()}`;

  const save: ReturnType<PeoplePart>["saveHandover"] = (tx, { handover }) => {
    const pending = prepared.get(handover);
    if (!pending || pending.caller.by.person !== tx.by.person || pending.caller.by.agent?.id !== tx.by.agent?.id)
      throw new Refusal("not-prepared", saveHandover.refuses["not-prepared"]);
    prepared.delete(handover);
    if (pending.intent) tx.create(handovers, { ...pending.intent, done: false }, { key: pending.key });
    else tx.change(handovers, pending.key, { done: true });
  };

  async function keep(caller: Caller, key: Handover, intent?: Intent) {
    const handover = fresh();
    prepared.set(handover, { caller, key, ...intent && { intent } });
    try { await caller.call(saveHandover, { handover }); }
    finally { prepared.delete(handover); }
  }

  return {
    save,
    async begin(caller: Caller, intent: Intent) {
      const key = fresh();
      await keep(caller, key, intent);
      return key;
    },
    complete: (caller: Caller, key: Handover) => keep(caller, key),
  };
}
