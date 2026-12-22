import { createClock } from "../../../orbit-testkit/clock.mjs";
import { createMemoryDisk } from "../../../orbit-testkit/disk.mjs";
import loader from "../../../orbit-testkit/loader.cjs";
import { describeApp, printsAs } from "../../../orbit-testkit/print.mjs";
import { createVault, createVaultClasses } from "../../../orbit-testkit/vault.mjs";

export const TRASH = "../Trash";
const RECORDS = ".orbit/records", JOURNAL = ".orbit/journal";
const uuid = number => "00000000-0000-4000-8000-" + String(number).padStart(12, "0");
const parentOf = path => path.slice(0, Math.max(0, path.lastIndexOf("/")));

export async function createWorld({ files = {}, clock = createClock(), disk = createMemoryDisk(files, { clock }), typed = new Map() } = {}) {
  const world = { disk, gate: disk.gate, typed };
  let time = null, vault = null;

  const writeWhole = async (path, value) => {
    await disk.fs.promises.mkdir(disk.at(parentOf(path)), { recursive: true });
    await disk.fs.promises.writeFile(disk.at(path + ".tmp"), JSON.stringify(value, null, 1));
    await disk.fs.promises.rename(disk.at(path + ".tmp"), disk.at(path));
  };
  const readAll = folder => (disk.exists(folder) ? disk.paths(folder).filter(path => path.endsWith(".json")).map(path => JSON.parse(disk.text(path))) : []);

  const open = async () => {
    time = clock.device();
    const classes = createVaultClasses(time), leaves = () => [...typed].map(([path, text]) => ({ view: { file: vault.getAbstractFileByPath(path), editor: { getValue: () => text } } }));
    vault = createVault(disk, { clock: time, classes });
    await vault.load();
    const app = world.app = printsAs({ vault, workspace: { iterateAllLeaves: visit => leaves().forEach(visit) } }, describeApp);
    world.vault = vault;
    world.fileManager = { renameFile: (file, to) => vault.rename(file, to), trashFile: file => vault.trash(file, true) };
    const sandbox = loader.createSandbox(classes, { builtins: disk.builtins(), globals: { ...time.globals(), ...disk.globals() } });
    const source = name => sandbox.source("orbit-collab-core/" + name + ".js");
    Object.assign(world, { steps: source("lifecycle-steps"), evidence: source("file-evidence"), records: source("lifecycle-records") });
    world.look = path => world.evidence.evidenceOf(app, path);
  };

  const place = async to => { if (parentOf(to) && !(await vault.adapter.exists(parentOf(to)))) await vault.adapter.mkdir(parentOf(to)); };
  const gone = async (path, to) => { if (await vault.adapter.exists(path) || (to && !(await vault.adapter.exists(to)))) throw new Error(path + " is still there"); };
  const recordOf = id => RECORDS + "/" + id + ".json";
  const own = (operation, item) => operation.id + "--" + item.id;

  world.host = {
    look: path => world.look(path),
    freePlace: async path => { for (let number = 1; ; number += 1) { const free = number > 1 ? path.replace(/(\.[^./]+)?$/, " " + number + "$1") : path; if (!(await vault.adapter.exists(free))) return free; } },
    copyOf: async ({ to }) => (await vault.adapter.exists(to) ? to : ""),
    placeOf: ({ path }) => path,
    isElsewhere: () => false,
    isOther: () => false,
    isLost: async () => true,
    isFree: async () => true,
    forget: async () => {},
    finish: async () => {},
    explain: ({ reason, error }) => reason || error.message,
    save: operation => writeWhole(recordOf(operation.id), operation),
    write: async (operation, item) => {
      const path = JOURNAL + "/" + own(operation, item) + ".json";
      if (!disk.exists(path)) await writeWhole(path, { by: operation.id, item: item.id });
      return own(operation, item);
    },
    take: async ({ path, to }, isRight) => {
      if (to) await place(to);
      const file = vault.getAbstractFileByPath(path);
      return world.evidence.takeInOneTurn(world.app, { path, to }, isRight, {
        mayGo: () => { if (!vault.getAbstractFileByPath(path)) throw new Error("Obsidian is still reading " + path); },
        go: async () => { world.wentWhileTyped ||= typed.has(path); await (to ? world.fileManager.renameFile(file, to) : world.fileManager.trashFile(file)); await gone(path, to); },
        putBack: async texts => {
          if (to) { await vault.rename(vault.getAbstractFileByPath(to), path); return; }
          for (const [at, data] of texts) { await place(at); await vault.createBinary(at, Uint8Array.from(data).buffer); }
        },
      });
    },
  };

  world.plan = async (action, { roots, attachments = [], items = [], belongs = {}, number = 1 }) => {
    const to = path => (action === "archive" ? "Archive/2026-12-23-x/" + path : "");
    const known = async path => ({ path, to: to(path), evidence: await world.look(path) });
    const plan = world.steps.planOf({
      roots: await Promise.all(roots.map(known)), attachments: await Promise.all(attachments.map(async path => ({ ...await known(path), choice: action }))),
      items: items.map(id => ({ kind: "decision", id, choice: action, step: action === "archive" ? "flag" : "purge", done: false, ref: "" })), belongs: new Map(Object.entries(belongs)), newId: () => uuid(900),
    });
    return world.records.createOperation({ id: uuid(number), action, actor: "alice", device: "alice-1", at: "2026-12-23T10:00:00.000Z", ...plan });
  };
  world.carry = async operation => {
    await world.host.save(operation);
    return (await world.steps.perform(world.steps.begin(operation), world.host)).operation;
  };
  world.apply = async (action, what) => world.carry(await world.plan(action, what));
  world.operations = () => readAll(RECORDS);
  world.resume = async () => {
    for (const operation of world.operations()) if (operation.state === "planned") await world.steps.perform(await world.steps.byFacts(operation, world.host), world.host);
  };
  world.again = async () => {
    for (const operation of world.operations()) if (operation.state === "partial") await world.steps.perform(await world.steps.byPerson(operation, world.host), world.host);
  };
  world.taken = () => readAll(JOURNAL).map(({ item }) => item).sort();
  world.textAt = path => disk.text(path);
  world.everywhere = () => [...disk.paths("").filter(path => !path.startsWith(".orbit/")), ...(disk.exists(TRASH) ? disk.paths(TRASH) : [])].map(path => disk.text(path));

  world.whileDown = () => {};
  world.end = () => { disk.end(); time.stop(); };
  world.restart = async () => {
    vault?.adapter.unwatch();
    world.end();
    disk.restart();
    typed.clear();
    await world.whileDown(world);
    await open();
  };
  world.dispose = () => { vault?.adapter.unwatch(); time.stop(); };
  await open();
  return world;
}
