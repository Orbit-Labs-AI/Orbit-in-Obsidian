import { archiveNote, deleteNote, impact, result } from "../../contracts/lifecycle.ts";
import type { Action } from "../../contracts/reference.ts";
import { undo, type Of, type Screen, type Stay } from "../../kernel/index.ts";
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
  const sent = state(false), outcome = state<Of<typeof result.output> | null>(null);
  const progress = () => {
    const answer = outcome.value;
    if (!answer || answer.state === "pending") return sentence(["正在处理笔记…", "Updating the note…"], {});
    if (answer.state === "retrying") return sentence(["文件暂时无法更改，正在重试…", "The file was unavailable. Trying again…"], {});
    if (answer.state === "applied") return sentence(["同名文件已存在。笔记已归档到 {path}。", "A file had that name. The note is now at {path}."], { path: asWritten(answer.destination) });
    return [
      h(AlertBar, {
        tone: "warn", text: answer.state === "changed"
          ? ["笔记已更改，未继续操作。已确认的关联记录更改仍然有效。", "The note changed, so Orbit stopped. The approved record edits still apply."]
          : ["重试后 Obsidian 仍无法操作文件。请检查文件和权限。已确认的关联记录更改仍然有效。", "Obsidian could not change the file after retrying. Check the file and permissions. The approved record edits still apply."],
      }),
      h(Button, { label: ["撤销关联记录的更改", "Undo record edits"], onPress: async from => {
        await stay.call(undo, { act: answer.act }, { press: screen.pressed(from.event) });
        screen.close();
      } }),
    ];
  };
  mount(screen, stay, () => () => sent.value ? [progress(), h(Button, { label: ["关闭", "Close"], onPress: () => screen.close() })] : [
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
    h(ActionRow, {
      label,
      end: h(Button, {
        label, tone: deleting ? "danger" : "main",
        onPress: async from => {
          const keep = entries.filter(item => !item.take.value).map(item => item.id);
          const { out } = await stay.call(deleting ? deleteNote : archiveNote, { path, stamp: plan.stamp, keep }, { expect: plan.expect, press: screen.pressed(from.event) });
          sent.value = true;
          stay.answer(result, out, answer => {
            if (answer.state === "applied" && answer.destination === plan.destination) screen.close();
            else outcome.value = answer;
          });
        },
      }),
    }, h(Button, { label: ["取消", "Cancel"], onPress: () => screen.close() })),
  ]);
}
