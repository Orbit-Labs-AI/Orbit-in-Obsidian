import { MOST, openTidy, reasons, tidyAll, tidyDialog, tidySettingsName, undoTidy, type Look, type NoteChange, type NoteRow, type Tidied } from "../../contracts/property.ts";
import { localRights } from "../../contracts/access.ts";
import { digest, type Context, type Draw, type Lines, type Of, type Screen, type Stay } from "../../kernel/index.ts";
import {
  Advanced, AlertBar, asWritten, Button, Checkbox, component, counted, Disclosure, fill, h, LoadingState, mount, pair,
  PlainField, s, screens, SettingIntro, SettingItemRow, SettingSheet, state, toast, UnfoldingAction, type Child, type Fold, type Screens, type Words,
} from "../../ui/index.ts";
import { interrupted, TidySession } from "./session.ts";

const undo: Words = ["撤销", "Undo"], more: Words = ["查看下一页", "Next page"], back: Words = ["上一页", "Previous page"];
const notes = (n: number) => counted(n, "篇笔记", "note", "notes");
const words = (zh: string, en: string): Words => [zh, en];
const action = (label: Words, onPress: () => unknown, main = false) => h(Button, { label, onPress, tone: main ? "main" : "quiet" });
const intro = (text: Words) => h(SettingIntro, { text });

function outcome({ notes: total, left, state }: Pick<Tidied, "notes" | "left" | "state">): Words {
  if (state === "writing") return ["整理已暂停。", "Tidying is paused."];
  if (state === "undoing") return ["撤销已暂停。", "Undo is paused."];
  const result: Words = state === "undone" ? ["已撤销 {n} 的整理", "Undid tidying for {n}"] : ["已整理 {n}", "Tidied {n}"];
  return fill(left ? ["{result}，另有 {left} 保持原样。", "{result}. Left {left} unchanged."] : ["{result}。", "{result}."], {
    result: fill(result, { n: notes(total - left) }), left: notes(left),
  });
}

function announce(ui: Screens, stay: Stay, result: Tidied) {
  const { run } = result;
  return toast(ui.here, { key: "property.tidy", text: outcome(result),
    ...(result.state === "done" && result.notes > result.left && { action: { label: undo, onPress: async ({ event }) => {
      await stay.call(undoTidy, { run }, { press: ui.pressed(event) });
    } } }),
  });
}

const changes: Record<NoteChange["what"], Words> = {
  renamed: ["将 {name} 改为 {to}", "Rename {name} to {to}"],
  removed: ["移除 {name}", "Remove {name}"],
  filled: ["补上 {name}", "Fill in {name}"],
  set: ["更新 {name}", "Update {name}"],
  format: ["调整 {name} 的格式", "Format {name}"],
  tag: ["移除标签 #{name}", "Remove #{name}"],
  order: ["调整顺序", "Reorder properties"],
};
function details(row: NoteRow): Words[] {
  if (row.stands) return [pair(row.stands.says)];
  if (row.refused) return [pair(reasons[row.refused])];
  const result: Words[] = [];
  const edits = row.changes.map(({ what, name, to }) => fill(changes[what], { name, to: to ?? "" }));
  if (edits.length) result.push([edits.map(c => c[0]).join("；"), edits.map(c => c[1]).join("; ")]);
  if (row.kept.length) result.push(["保留 " + row.kept.join("、"), "Keep " + row.kept.join(", ")]);
  if (row.missing.length) result.push(["仍缺少 " + row.missing.join("、"), "Still missing: " + row.missing.join(", ")]);
  return result;
}

const quiet = { words: {}, role: "group", keys: [], states: { rest: ["查看", "Reading"] } } as const;
const Pages = component({
  id: "property-pages", name: ["分批查看", "Browse in batches"], purpose: ["每次只显示一小批笔记或选项。", "Show just a few notes or choices at a time."], ...quiet,
  props: { total: s.number(), row: s.own<(index: number) => Child>() },
}, () => {
  const from = state(0), size = 10;
  return ({ total, row }) => {
    const at = from.value < total ? from.value : 0, end = Math.min(at + size, total);
    return [
      ...Array.from({ length: end - at }, (_, i) => row(at + i)),
      at > 0 && action(back, () => { from.value = at - size; }),
      end < total && action(more, () => { from.value = at + size; }),
    ];
  };
});

const Pick = component({
  id: "property-pick", name: ["选择移除项", "Choose what to remove"], purpose: ["更改后只更新预览。", "A change updates the preview only."], ...quiet,
  props: { title: s.text(), note: s.words(), checked: s.flag(), change: s.own<(next: boolean) => void>() },
}, ui => {
  const checked = state(ui.props.peek().checked);
  return ({ title, note, change }) => h(Checkbox, { checked, label: asWritten(title), note, onChange: change });
});

function choices(page: TidySession, { choice, tags, properties }: Look): Child {
  const folds: Fold[] = [];
  if (tags.length) folds.push({
    id: "tags", says: fill(["{all} 个标签，移除 {n} 个", "Tags: remove {n} of {all}"], { all: tags.length, n: choice.removeTags.length }),
    draw: () => h(Pages, { key: "tags", total: tags.length, row: index => {
      const { tag, notes: n, suggested } = tags[index]!;
      return h(Pick, { key: choice.look + tag, title: "#" + tag, checked: choice.removeTags.includes(tag),
        note: suggested ? fill(["建议移除：{n} 已在别处注明", "Suggested: already described elsewhere in {n}"], { n: notes(n) }) : notes(n),
        change: on => page.choose("removeTags", tag, on) });
    } }),
  });
  if (properties.length) folds.push({
    id: "properties", says: fill(["{all} 个自设属性，移除 {n} 个", "Custom properties: remove {n} of {all}"], { all: properties.length, n: choice.removeProperties.length }),
    draw: () => h(Pages, { key: "properties", total: properties.length, row: index => {
      const { name, notes: n, examples } = properties[index]!;
      return h(Pick, { key: choice.look + name, title: name, checked: choice.removeProperties.includes(name),
        note: examples.length ? fill(["{n}，例如 {value}", "{n}, for example: {value}"], { n: notes(n), value: examples.join(", ") }) : notes(n),
        change: on => page.choose("removeProperties", name, on) });
    } }),
  });
  return folds.length > 0 && h(Disclosure, { label: ["移除哪些内容", "What to remove"], place: "property.choices", folds });
}

const Sheet = component({
  id: "property-sheet", name: ["整理笔记属性", "Tidy note properties"], purpose: ["看清哪些笔记会改，整理后可以撤销。", "See which notes will change, tidy them and undo."],
  props: { screen: s.own<Screen>(), stay: s.own<Stay>(), ui: s.own<Screens>(), active: s.own<Set<Screen>>() }, ...quiet,
}, view => {
  const { screen, stay, ui, active } = view.props.peek(), page = new TidySession(stay, error => view.ground.report(error));
  const allowed = state(localRights(stay, stay.by).maintains);
  view.life.own(stay.rights(() => { allowed.value = localRights(stay, stay.by).maintains; }));
  active.add(screen);
  view.life.own(() => { active.delete(screen); page.stop(); });
  void page.open((screen.input as { history?: boolean } | undefined)?.history === true);
  const note = (path: string) => h(SettingItemRow, { key: path, name: asWritten(path), notes: [] },
    h(UnfoldingAction, { icon: "file-text", toward: "start", label: ["打开笔记", "Open note"], onPress: async () => { await ui.notes.show(path); screen.close(); } }));
  const offset = page.offset;
  const grouped = (page: Look | Tidied, place: string, label: Words) => {
    const { rows, next } = page, source = "choice" in page ? page.choice.look : page.run;
    const groups = new Map<string, { lines: Words[]; paths: string[] }>();
    for (const row of rows) {
      const lines = "why" in row ? [pair(reasons[row.why])] : details(row);
      const key = "why" in row ? row.why : JSON.stringify(lines);
      const group = groups.get(key);
      if (group) group.paths.push(row.path);
      else groups.set(key, { lines, paths: [row.path] });
    }
    const folds: Fold[] = [...groups].sort(([, a], [, b]) => b.paths.length - a.paths.length).map(([key, { lines, paths }]) => {
      const change: Words = [lines.map(line => line[0]).join("；"), lines.map(line => line[1]).join("; ")];
      return {
        id: digest(key), says: fill(["{change} · {n}", "{change} · {n}"], { change, n: notes(paths.length) }),
        draw: () => h(Pages, { total: paths.length, row: i => note(paths[i]!) }),
      };
    });
    return [
      folds.length > 0 && h(Disclosure, { key: `${place}:${source}:${offset.value}`, label, place, folds }),
      offset.value > 0 && action(back, () => readPage(offset.value - MOST)),
      next !== null && action(more, () => readPage(next)),
    ];
  };
  const look = () => page.scan(), close = () => screen.close();
  const advanced = () => {
    const earlier = page.history.value.filter(row => row.run !== page.result.value?.run);
    return h(Advanced, { key: "advanced", place: "property.history", holds: earlier.length
      ? fill(["指定文件夹和 {n}", "Folder and {n}"], { n: counted(earlier.length, "次整理记录", "previous run", "previous runs") }) : ["指定文件夹", "Choose a folder"] },
      h(PlainField, { kind: "path", label: ["只看这个文件夹", "Limit to folder"], placeholder: ["整个仓库", "Entire vault"], value: page.folder, clearable: true }),
      action(["重新预览", "Preview again"], look),
      earlier.length > 0 && h(Pages, { key: "history", total: earlier.length, row: i => {
        const run = earlier[i]!;
        return h(SettingItemRow, { key: run.run, name: asWritten(run.name), notes: [outcome(run)] },
          action(interrupted(run) ? ["查看暂停的整理", "Review paused run"] : ["查看", "View"], () => page.show(run.run)));
      } }));
  };
  const preview = (found: Look) => {
    const { choice } = found, n = choice.notes, folder = choice.folder ?? "";
    const changed = page.folder.value.trim() !== folder;
    const act = changed ? action(["预览所选范围", "Preview selection"], look, true)
      : n ? h(Button, { label: fill(["整理 {n}", "Tidy {n}"], { n: notes(n) }), tone: "main", onPress: () => page.tidy(),
        blocked: allowed.value ? undefined : pair(tidyAll.refuses["not-yours"]) })
      : action(["完成", "Done"], close, true);
    const status = n ? fill(["已检查 {all}", "Checked {all}"], { all: notes(found.notes) })
      : fill(["已检查 {all}，没有要整理的属性。", "No properties to tidy in {all} checked."], { all: notes(found.notes) });
    return h(SettingSheet, { act }, intro(folder ? fill(["{folder}：{status}", "{folder}: {status}"], { folder, status }) : status),
      choices(page, found),
      grouped(found, "property.changes", ["会修改的笔记", "Notes that change"]),
      advanced());
  };
  async function readPage(after: number) {
    const current = page.result.peek();
    if (current) await page.show(current.run, after);
    else await page.next(after);
  }
  const result = (out: Tidied) => {
    const paused = interrupted(out);
    const act = paused ? action(["继续", "Go on"], () => page.resume(), true)
      : out.state === "undone" && !out.left ? action(["完成", "Done"], close, true)
      : action(out.state === "undone" ? ["重新尝试撤销", "Retry undo"] : undo, () => page.undo(), true);
    return h(SettingSheet, { act }, intro(fill(["{name}：{status}", "{name}: {status}"], { name: out.name, status: outcome(out) })),
      out.state === "writing" && action(undo, () => page.undo()),
      grouped(out, "property.unchanged", ["保持原样的笔记", "Notes left unchanged"]),
      !paused && advanced());
  };
  return () => {
    const busy = page.busy.value, progress = page.progress.value, failure = page.trouble.value;
    if (busy && busy !== "choices") {
      const label = busy === "undo" ? words("正在撤销…", "Undoing…") : busy === "tidy" ? words("正在整理…", "Tidying…") : words("正在检查…", "Checking…");
      return h(SettingSheet, { act: busy !== "history" && action(["停止", "Stop"], () => page.stop()) },
        intro(progress ? fill(["{label}已处理 {done} / {all}", "{label} {done} of {all}"], { label, done: progress.done, all: progress.of }) : label),
        h(LoadingState, { kind: "line", label, done: progress?.done, total: progress?.of || undefined }));
    }
    return [
      failure && h(AlertBar, { text: failure, tone: "warn" }),
      page.result.value ? result(page.result.value) : page.preview.value ? preview(page.preview.value)
        : h(SettingSheet, { act: action(["预览笔记", "Preview notes"], look, true) }, !failure && intro(["还没有整理记录。", "No tidying runs yet."])),
    ];
  };
});

export function windowFor(context: Context) {
  const active = new Set<Screen>();
  let notice: ReturnType<typeof toast> | undefined;
  const draw: Draw = (screen, stay) => {
    notice?.close();
    mount(screen, stay, () => h(Sheet, { screen, stay, active, ui: context.use(screens) }));
  };
  const maintenance: Lines = (_, show) => show([{
    kind: "row", id: "property.tidy", name: { zh: "整理笔记属性", en: "Tidy the properties of notes" },
    what: { zh: "检查已有笔记的属性，预览后统一补全或改正。每次整理都可以撤销。", en: "Checks the properties of existing notes and completes or corrects them after a preview. Each run can be undone." },
    control: { words: { zh: "整理", en: "Tidy" }, act: { by: openTidy, input: {}, name: tidySettingsName } },
  }]);
  const open = async (input: Of<typeof openTidy.input>) => { await context.use(screens).open(tidyDialog, input); };
  let person: Stay | undefined;
  const finished = (result: Tidied) => {
    if (!context.has(screens) || context.signal.aborted || active.size) return;
    const ui = context.use(screens);
    notice = announce(ui, person ??= ui.stay(context.signal), result);
  };
  return { draw, open, maintenance, finished };
}
