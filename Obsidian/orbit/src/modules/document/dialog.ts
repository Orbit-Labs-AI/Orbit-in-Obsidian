import { checkName, createNote, nameProblems } from "../../contracts/document.ts";
import { listDevices } from "../../contracts/identity.ts";
import { files, Refusal, type Context, type Draw, type Of } from "../../kernel/index.ts";
import { ActionRow, AlertBar, asWritten, Button, fill, h, mount, pair, Picker, screens, sentence, state, TextField, toast, type PickerOption, type Words } from "../../ui/index.ts";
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

  mount(screen, stay, ({ ground, life, answer }) => {
    const { keep } = ground.host;
    const restored = createNote.input.check(keep.read(key));
    const previous = restored.ok ? restored.value : undefined;
    const title = state(previous?.title ?? ""), path = state(previous?.path ?? folder);
    const authors = state<string[]>(team ? [...previous?.authors ?? []] : []);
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
      const input = typed();
      try {
        const { out } = await stay.call(createNote, input, { press: screen.pressed(event) });
        if (input.title === title.peek() && input.path === path.peek() && (!team || input.authors === authors.peek())) {
          keep.write(key, null);
          screen.close();
        }
        if (out.missed.length) toast(ui.here, { tone: "warn", text: fill(["笔记已新建，未能添加合著者：{names}", "Note created. Could not add: {names}"], { names: out.missed.join(", ") }) });
        await ui.notes.show(out.path);
      } catch (error) {
        if (life.ended) ground.report(error);
        else trouble.value = error instanceof Refusal ? pair(error.says) : asWritten(String(error));
      } finally {
        busy.value = false;
      }
    };
    life.on(screen.el, "keydown", event => {
      if (event.key !== "Enter" || event.defaultPrevented || event.isComposing || event.repeat || event.target !== screen.el.querySelector("input")) return;
      event.preventDefault();
      void submit(event);
    });

    return () => {
      const result = checked.ready.value ? checked.value.value : undefined;
      const problem = result?.problem ? pair(nameProblems[result.problem]) : undefined;
      return [
        h(TextField, { label: ["标题", "Title"], value: title, first: true, problem: title.value ? problem : undefined }),
        result?.path ? sentence(["{path}", "{path}"], { path: asWritten(result.path) }, "side") : null,
        h(Picker, { label: ["文件夹", "Folder"], options: folders.value, value: path, searchable: true, placeholder: root.label }),
        team && h(Picker, { label: ["合著者", "Co-authors"], options: people, kind: "people", multiple: true, selected: authors, searchable: true }),
        !kept.value && h(AlertBar, { tone: "warn", text: ["这台设备无法保留草稿。", "This device could not keep the draft."] }),
        trouble.value && h(AlertBar, { tone: "warn", text: trouble.value }),
        h(ActionRow, { label: create, end: h(Button, { tone: "main", label: create, blocked: busy.value ? ["正在新建", "Creating"] : problem, onPress: from => submit(from.event) }) }),
      ];
    };
  });
};
