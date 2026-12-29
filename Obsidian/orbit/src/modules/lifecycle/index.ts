import { digest, files, implement, Refusal, undo, type Eye, type Files, type Item, type Tx } from "../../kernel/index.ts";
import { ensureFile, fileRegister, type FileRegister } from "../../contracts/document.ts";
import { archiveNote, deleteNote, lifecycleModule, moves, receipt, type Confirmation } from "../../contracts/lifecycle.ts";
import { reference, type Action, type References } from "../../contracts/reference.ts";

const expected = ["task", "comment", "decision", "review", "message", "card", "citation", "attachments"];
const changed = () => new Refusal("changed", { en: "The note or its linked records changed. Review the preview again.", zh: "笔记或关联记录已更改，请重新预览。" });

async function proof(vault: Files, path: string) {
  const before = vault.get(path);
  if (!before || before.folder || before.path !== path) throw changed();
  const hash = digest(await vault.read(path));
  const after = vault.get(path);
  if (before.changed !== after?.changed || before.bytes !== after.bytes) throw changed();
  return `${hash}:${before.bytes}:${before.changed}`;
}

function target(vault: Files, path: string, action: Action) {
  if (!/\.md$/i.test(path) || /[\\\0]/.test(path) || path.split("/").some(part => !part || part.startsWith(".") || /^(?:archives?|archived|归档|private|私人|私有|Collaboration|Orbit)$/i.test(part)))
    throw new Refusal("invalid", { en: "Select a note outside the archive and protected folders.", zh: "请选择归档和受保护文件夹之外的笔记。" });
  if (action === "delete") return "";
  const to = "Archive/" + path;
  if (vault.get(to)) throw new Refusal("conflict", { en: "A file already exists at the archive destination.", zh: "归档目标位置已有文件。" });
  return to;
}

export default implement(lifecycleModule, async context => {
  const register = await new Promise<FileRegister>((resolve, reject) => {
    const stop = context.items(fileRegister, items => {
      stop();
      if (items[0]) resolve(items[0].load());
      else reject(new Refusal("off", fileRegister.name!));
    });
  });
  let sources: readonly Item<Record<never, never>, References>[] = [];
  await new Promise<void>(ready => context.items(reference, items => { sources = items; ready(); }));

  async function preview(path: string, action: Action, eye: Eye) {
    const vault = context.use(files);
    const destination = target(vault, path, action);
    const available = sources;
    const [evidence, providers] = await Promise.all([proof(vault, path), Promise.all(available.map(item => item.load()))]);
    const keys = register.keysOf(path);
    const unknown = expected.filter(name => !available.some(item => item.module === name));
    const entries = providers.flatMap(get => get(keys, eye, action)).sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    const records = entries.map(({ id, title, keep }) => ({ id, title, keep }));
    const expect = entries.flatMap(entry => entry.revisions);
    const stamp = digest(JSON.stringify([path, action, destination, evidence, keys, unknown, records, expect]));
    return { entries, evidence, answer: { destination, unknown, records, expect, stamp } };
  }

  const confirm = (action: Action) => ({
    look: ({ path }: Confirmation, eye: Eye) => preview(path, action, eye),
    do(tx: Tx, { path, stamp, keep = [] }: Confirmation, { entries, evidence, answer }: Awaited<ReturnType<typeof preview>>) {
      const left = new Set(keep);
      if (stamp !== answer.stamp || left.size !== keep.length || keep.some(id => !entries.some(entry => entry.id === id))) throw changed();
      const { file } = tx.do(ensureFile, { path });
      const chosen = entries.filter(entry => !entry.keep && !left.has(entry.id));
      for (const entry of chosen) entry.take(tx, action);
      const ticket = tx.create(moves, {
        file, path, action, destination: answer.destination, evidence, taken: chosen.map(entry => entry.id), state: "pending",
      });
      return { ticket };
    },
  });

  const results = new Map<string, "applied" | "cancelled">();
  return {
    gives: {
      "lifecycle.archive-dialog": async (screen, stay) => (await import("./dialog.ts")).show("archive", screen, stay),
      "lifecycle.delete-dialog": async (screen, stay) => (await import("./dialog.ts")).show("delete", screen, stay),
    },
    operations: {
      impact: async ({ path, action }, eye) => (await preview(path, action, eye)).answer,
      archiveNote: confirm("archive"),
      deleteNote: confirm("delete"),
      receipt(tx, { ticket }) {
        const state = results.get(ticket);
        if (!state || tx.need(moves, ticket).$.made.device !== context.device) throw changed();
        tx.change(moves, ticket, { state });
        return {};
      },
    },
    follows: {
      async move(event, caller) {
        if (event.by.person !== context.me || (event.operation !== archiveNote.id && event.operation !== deleteNote.id)) return;
        const row = event.now();
        if (!row || row.$.made.act !== event.act.act || row.state === "applied") return;
        const { path, destination, evidence, ticket } = row;
        const vault = context.use(files, caller);
        if (row.state === "pending") {
          if (row.$.last.act !== event.act.act || row.$.open.length) throw changed();
          let applied = !vault.get(path);
          if (!applied && (!destination || !vault.get(destination)) && await proof(vault, path) === evidence) {
            if (destination) applied = await vault.move(path, destination);
            else { await vault.trash(path); applied = !vault.get(path); }
          }
          results.set(ticket, applied ? "applied" : "cancelled");
          try { await caller.call(receipt, { ticket }); }
          finally { results.delete(ticket); }
          if (applied) return;
        }
        await caller.call(undo, { act: event.act.act });
      },
    },
  };
});
