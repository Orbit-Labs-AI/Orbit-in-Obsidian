import {
  accessWindow, confirmPeople, deleteRule, edits, priorities, protectPlace, refusals, setPriority, updateRule,
  type Edits, type Place,
} from "../../contracts/access.ts";
import { openActivity } from "../../contracts/activity.ts";
import { sends } from "../../contracts/detail.ts";
import { openHistory } from "../../contracts/history.ts";
import { filesChanged, Refusal, undo, type AnyOperation, type Context, type Draw, type Eye, type Files, type Of, type Revision } from "../../kernel/index.ts";
import { takesRule } from "./change.ts";
import { folderKey } from "../../shared/home.ts";
import {
  ActionRow, AlertBar, asWritten, Button, Disclosure, fill, h, mount, pair, PickerList, PropertyList, WritingField, screens, sentence, state, toast,
  type Child, type PickerOption, type Property, type Words,
} from "../../ui/index.ts";
import { contactsOf, inherited } from "./confirm.ts";
import { requestAction } from "./lock.ts";
import type { Places } from "./places.ts";
import { editorsOf, people } from "./sentences.ts";

const choose: Words = ["选择文件夹", "Choose a folder"];
const above: Words = ["沿用上级规则", "Use the parent rule"];
const none = { zh: "尚未指定", en: "Not set" };
const owners: Words = ["负责人", "People in charge"];
const members: Words = ["成员", "Members"];
const edit: Words = ["可以修改", "Can edit"];
const chosenOnly: Words = ["选定的成员", "Selected members"];
const lock: Words = ["锁定", "Lock"];
const agents: Words = ["我的 Agent", "My agents"];
const duties: Words = ["职责", "Responsibility"];
const priorityName: Words = ["优先级", "Priority"];
const alreadyInCharge: Words = ["{name}（负责人）", "{name} (in charge)"];
const unowned: Words = ["目前没有负责人。", "Nobody is in charge here."];
const more: Words = ["更多规则", "More rules"];

export const openHere = (context: Context, here: Places) => async ({ path }: { path: string }, eye: Eye) => {
  if (!context.has(screens)) throw new Refusal("off", screens.missing);
  const ui = context.use(screens);
  const open = () => ui.open(accessWindow, { path });
  if (eye.by.agent || eye.by.person !== context.me) {
    toast(ui.here, { key: "access.open", text: ["查看编辑权限", "Review editing permissions"], arrives: true,
      action: { label: ["打开", "Open"], onPress: open } });
    return { shown: "offered" as const };
  }
  const where = here.placed(path);
  if (where === "outside" || where === "not-ready") throw new Refusal(where, refusals[where]);
  await open();
  return { shown: "here" as const };
};

type Option = PickerOption & { readonly id: string };
const option = (id: string, label: Words): Option => ({ id, label });

export const accessDialog = (context: Context, here: Places, vault: Files | undefined): Draw => (screen, stay) => {
  const ui = context.use(screens), solo = stay.workspace.kind === "solo";
  const input = screen.input as { path?: string; review?: boolean } | undefined;
  const path = state(input?.path ?? ""), revision = state(0), send = sends(stay, screen.pressed);
  const refresh = () => { revision.value = revision.peek() + 1; };
  const plain: Words = solo ? ["编辑权限", "Editing permissions"] : pair(accessWindow.name);
  const titled: Words = solo ? ["“{where}”的编辑权限", "Editing permissions for “{where}”"] : ["谁能修改“{where}”", "Who can edit “{where}”"];
  const title = state(plain);
  let titleOf: { path: string; name: Words } | undefined;
  stay.on(filesChanged, () => { titleOf = undefined; refresh(); });
  mount(screen, stay, ({ ground, life, title: heads }) => {
    life.own(here.reads.watch(refresh));
    heads(title);
    life.effect(() => {
      void revision.value;
      const about = !input?.review && path.value ? here.reads.about(path.value) : null, file = about && vault?.get(about.path);
      title.value = file ? fill(titled, { where: placeName(file) }) : plain;
    });
    const commit = async (by: AnyOperation, input: object, event: Event | undefined, expect?: readonly Revision[]) => {
      try {
        const { act } = await send({ by, input, ...expect?.length && { expect } }, event);
        if (act) toast(ground, { key: "access.rule", text: ["已更新编辑权限", "Editing permissions updated"],
          action: { label: ["撤销", "Undo"], onPress: from => send({ by: undo, input: { act } }, from.event) } });
        return true;
      } catch (error) {
        ui.host.report(error, ground);
        return false;
      }
    };

    function choices(label: Words, rows: readonly PickerOption[], chosen: readonly string[], pick: (id: string, event: Event) => unknown,
      close: () => void, multiple = false): Child {
      return h(PickerList, { spec: {
        label, kind: "generic", workspace: solo ? "personal" : "team", wakeableOnly: false, multiple,
        showSearch: rows.length > 6, inline: false, query: state(""), selectedIds: () => chosen,
        options: () => rows, onClose: close,
        onSelect({ id }: PickerOption, event: Event) { close(); void pick(id, event); },
      } });
    }

    /** One rule in its row: the name at the left, at the right what holds, which whoever may set it can change. */
    const rule = (id: string, name: Words, allowed: boolean, value: Words, rows: readonly PickerOption[], chosen: readonly string[],
      pick: (id: string, event: Event) => unknown, multiple = false): Property => allowed
      ? { id, name, value, change: { slip: (close: () => void) => choices(name, rows, chosen, pick, close, multiple) } }
      : { id, name, draw: value };

    function placeName({ path: at, folder }: { readonly path: string; readonly folder?: unknown }): Words {
      if (titleOf?.path === at) return titleOf.name;
      const leaf = at.slice(at.lastIndexOf("/") + 1), suffix = "/" + folderKey(leaf);
      let duplicate = false;
      if (!folder) for (const one of vault?.all() ?? []) {
        if (one.path !== at && !one.folder && ("/" + folderKey(one.path)).endsWith(suffix)) { duplicate = true; break; }
      }
      titleOf = { path: at, name: asWritten(folder ? at : (duplicate ? at : leaf).replace(/\.md$/i, "")) };
      return titleOf.name;
    }

    function chooseFolder(): Child {
      const folders = [...vault?.all() ?? []].filter(one => one.folder && takesRule(one.path));
      return choices(choose, folders.map(one => option(one.path, asWritten(one.path))), [], id => { path.value = id; }, () => screen.close());
    }

    function confirm(): Child {
      if (solo || stay.role() !== "maintainer") return h(AlertBar, { text: pair(refusals.maintainers) });
      const rows = inherited(here), contacts = contactsOf(here);
      if (!rows.length) return h(AlertBar, { text: ["没有待确认的规则。", "There are no names left to confirm."] });
      const names = (row: Place) => [...new Set([...row.owners, ...row.editors])];
      const clear = rows.every(({ row }) => !row.$.open.length && names(row).every(contacts.known));
      return [
        ...rows.map(({ path, row }) => sentence(["“{where}”：{who}。", "“{where}”: {who}."], {
          where: asWritten(path), who: pair(people(names(row), here, none)),
        })),
        clear ? h(Button, { label: ["确认这些人", "Confirm these people"], tone: "main", onPress: async ({ event }) => {
          if (await commit(confirmPeople, { paths: rows.map(one => one.path) }, event, rows.map(one => one.row.$.revision))) screen.close();
        } }) : h(AlertBar, { text: pair(confirmPeople.refuses.unclear), tone: "warn" }),
      ];
    }

    return () => {
      void revision.value;
      if (input?.review) return confirm();
      const request = path.value;
      if (!request) return chooseFolder();
      const about = here.reads.about(request);
      if (!about) return h(AlertBar, { text: pair(refusals["not-ready"]) });
      const at = about.path, file = vault?.get(at);
      if (!file) return h(AlertBar, {
        text: [`找不到“${at}”。`, `“${at}” is missing.`], tone: "warn",
        exits: [{ label: choose, onPress: () => { path.value = ""; } }],
      });
      const rows = here.at(at, file.folder) ?? [], row = rows[0]?.row, expect = rows.map(one => one.row.$.revision);
      const canSet = here.sets(at, file.folder, stay.by).yes;
      const update = (data: Omit<Of<typeof updateRule.input>, "path">, event?: Event) => commit(updateRule, { path: at, ...data }, event, expect);
      const protect = (data: Omit<Of<typeof protectPlace.input>, "path">, event: Event) => commit(protectPlace, { path: at, ...data }, event, expect);
      const current = (from: string | null) => from !== null && folderKey(from) === folderKey(at);
      const locked = !!about.locked, label = pair(accessWindow.name);
      const protection = (): readonly Property[] => [
        rule("lock", lock, canSet && (!locked || current(about.locked)), locked ? ["已锁定", "Locked"] : ["未锁定", "Unlocked"],
          [option("yes", ["锁定", "Lock"]), option("no", ["解锁", "Unlock"])], [locked ? "yes" : "no"],
          (id, event) => protect({ locked: id === "yes" }, event)),
        rule("agents", agents, canSet, !about.agents.may ? ["不能修改", "Cannot edit"] : locked ? ["解锁后可以修改", "May edit once unlocked"] : ["可以修改", "May edit"],
          [option("may", ["允许修改", "Allow edits"]), option("never", ["不允许修改", "Keep agents out"]), option("above", above)],
          [row?.agents ?? "above"], (id, event) => protect({ agents: id as "may" | "never" | "above" }, event)),
      ];
      const history = () => h(Button, {
        label: ["修改记录", "Edit history"], icon: "history",
        onPress: async () => {
          if (file.folder) await stay.call(openActivity, { where: at });
          else await stay.call(openHistory, { path: at });
          screen.close();
        },
      });
      if (solo) return [h(PropertyList, { label: plain, properties: protection() }), history()];
      const verdict = here.reads.may({ does: "edit", path: at }, stay.by);
      const why = verdict.yes ? verdict.reminds : verdict;
      const ask = why && requestAction(ui, context, at, why);
      const noOwner = !verdict.yes && why?.code === "nobody" && !canSet;
      const { is } = about.edits, onlyMaintainers = about.unconfirmed || noOwner && !about.editors.length;
      const effective = pair(editorsOf(about, here));
      const who = rule("edits", edit, canSet, onlyMaintainers ? ["只有维护者", "Only maintainers"] : is === "chosen" ? chosenOnly : pair(edits[is]),
        [...Object.entries(edits).map(([key, words]) => option(key, pair(words))), option("above", above)],
        [row?.edits ?? "above"], (id, event) => update({ edits: id as Edits | "above" }, event));
      const chooses = (field: "owners" | "editors", name: Words, allowed: boolean, value: Words) => {
        const chosen = row?.[field] ?? [], contacts = contactsOf(here), inCharge = new Set(about.owners.map(entry => entry.person));
        const options = [...contacts.names].map(([id, title]) => ({
          id, label: inCharge.has(id) && !chosen.includes(id) ? fill(alreadyInCharge, { name: asWritten(title) }) : asWritten(title),
          ...!contacts.known(id) && { refused: pair(confirmPeople.refuses.unclear) },
        }));
        return rule(field, name, allowed, value, options, chosen, (id, event) => update({ [field]: chosen.includes(id) ? { remove: [id] } : { add: [id] } }, event), true);
      };
      const inCharge = () => chooses("owners", owners, canSet, pair(people(about.owners.map(entry => entry.person), here, none)));
      const detail = (): Child => {
        const duty = row?.duty ?? "", properties: Property[] = [];
        if (is !== "owners" && (canSet || about.owners.length)) properties.push(inCharge());
        if (canSet) properties.push({ id: "duty", name: duties, ...duty && { value: asWritten(duty) }, missing: pair(none),
          change: { slip: (close: () => void) => h(WritingField, {
            label: duties, value: state(duty), lines: "one", first: true, place: "slip",
            onCommit: async (value: string, event: Event | undefined) => { if (await update({ duty: value }, event)) close(); },
          }) } });
        else if (about.duty) properties.push({ id: "duty", name: duties, draw: asWritten(about.duty.says) });
        if (!file.folder) properties.push(rule("priority", priorityName, verdict.yes, about.priority ? pair(priorities[about.priority]) : ["无", "None"],
          [option("none", ["无", "None"]), ...Object.entries(priorities).map(([id, title]) => option(id, pair(title)))],
          [about.priority ?? "none"], (priority, event) => commit(setPriority, { path: at, priority }, event, expect)));
        properties.push(...protection());
        if (about.edits.from !== null) properties.push({ id: "from", name: ["规则来自", "Rule from"],
          draw: !current(about.edits.from) ? asWritten(about.edits.from) : file.folder ? ["这个文件夹", "This folder"] : ["这篇笔记", "This note"] });
        return [
          h(PropertyList, { label: more, properties }),
          h(ActionRow, { label: more }, history(),
            canSet && row && (row.edits || row.owners.length || row.editors.length || duty) ? h(Button, {
              label: ["移除本条规则", "Remove this rule"], onPress: ({ event }) => commit(deleteRule, { path: at }, event, expect),
            }) : null),
        ];
      };
      return [
        h(PropertyList, { label, properties: [who,
          ...onlyMaintainers ? [] : is === "chosen" ? [chooses("editors", members, canSet && row?.edits === "chosen", effective)] : is === "owners" ? [inCharge()] : [],
        ] }),
        why && h(AlertBar, { text: noOwner ? unowned : pair(why.says), tone: verdict.yes ? "ink" : "warn", exits: ask ? [ask] : [] }),
        about.unconfirmed && stay.role() === "maintainer" && h(Button, { label: ["核对旧规则中的人", "Review inherited names"], onPress: () => ui.open(accessWindow, { review: true }) }),
        h(Disclosure, { label: more, place: "access.more", folds: [{ id: "more", says: more, draw: detail }] }),
      ];
    };
  });
};
