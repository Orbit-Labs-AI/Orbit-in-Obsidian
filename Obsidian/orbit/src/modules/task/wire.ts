import { watchPoint } from "../../shared/points.ts";
import { noteTitle } from "../../shared/path.ts";
import { classifyTarget } from "../../shared/privacy.ts";
import {
  anchors as anchorsPoint, moveAnchor, passages as anchorPassages, saysOf,
  type AnchorKey, type Anchors, type Evidence, type PassageNow, type Shown, type Span,
} from "../../contracts/anchor.ts";
import { openItem } from "../../contracts/detail.ts";
import { ensureFile, fileRegister, registerChanged, type FileKey } from "../../contracts/document.ts";
import { fields as fieldsPoint } from "../../contracts/editor.ts";
import {
  addTaskPassages, createTask, openFromSelection, taskPassagesDialog, tasks, type Task, type TaskKey,
} from "../../contracts/task.ts";
import {
  filesChanged, Refusal, type Context, type Draw, type Eye, type Json, type Key, type Look, type Name, type Of, type Screen, type Speaker, type Stay, type Stop,
} from "../../kernel/index.ts";
import {
  ActionRow, AlertBar, Button, h, list, mount, Native, pair, screens, Segmented, sentence, state, WritingField, toast,
  type Life, type Screens, type Words,
} from "../../ui/index.ts";
import { createTaskModule } from "./index.ts";
import {
  createTaskNoteMarks, drawnQuote, isPlainCheckboxLine, visiblePassages, watchTaskPassages,
  type TaskPassagesWatch,
} from "./passages.ts";

interface Pick { readonly at: string; readonly since: string; readonly span: Span | null; readonly words: string }
interface DialogInput { readonly file: FileKey; readonly reads: string; readonly task?: TaskKey; readonly title?: string }
interface Reported { readonly anchor: AnchorKey; readonly words: string; readonly file: FileKey | null; readonly read: Evidence | null; readonly now: PassageNow }
interface ShownRow extends Reported { readonly lost: boolean; readonly says: Name | null }

const refusal = {
  noNote: { zh: "先打开一篇笔记", en: "Open a note first" },
  noSelection: { zh: "先在笔记里选中一段文字", en: "Select a passage in the note first" },
  notFound: { zh: "未找到这段原文", en: "This passage was not found" },
} as const satisfies Record<string, Name>;

const words = {
  passages: ["原文", "Passages"],
  countOne: ["1 处原文", "1 passage"],
  count: ["{n} 处原文", "{n} passages"],
  hidden: ["原文不可见", "Passages hidden"],
  found: ["找到了", "Found"],
  chooseAgain: ["重新选择", "Choose again"],
  choose: ["在笔记里选中要改指的一处原文", "Select the passage in the note that it should point at"],
  useSelection: ["用选中的文字", "Use the selection"],
  intro: ["把这些原文建成一项任务，或加到已有任务上。", "Turn these passages into a task, or add them to one."],
  newTask: ["新建任务", "New task"],
  addToTask: ["加到已有任务", "Add to a task"],
  title: ["标题", "Title"],
  titleNeeded: ["先写标题", "Give it a title first"],
  pickTask: ["加到哪项任务", "Which task"],
  pickNeeded: ["先选一项任务", "Choose a task first"],
  noTasks: ["没有可加入的任务", "No task to add to"],
  create: ["新建任务", "Create task"],
  add: ["加入任务", "Add passages"],
  cancel: ["取消", "Cancel"],
  act: ["由原文建任务", "Task from passages"],
  offer: ["选中原文后打开“由原文建任务”。", "Open “Task from passages” to turn the selected text into a task."],
  offerOpen: ["打开", "Open"],
  noPassages: ["这项任务没有可读的原文。", "This task has no readable passage."],
} as const satisfies Record<string, Words>;

const named = {
  countOne: { zh: "1 处原文", en: "1 passage" },
  count: { zh: "{n} 处原文", en: "{n} passages" },
  hidden: { zh: "原文不可见", en: "Passages hidden" },
  found: { zh: "找到了", en: "Found" },
} as const satisfies Record<string, Name>;

const selectionError = (code: string) => new Refusal(code, openFromSelection.refuses![code]!);
const countOf = (n: number): Name => n === 1 ? named.countOne : { zh: named.count.zh.replace("{n}", String(n)), en: named.count.en.replace("{n}", String(n)) };

const parsePicks = (raw: string): readonly Pick[] => {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.flatMap((item): Pick[] => {
      if (typeof item !== "object" || item === null) return [];
      const { at, since, span, words: text } = item as { at?: unknown; since?: unknown; span?: unknown; words?: unknown };
      if (typeof at !== "string" || typeof since !== "string" || typeof text !== "string") return [];
      const have = typeof span === "object" && span !== null && Number.isSafeInteger((span as Span).from) && Number.isSafeInteger((span as Span).to) ? { from: (span as Span).from, to: (span as Span).to } : null;
      return [{ at, since, span: have, words: text }];
    });
  } catch { return []; }
};

const suggestedTitle = (picks: readonly Pick[]): string => {
  const first = picks[0];
  if (!first) return "";
  const line = drawnQuote(first.words).trim().split(/\r?\n/).find(one => one.trim());
  return (line?.trim() ?? "").slice(0, 120);
};

const labelOf = (now: PassageNow): Name => saysOf(now) ?? named.found;
const lostOf = (now: PassageNow): boolean => now.is !== "here";
const fromPick = (one: Pick) => ({ at: one.at, since: one.since, ...(one.span ? { span: one.span } : {}) });

export const wireTaskModule = (context: Context, caller: Speaker) => {
  let stopWatch: (() => void) | undefined, moduleStay: Stay | undefined;
  const readers = new Set<() => void>();
  const registerTick = state(0);
  const anchors = watchPoint(context, anchorsPoint, () => {
    registerTick.value += 1;
    for (const restart of [...readers]) restart();
  });
  const register = watchPoint(context, fileRegister, code => {
    stopWatch?.();
    stopWatch = code?.watch(() => { registerTick.value += 1; });
    registerTick.value += 1;
  });
  const anchorsNow = async (): Promise<Anchors | undefined> => { await anchors.ready; return anchors.now; };
  context.defer(() => {
    stopWatch?.();
    stopWatch = undefined;
    readers.clear();
    moduleStay = undefined;
  });

  const getScreens = (): Screens => context.use(screens);
  const getStay = (ui: Screens): Stay => (moduleStay ??= ui.stay(context.signal));

  const about = (file: FileKey, eye: Look = context) => {
    void registerTick.value;
    const info = register.now?.about(file, eye);
    if (!info || info.is !== "here" || !info.path) return null;
    return { path: info.path, name: noteTitle(info.path), key: info.key, scope: classifyTarget(context.workspace, register.now, file, undefined, eye) };
  };

  const fileKnown = (file: FileKey, eye: Look): boolean => {
    void registerTick.value;
    if (!register.now) return false;
    return classifyTarget(context.workspace, register.now, file, undefined, eye) !== "unknown";
  };

  const same = (one: Key, other: Key, eye: Look = context): boolean => {
    void registerTick.value;
    if (one === other) return true;
    if (!register.now || !one.startsWith("file:") || !other.startsWith("file:")) return false;
    return register.now.same(one as FileKey, other as FileKey, eye);
  };

  const keyFor = async (path: string, ui: Screens, eye: Look): Promise<FileKey> => {
    await register.ready;
    if (!register.now || register.now.privacy(path, eye) === "unknown") throw selectionError("private");
    const existing = register.now.keyOf(path, eye);
    if (existing) return existing;
    if (eye.by.agent) throw new Refusal("missing", refusal.noNote);
    return (await getStay(ui).call(ensureFile, { path })).out.file;
  };

  const watchSeen = (engine: Anchors, file: FileKey, show: (all: ReadonlyMap<AnchorKey, Shown>) => void): Stop => {
    let stop: Stop | undefined, ended = false;
    const path = about(file)?.path;
    void (path !== undefined && context.has(screens) ? getScreens().notes.text(path) : Promise.resolve(null)).then(text => {
      if (ended || context.signal.aborted) return;
      if (text !== null) engine.see(file, text);
      stop = engine.watch(file, show);
    });
    return () => { ended = true; stop?.(); };
  };

  const taskPassages: TaskPassagesWatch = {
    watch(file, show) {
      let stop: (() => void) | undefined, turn = 0;
      const restart = () => {
        stop?.();
        const mine = ++turn;
        void anchorsNow().then(engine => {
          if (mine !== turn || context.signal.aborted) return;
          if (!engine) return show([]);
          stop = watchTaskPassages(context, { watch: (note, tell) => watchSeen(engine, note, tell) }, same, file, show);
        });
      };
      readers.add(restart);
      restart();
      return () => { readers.delete(restart); turn++; stop?.(); };
    },
  };

  const marks = createTaskNoteMarks(context, {
    passages: taskPassages,
    keyOf: path => register.now?.keyOf(path, context),
    onKeys: run => registerTick.subscribe(run),
    see: (file, text, edits) => anchors.now?.see(file, text, edits).version ?? null,
    open: task => void getStay(getScreens()).call(openItem, { item: task }),
  });

  const selection = (ui: Screens, path: string) => {
    const picked = ui.notes.picked();
    return picked?.path === path && picked.spans.length ? picked : null;
  };

  const fromSelection = async (input: Of<typeof openFromSelection.input>, eye: Eye): Promise<Of<typeof openFromSelection.output>> => {
    const ui = getScreens(), current = ui.note.value;
    const path = input.path ?? current?.path;
    if (!path) throw selectionError("no-note");
    const picked = selection(ui, path);
    if (!picked) throw selectionError("no-selection");
    const engine = await anchorsNow();
    if (!engine) throw selectionError("anchors-off");
    if (picked.spans.every(span => isPlainCheckboxLine(picked.text, span))) throw selectionError("checkbox-line");
    const file = await keyFor(path, ui, eye);
    const { version } = engine.see(file, picked.text);
    const reads = await Promise.all(picked.spans.slice(0, 20).map(async span => (await engine.read(file, version, span)).read));
    const picks: readonly Pick[] = reads.map(one => ({ at: one.place, since: one.version, span: one.span ?? null, words: one.words }));
    const payload: Record<string, Json> = { file, reads: JSON.stringify(picks), ...(input.task ? { task: input.task } : {}) };
    if (eye.by.agent) {
      const offer = toast(ui.here, { key: "task.from-selection", lasting: true, arrives: true, text: words.offer, action: { label: words.offerOpen, onPress: () => ui.open(taskPassagesDialog, payload) } });
      context.defer(offer.close);
      return { shown: "offered" };
    }
    await ui.open(taskPassagesDialog, payload);
    return { shown: "here" };
  };

  const chooseAgain = async (anchor: AnchorKey, file: FileKey) => {
    const ui = getScreens(), info = about(file);
    if (!info) throw new Refusal("missing", refusal.notFound);
    await ui.notes.show(info.path);
    const engine = await anchorsNow();
    const notice = toast(ui.here, {
      key: "task.choose-again", lasting: true, text: words.choose,
      action: { label: words.useSelection, onPress: async () => {
        const picked = selection(ui, info.path);
        if (!engine || !picked) throw new Refusal("no-selection", refusal.noSelection);
        const span = picked.spans[0]!;
        const { version } = engine.see(file, picked.text);
        const { read } = await engine.read(file, version, span);
        await getStay(ui).call(moveAnchor, { anchor, to: { at: read.place, since: read.version, ...(read.span ? { span: read.span } : {}) } });
        notice.close();
      } },
    });
    context.defer(notice.close);
  };

  const drawPassages: Draw = (screen, stay) => {
    const input = screen.input as DialogInput;
    const picks = parsePicks(input.reads);
    const title = state(input.title ?? suggestedTitle(picks));
    const mode = state<string>(input.task ? "task" : "new");
    const chosen = state<ReadonlySet<string>>(new Set(input.task ? [input.task] : []));
    const problem = state<Words | null>(null);
    mount(screen, stay, ({ life }) => {
      const available = state<readonly Task[]>([]);
      life.own(stay.live(tasks, {}, rows => { available.value = rows; }));
      return () => {
        const openTasks = available.value.filter(one => !one.archived && one.status !== "done" && one.status !== "canceled");
        const path = about(input.file)?.path;
        const chosenTask = [...chosen.value][0];
        const blocked = mode.value === "new" ? (!title.value.trim() ? words.titleNeeded : undefined) : (!chosenTask ? words.pickNeeded : undefined);
        const submit = async (from: { readonly event: Event }) => {
          problem.value = null;
          const passages = picks.map(fromPick);
          try {
            if (mode.value === "new") await stay.call(createTask, { title: title.value.trim(), passages }, { press: screen.pressed(from.event) });
            else if (chosenTask) await stay.call(addTaskPassages, { task: chosenTask as TaskKey, passages }, { press: screen.pressed(from.event) });
            screen.close();
          } catch (error) {
            if (error instanceof Refusal) problem.value = pair(error.says);
            else throw error;
          }
        };
        const quotes = picks.map((one, index) => h(Native, {
          key: "q" + String(index),
          mount: (element: HTMLElement, own: Life) => { context.use(fieldsPoint)(own).show(element, { text: drawnQuote(one.words), shape: "short" }); },
        }));
        return [
          sentence(words.intro, {}),
          ...quotes,
          !input.task && h(Segmented, { label: words.act, options: [{ id: "new", label: words.newTask }, { id: "task", label: words.addToTask }], value: mode, along: "row" }),
          mode.value === "new"
            ? h(WritingField, { label: words.title, value: title, lines: "one", first: true, ...(path ? { path } : {}), ...(blocked && !title.value.trim() ? { problem: words.titleNeeded } : {}) })
            : list({
              label: words.pickTask, place: "task.passages-dialog", rows: openTasks, id: one => one.key, name: one => one.title,
              facts: [], chosen, empty: sentence(words.noTasks, {}),
              onOpen: one => { chosen.value = new Set([one.key]); problem.value = null; },
            }),
          problem.value && h(AlertBar, { tone: "warn", text: problem.value }),
          h(ActionRow, {
            label: words.act,
            end: h(Button, { label: mode.value === "new" ? words.create : words.add, tone: "main", blocked, onPress: submit }),
          }, h(Button, { label: words.cancel, onPress: () => screen.close() })),
        ];
      };
    });
  };

  const passagesPart = {
    says: (item: Key, stay: Stay, show: (said: Name | null) => void): Stop => {
      let row: Task | undefined, stopped = false;
      const tell = () => {
        if (stopped) return;
        if (!row) { show(null); return; }
        const seen = visiblePassages(stay, row.passages, file => fileKnown(file, stay));
        show(seen.shown.length ? countOf(seen.shown.length) : seen.partial ? named.hidden : null);
      };
      const stops: Stop[] = [
        stay.live(tasks, { where: one => one.key === item }, rows => { row = rows[0]; tell(); }),
        stay.live(anchorPassages, {}, tell),
      ];
      stay.on(registerChanged, tell);
      stay.on(filesChanged, tell);
      return () => { stopped = true; for (const stop of stops) stop(); };
    },
    draw: (screen: Screen, stay: Stay) => {
      mount(screen, stay, ({ life }) => {
        const { item } = screen.input as { item: TaskKey };
        const rows = state<readonly ShownRow[]>([]);
        let turn = 0;
        const refresh = async () => {
          const at = ++turn;
          const engine = await anchorsNow();
          const current = stay.get(tasks, item);
          if (at !== turn || stay.signal.aborted) return;
          if (!current || !engine) { rows.value = []; return; }
          const anchors = current.passages.map(one => one.anchor);
          const reports = anchors.length ? await engine.report(anchors, stay) : [];
          if (at !== turn || stay.signal.aborted) return;
          const byAnchor = new Map(reports.map(one => [one.anchor, one]));
          rows.value = current.passages.flatMap(({ anchor, words: quote }): ShownRow[] => {
            const row = stay.get(anchorPassages, anchor);
            if (!row || (row.file && !fileKnown(row.file, stay))) return [];
            const report = byAnchor.get(anchor), now: PassageNow = report?.now ?? { is: "unknown" };
            return [{ anchor, words: quote, file: row.file ?? null, read: row.chosen ?? row.read ?? null, now, lost: lostOf(now), says: saysOf(now) }];
          });
        };
        life.own(stay.live(tasks, { where: one => one.key === item }, () => { void refresh(); }));
        life.own(stay.live(anchorPassages, {}, () => { void refresh(); }));
        stay.on(registerChanged, () => { void refresh(); });
        stay.on(filesChanged, () => { void refresh(); });
        void refresh();
        const open = async (one: ShownRow) => {
          if (!one.file) return;
          const ui = getScreens(), info = about(one.file);
          if (!info) return;
          const engine = await anchorsNow();
          let span: Span | undefined;
          if (engine && one.read) {
            const text = await ui.notes.text(info.path);
            if (text !== null) {
              const { version } = engine.see(one.file, text);
              span = (await engine.locate(one.file, version, one.read))?.span ?? undefined;
            }
          }
          await ui.notes.show(info.path, span && { span });
        };
        return () => rows.value.length
          ? list({
            label: words.passages, place: "task.passages", facts: [], rows: rows.value, id: one => one.anchor,
            name: one => drawnQuote(one.words).slice(0, 120),
            more: one => {
              const note = one.file ? about(one.file)?.name ?? "" : "";
              const found = one.lost ? labelOf(one.now) : one.says;
              if (!found) return note;
              const said = pair(found);
              return note ? [`${note} · ${said[0]}`, `${note} · ${said[1]}`] as const : said;
            },
            onOpen: one => open(one),
            actions: one => one.lost && one.file ? [{ id: "choose", icon: "refresh-cw", label: words.chooseAgain, onPress: () => void chooseAgain(one.anchor, one.file!) }] : [],
            empty: sentence(words.noPassages, {}),
          })
          : sentence(words.noPassages, {});
      });
    },
  };

  return createTaskModule({ anchors: () => anchorsNow(), fileKnown, openFromSelection: fromSelection, marks, drawPassages, passagesPart })(context, caller);
};

export default wireTaskModule;
