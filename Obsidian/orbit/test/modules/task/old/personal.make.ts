import { createRequire } from "node:module";
import { writeFileSync } from "node:fs";
import Module from "node:module";
import { resolve } from "node:path";
import { seeded } from "../../../kit/world/world.ts";
import { anyNote, parseYaml, uuid } from "./old-build.ts";

const [, , checkout, count = "14", to = new URL("./personal-0.0.12.json", import.meta.url).pathname] = process.argv;
if (!checkout) throw new Error("Name a checkout of orbit-personal-v0.0.12: node personal.make.ts <folder> [stories] [file]");
const loader = Module as unknown as { _load(name: string, ...more: unknown[]): unknown }, load = loader._load;
loader._load = (name, ...more) => name === "obsidian" ? { TFile: class {}, normalizePath: (path: string) => path, parseYaml } : load.call(Module, name, ...more);
const { WorkspaceService } = createRequire(import.meta.url)(resolve(checkout, "Obsidian/orbit-personal/plugins/orbit-personal/src/workspace.js"));

const root = "Orbit/data/tasks", at = (hour: number) => new Date(Date.UTC(2026, 8, 1) + hour * 3_600_000).toISOString();
const full = (n: number, hour: number) => ({
  title: `Task ${n}`, description: "", status: "todo", priority: "none", due: "", labels: [] as string[], project: "", cycle: "", parentId: "", related: [], blockedBy: [], links: [], note: "Docs/Plan.md", rank: n, archived: false, createdAt: at(hour), updatedAt: at(hour),
});
function storyOf(seed: number) {
  const random = seeded(seed), below = (n: number) => Math.floor(random() * n), pick = <T>(all: readonly T[]) => all[below(all.length)]!;
  const files: Record<string, string[]> = { [`${root}/2026-09/local--a.jsonl`]: [], [`${root}/2026-09/local--b.jsonl`]: [], [`${root}/2026-10/local--a.jsonl`]: [] }, paths = Object.keys(files);
  for (let n = 1; n <= 2; n++) {
    const id = uuid(n), seen = paths.map(() => ({ rev: 1, values: full(n, n) }));
    files[paths[0]!]!.push(JSON.stringify({ schema: 1, op: "create", id, at: at(n), rev: 1, values: seen[0]!.values }));
    for (let step = 0; step < 6; step++) {
      const who = below(3), mine = seen[who]!, hour = n + 1 + below(seed % 7 ? 60 : 9_000), kind = below(8);
      if (kind === 0) files[paths[who]!]!.push(JSON.stringify({ schema: 1, op: "delete", id, at: at(hour), rev: mine.rev + 1 }));
      else {
        const change = pick([{ title: `Renamed ${step}` }, { status: pick(["done", "canceled", "in-progress"]) }, { labels: ["a", String(step)] }, { due: "2026-09-2" + step }, { archived: true, priority: "high" }, { description: `Words ${step}\n- [ ] step` }, { blockedBy: [uuid(1 + n % 3)] }, { rank: step + 0.5 }]);
        const stamp = kind === 1 ? at(Math.max(0, hour - 40)) : at(hour);
        mine.values = { ...mine.values, ...change, updatedAt: stamp } as typeof mine.values;
        mine.rev++;
        files[paths[who]!]!.push(JSON.stringify({ schema: 1, op: kind === 2 ? "create" : "update", id, at: at(hour), rev: mine.rev, values: mine.values, ...(kind === 3 ? {} : { changed: Object.keys(change) }) }));
      }
      if (below(2)) for (const other of seen) if (other.rev < mine.rev) { other.rev = mine.rev; other.values = mine.values; }
    }
  }
  return Object.fromEntries(paths.map(path => [path, files[path]!.join("\n") + (files[path]!.length ? "\n" : "")]));
}
async function read(files: Record<string, string>) {
  const adapter = {
    exists: async (path: string) => Object.hasOwn(files, path) || Object.keys(files).some(one => one.startsWith(path + "/")), read: async (path: string) => files[path],
    list: async (path: string) => path === root ? { folders: [`${root}/2026-09`, `${root}/2026-10`], files: [] } : { folders: [], files: Object.keys(files).filter(one => one.startsWith(path + "/")) },
  };
  const service = new WorkspaceService({ app: { vault: { adapter } }, deviceId: () => "a" });
  await service.loadDb();
  return Object.fromEntries([...service.dbRecords].sort(([a], [b]) => (a < b ? -1 : 1)).map(([id, record]: [string, { values: unknown }]) => [id, record.values]));
}
const cases = [];
for (let seed = 1; seed <= Number(count); seed++) { const files = storyOf(seed); cases.push({ files, tasks: await read(files) }); }
const idOfNote = new WorkspaceService({ app: { vault: {} } }).parseVaultFile({ path: "Docs/Plan.md", basename: "Plan" }, "---\norbit_kind: document-task\n---\nBody\n")[0].id;
const notes = Array.from({ length: Number(count) * 5 }, (_, seed) => {
  const text = anyNote(seed), service = new WorkspaceService({ app: { vault: {} } });
  return { text, boxes: service.parseVaultFile({ path: "Docs/Plan.md", basename: "Plan" }, text).map((one: any) => ({ id: one.id, title: one.values.title, status: one.values.status, line: one.source.line })) };
});
const { matchProject, normalizeProject } = createRequire(import.meta.url)(resolve(checkout, "Obsidian/orbit-personal/plugins/orbit-projects/src/bindings.js"));
const folders = ["Docs", "Docs/Maps", "docs/maps/A", "Café", "", "Docs"], paths = ["Docs/a.md", "docs/MAPS/a.md", "Docs/Maps/A/x.md", "Cafe\u0301/x.md", "Else/x.md", "Docs\\Maps\\a.md", "/Notes/x.md", "Docs/Mapsother/x.md"];
const bindings = Array.from({ length: Number(count) * 3 }, (_, seed) => {
  const random = seeded(seed + 1), rows = folders.map((folder, i) => ({ id: "p" + i, name: "P" + i, repo: "acme/p" + i, folder, isDefault: random() < 0.3 })).filter(() => random() < 0.6);
  return { rows, homes: paths.map(path => matchProject(rows.map(normalizeProject), path)?.id ?? null) };
});
const rows = (all: readonly unknown[]) => "[\n" + all.map(one => JSON.stringify(one)).join(",\n") + "\n]";
writeFileSync(to, `{"stories":${rows(cases)},"notes":${rows(notes)},"bindings":${rows(bindings)},"idOfNote":"${idOfNote}"}\n`);
