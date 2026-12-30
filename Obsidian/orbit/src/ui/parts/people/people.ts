import { createElement } from "preact";
import { uiWords, type PeopleSpec } from "../../../contracts/ui.ts";
import { canonical } from "../../../shared/old.ts";
import { component, state, type Child } from "../../component.ts";
import { s } from "../../schema.ts";
import { asWritten, fill, pair } from "../../words.ts";
import { PickerDraft } from "../picker/draft.ts";
import { PickerList, type PickerOption } from "../picker/picker.ts";
import type { CloseSlip } from "../popover/popover.ts";

type Workspace = "solo" | "team";
const NOBODY = "none";

export function choices<Value>(spec: PeopleSpec<Value>, workspace: Workspace) {
  const people = spec.people().filter(({ face }) => workspace === "team" || (face.kind === "agent" && face.of === undefined));
  if (workspace === "solo" && !people.length) return null;
  const visible = new Map(people.map(person => [canonical(person.value), person]));
  const chosen = new Map(spec.chosen().map(value => [canonical(value), value] as const).filter(([id]) => workspace === "team" || visible.has(id)));
  const missing = new Set<string>(), options: PickerOption[] = [];
  if (spec.nobody) options.push({ id: NOBODY, label: pair(spec.nobody) });
  for (const id of new Set([...chosen.keys(), ...visible.keys()])) {
    const person = visible.get(id);
    if (!person) {
      missing.add(id);
      options.push({ id, label: asWritten(spec.nameOf(chosen.get(id)!)), note: pair(uiWords.unknown) });
      continue;
    }
    const { name, face, note, refused } = person;
    options.push({
      id, label: asWritten(name), keywords: face.also,
      person: { name, kind: face.kind, behalf: face.of, left: face.stands === "left" },
      note: note ? pair(note) : face.stands === "not-joined" ? pair(uiWords["not-joined"]) : face.also?.[0] ? fill(["也叫 {name}", "also known as {name}"], { name: face.also[0] }) : undefined,
      refused: refused && pair(refused),
    });
  }
  const multiple = spec.takes === "several";
  const draft = new PickerDraft({
    selected: [...chosen.keys()], multiple, most: spec.most, missing,
    ...(spec.nobody ? { nobody: NOBODY } : { required: true }),
    apply: ({ add, remove }, event) => spec.onApply({
      add: add.map(id => visible.get(id)!.value),
      remove: remove.map(id => chosen.get(id)!),
    }, event),
  });
  return { draft, options, multiple, label: pair(spec.label), about: spec.about && pair(spec.about) };
}

export const People = component({
  id: "people",
  name: ["选择成员", "Choose people"],
  purpose: ["按姓名、登录名或曾用名选择，一次保存全部修改。", "Find a person by name, login or former name and save the choices together."],
  props: { open: s.own<() => ReturnType<typeof choices>>(), close: s.own<CloseSlip>() },
  words: {}, role: "group",
  keys: [{ press: "Enter", does: ["选择当前项", "Chooses the current row"] }, { press: "Escape", does: ["取消", "Cancels the changes"] }],
  states: {
    one: ["选择一人", "Choose one"], several: ["选择多人", "Choose several"],
    missing: ["不在名单上的人", "No longer on the list"], solo: ["只选自己的 Agent", "Only my agents"],
  },
}, ui => {
  const list = ui.props.peek().open(), query = state("");
  return ({ close }) => list && createElement("div", ui.at(),
    createElement(PickerList, { spec: {
      ...list, kind: "generic", workspace: "team", wakeableOnly: false, inline: false, showSearch: true, query, onClose: close,
    } }));
});

export const people = <Value>(spec: PeopleSpec<Value>, workspace: Workspace, close: CloseSlip): Child =>
  createElement(People, { open: () => choices(spec, workspace), close });
