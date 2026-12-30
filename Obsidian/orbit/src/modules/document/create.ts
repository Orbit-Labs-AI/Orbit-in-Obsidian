import { noteMoments, type ManagedNotes } from "../../contracts/docmodel.ts";
import { createNote, documentModule, nameProblems, type FileRegister } from "../../contracts/document.ts";
import { getProperties, propertyModule, updatePeople } from "../../contracts/property.ts";
import { Refusal, type Context, type Implementation, type Speaker } from "../../kernel/index.ts";
import { localAttribution } from "./birth.ts";
import { noteNames } from "./names.ts";
import type { ScopeController } from "./scope.ts";

type Operations = Implementation<typeof documentModule>["operations"];

async function coauthors(turn: Speaker, path: string, authors: readonly string[], already: boolean, privateNote: boolean) {
  const wanted = [...new Set(authors)].filter(name => name !== turn.by.person);
  if (privateNote) return wanted;
  if (already && wanted.length) {
    try {
      const { out } = await turn.call(getProperties, { path });
      return wanted.filter(person => !out.people?.authors?.includes(person));
    } catch (error) {
      if (!(error instanceof Refusal)) throw error;
      return wanted;
    }
  }
  const missed: string[] = [];
  for (const person of wanted) {
    try {
      const { out } = await turn.call(updatePeople, { path, authors: { add: [person] } });
      if (!out.people?.authors?.includes(person)) missed.push(person);
    } catch (error) {
      if (!(error instanceof Refusal)) throw error;
      missed.push(person);
    }
  }
  return missed;
}

export function newNotes(context: Context, scope: ScopeController, register: FileRegister, shared: (path: string) => boolean) {
  const { birth, record } = localAttribution(context, scope, shared, propertyModule);
  const check = noteNames(context, scope, register);
  const door = Promise.withResolvers<ManagedNotes>();
  const first = Promise.withResolvers<() => Promise<unknown>>();
  const stop = context.items(noteMoments, ([item]) => first.resolve(async () => {
    if (!item) throw new Refusal("off", noteMoments.name!);
    await item.load();
  }));
  const model = first.promise.finally(stop);

  const operations: Pick<Operations, "checkName" | "createNote"> = {
    async checkName(input, eye) {
      const { path, problem } = await check(input, eye);
      return { path, problem };
    },
    createNote: {
      run(input, turn) {
        return context.work.run({ keys: ["document:new"], lane: "now", from: turn }, async () => {
          const checked = await check(input, turn, input.key !== undefined);
          if (checked.problem !== null) throw new Refusal(checked.problem, nameProblems[checked.problem]);
          await (await model)();
          const notes = await door.promise;
          const made = await notes.create({ path: checked.path, text: input.text ?? "", key: input.key }, { operation: createNote, input, turn })
            .catch(error => {
              if (error instanceof Refusal && error.code === "exists") throw new Refusal("taken", nameProblems.taken);
              throw error;
            });
          if (!made.already) checked.made();
          const { path } = made;
          const credited = !made.already && await record(path, (input.text ?? "").replace(/\r\n?/g, "\n"), turn, input.creditMe);
          const authors = context.workspace.kind === "team" ? input.authors ?? [] : [];
          const missed = await coauthors(turn, path, authors, made.already, authors.length > 0 && register.privacy(path, turn) === "private");
          const version = credited || (!made.already && authors.length > missed.length)
            ? (await notes.read({ file: path }, turn)).version
            : made.version;
          return { path, version, missed };
        });
      },
    },
  };
  return { operations, receive: door.resolve, birth };
}
