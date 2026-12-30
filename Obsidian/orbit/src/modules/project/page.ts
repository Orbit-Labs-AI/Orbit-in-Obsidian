import { act, type Choice, type ItemCode, type ItemNow, type Line, type Seen, type Step } from "../../contracts/detail.ts";
import { localRights } from "../../contracts/access.ts";
import { decisionModule, decisions } from "../../contracts/decision.ts";
import { flowActions, flowBindings, flowExceptions, flowModule, flowTemplates, gateStateOf, type FlowGuardKind } from "../../contracts/flow.ts";
import { reviewModule, reviews } from "../../contracts/review.ts";
import { taskModule, tasks } from "../../contracts/task.ts";
import { fileRegister, type FileKey, type FileRegister } from "../../contracts/document.ts";
import {
  archiveProject, connectProject, deleteProject, projectFields, projects, restoreProject, setPeople, updateProject, type Project, type ProjectKey,
} from "../../contracts/project.ts";
import { files, filesChanged, type AnyOperation, type Context, type Look, type Stay } from "../../kernel/index.ts";
import { authorOf } from "../../shared/author.ts";
import { folderKey, Homes, whyNoProject } from "../../shared/home.ts";
import { personNames } from "../../ui/index.ts";
import { folderOf, nameOfFile, ProjectNotes } from "./notes.ts";
import { leadOf, lets, membersOf, rolesOf, type Action, type Asked } from "./rights.ts";
import { drawNotes, notesSay } from "./shown-notes.ts";

const seen = ({ key, name, $ }: Project): Seen<ProjectKey> => ({ key, title: name, revision: $.revision });
const says = {
  active: { zh: "进行中", en: "Active" }, unarchive: { zh: "取消归档", en: "Take out of the archive" }, unarchived: { zh: "已取消归档", en: "Out of the archive" },
  restore: { zh: "恢复", en: "Restore" }, restored: { zh: "已恢复", en: "Restored" }, archive: { zh: "归档", en: "Archive" }, delete: { zh: "删除", en: "Delete" }, deleted: { zh: "已移到回收站", en: "Moved to the trash" },
  away: { zh: "文件夹“{folder}”不在这台设备上。", en: "The folder “{folder}” isn’t on this device." }, another: { zh: "换一个", en: "Choose another" },
  shared: { zh: "文件夹“{folder}”也属于“{other}”，请从其中一个项目里移出。", en: "The folder “{folder}” also belongs to {other}. Take it out of one of the two." }, change: { zh: "修改文件夹", en: "Change the folders" },
  broken: { zh: "这台设备读不全它的内容，所以只能查看。", en: "This device can’t read all of it, so it can only be looked at." },
  notHere: { zh: "还没到这台设备的文件", en: "A file that isn’t on this device yet" }, taken: { zh: "已属于“{name}”", en: "Belongs to {name}" },
} as const;
const operations: Readonly<Record<Exclude<Action, "create">, AnyOperation>> = {
  update: updateProject, connect: connectProject, people: setPeople, archive: archiveProject, unarchive: restoreProject, delete: deleteProject, restore: restoreProject,
};
const changes = { update: ["name", "about", "note", "files"], people: ["lead", "members"], connect: ["folders"] } as const satisfies Partial<Record<Action, readonly string[]>>;

function stepsOf(row: Project, gone: boolean, can: (action: keyof typeof operations) => boolean): Step[] {
  const { key: project, $: { revision } } = row, item = seen(row);
  const back = (id: string, name: Step["name"], after: Step["after"]): Step => ({ id, name, after, item, icon: "archive-restore", act: () => act(restoreProject, { project }, [revision]) });
  if (gone) return can("restore") ? [back("restore", says.restore, says.restored)] : [];
  return [
    ...row.archived ? can("unarchive") ? [back("unarchive", says.unarchive, says.unarchived)] : []
      : can("archive") ? [{ id: "archive", name: says.archive, after: projectFields.archived, item, icon: "archive", rare: true as const, act: () => act(archiveProject, { project }, [revision]) }] : [],
    ...can("delete") ? [{ id: "delete", name: says.delete, after: says.deleted, item, icon: "trash-2", rare: true as const, destroys: true as const, act: () => act(deleteProject, { project }, [revision]) }] : [],
  ];
}

export function page(context: Context, asked: Asked): ItemCode {
  const { who } = asked, names = personNames(context), vault = context.has(files) ? context.use(files) : undefined, waiting = new Set<() => void>();
  let register: FileRegister | undefined;
  context.defer(context.items(fileRegister, ([item]) => {
    const take = (code: FileRegister | undefined) => { register = code; for (const tell of [...waiting]) tell(); };
    if (!item || item.code) take(item?.code); else void item.load().then(take, () => {});
  }));
  const noted = new WeakMap<Stay, Map<ProjectKey, ProjectNotes>>();
  const notesOf = (item: ProjectKey, stay: Stay): ProjectNotes | null => {
    if (!vault) return null;
    const all = noted.get(stay) ?? new Map<ProjectKey, ProjectNotes>(), found = all.get(item) ?? new ProjectNotes(item, stay, vault, () => register);
    noted.set(stay, all.set(item, found));
    return found;
  };
  const here = (folder: string) => !folder || !vault || vault.get(folder)?.folder === true || [...vault.all()].some(one => one.folder && folderKey(one.path) === folderKey(folder));
  const guards: readonly FlowGuardKind[] = ["task-done", "project-close", "note-publish"];
  const gateLinesOf = (row: Project, stay: Stay): readonly Line[] => {
    if (!stay.isOn(flowModule) || !stay.get(flowBindings, row.key)) return [];
    const shown = new Set<string>();
    return guards.flatMap(kind => {
      const state = gateStateOf(stay, row.key, kind, context.now());
      if (!state || state.status === "satisfied" || shown.has(state.sentence.en)) return [];
      shown.add(state.sentence.en);
      return [{ words: state.sentence, ...(state.status === "waived" ? {} : { tone: "warn" as const }) }];
    });
  };
  const linesOf = (row: Project, stay: Stay): Line[] => {
    const own = Object.values(row.folders).sort(), homes = own.length && !row.archived ? new Homes(stay.all(projects)) : null;
    const away = own.filter(folder => !here(folder)).map((folder): Line => ({ tone: "warn", words: says.away, with: { folder }, mends: { field: "folders", name: says.another } }));
    const shared = !homes ? [] : own.flatMap((folder): Line[] => {
      const claim = homes.of(folder), other = [claim.home, ...claim.rivals].find(key => key && key !== row.key);
      return other && claim.folder !== null && folderKey(claim.folder) === folderKey(folder) ? [{ tone: "warn", words: says.shared, with: { folder, other: { item: other, title: stay.nameOf(other) } }, mends: { field: "folders", name: says.change } }] : [];
    });
    return [...away, ...shared];
  };
  const path = (key: FileKey, stay: Stay) => { const file = register?.about(key, stay); return file && "path" in file ? file.path : null; };

  return {
    watch(item, stay, show) {
      const key = item as ProjectKey;
      let text: { readonly text: string; readonly revision: Project["$"]["revision"] } | undefined, wanted = "", last = "", over = false;
      const tell = () => {
        if (over) return;
        const fate = stay.fate(projects, key), gone = fate === "deleted", look: Pick<Look, "wrote"> = gone ? context : stay;
        const row = gone ? context.deleted(projects, key) : stay.get(projects, key);
        if (!row) { say({ fate: fate === "on-its-way" ? fate : "unknown" }); return; }
        const { name, archived, note, files: named, formerNames, folders, $: { revision, open } } = row;
        if (text?.revision !== revision) {
          if (!row.about.length) text = { text: "", revision };
          else if (wanted !== revision) {
            wanted = revision;
            void (gone ? context : stay).text(projects, key, "about").then(found => { if (found.revision === wanted) { text = found; tell(); } }, () => {});
          }
        }
        const roles = rolesOf(row, look.wrote(projects, row.key, "lead"), stay.me, who, localRights(context, { person: stay.me }).maintains), can = (action: keyof typeof operations) => lets(action, roles) && stay.may(operations[action]).yes;
        const shown = {
          item: seen(row), path: [], texts: text ? { about: text } : {}, lines: [] as readonly Line[],
          values: { name, about: row.about.length > 0, note, files: named, formerNames, folders: Object.values(folders).sort(), ...!asked.solo && { lead: leadOf(look, row, who), members: membersOf(look, row, who) } },
          state: archived ? { words: projectFields.archived, mark: "done" as const } : { words: says.active, mark: "in-progress" as const },
        };
        const steps = stepsOf(row, gone, can);
        if (gone) say({ ...shown, fate: "deleted", steps });
        else if (open.some(one => one.is === "unreadable" || one.is === "incomplete")) say({ ...shown, fate: "damaged", lines: [{ tone: "warn", words: says.broken }] });
        else say({
          ...shown, fate: "here", steps, open, lines: [...linesOf(row, stay), ...gateLinesOf(row, stay)], ...archived && can("unarchive") && { next: "unarchive" },
          mayNot: archived ? "every" : (Object.keys(changes) as (keyof typeof changes)[]).flatMap(action => can(action) ? [] : changes[action]),
        });
      };
      const say = (now: ItemNow) => {
        const sign = JSON.stringify(now, (name, value) => name === "act" ? undefined : value);
        if (sign !== last) { last = sign; show(now); }
      };
      stay.on(filesChanged, ({ files, moved }) => {
        const own = Object.values(stay.get(projects, key)?.folders ?? {}).map(folder => `${folderKey(folder)}/`);
        const come = [...files.filter(({ is }) => is !== "changed").map(({ path }) => path), ...moved.flatMap(({ from, to }) => [from, to])].map(path => `${folderKey(path)}/`);
        if (come.some(path => own.some(folder => folder.startsWith(path) || path.startsWith(folder)))) tell();
      });
      waiting.add(tell);
      const gateStops: (() => void)[] = [];
      const followGate = (bound: boolean) => {
        if (!bound || gateStops.length) return;
        gateStops.push(stay.live(flowTemplates, {}, tell));
        if (stay.isOn(taskModule)) gateStops.push(stay.live(tasks, {}, tell));
        if (stay.isOn(reviewModule)) gateStops.push(stay.live(reviews, {}, tell));
        if (stay.isOn(decisionModule)) gateStops.push(stay.live(decisions, {}, tell));
      };
      const flowOn = stay.isOn(flowModule);
      const stop = [
        stay.live(projects, {}, tell),
        ...flowOn ? [
          stay.live(flowBindings, { where: binding => binding.project === key }, rows => { followGate(rows.length > 0); tell(); }),
          stay.live(flowActions, { where: action => action.project === key }, tell), stay.live(flowExceptions, { where: one => one.project === key }, tell),
        ] : [],
        stay.rights(tell), names.follow(stay, tell),
      ];
      followGate(flowOn && !!stay.get(flowBindings, key));
      return () => { over = true; waiting.delete(tell); for (const end of [...stop, ...gateStops]) end(); };
    },
    parts: {
      notes: {
        draw: drawNotes(context, notesOf),
        says(item, stay, show) {
          const notes = notesOf(item as ProjectKey, stay);
          if (!notes) { show(null); return () => {}; }
          const again = () => { notes.read(); }, stop = notes.follow(() => { show(notesSay(notes.all.length), notes.all.length || null); });
          waiting.add(again);
          return () => { waiting.delete(again); stop(); };
        },
      },
    },
    choices(name, item, stay): readonly Choice[] {
      const row = item && stay.get(projects, item as ProjectKey);
      if (name === "lead" || name === "members") {
        const found = new Set([stay.me]);
        for (const one of stay.all(projects)) for (const person of [leadOf(stay, one, who), authorOf(one.$.made)?.person, ...membersOf(stay, one, who)]) if (person && person !== "unknown") found.add(person);
        return [...found].map(value => ({ value, title: stay.say(names.listed(value, stay)) }));
      }
      if (name === "folders") {
        const taken = new Map([...stay.all(projects)].filter(one => !one.archived && one.key !== item).flatMap(one => Object.values(one.folders).map(folder => [folderKey(folder), one.name] as const)));
        return [...vault?.all() ?? []].filter(one => one.folder && !whyNoProject(one.path, stay.workspace.kind)).map(({ path }) => {
          const by = taken.get(folderKey(path));
          return { value: path, title: nameOfFile(path), ...folderOf(path) && { under: folderOf(path) }, ...by !== undefined && { refused: { zh: says.taken.zh.replace("{name}", by), en: says.taken.en.replace("{name}", by) } } };
        });
      }
      if (name !== "note" && name !== "files") return [];
      const had = new Set(row ? [...name === "files" ? row.files : [], ...row.note ? [row.note] : []].map(key => path(key, stay)) : []);
      return [...vault?.all() ?? []].filter(one => !one.folder && !had.has(one.path) && (name === "files" || /\.md$/i.test(one.path)))
        .map(({ path }) => ({ value: path, title: nameOfFile(path), make: path, ...folderOf(path) && { under: folderOf(path) } }));
    },
    nameOf(of, value, stay) {
      if (of === "lead" || of === "members") return stay.say(names.name(String(value), stay));
      if (of !== "note" && of !== "files") return String(value);
      const at = path(value as FileKey, stay);
      return at ? nameOfFile(at) : stay.say(says.notHere);
    },
  };
}
