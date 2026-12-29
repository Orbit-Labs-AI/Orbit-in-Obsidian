import { openSettings } from "../../../../contracts/config.ts";
import { createMember, deleteMember, openCard, people, rosterNote, updateMember, type Member } from "../../../../contracts/identity.ts";
import { resolveConflict, type Screen, type Stay } from "../../../../kernel/index.ts";
import {
  ActionRow, AlertBar, asWritten, Button, counted, fill, h, list, Page, PersonMark, PlainField, popover, SettingIntro, state,
  type From, type Surface, type ToolbarAction, type Words,
} from "../../../../ui/index.ts";
import { acted, naming } from "../acting.ts";
import { W as groupWords } from "../groups/words.ts";
import { W as joinWords } from "../join/words.ts";
import type { Directory } from "./list.ts";
import { usernameOf } from "./naming.ts";
import { W } from "./words.ts";

export interface MemberWays {
  /** Whether I look after this team; only then I may say of somebody else who has joined that he has left. */
  maintains(): boolean;
  /** Verified authority role read from guard.maintainers only, never from names or claims. */
  role(member: Member): "administrator" | "maintainer" | null;
  /** The one act of the page; nothing before I have joined myself. */
  invite(): { readonly label: Words; readonly icon?: string; readonly tone?: "main" | "quiet" | "danger"; readonly onPress: (from: From) => unknown } | undefined;
  renameMe(me: Member): void;
  groups(): void;
  back(): void;
}

export function memberPage(surface: Surface<Screen, Stay>, members: Directory, ways: MemberWays) {
  const { screen, stay } = surface;
  const done = acted(surface);
  const seen = ({ key }: Member) => stay.get(people, key)?.$.revision;
  const change = async (row: Member, input: { readonly name?: string; readonly left?: boolean }, says: Words) => {
    const { act } = await stay.call(updateMember, { person: row.key, ...input });
    done(says, act);
  };
  const drop = async (row: Member, { event }: From) => {
    const expect = seen(row);
    const { act } = await stay.call(deleteMember, { person: row.key }, { press: screen.pressed(event), ...expect && { expect } });
    done(fill(W.removed, { name: row.name }), act);
  };

  const adding = Object.assign((from: From) => {
    const name = state(""), username = state("");
    return popover({ title: W.add, draw: close => {
      const add = async () => {
        const called = name.peek().trim(), login = username.peek().trim();
        const { out, act } = await stay.call(createMember, { members: [{ name: called, ...login && { username: login } }] });
        done(fill(out.added.length ? W.added : W.there, { name: called }), out.added.length ? act : null);
        close();
      };
      return [
        h(PlainField, { key: "name", label: W.name, value: name, kind: "words", place: "slip", first: true }),
        h(PlainField, { key: "username", label: W.username, value: username, kind: "words", place: "slip" }),
        h(Button, { key: "add", label: W.addAct, tone: "main", onPress: add, ...!name.value.trim() && { blocked: W.empty } }),
      ];
    } })(from);
  }, { opens: "dialog" as const });
  const renaming = (row: Member) => naming(fill(W.newName, { name: row.name }), row.name, name => change(row, { name }, fill(W.renamed, { name })));
  const actions = (row: Member): readonly ToolbarAction[] => {
    if (row.me) return [{ id: "rename", icon: "pencil", label: W.rename, onPress: () => ways.renameMe(row) }];
    if (row.stands === "in-a-note") return [];
    const free = row.stands === "nobody";
    return [
      ...free ? [{ id: "rename", icon: "pencil", label: W.rename, onPress: renaming(row) }] : [],
      ...free || ways.maintains() ? [{
        id: "left", icon: row.left ? "undo-2" : "log-out", label: row.left ? W.isBack : W.hasLeft,
        onPress: () => change(row, { left: !row.left }, fill(row.left ? W.backNow : W.leftNow, { name: row.name })),
      }] : [],
      ...free ? [{ id: "delete", icon: "trash-2", label: W.remove, onPress: (from: From) => drop(row, from) }] : [],
    ];
  };

  const standing = (row: Member) => row.left ? null : row.me ? W.you : row.stands === "in-a-note" ? W.noted : row.stands === "nobody" ? W.waits : row.stands === "confirmed" ? null : W.unchecked;
  /** Two names given while apart: whoever reads the list takes one, and both still find him. */
  const clash = (row: Member) => {
    const entry = stay.get(people, row.key), rivals = entry?.$.open.flatMap(one => one.is === "other-value" && one.field === "name" && typeof one.value === "string" ? [{ name: one.value, take: one.wrote.act }] : []) ?? [];
    if (!entry || !rivals.length || row.stands !== "nobody") return null;
    return [
      h(SettingIntro, { key: "says", text: W.clash }),
      h(ActionRow, { key: "names", label: W.clash }, [{ name: entry.name, take: "shown" }, ...rivals].map(({ name, take }) => h(Button, {
        key: take, label: asWritten(name),
        onPress: async ({ event }: From) => { await stay.call(resolveConflict, { of: people.id, key: row.key, field: "name", take }, { press: screen.pressed(event), expect: entry.$.revision }); },
      }))),
    ];
  };
  const shows = {
    label: W.title, place: "identity.members", id: (row: Member) => row.key, name: (row: Member) => row.name, empty: W.nobody,
    title: (row: Member) => h(PersonMark, { name: row.name, kind: row.me ? "me" : "person", seal: true, hue: row.hue, left: row.left }),
    more: clash,
    facts: [
      { id: "role", name: W.role, width: 120, draw: (row: Member) => { const r = ways.role(row); return r === "administrator" ? W.administrator : r === "maintainer" ? W.maintains : null; } },
      { id: "username", name: W.who, width: 130, draw: (row: Member) => { const login = usernameOf(row.key); return login && login !== row.name.toLowerCase() ? `@${login}` : null; } },
      { id: "stands", name: W.stands, width: 170, draw: standing },
    ],
    done: (row: Member) => row.left && W.gone,
    actions,
    onOpen: (row: Member) => stay.call(openCard, { person: row.key }),
  };
  const toNote = () => stay.call(openSettings, { setting: rosterNote.id });

  return {
    draw() {
      const note = members.note();
      const lines = [
        { id: "identity.add-member", icon: "user-plus", label: W.add, order: 1, onPress: adding },
        { id: "identity.groups", icon: "users", label: groupWords.title, note: counted(members.groups().length, "个", "group", "groups"), order: 2, onPress: ways.groups },
        { id: "identity.roster-note", icon: "file-text", label: W.fromNote, note: note ? asWritten(note.path) : W.noNote, order: 3, onPress: toNote },
      ];
      const act = ways.invite();
      return h(Page, {
        title: W.title,
        tools: [{ id: "identity.members.back", icon: "arrow-left", label: joinWords.back, onPress: ways.back }],
        more: lines,
        ...act && { act },
      }, [
        note?.trouble && h(AlertBar, { key: "note", tone: "warn", text: fill(note.trouble === "missing" ? W.missing : W.noNames, { path: note.path }), exits: [{ label: W.choose, onPress: toNote }] }),
        list({ ...shows, rows: members.list() }),
      ]);
    },
  };
}
