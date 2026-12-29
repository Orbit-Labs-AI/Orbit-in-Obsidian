import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { git } from "../../../orbit-collab-core/e2e/env.mjs";
import type { E2EDevice, Host } from "../../../orbit-collab-core/e2e/host.mjs";

export const titles = Array.from({ length: 1000 }, (_, n) => "Edit draft " + String(n + 1).padStart(4, "0"));
const id = (n: number) => "8bee5ea1-d9c2-49c8-a440-" + String(n + 1).padStart(12, "0");

export function taskPage() {
  const { appendTask, parsePersonalTasks } = createRequire(import.meta.url)("../../../orbit-core/collab/personal-tasks.js");
  const at = "2026-12-20T12:00:00.000Z";
  const note = appendTask("---\nOwner: maint\norbit_kind: personal-tasks\n---\n", {
    version: 1, id: id(0), owner: "maint", title: titles[0], status: "todo", assignees: ["maint"],
    permission: "team", editors: [], priority: "none", createdAt: at, updatedAt: at,
  });
  const block: string = parsePersonalTasks(note).tasks[0].text;
  const text: string = note.replace(block, titles.map((title, n) => block.replaceAll(id(0), id(n)).replaceAll(titles[0]!, title)).join("\n"));
  const names: string[] = parsePersonalTasks(text).tasks.map((item: { data: { title: string } }) => item.data.title);
  return { text, names };
}

export async function legacyTasks({ vault, home }: E2EDevice) {
  const folder = "团队/maint (@maint)";
  const page = join(vault, folder);
  mkdirSync(page, { recursive: true });
  writeFileSync(join(page, "orbit-member-folder.json"), JSON.stringify({ schema: 1, login: "maint", kind: "member", token: id(1000) }));
  writeFileSync(join(page, "任务与待办.md"), taskPage().text);
  await git(vault, ["add", folder], home);
  await git(vault, ["commit", "-qm", "One thousand assigned tasks"], home);
  await git(vault, ["push", "-q", "origin", "collab"], home);
}

export async function candidateTasks(host: Host) {
  for (let i = 0; i < titles.length; i += 50) await host.eval(async batch => {
    const { orbit } = (window as any).app.plugins.plugins.orbit.running;
    await Promise.all(batch.map(title => orbit.me.call(orbit.named("task.create"), { title })));
  }, titles.slice(i, i + 50));
  await host.eval(async () => { await (window as any).app.plugins.plugins.orbit.running.orbit.still(); });
}

export async function thousand(host: Host) {
  const seen = await host.eval(async () => {
    const plugins = (window as any).app.plugins.plugins;
    if (plugins["orbit-board"]) {
      const board = plugins["orbit-board"];
      await board.readyProvider();
      return board.snapshot().tasks.map((row: any) => row.values.title) as string[];
    }
    const { orbit } = plugins.orbit.running;
    const names: string[] = [];
    let after: string | null | undefined;
    do {
      const { out }: { out: { tasks: { title: string }[]; more: string | null } } =
        await orbit.me.call(orbit.named("task.list"), { in: "all", limit: 500, ...after && { after } });
      if (out.more && (!out.tasks.length || after === out.more)) throw new Error("Task cursor did not advance");
      names.push(...out.tasks.map(item => item.title));
      after = out.more;
    } while (after && names.length <= 1000 && names.length > 0);
    return names;
  });
  if (seen.sort().join("\n") !== titles.join("\n")) throw new Error("Wrong task set: " + seen.length + " rows, last: " + seen.slice(-3).join(", "));
}
