import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import type { Fields } from "../../../../src/kernel/index.ts";
import { seeded } from "../../../kit/world/world.ts";

export function assertOldValues(fields: Fields, values: Readonly<Record<string, unknown>>) {
  for (const field of Object.keys(values)) assert.ok(Object.hasOwn(fields, field), field);
  for (const [field, type] of Object.entries(fields)) {
    if (!Object.hasOwn(values, field)) {
      assert.ok(type.maybe || type.merges, field);
      continue;
    }
    const value = values[field];
    if (value !== null || !type.maybe) type.check(value, field);
  }
}

const require = createRequire(import.meta.url);
export const oldPages = require("../../../../../orbit-core/collab/personal-tasks.js");

export interface OldDbView {
  readonly id: string;
  readonly assignees: readonly string[];
  readonly values: Readonly<Record<string, unknown>>;
}
export interface OldTaskDb {
  toDbTask(item: { readonly data: Record<string, unknown>; readonly body?: string }, sourcePath: string): Record<string, unknown>;
  fromDbTask(record: Record<string, unknown>): OldDbView;
  readDbRecords(app: unknown, api: unknown): Promise<{ readonly records: Record<string, unknown>[] }>;
  migratePersonalTasks(app: unknown, api: unknown, options: { readonly dryRun: boolean; readonly rewriteSources?: boolean; readonly actor?: string; readonly device?: string }): Promise<{ readonly storePath: string; readonly newTasks: number }>;
}

export function oldTaskDb(): OldTaskDb {
  const code = readFileSync(new URL("./task-db-6dd65c0f31.cjs", import.meta.url), "utf8");
  const box: { exports: Record<string, unknown> } = { exports: {} };
  const load = (id: string): unknown => {
    if (id.includes("store-layout")) return { place: (key: string) => key === "tasksDb" ? "Collaboration/tasks-db" : "Collaboration/tasks", monthOf: (at?: string) => (at || "2026-12-01").slice(0, 7) };
    if (id.includes("personal-tasks")) return oldPages;
    if (id.includes("i18n")) return { t: (text: string) => text };
    throw new Error("Unexpected dependency of old task-db: " + id);
  };
  new Function("require", "module", "exports", code)(load, box, box.exports);
  return box.exports as unknown as OldTaskDb;
}

export function oldDbVault(pages: Map<string, string>, extra: Map<string, string> = new Map()) {
  const disk = new Map(extra), app = {
    vault: {
      getMarkdownFiles: () => [...pages.keys()].map(path => ({ path })),
      read: async (file: { path: string }) => pages.get(file.path) ?? "",
      modify: async (file: { path: string }, next: string) => { pages.set(file.path, next); },
      adapter: {
        list: async (dir: string) => {
          const prefix = dir ? dir + "/" : "", files: string[] = [], folders = new Set<string>();
          for (const path of disk.keys()) {
            if (!path.startsWith(prefix)) continue;
            const rest = path.slice(prefix.length), cut = rest.indexOf("/");
            if (cut < 0) files.push(path); else folders.add(prefix + rest.slice(0, cut));
          }
          return { files, folders: [...folders] };
        },
        read: async (path: string) => {
          const found = disk.get(path);
          if (found === undefined) throw new Error("ENOENT " + path);
          return found;
        },
        append: async (path: string, text: string) => { disk.set(path, (disk.get(path) ?? "") + text); },
        write: async (path: string, text: string) => { disk.set(path, text); },
        exists: async (path: string) => disk.has(path),
        mkdir: async () => {},
      },
    },
  };
  return { app, disk };
}
export const { scanMarkdown } = require("../../../../../orbit-core/collab/markdown.js");
export const { parseYaml } = require("../../../../../orbit-testkit/obsidian/yaml.mjs");
const { splitFrontmatter } = require("../../../../../orbit-core/markdown/frontmatter.js");
export const oldBindings = () => require("../../../../../orbit-projects/src/bindings.js");

export const path = "团队/林微 (@linwei)/任务与待办.md";
export const uuid = (n: number) => `30000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
export const old = (n: number, more: Record<string, unknown> = {}) => ({
  version: 1, id: uuid(n), title: `Print map ${n}`, status: "todo", owner: "linwei", assignees: ["linwei"], editors: [], permission: "team", priority: "none",
  createdAt: "2026-08-20T09:00:00.000Z", createdBy: "linwei", updatedAt: "2026-09-10T11:00:00.000Z", updatedBy: "linwei", ...more,
});
export const pageOf = (tasks: readonly { data: Record<string, unknown>; text?: string }[], before = "---\nOwner: linwei\norbit_kind: personal-tasks\n---\n\n# Tasks\n") =>
  tasks.reduce((raw, { data, text = "" }) => oldPages.appendTask(raw, data, text), before);

export const foreignProperties = [
  "tags: [a, b]\naliases:\n  - Plan", "banner:\n  url: a.png\n  y: 0.5", "position: {x: 1, y: 2}", "# my notes\ntags: a",
  "authors:\n  - name: Lin\n    mail: x", "grid:\n  - [1, 2]\n  - [3, 4]", "summary: a long line\n  goes on here", 'title: "Plan: part 2"',
  "source: https://example.org/a#b", 'created: "{{date}}"', "due:", "📅 day: 2026-01-01", "created: 2026-01-01T10:00:00", 'up: "[[Home]]"',
  "up: [[Home]]", "banner: open # check", '"banner:settings":\n  Owner: bea\n  orbit_permission: team', "summary: |\n  orbit_permission: team",
];
const withForeign = (seed: number, rows: string[]) => {
  const prop = foreignProperties[seed % foreignProperties.length]!;
  return (seed % 4 < 2 ? [prop, ...rows] : [...rows, prop]).join("\n");
};

const texts = [
  "", "One line.", "Two\n\nparagraphs", "- [ ] a step ^orbit-" + uuid(900) + "\n  - [x] below", "```md\n<!-- orbit-task:{\"id\":\"" + uuid(901) + "\"} -->\n<!-- orbit-content:end -->\n```", "- ```\n  a\n  ```\n\n~~~\n<!-- orbit-content:end -->\n<!-- orbit-task:end " + uuid(1) + " -->\n~~~",
  "> quote\n> ```\n> code", "```js\nnever closed", "## A heading\n\ntext <!-- a comment -->", "1. one\n   ```\n   in a list\n   ```\n2. two", "~~~~\n```\n~~~\n~~~~\nafter", "中文说明 🚀\n\n| a | b |\n| - | - |\n| 1 | 2 |", "  indented\n\ttab", "```inline``` text",
];
export function anyPage(seed: number, count = 8) {
  const random = seeded(seed), below = (n: number) => Math.floor(random() * n), pick = <T>(all: readonly T[]) => all[below(all.length)]!;
  const some = (most: number) => Array.from({ length: below(most) }, () => uuid(1 + below(count)));
  const tasks = Array.from({ length: count }, (_, i) => {
    const id = uuid(i + 1);
    return {
      text: pick(texts),
      data: old(i + 1, {
        status: pick(oldPages.STATUSES), priority: pick(["none", "low", "medium", "high", "urgent"]), title: pick(["Print the map", "画地图 🗺️", "a \"b\" <c> --> d", "Say [x] (y)"]) + " " + i,
        ...(below(2) && { due: "2026-09-2" + below(9) }), ...(below(2) && { labels: ["a", "长标签"] }), ...(below(3) === 0 && { project: pick(["Guide", "guide ", "Maps"]) }), ...(below(3) === 0 && { cycle: pick(["weekly", "Sprint 4"]) }),
        ...(below(3) === 0 && { parentId: uuid(1 + below(count)) }), blockedBy: some(3), related: [...new Set(some(3))].filter(one => one !== id), ...(below(3) === 0 && { links: ["Docs/a b.md"] }),
        ...(below(4) === 0 && { sourceId: uuid(800 + i), note: "Docs/Source.md", sourceHeading: "Plan", sourceBlock: "abc" }), ...(below(2) && { rank: below(1000) - 500.5 }), archived: below(5) === 0,
        permission: pick(["team", "participants", "owner"]), editors: below(2) ? ["maya"] : [],
      }),
    };
  });
  const front = withForeign(seed, ["Owner: linwei", "orbit_kind: personal-tasks"]);
  return { raw: pageOf(tasks, `---\n${front}\n---\n\n# Tasks\n`) as string, tasks, random, below, pick };
}

const rows = [
  "- [ ] Check the map", "- [x] Check the map", "* [-] dropped", "+ [/] half done", "1. [ ] numbered", "  - [ ] below", "- [ ] above\n    - [X] deeper ^abc", "- [ ] carried ^orbit-" + uuid(700), "- [ ] noted <!-- orbit-id:" + uuid(701) + " -->", "- [ ] going <!-- orbit-status:in-progress -->",
  "> - [ ] in a quote", "- plain", "Words.", "", "", "# Plan", "## Print ^head", "\n```md\n- [ ] an example\n```\n", "- [ ] 核对数据 🚀 📅 2026-09-25", "- [ ] long line\n  goes on here", "| a | b |", "\n<!--\n- [ ] hidden\n-->\n", "- [ ]", "- [ ] `code` and **bold**", "\n$$\nx\n$$\n",
];
export function anyNote(seed: number) {
  const random = seeded(seed), front = random() < 0.4 ? "---\nadded: 2026-08-20\ntags: [a, b]\n---\n" : "", used = new Set<string>();
  return front + Array.from({ length: 4 + Math.floor(random() * 14) }, () => rows[Math.floor(random() * rows.length)]!).filter(row => !row.includes("orbit-3") && !row.includes("orbit-id") || !used.has(row) && used.add(row)).join("\n") + "\n";
}

export const members = [{ login: "linwei", label: "Lin Wei", aliases: ["林微"] }, { login: "maya", label: "Maya" }, { login: "bea", label: "Bea" }, { login: "lin", label: "Lin Yu" }, { login: "wei", label: "Wei Yang" }];
const busy = [
  "@maya Check the map", "Check the map", "- [ ] @bea Check the map", "- [x] @bea Check the map", "## @linwei Print", "- @maya plain", "- [ ] @林微 核对 ⏫ 📅 2026-09-30", "- [ ] `@bea` says 🔽", "  - [ ] below @{Lin Wei}", "> @maya Check the map", "> - [ ] Check the map", "#decision Check the map",
  "- [ ] outer\n  - [ ] inner\n  goes on outside", "- [ ] outer\n  - [ ] inner", "- [ ] outer goes on outside", "- [ ] @all meet", "- [ ] [[Notes|@bea]] linked", "| @maya | b |\n| - | - |\n| 1 | 2 |", "Words for @maya\ngo on",
];
const fronts = ["Owner: maya", "Author: linwei", "orbit_author: bea", "Owner: agent", "orbit_permission: owner", "orbit_permission: participants", "orbit_editors: [maya, bea]", "orbit_assignees: Lin Wei", "orbit_assignees: [maya, \"@bea\"]", "orbit_priority: high", "orbit_labels: [\"a #1\", b]", "orbit_project: 2026", "orbit_archived: true", "orbit_rank: 7", "orbit_kind: document-task", "orbit_title: Check the map", "orbit_document_id: " + uuid(77), "orbit_id: " + uuid(78)];
export function busyNote(seed: number) {
  const random = seeded(seed), named = new Set<string>(), front = fronts.filter(one => random() < 0.18 && !named.has(one.split(":")[0]!) && named.add(one.split(":")[0]!));
  return (front.length ? `---\n${withForeign(seed, front)}\n---\n` : "") + Array.from({ length: 3 + Math.floor(random() * 9) }, () => { const from = random() < 0.7 ? busy : rows; return from[Math.floor(random() * from.length)]!; }).filter(row => !/orbit-3|orbit-id/.test(row)).join(random() < 0.5 ? "\n" : "\n\n") + "\n";
}

const personalId = (seed: string) => createHash("sha256").update(seed).digest("hex").slice(0, 30).replace(/^(.{8})(.{4})(.{3})(.{3})(.{12})$/, "$1-$2-4$3-8$4-$5");
export const personalNote = (where: string, text: string) => { const { orbit_id: id = "" } = splitFrontmatter(text, parseYaml).properties; return { id: /^[0-9a-f-]{36}$/.test(id) ? id : personalId(`doc:${where}`) }; };
