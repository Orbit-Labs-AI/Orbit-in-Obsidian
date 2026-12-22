import { createObsidian } from "../obsidian.mjs";
import { contract, storeCases } from "../contracts/index.mjs";

const id = "11111111-1111-4111-8111-111111111111";
const path = "note.md";
const actor = () => "alice";

async function documents({ source, app }, write) {
  const { openTaskStore, taskStoreOf } = source("orbit-core/collab/document-store.js");
  const close = openTaskStore(app, { actor, device: () => id });
  const store = taskStoreOf(app);
  await store.whenReady();
  return { read: () => store.read(path).decisionId || undefined, write: () => write(store), close, expected: id };
}

const stores = {
  async journal({ source, vault }) {
    const { Journal } = source("orbit-core/collab/journal.js");
    const store = new Journal({ adapter: vault.adapter, actor, checkIgnore: async () => false });
    await store.refresh();
    return {
      read: () => store.get("member", actor())?.values.label,
      write: value => store.mutate("member", actor(), { label: value }),
      close: () => store.dispose(),
    };
  },
  documents: input => documents(input, store => store.saveDocument(path, { decisionId: id })),
  legacy: input => documents(input, async store => {
    const { adapter } = input.vault;
    const { place } = input.source("orbit-core/collab/store-layout.js");
    const folder = place("tasksDb") + "/2026-11";
    await adapter.mkdir(folder);
    const row = { schema: 1, eventId: id, kind: "doc-meta", op: "update", path, at: "2026-11-10T12:00:00.000Z", seq: 1, actor: actor(), device: id, patch: { decisionId: id } };
    await adapter.write(folder + "/alice--" + id + ".jsonl", JSON.stringify(row) + "\n");
    await store.reload();
  }),
  async history({ source, vault }) {
    const { HistoryStore } = source("orbit-collab-core/history-store.js");
    const { recordAt } = source("orbit-core/collab/store-layout.js");
    const store = new HistoryStore(vault.adapter);
    return {
      read: async () => (await store.query("task-1"))[0]?.note,
      async write(note) {
        const at = new Date(vault.clock.now()).toISOString();
        const file = recordAt("history", id, at);
        await vault.adapter.mkdir(file.slice(0, file.lastIndexOf("/")));
        const entry = { schema: 1, id, observedBy: actor(), at, action: "task-update-intent", actor: actor(), taskId: "task-1", before: [], after: [], note };
        await vault.adapter.write(file, JSON.stringify(entry));
        store.invalidate(file);
      },
      close: () => store.dispose(),
    };
  },
  async projects({ source, app }) {
    const { createProjectsStore } = source("orbit-core/projects/engine.js");
    const store = createProjectsStore({ app });
    store.setAccount("alice@team");
    await store.cardsReady();
    return {
      read: () => store.cp()?.cards.get("issue")?.card.title,
      write: title => store.putCard("issue", { title }),
      close: () => store.dispose(),
    };
  },
  async notifications({ source, disk }) {
    const { DeliveryStore } = source("orbit-notify/src/delivery-store.js");
    const initial = () => ({ schema: 3, actors: {} });
    const store = new DeliveryStore({ folder: disk.at("delivery"), initial, readData: initial, writeData: async () => {} });
    return {
      read: async () => (await store.load()).actors.alice?.cursor,
      write: cursor => store.save({ schema: 3, actors: { alice: { cursor } } }),
    };
  },
  async conflicts({ source, app, vault }) {
    const { ConflictStore } = source("orbit-sync/src/conflicts.js");
    const folder = "conflicts";
    const store = new ConflictStore({ app, conflictFolder: () => folder });
    return {
      async read() { await store.load(); return store.get(id)?.ours; },
      async write(ours) {
        await vault.adapter.mkdir(folder);
        await vault.adapter.write(folder + "/" + id + ".json", JSON.stringify({ schema: 1, id, path, kind: "text", ours }));
      },
    };
  },
  async cards({ source, vault }) {
    const { CardStore } = source("tweet-card/src/store.js");
    const file = ".obsidian/cards.json";
    let save;
    const store = new CardStore(await vault.readJson(file), () => { save = vault.adapter.write(file, store.serialize()); });
    return {
      read: () => store.toJSON().heights.card,
      write: () => { store.recordHeight("card", 120); return save; },
      close: () => store.dispose(), expected: 120,
    };
  },
};

contract("store", storeCases, Object.fromEntries(Object.entries(stores).map(([name, open]) => [name, async t => {
  const host = createObsidian({ files: { [path]: "---\nOwner: alice\n---\nbody" } });
  t.after(() => host.dispose());
  await host.start();
  await host.metadataCache.flush();
  return () => open({ ...host, source: host.sandbox().source });
}])));
