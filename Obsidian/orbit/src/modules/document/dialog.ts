import { checkName, createNote, localNotes, nameProblems } from "../../contracts/document.ts";
import { listDevices } from "../../contracts/identity.ts";
import { auto, propertyModule, teamScheme } from "../../contracts/property.ts";
import { files, Refusal, type Context, type Draw, type Of } from "../../kernel/index.ts";
import { ActionRow, AlertBar, asWritten, Button, Checkbox, fill, h, mount, pair, Picker, screens, state, TextField, toast, type PickerOption, type Words } from "../../ui/index.ts";
import { parentOf } from "../../shared/paths.ts";

const root: PickerOption = { id: "", label: ["仓库根目录", "Vault root"] };
const create: Words = ["新建", "Create"];

export const drawNewNote = (context: Context): Draw => (screen, stay) => {
  const ui = context.use(screens), vault = context.use(files, stay);
  const from = (screen.input as { path?: string } | undefined)?.path;
  const place = from ?? ui.note.peek()?.path ?? "";
  const folder = place && !vault.get(place)?.folder ? parentOf(place) : place;
  const key = "document.new/" + stay.me + "/" + (from ?? "");
  const team = stay.workspace.kind === "team";

  mount(screen, stay, ({ ground, life, answer, heading, setting }) => {
    const { keep } = ground.host;
    const restored = createNote.input.check(keep.read(key));
    const previous = restored.ok ? restored.value : undefined;
    const title = state(previous?.title ?? ""), path = state(previous?.path ?? folder);
    const authors = state<string[]>(team ? [...previous?.authors ?? []] : []);
    const manual = team && stay.isOn(propertyModule) && context.has(localNotes)
      ? { auto: setting(auto), scheme: setting(teamScheme), checked: state(false) } : null;
    const choice = () => manual && !manual.auto.value && manual.scheme.value === "seven" ? manual.checked : null;
    const folders = state<PickerOption[]>([root]), busy = state(false), kept = state(true);
    const trouble = state<Words | null>(null);
    const checked = answer<Of<typeof checkName.output>>(checkName, () => ({ title: title.value, path: path.value }));
    const devices = team && stay.may(listDevices).yes ? answer<Of<typeof listDevices.output>>(listDevices, {}) : null;
    const people = () => {
      const names = new Set<string>();
      for (const device of devices?.value.value ?? []) {
        if (device.is === "other" && device.whose && device.whose !== stay.me) names.add(device.whose);
      }
      return [...names].map((id): PickerOption => ({ id, label: asWritten(id), person: { kind: "person", name: id } }));
    };

    void context.work.run({ lane: "soon", from: stay, signal: screen.signal }, async caller => {
      const choices = [root];
      let seen = 0;
      for (const entry of vault.all()) {
        if (++seen % 256 === 0) await context.work.breathe(caller);
        if (entry.folder && entry.path && entry.path !== "/") choices.push({ id: entry.path, label: asWritten(entry.path) });
      }
      if (!life.ended) folders.value = choices;
    }).catch(error => { if (!life.ended) ground.report(error); });

    const typed = () => ({ title: title.value, path: path.value, ...(team && { authors: authors.value }) });
    life.effect(() => {
      const draft = typed();
      kept.value = keep.write(key, draft.title || draft.path !== folder || draft.authors?.length ? draft : null);
      trouble.value = null;
    });

    const submit = async (event: Event) => {
      if (busy.peek()) return;
      busy.value = true;
      const input = { ...typed(), ...choice()?.peek() && { creditMe: true } };
      try {
        const { out } = await stay.call(createNote, input, { press: screen.pressed(event) });
        if (input.title === title.peek() && input.path === path.peek() && (!team || input.authors === authors.peek())) {
          keep.write(key, null);
          screen.close();
        }
        if (out.missed.length) toast(ui.here, { tone: "warn", text: fill(["笔记已新建，未能添加合著者：{names}", "Note created. Could not add co-authors: {names}"], { names: out.missed.join(", ") }) });
        await ui.notes.show(out.path);
      } catch (error) {
        if (life.ended) ground.report(error);
        else trouble.value = error instanceof Refusal ? pair(error.says) : asWritten(String(error));
      } finally {
        busy.value = false;
      }
    };
    life.on(screen.el.closest<HTMLElement>(".orbit-dialog") ?? screen.el, "keydown", event => {
      if (event.key !== "Enter" || event.defaultPrevented || event.isComposing || event.repeat || !(event.target as Element).matches?.(".orbit-text-field-input")) return;
      event.preventDefault();
      if (!wrongName()) void submit(event);
    });

    const checkedNow = () => checked.ready.value ? checked.value.value : undefined;
    /** What the title says under itself, on Enter too. An empty one says nothing there, so the act has to. */
    const wrongName = () => title.value ? checkedNow()?.problem : undefined;
    const naming = () => {
      const problem = wrongName();
      return h(TextField, { label: ["笔记标题", "Note title"], value: title, size: "title", first: true, problem: problem ? pair(nameProblems[problem]) : undefined });
    };
    const named = heading(naming);

    return () => {
      const now = checkedNow(), problem = now?.problem, credit = choice(), saved: Words = now?.path ? fill(["保存为“{path}”。", "Saved as “{path}”."], { path: now.path }) : ["笔记保存在这个文件夹中。", "The note is saved in this folder."];
      return [
        !named && naming(),
        h(Picker, { label: ["文件夹", "Folder"], note: saved, place: "settings", options: folders.value, value: path, searchable: true, placeholder: root.label }),
        credit && h(Checkbox, { label: ["仅为这篇笔记署名", "Credit me on this note only"], checked: credit,
          note: ["在共享笔记中，你也会被列为所有者和审阅人。", "On a shared note, you’ll also be the owner and reviewer."] }),
        team && h(Picker, { label: ["合著者", "Co-authors"], note: ["将所选成员列为这篇笔记的合著者。", "List the selected members as co-authors of this note."], place: "settings", options: people, kind: "people", multiple: true, selected: authors, searchable: true }),
        !kept.value && h(AlertBar, { tone: "warn", text: ["这台设备无法保留草稿。", "This device could not keep the draft."] }),
        trouble.value && h(AlertBar, { tone: "warn", text: trouble.value }),
        h(ActionRow, { label: create }, h(Button, { tone: "main", label: create, blocked: busy.value ? ["正在新建", "Creating"] : problem ? pair(nameProblems[problem]) : undefined, onPress: from => submit(from.event) })),
      ];
    };
  });
};
