import { archiveNote, deleteNote, impact, result, type Away } from "../../contracts/lifecycle.ts";
import { Refusal, undo, type Of, type Screen, type Stay } from "../../kernel/index.ts";
import {
  ActionRow, AlertBar, asWritten, Button, Checkbox, counted, Disclosure, fill, h, list, mount, pair, sentence, state, toast, type Fold, type From, type State, type Words,
} from "../../ui/index.ts";

type Outcome = Of<typeof result.output>;
type Row = Of<typeof impact.output>["records"][number];

const kinds: Readonly<Record<string, { readonly counts: readonly [zh: string, one: string, many: string]; readonly all: Words }>> = {
  task: { counts: ["个任务", "task", "tasks"], all: ["任务", "tasks"] },
  comment: { counts: ["条讨论", "discussion", "discussions"], all: ["讨论", "discussions"] },
  decision: { counts: ["个决策", "decision", "decisions"], all: ["决策", "decisions"] },
  review: { counts: ["次审阅", "review", "reviews"], all: ["审阅", "reviews"] },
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
const amount = (rows: readonly Row[]) => together([...Map.groupBy(rows, ({ module }) => module)].map(([module, { length }]) => counted(length, ...kindOf(module).counts)));
const folderOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf("/")));
const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1).replace(/\.md$/i, "");
const upper = ([zh, en]: Words): Words => [zh, en.charAt(0).toUpperCase() + en.slice(1)];
/** He has just chosen the note himself: so much of a long name is enough to know it again, and the question stays in sight. */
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
    notYet: ["目前无法随笔记归档{kinds}，它们会保留在原处。", "Orbit cannot archive {kinds} with a note yet. They stay."],
    changed: ["笔记在确认后又有更改，因此未移动。", "The note changed after you confirmed, so it was not moved."],
    half: ["{problem}{what}已归档。", "{problem} {what} went to the archive."],
  },
  delete: {
    title: ["删除“{name}”", "Delete “{name}”"], act: ["删除", "Delete"],
    done: ["已删除“{name}”。", "Deleted “{name}”."], doneWith: ["已删除“{name}”，连同 {what}。", "Deleted “{name}” with {what}."],
    notYet: ["目前无法随笔记删除{kinds}，它们会保留在原处。", "Orbit cannot delete {kinds} with a note yet. They stay."],
    changed: ["笔记在确认后又有更改，因此未删除。", "The note changed after you confirmed, so it was not deleted."],
    half: ["{problem}{what}已删除。", "{problem} {what} were deleted."],
  },
} as const satisfies Record<Away, Record<string, Words>>;
const words = {
  moves: ["将移到“{to}”。", "The note moves to {to}."],
  renames: ["将移到“{to}”。该位置已有同名笔记，因此重命名为“{name}”。", "The note moves to {to}. A note with this name is already there, so it is renamed to “{name}”."],
  trash: ["将按 Obsidian 的设置删除，并在此设备上保留副本 30 天。", "The note is deleted as set in Obsidian, and this device keeps a copy for 30 days."],
  more: ["随它一起处理的内容", "What goes with it"],
  along: ["连同 {what}", "With {what}"], some: ["连同 {what}，保留 {n} 项", "With {what}, {n} left out"], none: ["不包含关联内容", "Without related items"],
  all: ["全部选中", "Select all"], nothing: ["全部取消", "Clear all"],
  hidden: ["删除的内容在所有设备上都不再显示，但仍保留在日志和 Git 历史中。", "Deleted items are hidden on every device but stay in the log and in Git history."],
  stay: ["{what}保留在原处", "{what} stay"], kinds: ["{kinds}等保留在原处", "{kinds} and more stay"], stays: ["保留在原处的内容", "What stays"],
  waits: ["文件正被占用，正在重试。", "The file is in use. Trying again."],
  renewed: ["内容刚刚有更改，此处已更新，请重新核对。", "Something has just changed. This preview is up to date again; please check it."],
  blocked: ["Obsidian 无法修改此文件，它可能正被其他程序占用，或没有写入权限。", "Obsidian cannot change this file. Another program may be using it, or it is write-protected."],
  again: ["再试一次", "Try again"], back: ["恢复 {what}", "Restore {what}"], restored: ["已恢复 {what}。", "Restored {what}."],
  cancel: ["取消", "Cancel"], close: ["关闭", "Close"],
} as const satisfies Record<string, Words>;

export async function show(action: Away, screen: Screen, stay: Stay) {
  const { path } = screen.input as { path: string }, say = says[action], name = nameOf(path), deleting = action === "delete";
  const read = async () => (await stay.call(impact, { path, action })).out;
  const plan = state(await read()), waits = state(false), renewed = state(false), stuck = state<{ readonly outcome: Outcome; readonly taken: readonly Row[] } | null>(null);
  if (screen.signal.aborted) return;
  const ticks = new Map<string, State<boolean>>();
  const tick = ({ id }: Row) => { let one = ticks.get(id); if (!one) ticks.set(id, one = state(true)); return one; };

  mount(screen, stay, surface => {
    surface.title(fill(say.title, { name: shortName(name) }));
    const { ground } = surface;
    const offered = () => plan.value.records.filter(row => !row.stays), going = () => offered().filter(row => tick(row).value);

    const become = (ticket: string) => new Promise<Outcome>(done => {
      stay.answer(result, { ticket }, outcome => {
        waits.value = outcome.state === "retrying";
        if (outcome.state !== "pending" && outcome.state !== "retrying") done(outcome);
      });
    });
    const go = async ({ event }: From) => {
      const { stamp, expect } = plan.peek(), taken = going(), keep = offered().filter(row => !tick(row).peek()).map(({ id }) => id);
      renewed.value = false;
      let ticket: string;
      try {
        const { out } = await stay.call(deleting ? deleteNote : archiveNote, { path, stamp, keep }, { expect, press: screen.pressed(event) });
        ticket = out.tickets[0]!;
      } catch (error) {
        if (!(error instanceof Refusal) || error.code !== "outdated") throw error;
        plan.value = await read();
        renewed.value = true;
        return;
      }
      const outcome = await become(ticket);
      if (outcome.state !== "applied") { stuck.value = { outcome, taken }; return; }
      screen.close();
      toast(ground, { key: ticket, text: fill(taken.length ? say.doneWith : say.done, { name: shortName(name), to: folderOf(outcome.destination), what: amount(taken) }) });
    };
    const again = async () => { plan.value = await read(); stuck.value = null; };
    const bringBack = ({ outcome, taken }: NonNullable<typeof stuck.value>) => async ({ event }: From) => {
      await stay.call(undo, { act: outcome.act }, { press: screen.pressed(event) });
      screen.close();
      toast(ground, { key: outcome.act, text: fill(words.restored, { what: amount(taken) }) });
    };

    const along = (): Fold | null => {
      const all = offered(), taken = going(), rest = all.length - taken.length;
      if (!all.length) return null;
      const says = !taken.length ? words.none : fill(rest ? words.some : words.along, { what: amount(taken), n: rest });
      return { id: "along", says, draw: () => [
        all.length > 7 && h(ActionRow, { key: "all", label: words.more }, h(Button, { label: rest ? words.all : words.nothing, onPress: () => { for (const row of all) tick(row).value = rest > 0; } })),
        all.map(row => h(Checkbox, { key: row.id, label: pair(row.title), checked: tick(row) })),
        deleting && sentence(words.hidden, {}, "side"),
      ] };
    };
    const staying = (): Fold | null => {
      const { records, unknown } = plan.value, rows = records.filter(row => row.stays), names = unknown.map(id => kindOf(id).all);
      if (!rows.length && !names.length) return null;
      return { id: "stay", says: rows.length ? fill(words.stay, { what: amount(rows) }) : names.length > 2 ? upper(fill(words.kinds, { kinds: [names.slice(0, 2).map(([zh]) => zh).join("、"), names.slice(0, 2).map(([, en]) => en).join(", ")] })) : upper(fill(words.stay, { what: together(names) })), draw: () => [
        rows.length > 0 && list({ label: words.stays, place: "lifecycle.stay", rows, id: ({ id }) => id, name: ({ title }) => title.zh, facts: [], more: ({ stays }) => stays && pair(stays), empty: null }),
        names.length > 0 && sentence(say.notYet, { kinds: together(names) }, "side"),
      ] };
    };

    return () => {
      const { destination } = plan.value.roots[0]!, to = asWritten(folderOf(destination)), trouble = stuck.value;
      const folds = [along(), staying()].filter(fold => fold !== null);
      if (trouble) {
        const { outcome, taken } = trouble, what = amount(taken), problem: Words = outcome.state === "changed" ? say.changed : words.blocked;
        return [
          h(AlertBar, { tone: "warn", text: taken.length ? fill(say.half, { problem, what }) : problem }),
          h(ActionRow, { label: say.act, end: [
            taken.length > 0 && h(Button, { key: "back", label: fill(words.back, { what }), onPress: bringBack(trouble) }),
            h(Button, { key: "close", label: words.close, onPress: () => screen.close() }),
            h(Button, { key: "again", label: words.again, tone: "main", onPress: again }),
          ] }),
        ];
      }
      return [
        deleting ? sentence(words.trash, {}) : nameOf(destination) === name ? sentence(words.moves, { to }) : sentence(words.renames, { to, name: asWritten(nameOf(destination)) }),
        folds.length > 0 && h(Disclosure, { label: words.more, place: `lifecycle.${action}`, folds }),
        renewed.value && h(AlertBar, { text: words.renewed }),
        waits.value && h(AlertBar, { text: words.waits }),
        h(ActionRow, { label: say.act, end: [
          h(Button, { key: "cancel", label: words.cancel, onPress: () => screen.close() }),
          h(Button, { key: "go", label: say.act, tone: deleting ? "danger" : "main", onPress: go }),
        ] }),
      ];
    };
  });
}
