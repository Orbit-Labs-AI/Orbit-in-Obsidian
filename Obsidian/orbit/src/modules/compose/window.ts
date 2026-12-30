import { editThrough, joinNotes, moveBlocks, openCompose, originalDialog, showElsewhere, splitNote, takeOut, works } from "../../contracts/compose.ts";
import type { NoteText } from "../../contracts/docmodel.ts";
import { filesChanged, Refusal, type Caller, type Draw, type Of, type Stay } from "../../kernel/index.ts";
import { parse } from "../../shared/markdown/parser.ts";
import { placeFor } from "../../shared/markdown/place.ts";
import {
  ActionRow, asWritten, Button, Checkbox, fill, h, mount, NoteList, PickerList, screens, Segmented, sentence, SettingSheet, state, WritingField,
  type Child, type Life, type PickerOption, type Words,
} from "../../ui/index.ts";
import { choice, reorder } from "./menu.ts";
import { refused, type Journal } from "./journal.ts";
import { originalAt } from "./through.ts";

function refuse(code: keyof typeof openCompose.refuses): never { throw new Refusal(code, openCompose.refuses[code]!); }

/** What the dialog works on. Where there is nothing to choose from, the reason is said before anything opens. */
export async function subject(journal: Journal, input: Of<typeof openCompose.input>, caller: Caller) {
  const { note, notes } = journal.context.use(screens), path = input.path ?? input.paths?.[0] ?? note.peek()?.path;
  if (!path) return refuse("no-note");
  const picked = notes.picked(), caret = notes.caret?.(path) ?? null, source = await journal.read(path, caller);
  if (input.as === "split" && !parse(source.text).roots.some(block => block.kind === "heading")) refuse("no-headings");
  const selected = input.as === "move" || input.as === "show" ? choice(source, picked, caret) : null;
  if (input.as === "show" && selected!.blocks.length !== 1) refuse("one-block");
  return { path, source, selected };
}

function sections(note: NoteText, stay: Stay, close: () => void) {
  const tree = parse(note.text);
  const headings = tree.roots.filter(block => block.kind === "heading");
  const levels = [...new Set(headings.map(h => h.level))].sort();
  const first = levels.find(level => headings.filter(h => h.level === level).length > 1) ?? levels[0]!;
  const level = state(String(first)), rows = headings.map(block => ({ block, checked: state(true), at: placeFor(tree, block) }));
  return () => {
    const shown = rows.filter(row => row.block.level === Number(level.value));
    const only = shown.filter(row => row.checked.value).map(row => row.at);
    return h(SettingSheet, { act: h(Button, { label: fill(["拆成 {n} 篇笔记", "Split into {n} notes"], { n: only.length }), tone: "main", ...!only.length && { blocked: ["请选择章节。", "Choose a section."] as Words },
      onPress: async () => { await stay.call(splitNote, { file: note.path, since: note.version, level: Number(level.peek()), only }); close(); },
    }) },
    levels.length > 1 && h(Segmented, { label: ["小标题级别", "Heading level"], value: level, options: levels.map(n => ({ id: String(n), label: asWritten("H" + n) })) }),
    ...shown.map(row => h(Checkbox, { key: row.at, checked: row.checked, label: asWritten(row.block.title) })));
  };
}

function picker(listOf: () => NoteList, life: Life, label: Words, choose: (id: string) => void, close: () => void, create: boolean) {
  const query = state("");
  const results = state<{ rows: readonly PickerOption[]; total: number; capped: boolean }>({ rows: [], total: 0, capped: false });
  life.effect(() => {
    const pages = listOf().find(query.value), scan = life.child();
    const more = () => {
      const next = pages.next();
      if (!next.done) { results.value = next.value; scan.frame(more); }
    };
    more();
    return () => scan.end();
  });
  return h(PickerList, { spec: {
    label, query, options: () => results.value.rows, results: () => results.value, kind: "notes", workspace: "personal",
    wakeableOnly: false, multiple: false, inline: false, showSearch: true, selectedIds: () => [],
    onClose: reason => { if (reason !== "done") close(); },
    onSelect: option => { choose(option.id); query.value = ""; },
    ...create && { onCreate: (title: string) => "new:" + title },
  } });
}

function order(start: string[]) {
  const paths = state(start);
  return {
    paths,
    add(path: string) { if (!paths.peek().includes(path)) paths.value = [...paths.peek(), path]; },
    draw(): Child {
      const rows = paths.value;
      return rows.map((path, i) => h(ActionRow, { key: path, label: asWritten(path), end: [
        i > 0 && h(Button, { key: "up", label: ["上移", "Up"], icon: "arrow-up", onPress: () => { paths.value = reorder(rows, i, -1); } }),
        i + 1 < rows.length && h(Button, { key: "down", label: ["下移", "Down"], icon: "arrow-down", onPress: () => { paths.value = reorder(rows, i, 1); } }),
        h(Button, { key: "remove", label: ["移出", "Remove"], icon: "x", onPress: () => { paths.value = rows.filter(one => one !== path); } }),
      ] }, sentence(asWritten("{path}"), { path: asWritten(path) })));
    },
  };
}

export function editWindow(journal: Journal): Draw {
  return async (screen, stay) => {
    const input = originalDialog.input.check(screen.input, "");
    const { view, source, sourceKey, link, from, to, current } = await originalAt(journal, input, stay);
    let replaced = false;
    if (!sourceKey) stay.on(filesChanged, ({ files, moved }) => {
      const covers = (path: string) => source.path === path || source.path.startsWith(path + "/");
      replaced ||= files.some(file => file.is !== "changed" && covers(file.path))
        || moved.some(move => covers(move.from) || covers(move.to));
    });
    const initial = source.text.slice(from, to), text = state(initial), saving = state(false);
    const label = asWritten(source.path + "#^" + link.block);
    const save = async () => {
      const draft = text.peek().trimEnd();
      if (draft === initial) { screen.close(); return; }
      if (replaced || !current()) refused("changed");
      saving.value = true;
      try {
        await stay.call(editThrough, { ...input, since: view.version, source: source.path, ...sourceKey && { sourceKey }, sourceSince: source.version, text: draft });
        screen.close();
      } finally { saving.value = false; }
    };
    mount(screen, stay, () => () => h(SettingSheet, {
      act: h(Button, { label: ["保存原文", "Save original"], tone: "main", onPress: save,
        ...!text.value.trim() && { blocked: ["请输入原文。", "Enter the block text."] as Words } }),
      beside: h(Button, { label: ["取消", "Cancel"], onPress: () => screen.close(),
        ...saving.value && { blocked: ["正在保存。", "Saving."] as Words } }),
    }, h(WritingField, { label, value: text, path: source.path, first: true,
      ...saving.value && { locked: ["正在保存。", "Saving."] as Words } })));
  };
}

export function windowFor(journal: Journal): Draw {
  return async (screen, stay) => {
    const ui = journal.context.use(screens), input = openCompose.input.check(screen.input, "");
    const { path, source, selected } = await subject(journal, input, stay);
    const close = () => screen.close(), action = input.as, join = action === "join";
    if (action === "split") {
      const draw = sections(source, stay, close);
      mount(screen, stay, surface => { surface.title(["按小标题拆分", "Split at headings"]); return draw; });
      return;
    }
    const files = order(input.paths?.length ? [...input.paths] : [path]);
    const mode = state("live");
    const label: Words = join ? ["加入笔记", "Add a note"] : action === "show" ? ["显示到哪篇笔记？", "Show in which note?"] : ["放到哪里？", "Where to?"];
    const latest = [...journal.context.own.all(works)].reverse().find(row => row.state === "done" && (row.does === "move" || row.does === "take-out"));
    const last = latest?.steps[0]?.path;
    const lists = () => new NoteList(ui.host.notes?.() ?? [], {
      linked: () => join ? files.paths.value : [path], label: { zh: label[0], en: label[1] }, onApply: paths => files.add(paths[0]!),
    }, { ...last && { last }, headings: !join });
    const list = lists();
    const send = async (id: string) => {
      if (!selected) { files.add(id); return; }
      if (id.startsWith("new:")) await stay.call(takeOut, { ...selected, title: id.slice(4) });
      else {
        const dest = list.place(id), note = await journal.read(dest.path, stay);
        const tree = parse(note.text);
        const heading = "from" in dest && tree.roots.find(root => root.kind === "heading" && root.title === dest.name && tree.locate(root).from === dest.from);
        const target = { to: dest.path, toSince: note.version };
        if ("from" in dest && !heading) refused("changed");
        const put = heading ? { ...target, at: placeFor(tree, heading), where: "end" as const } : target;
        if (action === "show") await stay.call(showElsewhere, { file: path, since: source.version, block: selected.blocks[0]!, ...put, as: mode.peek() === "copy" ? "copy" : "live" });
        else await stay.call(moveBlocks, { ...selected, ...put });
      }
      close();
    };
    mount(screen, stay, surface => {
      surface.title(join ? ["合并笔记", "Join notes"] : label);
      const search = picker(join ? lists : () => list, surface.life, label, id => { void send(id).catch(error => ui.host.report(error, surface.ground)); }, close, action === "move");
      return () => {
        const rows = files.paths.value;
        const act = h(Button, { label: fill(["合并 {n} 篇笔记", "Join {n} notes"], { n: rows.length }), tone: "main", ...rows.length < 2 && { blocked: ["请再选一篇笔记。", "Choose another note."] as Words },
          onPress: async () => { await stay.call(joinNotes, { files: rows }); close(); },
        });
        const inside = [
          action === "show" && h(Segmented, { label: ["显示方式", "Show as"], value: mode, options: [
            { id: "live", label: ["实时嵌入", "Live embed"] }, { id: "copy", label: ["带日期的副本", "Dated copy"] },
          ] }),
          join && files.draw(),
          search,
        ];
        return join ? h(SettingSheet, { act }, ...inside) : inside;
      };
    });
  };
}
