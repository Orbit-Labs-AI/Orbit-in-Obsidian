import type { StoreInspection, StoreReadmeResult } from "../../contracts/store.ts";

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

export async function ensureReadmeFile(
  inspection: StoreInspection,
  workspace: "solo" | "team",
): Promise<StoreReadmeResult> {
  const existing = await inspection.readReadme();
  if (existing !== undefined) {
    return { path: "Orbit/README.md", created: false };
  }
  await inspection.writeReadme(renderStoreReadme(workspace));
  return { path: "Orbit/README.md", created: true };
}
