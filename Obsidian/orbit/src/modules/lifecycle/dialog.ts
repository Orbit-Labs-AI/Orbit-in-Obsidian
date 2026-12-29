import { archiveNote, deleteNote, impact, restoreNote } from "../../contracts/lifecycle.ts";
import type { Action } from "../../contracts/reference.ts";
import { Refusal, type Of, type Screen, type Stay } from "../../kernel/index.ts";
import {
  ActionRow, AlertBar, asWritten, Button, Checkbox, h, mount, sentence, state, toast, type Child, type State, type Words,
} from "../../ui/index.ts";

const names: Readonly<Record<string, Words>> = {
  task: ["任务", "tasks"], comment: ["评论", "comments"], decision: ["决策", "decisions"], review: ["审阅", "reviews"],
  project: ["项目", "projects"], message: ["消息板", "messages"], card: ["卡片", "cards"], citation: ["引用", "citations"],
  attachments: ["附件", "attachments"],
};

type ImpactOut = Of<typeof impact.output>;
type RecordEntry = ImpactOut["records"][number] & { readonly take: State<boolean>; readonly fresh: boolean };
type AttachmentEntry = NonNullable<ImpactOut["attachments"]>[number] & { readonly take: State<boolean>; readonly fresh: boolean };

function targetsOf(input: unknown): { readonly path?: string; readonly paths?: readonly string[] } {
  const raw = (input ?? {}) as { readonly path?: string; readonly paths?: readonly string[] };
  if (raw.paths?.length) return { paths: raw.paths };
  if (raw.path) return { path: raw.path };
  return {};
}

function summarySentence(action: Action, plan: ImpactOut): Child {
  const totalFiles = plan.roots.reduce((sum, r) => sum + r.files, 0);
  const first = plan.roots[0]!;
  if (action === "restore") {
    return plan.roots.length === 1 && !first.folder
      ? sentence(["将 {note} 恢复到 {to}。", "Restore {note} to {to}."], { note: asWritten(first.path), to: asWritten(first.destination) })
      : sentence(["将 {n} 项（共 {files} 个文件）恢复到原位置。", "Restore {n} items ({files} files) to their original paths."], { n: asWritten(String(plan.roots.length)), files: asWritten(String(totalFiles)) });
  }
  if (action === "archive") {
    return plan.roots.length === 1 && !first.folder
      ? sentence(["将 {note} 移至 {to}。", "Move {note} to {to}."], { note: asWritten(first.path), to: asWritten(first.destination) })
      : sentence(["将 {n} 项（共 {files} 个文件）移至归档。", "Move {n} items ({files} files) to the archive."], { n: asWritten(String(plan.roots.length)), files: asWritten(String(totalFiles)) });
  }
  const destWords: Words = plan.goes === "system"
    ? ["系统回收站", "the system trash"]
    : plan.goes === "gone"
      ? ["永久删除", "permanent deletion"]
      : plan.goes === "vault" ? ["仓库的 .trash 文件夹", "the vault’s .trash folder"]
        : ["按 Obsidian 的删除设置处理，无法确认是否可恢复", "Obsidian’s deletion setting; recovery is not guaranteed"];
  return plan.roots.length === 1 && !first.folder
    ? sentence(["将 {note} 删除（{dest}）。", "Delete {note} ({dest})."], { note: asWritten(first.path), dest: destWords })
    : sentence(["将 {n} 项（共 {files} 个文件）删除（{dest}）。", "Delete {n} items ({files} files, {dest})."], { n: asWritten(String(plan.roots.length)), files: asWritten(String(totalFiles)), dest: destWords });
}

export async function show(action: Action, screen: Screen, stay: Stay) {
  const target = targetsOf(screen.input);
  const load = async (prevRecords?: Map<string, boolean>, prevAtts?: Map<string, boolean>) => {
    const { out } = await stay.call(impact, { ...target, action });
    const records: RecordEntry[] = out.records.map(row => ({
      ...row,
      take: state(row.stays ? false : (prevRecords?.has(row.id) ? prevRecords.get(row.id)! : true)),
      fresh: Boolean(prevRecords && !prevRecords.has(row.id)),
    }));
    const attachments: AttachmentEntry[] = (out.attachments ?? []).map(row => ({
      ...row,
      take: state(row.stays ? false : (prevAtts?.has(row.path) ? prevAtts.get(row.path)! : true)),
      fresh: Boolean(prevAtts && !prevAtts.has(row.path)),
    }));
    return { plan: out, records, attachments };
  };

  const initial = await load();
  if (screen.signal.aborted) return;

  const current = state(initial);
  const reloaded = state(false);
  const deleting = action === "delete";
  const restoring = action === "restore";
  const label: Words = deleting ? ["删除", "Delete"] : restoring ? ["恢复", "Restore"] : ["归档", "Archive"];

  mount(screen, stay, ui => () => {
    const { plan, records, attachments } = current.value;
    const unknown = plan.unknown.map(id => names[id] ?? asWritten(id));
    const selectableRecords = records.filter(row => !row.stays);
    const selectableAtts = attachments.filter(row => !row.stays);
    const totalSelectable = selectableRecords.length + selectableAtts.length;
    const checkedCount = selectableRecords.filter(r => r.take.value).length + selectableAtts.filter(a => a.take.value).length;
    const allChecked = state(totalSelectable > 0 && checkedCount === totalSelectable);
    const mixed = checkedCount > 0 && checkedCount < totalSelectable;

    const toggleAll = (next: boolean) => {
      for (const row of selectableRecords) row.take.value = next;
      for (const att of selectableAtts) att.take.value = next;
    };

    const submit = async (from: { readonly event: Event }) => {
      try {
        const keep = records.filter(item => !item.take.value).map(item => item.id);
        const stayAtts = attachments.filter(item => !item.take.value).map(item => item.path);
        const op = deleting ? deleteNote : restoring ? restoreNote : archiveNote;
        await stay.call(op, {
          ...target,
          stamp: plan.stamp,
          ...(keep.length ? { keep } : {}),
          ...(stayAtts.length ? { stay: stayAtts } : {}),
        }, { expect: plan.expect, press: screen.pressed(from.event) });
        screen.close();
      } catch (error) {
        if (error instanceof Refusal && error.code === "outdated") {
          const prevRec = new Map(records.map(r => [r.id, r.take.value]));
          const prevAtt = new Map(attachments.map(a => [a.path, a.take.value]));
          current.value = await load(prevRec, prevAtt);
          reloaded.value = true;
        } else {
          const text: Words = error instanceof Refusal
            ? [error.says.zh, error.says.en]
            : ["操作失败，请重试。", "Could not complete this action. Please try again."];
          toast(ui.ground, { text, tone: "crit" });
        }
      }
    };

    const children: Child[] = [];
    if (reloaded.value) {
      children.push(h(AlertBar, {
        tone: "warn",
        text: ["预览之后内容有变化，已为你重新加载。新出现的条目已标出。", "Something changed since the preview. The list was reloaded and new items are marked."],
      }));
    }
    if (deleting && !plan.uncopied) {
      children.push(h(AlertBar, {
        tone: "warn",
        text: ["删除的记录会在所有设备上隐藏，本机会为文件保留 30 天副本。", "Deleted records are hidden on all devices. This device keeps a 30-day copy of the files."],
      }));
    }
    if (plan.uncopied && plan.uncopied > 0) {
      children.push(h(AlertBar, {
        tone: "warn",
        text: [`删除的记录会在所有设备上隐藏。本机无法为 ${plan.uncopied} 个文件保留副本，撤销无法恢复这些文件。`, `Deleted records are hidden on all devices. Files without a local copy: ${plan.uncopied}. Undo cannot restore them.`],
      }));
    }
    if (unknown.length > 0) {
      children.push(h(AlertBar, {
        tone: "ink",
        text: [`无法确认，保留不动：${unknown.map(w => w[0]).join("、")}。`, `Could not check these, so they stay: ${unknown.map(w => w[1]).join(", ")}.`],
      }));
    }
    children.push(summarySentence(action, plan));
    if (plan.links !== undefined && plan.links > 0) {
      children.push(sentence(
        ["有 {n} 篇其他笔记链接到这里，这些链接保持不变。", "{n} other notes link here; their links stay as they are."],
        { n: asWritten(String(plan.links)) },
        "side",
      ));
    }
    if (totalSelectable > 1) {
      children.push(h(Checkbox, {
        label: ["全选随行内容", "Select all linked items"],
        checked: allChecked,
        mixed,
        onChange: next => toggleAll(next),
      }));
    }
    for (const item of records) {
      const subWords: Words | undefined = item.along.length
        ? [
            `随行子任务：${item.along.map(a => a.zh).join("、")}`,
            `Subtasks going along: ${item.along.map(a => a.en).join(", ")}`,
          ]
        : item.fresh
          ? ["新出现", "New since previous view"]
          : undefined;
      children.push(h(Checkbox, {
        label: [item.title.zh, item.title.en],
        checked: item.take,
        ...(subWords ? { note: subWords } : {}),
        ...(item.stays ? { blocked: [item.stays.zh, item.stays.en] as Words } : {}),
      }));
    }
    for (const att of attachments) {
      children.push(h(Checkbox, {
        label: [att.path, att.path],
        checked: att.take,
        ...(att.fresh ? { note: ["新出现", "New since previous view"] as Words } : {}),
        ...(att.stays ? { blocked: [att.stays.zh, att.stays.en] as Words } : {}),
      }));
    }
    children.push(h(ActionRow, {
      label,
      end: h(Button, {
        label,
        tone: deleting ? "danger" : "main",
        onPress: submit,
      }),
    }, h(Button, { label: ["取消", "Cancel"], onPress: () => screen.close() })));
    return children;
  });
}
