import { archiveNote, deleteNote, impact, restoreNote, result } from "../../contracts/lifecycle.ts";
import type { Action } from "../../contracts/reference.ts";
import { Refusal, undo, type Of, type Screen, type Stay } from "../../kernel/index.ts";
import {
  ActionRow, AlertBar, asWritten, Button, Checkbox, counted, Disclosure, fill, h, mount, pair, sentence, state, toast, type Fold, type From, type State, type Words,
} from "../../ui/index.ts";

type Outcome = Of<typeof result.output>;
type Plan = Of<typeof impact.output>;
type Item = Plan["records"][number] | (NonNullable<Plan["attachments"]>[number] & { readonly module: "attachments" });
type Choice = Item & { readonly take: State<boolean>; readonly fresh: boolean };
const keyOf = (item: Item) => "id" in item ? `record:${item.id}` : `attachment:${item.path}`;

const kinds: Readonly<Record<string, { readonly counts: readonly [zh: string, one: string, many: string]; readonly all: Words }>> = {
  task: { counts: ["个任务", "task", "tasks"], all: ["任务", "tasks"] },
  comment: { counts: ["条讨论", "discussion", "discussions"], all: ["讨论", "discussions"] },
  decision: { counts: ["个决策", "decision", "decisions"], all: ["决策", "decisions"] },
  review: { counts: ["次审阅", "review", "reviews"], all: ["审阅", "reviews"] },
  project: { counts: ["个项目", "project", "projects"], all: ["项目", "projects"] },
  message: { counts: ["条消息", "message", "messages"], all: ["消息", "messages"] },
  card: { counts: ["张卡片", "card", "cards"], all: ["卡片", "cards"] },
  citation: { counts: ["条引用", "citation", "citations"], all: ["引用", "citations"] },
  attachments: { counts: ["个附件", "attachment", "attachments"], all: ["附件", "attachments"] },
};
const other: (typeof kinds)[string] = { counts: ["项内容", "item", "items"], all: ["其他内容", "other items"] };
const kindOf = (id: string) => kinds[id] ?? other;
const together = (words: readonly Words[]): Words => {
  const last = words.at(-1)?.[1] ?? "", before = words.slice(0, -1).map(([, en]) => en);
  return [words.map(([zh]) => zh).join("、"), before.length ? `${before.join(", ")} and ${last}` : last];
};
const amount = (rows: readonly Item[]) => together([...Map.groupBy(rows, ({ module }) => module)].map(([module, { length }]) => counted(length, ...kindOf(module).counts)));
const folderOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf("/")));
const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1).replace(/\.md$/i, "");
const MOST = 56;
function shortName(name: string) {
  let wide = 0, end = 0;
  for (const letter of name) {
    wide += /[\u1100-\uffff]/.test(letter) ? 2 : 1;
    if (wide > MOST) return name.slice(0, end).replace(/\s+\S{0,14}$/, "").replace(/[\s\p{P}]+$/u, "") + "…";
    end += letter.length;
  }
  return name;
}

const says = {
  archive: {
    title: ["归档“{name}”", "Archive “{name}”"], act: ["归档", "Archive"],
    done: ["已归档到“{to}”。", "Archived to {to}."], doneWith: ["已归档到“{to}”，连同 {what}。", "Archived to {to} with {what}."],
    changed: ["笔记在确认后又有更改，因此未移动。", "The note changed after you confirmed, so it was not moved."],
    half: ["{problem}{what}已归档。", "{problem} {what} went to the archive."],
  },
  delete: {
    title: ["删除“{name}”", "Delete “{name}”"], act: ["删除", "Delete"],
    done: ["已删除“{name}”。", "Deleted “{name}”."], doneWith: ["已删除“{name}”，连同 {what}。", "Deleted “{name}” with {what}."],
    changed: ["笔记在确认后又有更改，因此未删除。", "The note changed after you confirmed, so it was not deleted."],
    half: ["{problem}{what}已删除。", "{problem} Also deleted: {what}."],
  },
  restore: { title: ["恢复“{name}”", "Restore “{name}”"], act: ["恢复", "Restore"] },
} as const satisfies Record<Action, Record<string, Words>>;
const words = {
  move: ["将 {note} 移至 {to}。", "Move {note} to {to}."],
  rename: ["已有同名笔记，{note} 将改名并移至 {to}。", "A note with this name already exists. Rename and move {note} to {to}."],
  restore: ["将 {note} 恢复到 {to}。", "Restore {note} to {to}."],
  remove: ["删除 {note}（{dest}）。", "Delete {note} ({dest})."],
  moveMany: ["将 {items}（共 {files}）移至归档。", "Move {items} ({files}) to the archive."],
  restoreMany: ["将 {items}（共 {files}）恢复到原位置。", "Restore {items} ({files}) to their original locations."],
  removeMany: ["删除 {items}（共 {files}，{dest}）。", "Delete {items} ({files}, {dest})."],
  system: ["系统回收站", "the system trash"], gone: ["永久删除", "permanent deletion"], vault: ["仓库的 .trash 文件夹", "the vault’s .trash folder"],
  trash: ["删除的记录在所有设备上隐藏，但仍保留在日志和 Git 历史中。本机会保留文件副本 30 天。", "Deleted records are hidden on all devices but stay in the log and in Git history. This device keeps a copy of the files for 30 days."],
  uncopied: ["其中 {files} 超过 20 MB，本机不会保留副本，只能从仓库的 .trash 文件夹找回。", "For {files} over 20 MB, this device will not keep a copy. Recover them from the vault’s .trash folder."],
  links: ["另有 {notes} 链接到这里，链接保持不变。", "Links here from {notes} will not change."],
  unknown: ["无法核实以下内容，已保留在原处：{items}。", "Orbit could not check these items, so they stay where they are: {items}."],
  more: ["随它一起处理的内容", "What goes with it"],
  along: ["连同 {what}", "With {what}"], some: ["连同 {what}，保留 {n} 项", "With {what}, {n} left out"], none: ["不包含关联内容", "Without related items"],
  all: ["全选关联内容", "Select all linked items"], stays: ["保留在原处：{what}", "Staying here: {what}"],
  fresh: ["新增", "New since the last preview"], alongTasks: ["随行子任务：{items}", "Included subtasks: {items}"],
  newTasks: ["新增。随行子任务：{items}", "New since the last preview. Included subtasks: {items}"],
  waits: ["文件正被占用，正在重试。", "The file is in use. Trying again."],
  renewed: ["内容有变化。预览已更新，新增条目已标出，请重新核对。", "The preview changed. Check it again before confirming. New items are marked."],
  failed: ["操作失败，请重试。", "Could not complete this action. Please try again."],
  blocked: ["Obsidian 无法修改此文件，它可能正被其他程序占用，或没有写入权限。", "Obsidian cannot change this file. Another program may be using it, or it is write-protected."],
  again: ["再试一次", "Try again"], back: ["恢复 {what}", "Restore {what}"], restored: ["已恢复 {what}。", "Restored {what}."],
  cancel: ["取消", "Cancel"], close: ["关闭", "Close"],
} as const satisfies Record<string, Words>;

function targetsOf(input: unknown): { readonly path?: string; readonly paths?: readonly string[] } {
  const raw = (input ?? {}) as { readonly path?: string; readonly paths?: readonly string[] };
  if (raw.paths?.length) return { paths: raw.paths };
  if (raw.path) return { path: raw.path };
  return {};
}

const files = (n: number) => counted(n, "个文件", "file", "files");
function summarySentence(action: Action, plan: Plan) {
  const first = plan.roots[0]!, single = plan.roots.length === 1 && !first.folder;
  const dest = plan.goes === "system" ? words.system : plan.goes === "gone" ? words.gone : words.vault;
  if (single) {
    const note = asWritten(first.path), to = asWritten(first.destination);
    if (action === "delete") return sentence(words.remove, { note, dest });
    if (action === "restore") return sentence(words.restore, { note, to });
    return sentence(nameOf(first.path) === nameOf(first.destination) ? words.move : words.rename, { note, to });
  }
  const counts = { items: counted(plan.roots.length, "项", "item", "items"), files: files(plan.roots.reduce((sum, root) => sum + root.files, 0)) };
  if (action === "delete") return sentence(words.removeMany, { ...counts, dest });
  return sentence(action === "restore" ? words.restoreMany : words.moveMany, counts);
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

function linked(choices: readonly Choice[]): Fold[] {
  const offered = choices.filter(item => !item.stays), staying = choices.filter(item => item.stays);
  const taken = offered.filter(item => item.take.value), rest = offered.length - taken.length;
  const folds: Fold[] = [];
  if (offered.length) {
    const says = !taken.length ? words.none : fill(rest ? words.some : words.along, { what: amount(taken), n: rest });
    folds.push({ id: "along", says, waits: offered.some(item => item.fresh), draw: () => [
      offered.length > 1 && h(Checkbox, {
        key: "all", label: words.all, checked: state(rest === 0), mixed: taken.length > 0 && rest > 0,
        onChange: next => { for (const item of offered) item.take.value = next; },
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
  const target = targetsOf(screen.input), say = says[action], deleting = action === "delete";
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
    if (roots.length === 1) surface.title(fill(say.title, { name: shortName(nameOf(roots[0]!.path)) }));
    const become = (ticket: string) => new Promise<Outcome>(done => {
      stay.answer(result, { ticket }, outcome => {
        waits.value = outcome.state === "retrying";
        if (outcome.state !== "pending" && outcome.state !== "retrying") done(outcome);
      });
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
          ...(keep.length ? { keep } : {}), ...(stayAtts.length ? { stay: stayAtts } : {}),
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
      const done = says[action];
      toast(ground, { key: ticket, text: fill(taken.length ? done.doneWith : done.done, {
        name: shortName(nameOf(plan.roots[0]!.path)), to: folderOf(outcome.destination), what: amount(taken),
      }) });
    };
    const again = async () => { current.value = await read(current.peek().choices); stuck.value = null; };
    const bringBack = ({ outcome, taken }: NonNullable<typeof stuck.value>) => async ({ event }: From) => {
      await stay.call(undo, { act: outcome.act }, { press: screen.pressed(event) });
      screen.close();
      toast(ground, { key: outcome.act, text: fill(words.restored, { what: amount(taken) }) });
    };

    return () => {
      const { plan, choices } = current.value, trouble = stuck.value;
      if (trouble) {
        const away = deleting ? says.delete : says.archive;
        const { outcome, taken } = trouble, what = amount(taken), problem: Words = outcome.state === "changed" ? away.changed : words.blocked;
        return [
          h(AlertBar, { tone: "warn", text: taken.length ? fill(away.half, { problem, what }) : problem }),
          h(ActionRow, { label: say.act, end: [
            taken.length > 0 && h(Button, { key: "back", label: fill(words.back, { what }), onPress: bringBack(trouble) }),
            h(Button, { key: "close", label: words.close, onPress: () => screen.close() }),
            h(Button, { key: "again", label: words.again, tone: "main", onPress: again }),
          ] }),
        ];
      }
      const folds = linked(choices), unknown = plan.unknown.map(id => kinds[id]?.all ?? asWritten(id));
      return [
        summarySentence(action, plan),
        renewed.value && h(AlertBar, { tone: "warn", text: words.renewed }),
        deleting && h(AlertBar, { tone: "warn", text: words.trash }),
        !!plan.uncopied && h(AlertBar, { tone: "warn", text: fill(words.uncopied, { files: files(plan.uncopied) }) }),
        unknown.length > 0 && h(AlertBar, { tone: "ink", text: fill(words.unknown, { items: together(unknown) }) }),
        !!plan.links && sentence(words.links, { notes: counted(plan.links, "篇笔记", "other note", "other notes") }, "side"),
        folds.length > 0 && h(Disclosure, { label: words.more, place: `lifecycle.${action}`, folds }),
        waits.value && h(AlertBar, { text: words.waits }),
        h(ActionRow, { label: say.act, end: [
          h(Button, { key: "cancel", label: words.cancel, onPress: () => screen.close() }),
          h(Button, { key: "go", label: say.act, tone: deleting ? "danger" : "main", onPress: go }),
        ] }),
      ];
    };
  });
}
