import { digest, files, implement, Refusal, type Eye, type Files, type Item, type Tx } from "../../kernel/index.ts";
import { ensureFile, fileRegister, type FileRegister } from "../../contracts/document.ts";
import { archiveNote, deleteNote, lifecycleModule, moves, receipt, type Confirmation, type MoveState } from "../../contracts/lifecycle.ts";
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
  const base = "Archive/" + path;
  for (let i = 0; i < 1000; i++) {
    const to = i ? base.slice(0, -3) + " " + i + base.slice(-3) : base;
    if (!vault.get(to)) return to;
  }
  throw new Refusal("conflict", { en: "No free archive name was found.", zh: "找不到可用的归档文件名。" });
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

  const results = new Map<string, { state: MoveState; destination: string }>();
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
        const outcome = results.get(ticket);
        if (!outcome || tx.need(moves, ticket).$.made.device !== context.device) throw changed();
        tx.change(moves, ticket, outcome);
        return {};
      },
      result({ ticket }, eye) {
        const row = eye.get(moves, ticket);
        if (!row) throw new Refusal("missing", { en: "This note change is not here.", zh: "找不到这次笔记操作。" });
        return { state: row.state, destination: row.destination, act: row.$.made.act };
      },
    },
    follows: {
      async move(event, caller) {
        if (event.by.person !== context.me || (event.operation !== archiveNote.id && event.operation !== deleteNote.id)) return;
        const row = event.now();
        if (!row || row.$.made.act !== event.act.act || !["pending", "retrying"].includes(row.state)) return;
        const { path, ticket, evidence, action } = row;
        if (row.$.open.length || path !== event.set.path || evidence !== event.set.evidence || action !== event.set.action) throw changed();
        const vault = context.use(files, caller);
        const save = async (state: MoveState, destination: string) => {
          results.set(ticket, { state, destination });
          try { await caller.call(receipt, { ticket }, { key: JSON.stringify([state, destination]) }); }
          finally { results.delete(ticket); }
        };
        const attempt = async (): Promise<MoveState> => {
          if (!vault.get(path)) {
            if (action === "delete") return "applied";
            return vault.get(row.destination) && await proof(vault, row.destination) === evidence ? "applied" : "changed";
          }
          if (await proof(vault, path) !== evidence) return "changed";
          if (action === "delete") {
            await vault.trash(path);
            if (!vault.get(path)) return "applied";
          } else {
            const destination = target(vault, path, action);
            if (destination !== row.destination) {
              await save(row.state, destination);
              if (await proof(vault, path) !== evidence) return "changed";
            }
            if (await vault.move(path, destination)) return "applied";
          }
          return "blocked";
        };
        let outcome: MoveState;
        try { outcome = await attempt(); }
        catch (error) {
          if (caller.signal.aborted) throw error;
          if (error instanceof Refusal && error.code === "changed") outcome = "changed";
          else if (row.state === "retrying") outcome = "blocked";
          else {
            await save("retrying", event.now()!.destination);
            throw error;
          }
        }
        if (outcome === "blocked" && row.state === "pending") {
          await save("retrying", event.now()!.destination);
          throw new Refusal("busy", { en: "The note could not be moved. Retrying.", zh: "无法移动笔记，正在重试。" });
        }
        await save(outcome, event.now()!.destination);
      },
    },
  };
});
