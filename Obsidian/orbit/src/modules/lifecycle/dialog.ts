import { archiveNote, deleteNote, impact, moves } from "../../contracts/lifecycle.ts";
import type { Action } from "../../contracts/reference.ts";
import type { Screen, Stay } from "../../kernel/index.ts";
import { ActionRow, AlertBar, asWritten, Button, Checkbox, h, mount, sentence, state, type Words } from "../../ui/index.ts";

const names: Readonly<Record<string, Words>> = {
  task: ["任务", "tasks"], comment: ["评论", "comments"], decision: ["决策", "decisions"], review: ["审阅", "reviews"],
  message: ["消息板", "messages"], card: ["卡片", "cards"], citation: ["引用", "citations"], attachments: ["附件", "attachments"],
};

export async function show(action: Action, screen: Screen, stay: Stay) {
  const { path } = screen.input as { path: string };
  const { out: plan } = await stay.call(impact, { path, action });
  if (screen.signal.aborted) return;
  const entries = plan.records.map(row => ({ ...row, take: state(!row.keep) }));
  const unknown = plan.unknown.map(id => names[id] ?? asWritten(id));
  const deleting = action === "delete";
  const label: Words = deleting ? ["删除", "Delete"] : ["归档", "Archive"];
  const sent = state(false), failed = state(false);
  mount(screen, stay, () => () => [
    deleting
      ? sentence(["按 Obsidian 的回收站设置删除 {note}。", "Delete {note} using Obsidian’s trash setting."], { note: asWritten(path) })
      : sentence(["将 {note} 移至 {to}。", "Move {note} to {to}."], { note: asWritten(path), to: asWritten(plan.destination) }),
    deleting && sentence(["删除的记录会在所有设备上隐藏。文字仍保留在日志和 Git 历史中。", "Deleted records are hidden on all devices. Their words remain in the log and Git history."], {}, "side"),
    entries.length > 0 && sentence(["勾选的内容随笔记一起处理，其余内容保留。", "Checked items go with the note. The rest stay."], {}),
    ...entries.map(({ title, keep, take }) => h(Checkbox, {
      label: [title.zh, title.en], checked: take,
      ...(keep ? { blocked: ["这项内容保留。", "This item stays."] as Words } : {}),
    })),
    unknown.length > 0 && sentence(["无法确认，保留不动：{items}。", "Could not check these, so they stay: {items}."], {
      items: [unknown.map(w => w[0]).join("、"), unknown.map(w => w[1]).join(", ")],
    }, "side"),
    failed.value && h(AlertBar, { tone: "warn", text: ["文件有变，已取消操作。请重新预览。", "The file changed. This action was cancelled. Preview it again."] }),
    h(ActionRow, {
      label,
      end: !sent.value && h(Button, {
        label, tone: deleting ? "danger" : "main",
        onPress: async from => {
          const keep = entries.filter(item => !item.take.value).map(item => item.id);
          const { out } = await stay.call(deleting ? deleteNote : archiveNote, { path, stamp: plan.stamp, keep }, { expect: plan.expect, press: screen.pressed(from.event) });
          sent.value = true;
          stay.live(moves, { where: row => row.ticket === out.ticket }, rows => {
            if (rows[0]?.state === "applied") screen.close();
            if (rows[0]?.state === "cancelled") failed.value = true;
          });
        },
      }),
    }, h(Button, { label: sent.value ? ["关闭", "Close"] : ["取消", "Cancel"], onPress: () => screen.close() })),
  ]);
}
