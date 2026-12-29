import { actions, archiveNote, deleteNote, impact, restoreNote, result } from "../../contracts/lifecycle.ts";
import type { Action } from "../../contracts/reference.ts";
import { Refusal, undo, type Of, type Screen, type Stay } from "../../kernel/index.ts";
import {
  ActionRow, AlertBar, asWritten, Button, Checkbox, counted, Disclosure, fill, h, mount, pair, PropertyList, sentence, state, toast, type Fold, type From, type State, type Words,
} from "../../ui/index.ts";

type Outcome = Of<typeof result.output>;
type Plan = Of<typeof impact.output>;
type Item = Plan["records"][number] | (NonNullable<Plan["attachments"]>[number] & { readonly module: "attachments" });
type Choice = Item & { readonly take: State<boolean>; readonly fresh: boolean };
const keyOf = (item: Item) => "id" in item ? `record:${item.id}` : `attachment:${item.path}`;

const kinds: Readonly<Record<string, readonly [measure: string, zh: string, en: string]>> = {
  task: ["个", "任务", "task"], comment: ["段", "讨论", "thread"], decision: ["个", "决策", "decision"],
  review: ["次", "审阅", "review"], project: ["个", "项目", "project"], message: ["条", "消息", "message"],
  card: ["张", "卡片", "card"], citation: ["条", "引用", "citation"], attachments: ["个", "附件", "attachment"],
};
const together = (items: readonly Words[]): Words => [items.map(([zh]) => zh).join("、"), items.map(([, en]) => en).join(", ")];
const amount = (rows: readonly Item[]) => together([...Map.groupBy(rows, row => row.module)].map(([id, group]) => {
  const [unit, zh, en] = kinds[id] ?? ["项", "内容", "item"];
  return counted(group.length, unit + zh, en, en + "s");
}));
const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1).replace(/\.md$/i, "");
function shortName(path: string) {
  const name = nameOf(path);
  let width = 0, end = 0;
  for (const letter of name) {
    width += /[\u1100-\uffff]/.test(letter) ? 2 : 1;
    if (width > 56) return name.slice(0, end).trimEnd() + "…";
    end += letter.length;
  }
  return name;
}

const words = {
  title: ["{action}“{name}”", "{action} “{name}”"],
  archived: ["已归档到“{to}”。", "Archived to {to}."], deleted: ["已删除“{name}”。", "Deleted “{name}”."],
  archivedWith: ["已归档到“{to}”，连同 {what}。", "Archived to {to} with {what}."],
  deletedWith: ["已删除“{name}”，连同 {what}。", "Deleted “{name}” with {what}."],
  changed: ["确认后笔记有变，操作已停止。", "The note changed after confirmation. Orbit stopped."],
  halfArchive: ["{problem}{what}已归档。", "{problem} Archived: {what}."],
  halfDelete: ["{problem}{what}已删除。", "{problem} Deleted: {what}."],
  selection: ["{items}（共 {files}）", "{items} ({files})"],
  archive: ["归档文件夹", "the archive"], original: ["原位置", "their original locations"],
  selected: ["所选内容", "Selection"],
  move: ["移至", "Move to"], rename: ["已有同名笔记，改名并移至", "Name taken. Rename and move to"],
  restore: ["恢复至", "Restore to"], remove: ["删除方式", "Deletion method"],
  system: ["系统回收站", "the system trash"], gone: ["永久删除", "permanent deletion"], vault: ["仓库的 .trash 文件夹", "the vault’s .trash folder"],
  trash: ["删除的记录会在所有设备上隐藏，但仍保留在共享记录和 Git 历史中。这台设备会保留文件副本 30 天。", "Deleted records are hidden on all devices but stay in shared records and Git history. File copies stay on this device for 30 days."],
  uncertain: ["按 Obsidian 的删除设置处理，无法确认是否可恢复", "Obsidian’s deletion setting; recovery is not guaranteed"],
  uncopied: ["删除的记录会在所有设备上隐藏。这台设备无法为 {count} 个文件保留副本，撤销无法恢复这些文件。", "Deleted records are hidden on all devices. Files without a local copy: {count}. Undo cannot restore them."],
  links: ["另有 {notes} 链接到这里，链接保持不变。", "Links here from {notes} will not change."],
  unknown: ["无法核实以下内容，已保留在原处：{items}。", "Unchecked items stay in place: {items}."],
  more: ["随它一起处理的内容", "What goes with it"],
  along: ["连同 {what}", "With {what}"], some: ["连同 {what}，保留 {n} 项", "With {what}, {n} left out"], none: ["不包含关联内容", "Without related items"],
  all: ["全选关联内容", "Select all linked items"], stays: ["保留在原处：{what}", "Staying here: {what}"],
  fresh: ["新增", "New since the last preview"], alongTasks: ["随行子任务：{items}", "Included subtasks: {items}"],
  newTasks: ["新增。随行子任务：{items}", "New. Included subtasks: {items}"],
  waits: ["文件正被占用，正在重试。", "The file is in use. Trying again."],
  renewed: ["内容已有修改。预览已更新，新增条目已标出，请重新核对。", "Content changed. Check the updated preview; new items are marked."],
  failed: ["操作失败，请重试。", "Could not complete this action. Please try again."],
  blocked: ["无法修改文件，请检查占用情况和写入权限。", "Could not change the file. Check whether it is in use or write-protected."],
  again: ["再试一次", "Try again"], back: ["恢复 {what}", "Restore {what}"], restored: ["已恢复 {what}。", "Restored {what}."],
  cancel: ["取消", "Cancel"], close: ["关闭", "Close"],
} as const satisfies Record<string, Words>;

function summary(action: Action, { roots, goes }: Plan, label: Words) {
  const first = roots[0]!, single = roots.length === 1 && !first.folder;
  const note = single ? asWritten(first.path) : fill(words.selection, {
    items: counted(roots.length, "项", "item", "items"),
    files: counted(roots.reduce((sum, root) => sum + root.files, 0), "个文件", "file", "files"),
  });
  const restoring = action === "restore", rename = action === "archive" && single && nameOf(first.path) !== nameOf(first.destination);
  const destination = action === "delete"
    ? { id: "delete", name: words.remove, draw: goes === "system" || goes === "gone" || goes === "vault" ? words[goes] : words.uncertain }
    : { id: "to", name: restoring ? words.restore : rename ? words.rename : words.move, draw: single ? asWritten(first.destination) : restoring ? words.original : words.archive };
  return h(PropertyList, { label, properties: [{ id: "from", name: words.selected, draw: note }, destination] });
}

function checkbox(item: Choice) {
  const label = "id" in item ? pair(item.title) : asWritten(item.path);
  const note = "along" in item && item.along.length
    ? fill(item.fresh ? words.newTasks : words.alongTasks, { items: together(item.along.map(pair)) })
    : item.fresh ? words.fresh : undefined;
  return h(Checkbox, {
    key: keyOf(item), label, checked: item.take,
    ...(note && { note }), ...(item.stays && { blocked: pair(item.stays) }),
  });
}

const allChoice = (offered: readonly Choice[]): State<boolean> => ({
  get value() { return offered.every(item => item.take.value); },
  set value(next: boolean) { for (const item of offered) item.take.value = next; },
  peek: () => offered.every(item => item.take.peek()),
}) as unknown as State<boolean>;

function linked(choices: readonly Choice[]): Fold[] {
  const offered = choices.filter(item => !item.stays), staying = choices.filter(item => item.stays);
  const taken = offered.filter(item => item.take.value), rest = offered.length - taken.length;
  const folds: Fold[] = [];
  if (offered.length) {
    const says = !taken.length ? words.none : fill(rest ? words.some : words.along, { what: amount(taken), n: rest });
    folds.push({ id: "along", says, waits: offered.some(item => item.fresh), draw: () => [
      offered.length > 1 && h(Checkbox, {
        key: "all", label: words.all, checked: allChoice(offered), mixed: taken.length > 0 && rest > 0,
      }),
      offered.map(checkbox),
    ] });
  }
  if (staying.length) folds.push({
    id: "stay", says: fill(words.stays, { what: amount(staying) }), waits: staying.some(item => item.fresh), draw: () => staying.map(checkbox),
  });
  return folds;
}

export async function show(action: Action, screen: Screen, stay: Stay) {
  const input = screen.input as Of<typeof impact.input>;
  const target = input?.paths?.length ? { paths: input.paths } : input?.path ? { path: input.path } : {};
  const act = pair(actions.options[action]), deleting = action === "delete";
  const read = async (before?: readonly Choice[]) => {
    const previous = before && new Map(before.map(item => [keyOf(item), item.take.peek()]));
    const { out: plan } = await stay.call(impact, { ...target, action });
    const items: Item[] = [...plan.records, ...(plan.attachments ?? []).map(row => ({ ...row, module: "attachments" as const }))];
    const choices = items.map(item => {
      const was = previous?.get(keyOf(item));
      return { ...item, take: state(!item.stays && (was ?? true)), fresh: !!previous && was === undefined };
    });
    return { plan, choices };
  };
  const current = state(await read()), waits = state(false), renewed = state(false);
  const stuck = state<{ readonly outcome: Outcome; readonly taken: readonly Choice[] } | null>(null);
  if (screen.signal.aborted) return;

  mount(screen, stay, surface => {
    const { ground } = surface, { roots } = current.peek().plan;
    const name = roots.length === 1 ? shortName(roots[0]!.path) : "";
    if (name) surface.title(fill(words.title, { action: act, name }));
    const become = (ticket: string) => new Promise<Outcome>(done => {
      let settled = false;
      let stop: (() => void) | undefined;
      const finish = (outcome: Outcome) => {
        if (settled) return;
        settled = true;
        stop?.();
        done(outcome);
      };
      stop = stay.answer(result, { ticket }, outcome => {
        if (settled) return;
        waits.value = outcome.state === "retrying";
        if (outcome.state !== "pending" && outcome.state !== "retrying") finish(outcome);
      });
      if (settled) stop();
    });
    const go = async ({ event }: From) => {
      const { plan, choices } = current.peek(), keep: string[] = [], stayAtts: string[] = [];
      const taken = choices.filter(item => item.take.peek());
      for (const item of choices) {
        if (item.take.peek()) continue;
        if ("id" in item) keep.push(item.id);
        else stayAtts.push(item.path);
      }
      renewed.value = false;
      let tickets: readonly string[];
      try {
        const op = deleting ? deleteNote : action === "restore" ? restoreNote : archiveNote;
        const { out } = await stay.call(op, {
          ...target, stamp: plan.stamp,
          keep, stay: stayAtts,
        }, { expect: plan.expect, press: screen.pressed(event) });
        tickets = out.tickets;
      } catch (error) {
        if (error instanceof Refusal && error.code === "outdated") {
          current.value = await read(choices);
          renewed.value = true;
        } else {
          toast(ground, { tone: "crit", text: error instanceof Refusal ? pair(error.says) : words.failed });
        }
        return;
      }
      if (action === "restore" || tickets.length !== 1 || plan.roots[0]!.folder) { screen.close(); return; }
      const ticket = tickets[0]!, outcome = await become(ticket);
      if (outcome.state !== "applied") { stuck.value = { outcome, taken: taken.filter(item => "id" in item) }; return; }
      screen.close();
      const done = deleting ? (taken.length ? words.deletedWith : words.deleted) : (taken.length ? words.archivedWith : words.archived);
      toast(ground, { key: ticket, text: fill(done, { name, to: outcome.destination, what: amount(taken) }) });
    };
    const again = async () => { current.value = await read(current.peek().choices); stuck.value = null; };
    const warn = (text: Words) => h(AlertBar, { tone: "warn", text });
    const button = (label: Words, onPress: (from: From) => void, tone: "quiet" | "main" | "danger" = "quiet") =>
      h(Button, { key: label[1], label, onPress, tone });
    const leave = (label: Words) => button(label, () => screen.close());
    return () => {
      const { plan, choices } = current.value, trouble = stuck.value;
      if (trouble) {
        const { outcome, taken } = trouble, what = amount(taken), problem = outcome.state === "changed" ? words.changed : words.blocked;
        return [
          warn(taken.length ? fill(deleting ? words.halfDelete : words.halfArchive, { problem, what }) : problem),
          h(ActionRow, { label: act, end: [
            taken.length > 0 && button(fill(words.back, { what }), async ({ event }) => {
              await stay.call(undo, { act: outcome.act }, { press: screen.pressed(event) });
              screen.close();
              toast(ground, { key: outcome.act, text: fill(words.restored, { what }) });
            }),
            leave(words.close), button(words.again, again, "main"),
          ] }),
        ];
      }
      const folds = linked(choices);
      return [
        summary(action, plan, act),
        renewed.value && warn(words.renewed),
        deleting && warn(plan.uncopied ? fill(words.uncopied, { count: plan.uncopied }) : words.trash),
        plan.unknown.length > 0 && h(AlertBar, { tone: "ink", text: fill(words.unknown, { items: together(plan.unknown.map(id => {
          const kind = kinds[id];
          return kind ? [kind[1], kind[2] + "s"] : asWritten(id);
        })) }) }),
        !!plan.links && sentence(words.links, { notes: counted(plan.links, "篇笔记", "other note", "other notes") }, "side"),
        folds.length > 0 && h(Disclosure, { label: words.more, place: `lifecycle.${action}`, folds }),
        waits.value && h(AlertBar, { text: words.waits }),
        h(ActionRow, { label: act, end: [leave(words.cancel), button(act, go, deleting ? "danger" : "main")] }),
      ];
    };
  });
}
