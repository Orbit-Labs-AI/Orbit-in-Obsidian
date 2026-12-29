import { digest } from "../kernel/index.ts";

export function renderStoreReadme(workspace: "solo" | "team"): string {
  const scopeZh = workspace === "team"
    ? "这个文件夹保存 Orbit 在当前仓库中的所有协作与本机记录。"
    : "这个文件夹保存 Orbit 在当前仓库中的所有记录。";
  const scopeEn = workspace === "team"
    ? "This folder holds all shared and local records that Orbit stores in this vault."
    : "This folder holds all records that Orbit stores in this vault.";

  return [
    "# Orbit",
    "",
    scopeZh,
    "",
    "- `log/`：按设备追加的不可变事件日志，请勿手动编辑或删除单个文件。",
    "- `private/`：仅对你可见的私密记录，请勿手动修改。",
    "- `Tasks.md`：根据事件日志生成的只读任务视图，改动请通过 Orbit 进行。",
    "",
    "---",
    "",
    scopeEn,
    "",
    "- `log/`: append-only per-device event logs managed by Orbit. Do not edit or delete individual files by hand.",
    "- `private/`: private records kept for your account only. Do not edit by hand.",
    "- `Tasks.md`: generated readable task copy derived from the event log; make changes in Orbit.",
    "",
  ].join("\n");
}

const begin = "<!-- orbit-readable:begin -->", end = "<!-- orbit-readable:end -->";

export function generatedTasks(text: string) {
  const left = text.indexOf(begin), right = text.indexOf(end), from = left + begin.length;
  if (left === -1 || right <= from || text.lastIndexOf(begin) !== left || text.lastIndexOf(end) !== right) return;
  const body = text.slice(from, right);
  const match = /^(\r?\n)<!-- ([a-z0-9]+) -->\1([\s\S]*)\1$/.exec(body);
  if (!match || digest(match[3]!.replaceAll("\r\n", "\n")) !== match[2]) return;
  return { body, put: (chosen: string) => text.slice(0, from) + chosen + text.slice(right) };
}
