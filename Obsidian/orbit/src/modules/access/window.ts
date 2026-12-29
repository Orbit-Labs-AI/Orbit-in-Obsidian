import {
  accessWindow, confirmPeople, deleteRule, edits, priorities, protectPlace, refusals, setPriority, updateRule,
  type Edits, type Place,
} from "../../contracts/access.ts";
import { openActivity } from "../../contracts/activity.ts";
import { sends } from "../../contracts/detail.ts";
import { openHistory } from "../../contracts/history.ts";
import { filesChanged, Refusal, undo, type AnyOperation, type Context, type Draw, type Eye, type Files, type Of, type Revision } from "../../kernel/index.ts";
import { folderKey } from "../../shared/home.ts";
import {
  AlertBar, asWritten, Button, Disclosure, EditableWord, h, mount, pair, PickerList, PlainField, screens, sentence, state, toast,
  type Child, type PickerOption, type Words,
} from "../../ui/index.ts";
import { contactsOf, inherited } from "./confirm.ts";
import { requestAction } from "./lock.ts";
import type { Places } from "./places.ts";
import { editorsOf, people } from "./sentences.ts";

const choose: Words = ["选择文件夹", "Choose a folder"];
const above: Words = ["沿用上级规则", "Use the parent rule"];
const none = { zh: "尚未指定", en: "Not set" };
const owners: Words = ["负责人", "People in charge"];
const selected: Words = ["选定的编辑者", "Selected editors"];
const edit: Words = ["谁能修改", "Who can edit"];
const lock: Words = ["锁定", "Lock"];
const agents: Words = ["Agent 修改权限", "Agent editing"];
const more: Words = ["更多规则", "More rules"];

export const openHere = (context: Context, here: Places) => async ({ path }: { path: string }, eye: Eye) => {
  if (!context.has(screens)) throw new Refusal("off", screens.missing);
  const ui = context.use(screens);
  const open = () => ui.open(accessWindow, { path });
  if (eye.by.agent || eye.by.person !== context.me) {
    toast(ui.here, { key: "access.open", text: ["查看编辑权限", "Review editing permissions"],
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
  const title = solo ? { zh: "编辑权限", en: "Editing permissions" } : accessWindow.name;
  let titleOf: { path: string; name: Words } | undefined;
  stay.on(filesChanged, () => { titleOf = undefined; refresh(); });
  mount(screen, stay, ({ ground, life }) => {
    life.own(here.reads.watch(refresh));
    life.effect(() => { screen.title(title[ui.host.language.value]); });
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

    const word = (allowed: boolean, label: Words, value: Words, rows: readonly PickerOption[], chosen: readonly string[],
      pick: (id: string, event: Event) => unknown, multiple = false): Child | Words =>
      allowed ? h(EditableWord, { name: label, value, change: { slip: (close: () => void) => choices(label, rows, chosen, pick, close, multiple) } }) : value;

    function chooseFolder(): Child {
      const folders = [...vault?.all() ?? []].filter(one => one.folder && one.path && !one.path.startsWith(".") && one.path !== "Orbit" && !one.path.startsWith("Orbit/"));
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
      if (!titleOf || titleOf.path !== at) {
        const leaf = at.slice(at.lastIndexOf("/") + 1), suffix = "/" + folderKey(leaf);
        let duplicate = false;
        if (!file.folder) for (const one of vault?.all() ?? []) {
          if (one.path !== at && !one.folder && ("/" + folderKey(one.path)).endsWith(suffix)) { duplicate = true; break; }
        }
        titleOf = { path: at, name: asWritten(file.folder ? at : (duplicate ? at : leaf).replace(/\.md$/i, "")) };
      }
      const name = titleOf.name;
      const locked = !!about.locked;
      const protection = () => sentence(
        locked ? ["“{where}”{lock}。解锁后，我的 Agent {agents}。", "“{where}” is {lock}. Once unlocked, my agents {agents}."]
          : ["“{where}”{lock}，我的 Agent {agents}。", "“{where}” is {lock}. My agents {agents}."], {
          where: name,
          lock: word(canSet && (!locked || current(about.locked)), lock, locked ? ["已锁定", "locked"] : ["未锁定", "unlocked"],
            [option("yes", ["锁定", "Lock"]), option("no", ["解锁", "Unlock"])], [locked ? "yes" : "no"],
            (id, event) => protect({ locked: id === "yes" }, event)),
          agents: word(canSet, agents, about.agents.may ? ["可以修改", "may edit"] : ["不能修改", "cannot edit"],
            [option("may", ["允许修改", "Allow edits"]), option("never", ["不允许修改", "Keep agents out"]), option("above", above)],
            [row?.agents ?? "above"], (id, event) => protect({ agents: id as "may" | "never" | "above" }, event)),
        });
      const history = () => h(Button, {
        label: ["修改记录", "Edit history"], icon: "history",
        onPress: async () => {
          if (file.folder) await stay.call(openActivity, { where: at });
          else await stay.call(openHistory, { path: at });
          screen.close();
        },
      });
      if (solo) return [protection(), history()];
      const verdict = here.reads.may({ does: "edit", path: at }, stay.by);
      const why = verdict.yes ? verdict.reminds : verdict;
      const ask = why && requestAction(ui, context, at, why);
      const noOwner = !verdict.yes && why?.code === "nobody" && !canSet;
      const access = word(canSet, edit, pair(editorsOf(about, here)),
        [...Object.entries(edits).map(([key, words]) => option(key, pair(words))), option("above", above)],
        [row?.edits ?? "above"], (id, event) => update({ edits: id as Edits | "above" }, event));
      const peopleWord = (field: "owners" | "editors", label: Words) => {
        const chosen = row?.[field] ?? [], names = contactsOf(here);
        const options = [...names.names].map(([id, title]) => ({ id, label: asWritten(title), ...!names.known(id) && { refused: pair(confirmPeople.refuses.unclear) } }));
        return word(canSet, label, pair(people(chosen, here, none)), options, chosen,
          (id, event) => update({ [field]: chosen.includes(id) ? { remove: [id] } : { add: [id] } }, event), true);
      };
      const detail = (): Child => {
        const duty = row?.duty ?? "";
        const purpose = canSet ? h(EditableWord, { name: ["职责", "Responsibility"], value: asWritten(duty || stay.say(none)),
          change: { slip: (close: () => void) => h(PlainField, {
            label: ["职责", "Responsibility"], value: state(duty), first: true, place: "slip",
            onCommit: async (value: string, event: Event | undefined) => { if (await update({ duty: value }, event)) close(); },
          }) } }) : asWritten(about.duty?.says ?? "");
        return [
          about.edits.from !== null && sentence(["规则来自“{from}”。", "Rule from “{from}”."], { from: asWritten(about.edits.from) }),
          (canSet || row?.owners.length) ? sentence(["负责人：{who}。", "In charge: {who}."], { who: peopleWord("owners", owners) }) : null,
          (canSet || about.duty) && sentence(["职责：{duty}。", "Responsibility: {duty}."], { duty: purpose }),
          !file.folder && sentence(["优先级：{priority}。", "Priority: {priority}."], { priority: word(verdict.yes, ["优先级", "Priority"],
            about.priority ? pair(priorities[about.priority]) : ["无", "None"],
            [option("none", ["无", "None"]), ...Object.entries(priorities).map(([id, title]) => option(id, pair(title)))],
            [about.priority ?? "none"], (priority, event) => commit(setPriority, { path: at, priority }, event, expect)) }),
          protection(), history(),
          canSet && row && (row.edits || row.owners.length || row.editors.length || duty) ? h(Button, {
            label: ["移除本条规则", "Remove this rule"], onPress: ({ event }) => commit(deleteRule, { path: at }, event, expect),
          }) : null,
        ];
      };
      return [
        noOwner ? sentence(["“{where}”目前没有负责人，只有维护者可以修改。", "Nobody is in charge of “{where}”, so only maintainers can edit it."], { where: name })
          : sentence(["在“{where}”里，{edit}可以修改。", "{edit} can edit “{where}”."], { where: name, edit: access }),
        row?.edits === "chosen" && canSet && sentence(["选定的编辑者：{who}。", "Selected editors: {who}."], { who: peopleWord("editors", selected) }),
        noOwner ? (ask ? h(Button, ask) : null) : why && h(AlertBar, { text: pair(why.says), tone: verdict.yes ? "ink" : "warn", exits: ask ? [ask] : [] }),
        about.unconfirmed && stay.role() === "maintainer" && h(Button, { label: ["核对旧规则中的人", "Review inherited names"], onPress: () => ui.open(accessWindow, { review: true }) }),
        h(Disclosure, { label: more, place: "access.more", folds: [{ id: "more", says: more, draw: detail }] }),
      ];
    };
  });
};
