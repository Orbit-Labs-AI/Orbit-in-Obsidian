import type { ManagedNotes } from "../../../../src/contracts/docmodel.ts";
import { ownScheme, propertyHost, propertyModule, teamScheme, type About } from "../../../../src/contracts/property.ts";
import { implement, type Caller, type Module, type Operation } from "../../../../src/kernel/index.ts";
import { fields } from "../../../../src/modules/property/fields.ts";
import { ownerRegions } from "../../../../src/modules/property/owner.ts";
import type { Desk, Rules } from "../../../../src/modules/property/parts.ts";
import { editYaml, type YamlOperation } from "../../../../src/shared/markdown/yaml.ts";
import { listOf, read } from "./read.ts";

type Asked = { readonly path: string; readonly [name: string]: unknown };
type Change = { readonly add?: readonly string[]; readonly remove?: readonly string[] };

/** The part of the fields in the real package, before the others are there: the kernel, docmodel, the shell and Obsidian are real, and only what the other parts do is stood in for. */
export const modules: readonly Module[] = [{ of: propertyModule, load: async () => ({ default: implement(propertyModule, context => {
  const door = Promise.withResolvers<ManagedNotes>(), inTeam = context.workspace.kind === "team", schemeOf = () => inTeam ? context.setting(teamScheme) : context.setting(ownScheme);
  const members = [{ key: context.me, name: "Ada Okafor", left: false }, { key: "ben", name: "Ben Lind", left: false }, { key: "marta", name: "Marta Silva", left: false }, { key: "gus", name: "Gus Nan", left: true }];
  fields({
    context, host: context.use(propertyHost), notes: door.promise, members: () => inTeam ? members : [], schemeOf, isLeftAlone: path => path.startsWith("Templates/"),
    rules: { read: ({ path, scheme }, values) => read(path, scheme, values) } as Pick<Rules, "read"> as Rules,
  } satisfies Desk);

  async function write<I extends Asked>(operation: Operation<I, About, any>, input: I, turn: Caller, sets: Readonly<Record<string, Change | string>>): Promise<About> {
    let after = {};
    await (await door.promise).write({ file: input.path, undo: "own step", make({ text }) {
      const now = editYaml(text, []), steps = Object.entries(sets).map(([key, change]): YamlOperation => {
        const before = now.ok ? listOf(now.values[key]) ?? [] : [];
        return { kind: "set", key, value: typeof change === "string" ? change : [...before.filter(one => !change.remove?.includes(one)), ...(change.add ?? []).filter(one => !before.includes(one))] };
      });
      const done = editYaml(text, steps);
      if (!done.ok) throw new Error(done.error.code);
      after = done.values;
      let from = 0, end = 0;
      while (from < Math.min(text.length, done.text.length) && text[from] === done.text[from]) from += 1;
      while (end < Math.min(text.length, done.text.length) - from && text.at(-1 - end) === done.text.at(-1 - end)) end += 1;
      return done.changed ? [{ from, to: text.length - end, insert: done.text.slice(from, done.text.length - end) }] : [];
    } }, { operation, input, turn });
    return read(input.path, schemeOf(), after);
  }
  const { updatePeople, updateProperties, handOver } = propertyModule.operations;
  return {
    operations: {
      ...Object.fromEntries(Object.entries(propertyModule.operations).map(([name, { id }]) => [name, { run() { throw new Error(`${id} is not built yet`); } }])),
      updatePeople: { run: (input: Asked, turn: Caller) => write(updatePeople as never, input, turn, { ...input["authors"] as object && { Author: input["authors"] as Change }, ...input["reviewers"] as object && { Reviewer: input["reviewers"] as Change } }) },
      updateProperties: { run: (input: Asked, turn: Caller) => write(updateProperties as never, input, turn, { Agent: input["agents"] as Change }) },
      handOver: { run: (input: Asked, turn: Caller) => write(handOver as never, input, turn, { Owner: input["to"] as string }) },
    },
    gives: { "property.notes": (notes: ManagedNotes) => door.resolve(notes), "property.owner": ownerRegions, "property.reads": { of: () => null }, "property.tidy-window": () => {} },
  } as never;
}) }) }];
