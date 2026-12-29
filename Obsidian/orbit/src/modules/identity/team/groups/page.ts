import { createGroup, deleteGroup, groups, updateGroup, type MemberGroup, type PersonId } from "../../../../contracts/identity.ts";
import type { Key, Screen, Stay } from "../../../../kernel/index.ts";
import {
  asWritten, Button, counted, fill, h, list, Page, Picker, PickerList, PlainField, popover, state,
  type From, type PickerOption, type Surface, type ToolbarAction,
} from "../../../../ui/index.ts";
import { acted, naming } from "../acting.ts";
import type { Directory } from "../members/list.ts";
import { W as memberWords } from "../members/words.ts";
import { W } from "./words.ts";

export function groupPage(surface: Surface<Screen, Stay>, members: Directory, back: () => void) {
  const { screen, stay } = surface, done = acted(surface), keyOf = (row: MemberGroup) => row.key as Key<"group">;
  const nameOf = (id: PersonId) => members.of(id)?.name ?? id;
  const people = (): readonly PickerOption[] => members.list().filter(one => !one.left).map(({ key, name, also, me, hue }) => ({
    id: key, label: asWritten(name), keywords: also, person: { name, kind: me ? "me" as const : "person" as const, hue },
  }));

  const making = Object.assign((from: From) => {
    const name = state(""), chosen = state<string[]>([]);
    return popover({ title: W.make, draw: close => {
      const make = async () => {
        const called = name.peek().trim(), { act } = await stay.call(createGroup, { name: called, members: chosen.peek() });
        close();
        done(fill(W.created, { name: called }), act);
      };
      return [
        h(PlainField, { key: "name", label: W.name, value: name, kind: "words", place: "slip", first: true }),
        h(Picker, { key: "who", label: W.who, options: people, selected: chosen, multiple: true, kind: "people", placeholder: W.nobody, searchable: true }),
        h(Button, { key: "make", label: W.create, tone: "main", onPress: make, ...!name.value.trim() && { blocked: memberWords.empty } }),
      ];
    } })(from);
  }, { opens: "dialog" as const });

  const choosing = (row: MemberGroup) => Object.assign((from: From) => {
    const query = state(""), now = () => members.groups().find(one => one.key === row.key)?.members ?? [];
    return popover({ title: fill(["“{name}”里有谁", "Who is in {name}"], { name: row.name }), head: "heard", draw: close => h(PickerList, { spec: {
      label: W.who, kind: "people", workspace: "team", wakeableOnly: false, multiple: true, showSearch: true, inline: false, query, options: people, selectedIds: now, onClose: () => close(),
      onSelect: ({ id }: PickerOption) => { void stay.call(updateGroup, { group: keyOf(row), ...now().includes(id) ? { remove: [id] } : { add: [id] } }); },
    } }) })(from);
  }, { opens: "dialog" as const });

  const actions = (row: MemberGroup): readonly ToolbarAction[] => [
    { id: "who", icon: "users", label: W.who, onPress: choosing(row) },
    { id: "rename", icon: "pencil", label: W.rename, onPress: naming(fill(W.newName, { name: row.name }), row.name, async name => {
      const { act } = await stay.call(updateGroup, { group: keyOf(row), name });
      done(fill(W.renamed, { name }), act);
    }) },
    { id: "delete", icon: "trash-2", label: W.remove, onPress: async ({ event }) => {
      const expect = stay.get(groups, keyOf(row))?.$.revision;
      const { act } = await stay.call(deleteGroup, { group: keyOf(row) }, { press: screen.pressed(event), ...expect && { expect } });
      done(fill(W.removed, { name: row.name }), act);
    } },
  ];
  const shows = {
    label: W.title, place: "identity.groups", id: (row: MemberGroup) => row.key, name: (row: MemberGroup) => row.name, empty: W.none, actions,
    facts: [
      { id: "who", name: W.who, width: 320, least: 120, draw: (row: MemberGroup) => row.members.map(nameOf).join(", ") || null },
      { id: "count", name: W.count, width: 90, end: true, draw: (row: MemberGroup) => row.members.length ? counted(row.members.length, "人", "person", "people") : W.nobody },
    ],
  };
  return {
    draw: () => h(Page, { title: W.title, tools: [
      h(Button, { key: "back", icon: "arrow-left", label: W.back, onPress: back }),
      h(Button, { key: "make", icon: "plus", tone: "main", label: W.make, onPress: making }),
    ] }, list({ ...shows, rows: members.groups() })),
  };
}
