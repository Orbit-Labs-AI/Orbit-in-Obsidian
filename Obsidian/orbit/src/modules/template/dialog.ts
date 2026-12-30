import { getOutline } from "../../contracts/docmodel.ts";
import { identityReads, listDevices } from "../../contracts/identity.ts";
import { taskModule } from "../../contracts/task.ts";
import {
  createNote, createTemplate, getTemplate, insertTemplate, listTemplates, openTemplates, undoTemplate,
  type Blank, type ExampleTemplate,
} from "../../contracts/template.ts";
import { Refusal, type Context, type Draw, type Of } from "../../kernel/index.ts";
import {
  ActionRow, AlertBar, asWritten, Button, Checkbox, Chip, EmptyState, fill, h, list, mount, pair, Picker, PlainField, screens, sentence, state, TextField, toast, withoutMarks,
  WritingField, DateField, type Child, type PickerOption, type State, type Words,
} from "../../ui/index.ts";
import { isDay } from "../../shared/day.ts";

import { TOO_LARGE } from "./fill.ts";

type Mode = Of<typeof openTemplates["input"]>["as"];
type ListedTemplate = Of<typeof listTemplates["output"]>["templates"][number];
type TemplateDetail = Of<typeof getTemplate["output"]>;

const EASY_TO_SEE = 7;
const EXAMPLE_KEYS: readonly ExampleTemplate[] = ["meeting", "design", "decision", "weekly", "log"];

export const drawTemplateDialog = (context: Context): Draw => (screen, stay) => {
  const ui = context.use(screens);
  const initial = (screen.input as Of<typeof openTemplates["input"]> | undefined) ?? { as: "note" as const };
  const mode: Mode = initial.as;
  const targetPath = initial.path ?? ui.note.peek()?.path ?? "";
  const draftKey = `template.use/${stay.me}/${mode}/${targetPath}`;
  const team = stay.workspace.kind === "team";

  mount(screen, stay, surface => {
    const { ground, life, answer } = surface;
    if (mode === "save") surface.title(["存为模板", "Save as template"]);
    const { keep } = ground.host;
    const savedDraft = keep.read(draftKey) as { template?: string; title?: string; folder?: string; answers?: Record<string, string> } | null;

    const query = state("");
    const selectedTemplate = state<string>(initial.template ?? savedDraft?.template ?? "");
    const noteTitle = state(savedDraft?.title ?? "");
    const noteFolder = state(mode === "note" ? (initial.path ?? savedDraft?.folder ?? "") : "");
    const saveName = state(targetPath.replace(/^.*\//, "").replace(/\.md$/i, ""));
    const blankWords = state("");
    const blankLabel = state("");
    const blankPairs = state<Record<string, string>>({});
    const answers = state<Record<string, string>>({ ...(savedDraft?.answers ?? {}), ...(initial.answers ?? {}) });
    const skippedTasks = state<Record<number, boolean>>({});
    const busy = state(false);
    const trouble = state<Words | null>(null);
    const refreshTick = state(0);

    const textInputs = new Map<string, State<string>>();
    const flagInputs = new Map<string, State<boolean>>();
    const taskChecks = new Map<number, State<boolean>>();

    const syncAnswer = (name: string, next: string) => {
      if ((answers.peek()[name] ?? "") === next) return;
      answers.value = { ...answers.peek(), [name]: next };
      trouble.value = null;
    };

    const textSignalOf = (name: string, fallback: string): State<string> => {
      let sig = textInputs.get(name);
      if (!sig) {
        sig = state(answers.peek()[name] ?? fallback);
        textInputs.set(name, sig);
        life.effect(() => { syncAnswer(name, sig!.value); });
      }
      return sig;
    };

    const flagSignalOf = (name: string, fallback: boolean): State<boolean> => {
      let sig = flagInputs.get(name);
      if (!sig) {
        sig = state((answers.peek()[name] ?? (fallback ? "yes" : "no")) === "yes");
        flagInputs.set(name, sig);
      }
      return sig;
    };

    const taskCheckOf = (line: number): State<boolean> => {
      let sig = taskChecks.get(line);
      if (!sig) {
        sig = state(!skippedTasks.peek()[line]);
        taskChecks.set(line, sig);
      }
      return sig;
    };

    const listed = answer<Of<typeof listTemplates["output"]>>(listTemplates, () => {
      void refreshTick.value;
      return query.value.trim() ? { words: query.value.trim() } : {};
    });

    const detail = answer<TemplateDetail>(getTemplate, () => {
      const tpl = selectedTemplate.value;
      if (!tpl) return undefined;
      return {
        template: tpl,
        answers: answers.value,
        ...(noteTitle.value.trim() ? { title: noteTitle.value.trim() } : {}),
      };
    });

    const targetOutline = mode === "insert" && targetPath
      ? answer<Of<typeof getOutline["output"]>>(getOutline, { file: targetPath })
      : null;

    const devices = team && stay.may(listDevices).yes ? answer<Of<typeof listDevices["output"]>>(listDevices, {}) : null;

    const peopleOptions = (): PickerOption[] => {
      const seen = new Set<string>();
      const opts: PickerOption[] = [];
      const add = (id: string, name: string, kind: "person" | "agent") => {
        if (!id || seen.has(id)) return;
        seen.add(id);
        opts.push({ id, label: asWritten(name), person: { kind, name } });
      };
      add(stay.me, stay.nameOf(stay.me) || stay.me, "person");
      const stop = context.items(identityReads, items => {
        const reads = items[0]?.code;
        if (!reads) return;
        for (const agent of reads.localAgents()) {
          add(`${stay.me}/${agent.id}`, agent.name, "agent");
        }
      });
      stop();
      if (team) {
        for (const dev of devices?.value.value ?? []) {
          if (dev.is === "other" && dev.whose) add(dev.whose, stay.nameOf(dev.whose) || dev.whose, "person");
        }
      }
      return opts;
    };

    life.effect(() => {
      if (mode === "save") return;
      const rows = listed.value.value?.templates ?? [];
      if (!selectedTemplate.peek() && rows.length) {
        selectedTemplate.value = rows[0]!.template;
      }
    });

    life.effect(() => {
      if (mode === "save") return;
      keep.write(draftKey, {
        template: selectedTemplate.value,
        title: noteTitle.value,
        folder: noteFolder.value,
        answers: answers.value,
      });
    });

    const installExamples = async (event: Event) => {
      if (busy.peek()) return;
      busy.value = true;
      trouble.value = null;
      try {
        for (const example of EXAMPLE_KEYS) {
          try {
            await stay.call(createTemplate, { from: { example } }, { press: screen.pressed(event) });
          } catch {
          }
        }
        refreshTick.value = refreshTick.peek() + 1;
      } finally {
        busy.value = false;
      }
    };

    const submitUse = async (event: Event) => {
      if (busy.peek()) return;
      const tpl = selectedTemplate.peek();
      const info = detail.value.value;
      if (!tpl || !info) return;
      busy.value = true;
      trouble.value = null;
      try {
        const chosenTasks = info.tasks.filter(t => !skippedTasks.peek()[t.line]).map(t => t.line);
        const press = screen.pressed(event);
        const noteVersion = targetOutline?.value.value?.version ?? info.version;
        const out = mode === "insert"
          ? (await stay.call(insertTemplate, {
              template: tpl,
              file: targetPath,
              since: noteVersion,
              answers: answers.peek(),
              tasks: chosenTasks,
            }, { press })).out
          : (await stay.call(createNote, {
              template: tpl,
              answers: answers.peek(),
              ...(noteTitle.peek().trim() ? { title: noteTitle.peek().trim() } : {}),
              ...(noteFolder.peek().trim() ? { folder: noteFolder.peek().trim() } : {}),
              tasks: chosenTasks,
            }, { press })).out;

        keep.write(draftKey, null);
        screen.close();
        toast(ui.here, {
          key: `template.done.${out.run}`,
          text: mode === "insert"
            ? fill(["已将模板插入“{path}”", "Inserted the template into “{path}”"], { path: asWritten(out.path) })
            : fill(["已新建“{path}”", "Created “{path}”"], { path: asWritten(out.path) }),
          action: {
            label: ["撤回", "Take back"],
            onPress: async from => {
              const done = new AbortController();
              try {
                const caller = ui.stay(AbortSignal.any([context.signal, done.signal]));
                await caller.call(undoTemplate, { run: out.run, path: out.path }, { press: ui.pressed(from.event) });
              } finally {
                done.abort();
              }
            },
          },
          lasting: true,
        });
        if (mode === "note") await ui.notes.show(out.path);
      } catch (error) {
        if (life.ended) ground.report(error);
        else trouble.value = error instanceof Refusal ? pair(error.says) : asWritten(String(error));
      } finally {
        busy.value = false;
      }
    };

    const submitSave = async (event: Event) => {
      if (busy.peek() || !targetPath) return;
      busy.value = true;
      trouble.value = null;
      try {
        const currentPairs = { ...blankPairs.peek() };
        if (blankWords.peek().trim() && blankLabel.peek().trim()) {
          currentPairs[blankWords.peek().trim()] = blankLabel.peek().trim();
        }
        const { out } = await stay.call(createTemplate, {
          from: { file: targetPath, ...(Object.keys(currentPairs).length ? { blanks: currentPairs } : {}) },
          ...(saveName.peek().trim() ? { name: saveName.peek().trim() } : {}),
        }, { press: screen.pressed(event) });
        screen.close();
        toast(ui.here, {
          key: "template.saved",
          text: fill(["已存为模板“{path}”", "Saved the template as “{path}”"], { path: asWritten(out.template) }),
        });
      } catch (error) {
        if (life.ended) ground.report(error);
        else trouble.value = error instanceof Refusal ? pair(error.says) : asWritten(String(error));
      } finally {
        busy.value = false;
      }
    };

    const renderBlank = (blank: Blank): Child => {
      const label = asWritten(blank.name);
      if (blank.as === "choice" && blank.choices?.length) {
        const opts: PickerOption[] = blank.choices.map(c => ({ id: c, label: asWritten(c) }));
        return h(Picker, { label, options: opts, value: textSignalOf(blank.name, blank.start ?? blank.choices[0]!) });
      }
      if (blank.as === "person") {
        return h(Picker, { label, options: peopleOptions, kind: "people", value: textSignalOf(blank.name, blank.start ?? ""), searchable: true });
      }
      if (blank.as === "yes") {
        const checked = flagSignalOf(blank.name, blank.start === "yes");
        return h(Checkbox, {
          label,
          checked,
          onChange: next => {
            checked.value = next;
            syncAnswer(blank.name, next ? "yes" : "no");
          },
        });
      }
      const value = textSignalOf(blank.name, blank.start ?? "");
      return blank.as === "day" && (!value.peek() || isDay(value.peek())) ? h(DateField, { label, value }) : h(WritingField, { label, value, lines: blank.as === "long" ? "some" : "one" });
    };

    return () => {
      if (mode === "save") {
        const addPair = () => {
          const w = blankWords.peek().trim();
          const n = blankLabel.peek().trim();
          if (!w || !n) return;
          blankPairs.value = { ...blankPairs.peek(), [w]: n };
          blankWords.value = "";
          blankLabel.value = "";
        };
        const entries = Object.entries(blankPairs.value);
        return [
          h(TextField, { label: ["模板名称", "Template name"], value: saveName, first: true }),
          h(WritingField, { label: ["笔记里要变成填空的文字", "Words in the note to turn into a blank"], value: blankWords, lines: "one" }),
          h(TextField, { label: ["填空的名称", "Name of the blank"], value: blankLabel }),
          h(ActionRow, { label: ["添加一处空", "Add blank"] }, h(Button, { label: ["添加一处空", "Add blank"], onPress: addPair })),
          ...entries.map(([w, n]) => sentence(["“{words}” → {blank}", "“{words}” → {blank}"], { words: asWritten(w), blank: asWritten(`{{${n}}}`) }, "side")),
          trouble.value && h(AlertBar, { tone: "warn", text: trouble.value }),
          h(ActionRow, {
            label: ["存为模板", "Save as template"],
          }, h(Button, { tone: "main", label: ["存为模板", "Save as template"], blocked: busy.value ? ["正在保存", "Saving"] : undefined, onPress: from => submitSave(from.event) })),
        ];
      }

      const data = listed.value.value;
      const rows = data?.templates ?? [], chosenTemplate = selectedTemplate.value;
      const info = detail.value.value;
      const emptyFolder = listed.ready.value && !rows.length && !query.value.trim();
      if (emptyFolder && !info && (!chosenTemplate || detail.ready.value)) {
        return [
          h(EmptyState, {
            reason: ["模板文件夹里还没有模板", "No templates in your template folder yet"],
            detail: ["放入 5 个现成的模板，马上可以新建会议纪要、设计方案、决策请求、周报和带表单的记录表。", "Put 5 ready-made templates into your template folder to make a meeting note, a design plan, a decision request, a weekly report or a log sheet with a form right away."],
          }),
          h(ActionRow, {
            label: ["放入 5 个现成模板", "Add 5 ready-made templates"],
          }, h(Button, { tone: "main", label: ["放入 5 个现成模板", "Add 5 ready-made templates"], blocked: busy.value ? ["正在放入", "Adding"] : undefined, onPress: from => installExamples(from.event) })),
        ];
      }

      const tooLarge = info && info.text === undefined;
      const taskOn = context.isOn(taskModule);
      const chosenCount = info ? info.tasks.filter(t => !skippedTasks.value[t.line]).length : 0;
      const actionLabel: Words = mode === "insert"
        ? (taskOn && chosenCount > 0
            ? fill(["插入模板并创建 {n} 个任务", chosenCount === 1 ? "Insert template and 1 task" : "Insert template and {n} tasks"], { n: chosenCount })
            : ["插入模板", "Insert template"])
        : (taskOn && chosenCount > 0
            ? fill(["新建笔记并创建 {n} 个任务", chosenCount === 1 ? "New note and 1 task" : "New note and {n} tasks"], { n: chosenCount })
            : ["新建笔记", "New note"]);

      return [
        (rows.length > EASY_TO_SEE || query.value.trim() !== "") && h(TextField, { label: ["查找模板", "Find a template"], value: query, first: true }),
        !emptyFolder && list<ListedTemplate>({
          label: ["模板", "Templates"],
          place: "template.use",
          rows,
          id: row => row.template,
          name: row => row.name,
          sign: row => row.template === chosenTemplate ? h(Chip, { icon: "check", label: ["已选择", "Chosen"], words: "hidden" }) : null,
          facts: [
            { id: "about", name: ["用途", "About"], width: 180, draw: row => row.about ?? null },
            { id: "tasks", name: ["任务", "Tasks"], width: 72, end: true, draw: row => row.tasks ? fill(["{n} 个任务", row.tasks === 1 ? "1 task" : "{n} tasks"], { n: row.tasks }) : null },
            { id: "blanks", name: ["填空", "Blanks"], width: 72, end: true, draw: row => row.blanks ? fill(["{n} 处填空", row.blanks === 1 ? "1 blank" : "{n} blanks"], { n: row.blanks }) : null },
          ],
          empty: ["没有匹配的模板", "No matching templates"],
          onOpen: row => {
            selectedTemplate.value = row.template;
            skippedTasks.value = {};
            taskChecks.clear();
            trouble.value = null;
          },
        }),
        info && mode === "note" ? h(PlainField, { label: ["新笔记标题", "Title of new note"], value: noteTitle, kind: "words", first: true, placeholder: info.title ? asWritten(info.title) : undefined }) : null,
        info && mode === "note" ? h(PlainField, { label: ["文件夹", "Folder"], value: noteFolder, kind: "words", placeholder: info.folder ? asWritten(info.folder) : undefined }) : null,
        ...(info ? info.blanks.map(renderBlank) : []),
        ...(info && info.tasks.length && !taskOn
          ? [h(AlertBar, { tone: "ink", text: ["任务模块已停用，本次只写入笔记，不创建任务。", "The Tasks module is switched off; only the note will be written, and no tasks will be created."] })]
          : []),
        ...(info && info.tasks.length && taskOn
          ? info.tasks.map(task => {
              const checked = taskCheckOf(task.line);
              return h(Checkbox, {
                label: asWritten(task.due ? `${task.title} (${task.due})` : task.title),
                checked,
                onChange: next => {
                  checked.value = next;
                  skippedTasks.value = { ...skippedTasks.peek(), [task.line]: !next };
                },
              });
            })
          : []),
        ...(info && info.left.length
          ? [h(AlertBar, {
              tone: "warn",
              text: fill(["有 {n} 处 Templater 内容不会运行，也不会写进笔记。", info.left.length === 1 ? "1 Templater part will not run and stays out of the note." : "{n} Templater parts will not run and stay out of the note."], { n: info.left.length }),
            })]
          : []),
        tooLarge && h(AlertBar, { tone: "warn", text: pair(TOO_LARGE) }),
        info?.text ? sentence(["预览：{text}", "Preview: {text}"], { text: asWritten(withoutMarks(info.text.slice(0, 400))) }, "side") : null,
        trouble.value && h(AlertBar, { tone: "warn", text: trouble.value }),
        listed.ready.value && (info || !chosenTemplate) && h(ActionRow, {
          label: actionLabel,
        }, h(Button, {
          tone: "main",
          label: actionLabel,
          blocked: busy.value ? ["正在处理", "Working"] : !info ? ["请选择一个模板", "Choose a template"] : tooLarge ? pair(TOO_LARGE) : undefined,
          onPress: from => submitUse(from.event),
        })),
      ];
    };
  });
};
