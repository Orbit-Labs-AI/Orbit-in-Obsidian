import { backupChanged, backupStatus, backUpNow, gitBackup, gitModule, listBackupHolds } from "../../contracts/git.ts";
import { heldReasons } from "../../contracts/sync.ts";
import type { Of, Speaker, Stay } from "../../kernel/index.ts";
import { ActionRow, AlertBar, Button, Disclosure, fill, h, list, pair, sentence, state, type Child, type Words } from "../../ui/index.ts";

type Report = Of<typeof backupStatus.output>;
type Held = Of<typeof listBackupHolds.output>;

export function backupLine({ local, receipt }: Report): Words | null {
  if (!local) return receipt ? fill(receipt.partial
    ? ["电脑最近一次仅备份了部分文件：{at}。", "The last computer backup was partial: {at}."]
    : ["电脑最近确认了备份：{at}。", "The last confirmed computer backup was at {at}."], { at: receipt.at }) : null;
  if (!local.branch) return local.says ? pair(local.says) : ["尚未确认备份位置。", "No backup destination confirmed yet."];
  return local.last
    ? fill(["最近一次备份到 {branch}：{at}。", "Last backup to {branch}: {at}."], { branch: local.branch, at: local.last.at })
    : fill(["尚未备份到 {branch}。", "No backup to {branch} yet."], { branch: local.branch });
}

export function backupSection(stay: Stay, problem: (error: unknown) => void): () => Child {
  if (stay.workspace.kind !== "solo" || !stay.isOn(gitModule)) return () => null;
  const report = state<Report | null>(null), held = state<Held | null>(null);
  let turn = 0;
  const show = async (caller: Speaker = stay, cursor?: string) => {
    const at = ++turn;
    try {
      const { out } = await caller.call(backupStatus, {});
      if (stay.signal.aborted || at !== turn) return;
      report.value = out.local && !stay.setting(gitBackup) ? null : out;
      held.value = null;
      if (!report.peek()?.local?.held) return;
      const page = await stay.call(listBackupHolds, cursor ? { cursor } : {});
      if (!stay.signal.aborted && at === turn) held.value = page.out;
    } catch (error) {
      if (!stay.signal.aborted && at === turn) problem(error);
    }
  };
  const refresh = (caller: Speaker = stay) => { void show(caller); };
  stay.on(backupChanged, (_, caller) => refresh(caller));
  stay.leaving(stay.settings([gitBackup], refresh));
  refresh();
  return () => {
    const current = report.value, line = current && backupLine(current), files = held.value;
    if (!line || !current) return null;
    const { local } = current;
    return [
      h(ActionRow, { key: "backup", label: ["备份", "Backup"] },
        sentence(["备份：{line}", "Backup: {line}"], { line }),
        local && h(Button, { icon: "upload", label: pair(backUpNow.name), onPress: async () => {
          try { await stay.call(backUpNow, {}); await show(); }
          catch (error) { problem(error); }
        } })),
      local?.says && !!local.branch && h(AlertBar, { tone: "warn", text: pair(local.says) }),
      files && local && h(Disclosure, { label: ["未备份的文件", "Files not backed up"], place: "sync.backup", folds: [{
        id: "held", says: fill(["未备份的文件（{n}）", "Files not backed up ({n})"], { n: local.held }),
        draw: () => [
          list({ label: ["未备份的文件", "Files not backed up"], place: "sync.backup.held", rows: files.entries,
            id: row => row.path, name: row => row.path, facts: [], more: row => pair(heldReasons[row.why]), empty: null }),
          !!files.next && h(Button, { label: ["下一页", "Next page"], onPress: () => show(stay, files.next!) }),
        ],
      }] }),
    ];
  };
}
