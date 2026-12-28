import { createRequire } from "node:module";
import { seeded } from "../../../kit/world/world.ts";

const require = createRequire(import.meta.url);
export const oldPages = require("../../../../../orbit-core/collab/personal-tasks.js");
export const { scanMarkdown } = require("../../../../../orbit-core/collab/markdown.js");
export const { parseYaml } = require("../../../../../orbit-testkit/obsidian/yaml.mjs");
export const oldBindings = () => require("../../../../../orbit-projects/src/bindings.js");

export const path = "团队/林微 (@linwei)/任务与待办.md";
export const uuid = (n: number) => `30000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
export const old = (n: number, more: Record<string, unknown> = {}) => ({
  version: 1, id: uuid(n), title: `Print map ${n}`, status: "todo", owner: "linwei", assignees: ["linwei"], editors: [], permission: "team", priority: "none",
  createdAt: "2026-08-20T09:00:00.000Z", createdBy: "linwei", updatedAt: "2026-09-10T11:00:00.000Z", updatedBy: "linwei", ...more,
});
export const pageOf = (tasks: readonly { data: Record<string, unknown>; text?: string }[], before = "---\nOwner: linwei\norbit_kind: personal-tasks\n---\n\n# Tasks\n") =>
  tasks.reduce((raw, { data, text = "" }) => oldPages.appendTask(raw, data, text), before);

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
  return { raw: pageOf(tasks) as string, tasks, random, below, pick };
}

const rows = [
  "- [ ] Check the map", "- [x] Check the map", "* [-] dropped", "+ [/] half done", "1. [ ] numbered", "  - [ ] below", "- [ ] above\n    - [X] deeper ^abc", "- [ ] carried ^orbit-" + uuid(700), "- [ ] noted <!-- orbit-id:" + uuid(701) + " -->", "- [ ] going <!-- orbit-status:in-progress -->",
  "> - [ ] in a quote", "- plain", "Words.", "", "", "# Plan", "## Print ^head", "\n```md\n- [ ] an example\n```\n", "- [ ] 核对数据 🚀 📅 2026-09-25", "- [ ] long line\n  goes on here", "| a | b |", "\n<!--\n- [ ] hidden\n-->\n", "- [ ]", "- [ ] `code` and **bold**", "\n$$\nx\n$$\n",
];
export function anyNote(seed: number) {
  const random = seeded(seed), front = random() < 0.4 ? "---\nadded: 2026-08-20\ntags: [a, b]\n---\n" : "", used = new Set<string>();
  return front + Array.from({ length: 4 + Math.floor(random() * 14) }, () => rows[Math.floor(random() * rows.length)]!).filter(row => !row.includes("orbit-3") && !row.includes("orbit-id") || !used.has(row) && used.add(row)).join("\n") + "\n";
}
