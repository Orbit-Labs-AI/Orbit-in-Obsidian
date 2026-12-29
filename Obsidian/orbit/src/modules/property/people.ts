import { localRights } from "../../contracts/access.ts";
import { patchNote, type ManagedWork, type ManagedWrite, type NoteText } from "../../contracts/docmodel.ts";
import { ensureFile } from "../../contracts/document.ts";
import {
  about, agentAuthor, handOver, handovers, refusals, updatePeople, updateProperties, type About,
} from "../../contracts/property.ts";
import { digest, Refusal, type Caller, type Day, type Key, type Of } from "../../kernel/index.ts";
import { localDay } from "../../shared/day.ts";
import { editYaml } from "../../shared/markdown/yaml.ts";
import { screens } from "../../ui/index.ts";
import { agentLabel, login, person } from "./names.ts";
import { handoverHistory, ownerNames } from "./owner.ts";
import type { Desk, NoteAt, PeoplePart, SetValues } from "./parts.ts";
import { readProperties } from "./reads.ts";

type ListChange = NonNullable<Of<typeof updatePeople.input>["authors"]>;
type Update = (now: About) => SetValues;
const refuse = (code: keyof typeof refusals | "no-person" | "not-yours"): never => { throw new Refusal(code, handOver.refuses[code]!); };
const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((value, i) => b[i] === value);
const unclear = (now: About, ...names: readonly string[]) => names.some(name => now.unclear.includes(name));

function revise(before: readonly string[] | null, change: ListChange, normalize: (key: string) => string): string[] {
  const list = before ?? [];
  if ("set" in change) {
    if (!same(change.was, list)) refuse("changed");
    return [...new Set(change.set.map(normalize))];
  }
  const add = "add" in change ? change.add : [], remove = new Set((change.remove ?? []).map(normalize));
  if (!add.length && !remove.size) refuse("nothing");
  return [...new Set([...list, ...add.map(normalize)])].filter(value => !remove.has(value));
}

function member(desk: Desk, key: string): string {
  const id = person(key);
  if (!id || !desk.members().some(who => !who.left && who.key === id)) return refuse("no-person");
  return id;
}

function peopleEdit(desk: Desk, turn: Caller, { authors, reviewers }: Of<typeof updatePeople.input>): Update {
  return now => {
    if (!authors && !reviewers) refuse("nothing");
    if (!now.people) return refuse("no-properties");
    const change = (field: "Author" | "Reviewer", old: readonly string[] | null, delta: ListChange) => {
      if (unclear(now, field, field === "Author" ? "orbit_author" : "orbit_reviewers")) refuse("unclear");
      const next = revise(old, delta, key => login(key) ?? refuse("no-person"));
      for (const key of next) {
        if (old?.includes(key) || field === "Author" && key === agentAuthor) continue;
        member(desk, key);
      }
      return next;
    };
    const Author = authors && change("Author", now.people.authors, authors);
    const Reviewer = reviewers && change("Reviewer", now.people.reviewers, reviewers);
    const by = turn.by.person;
    if (!now.people.owner && Author?.includes(by) && !now.people.authors?.includes(by) && !localRights(desk.context, turn.by).maintains)
      throw new Refusal("not-yours", updatePeople.refuses["not-yours"]!);
    const writesAuthor = Author && (!now.people.authors || !same(Author, now.people.authors));
    const writesReviewer = Reviewer && (!now.people.reviewers || !same(Reviewer, now.people.reviewers));
    if (!writesAuthor && !writesReviewer) return {};
    return { ...writesAuthor && { Author }, ...writesReviewer && { Reviewer }, updated: localDay(desk.context.now()) as Day };
  };
}

function propertiesEdit({ added, updated, agents, types }: Of<typeof updateProperties.input>): Update {
  return now => {
    if (!added && !updated && !agents && !types) refuse("nothing");
    const Agent = agents && revise(now.agents, agents, key => agentLabel(key) ?? refuse("unclear"));
    return { ...added && { added }, ...updated && { updated }, ...Agent && { Agent }, ...types && { Types: types } };
  };
}

function read(desk: Desk, note: NoteAt): About {
  const head = editYaml(note.text, []);
  if (!head.ok) return refuse("unclear");
  return desk.rules.read(note, head.values);
}

function prepare(desk: Desk, { path, text }: NoteText, turn: Caller, update: Update) {
  const note = { path, text, scheme: desk.schemeOf(path) };
  if (desk.isLeftAlone(path)) refuse("left");
  if (note.scheme === "none") refuse("no-properties");
  const may = turn.may(patchNote, { file: path, edits: [] });
  if (!may.yes) throw new Refusal(may.code, may.says);
  const before = read(desk, note), values = update(before);
  if (note.scheme === "dates" && (values.Agent || values.Types)) refuse("no-properties");
  if (unclear(before, ...Object.keys(values))) refuse("unclear");
  const plan = desk.rules.set(note, values);
  if (plan.refused) refuse(plan.refused === "drawing" ? "left" : "unclear");
  const result = read(desk, { ...note, text: plan.after + text.slice(plan.before.length) });
  if (!about.check(result).ok) refuse("unclear");
  if ((values.Owner ?? before.people?.owner) !== result.people?.owner) refuse("unclear");
  const changes = plan.before === plan.after ? [] : [{ from: 0, to: plan.before.length, insert: plan.after }];
  const changesRights = values.Owner !== undefined || values.Author !== undefined && !before.people?.owner;
  return { result, changes, changesRights };
}

async function write<Input>(desk: Desk, file: string, key: string, work: ManagedWork<Input>, update: Update, undo: ManagedWrite["undo"], dryRun = false) {
  const notes = await desk.notes;
  if (dryRun) return prepare(desk, await notes.read({ file }, work.turn), work.turn, update).result;
  let result: About | undefined;
  const written = await notes.write({ file, key, undo, make(now) {
    const plan = prepare(desk, now, work.turn, update);
    if (plan.changesRights && undo !== "none") refuse("changed");
    result = plan.result;
    return plan.changes;
  } }, work);
  if (result && !written.already) return result;
  const now = await notes.read({ file }, work.turn);
  return read(desk, { ...now, scheme: desk.schemeOf(now.path) });
}

export const people: PeoplePart = desk => {
  const { context } = desk, history = handoverHistory();
  const { reads, getProperties, shared } = readProperties(desk);
  async function resume(caller: Caller, session?: AbortSignal) {
    if (session?.aborted) return;
    const eye = context.look(caller);
    for (const row of eye.all(handovers)) {
      await context.work.breathe(caller);
      if (session?.aborted) return;
      if (!row.file || row.done || row.$.made.device !== context.device || row.$.made.by?.person !== context.me) continue;
      try {
        const now = await (await desk.notes).read({ file: row.file }, caller);
        if (session?.aborted) return;
        if (!shared(now.path, eye) || desk.isLeftAlone(now.path)) continue;
        const current = read(desk, { ...now, scheme: desk.schemeOf(now.path) });
        if (current.people?.owner === row.to && !unclear(current, ...ownerNames)) await history.complete(caller, row.key);
      } catch (error) {
        if (!(error instanceof Refusal && ["no-note", "gone", "on-its-way", "unclear", "not-allowed", "private"].includes(error.code))) throw error;
      }
    }
  }
  if (context.workspace.kind === "team") {
    const ui = context.has(screens) ? context.use(screens) : undefined;
    let started = false;
    const start = (session?: AbortSignal) => {
      if (started || context.signal.aborted || session?.aborted) return;
      started = true;
      context.work.once("handovers", "idle", caller => resume(caller, session));
    };
    if (ui?.whenAttached) context.defer(ui.whenAttached(start));
    else start();
  }
  return {
    reads, getProperties,
    saveHandover: history.save,
    updatePeople: { async run(input, turn) {
      const now = input.authors && await (await desk.notes).read({ file: input.path }, turn);
      const undo = now && !read(desk, { ...now, scheme: desk.schemeOf(now.path) }).people?.owner ? "none" : "own step";
      return write(desk, input.path, turn.key, { operation: updatePeople, input, turn }, peopleEdit(desk, turn, input), undo);
    } },
    updateProperties: { run(input, turn) {
      return write(desk, input.path, turn.key, { operation: updateProperties, input, turn }, propertiesEdit(input), "own step", input.dryRun);
    } },
    handOver: { async run(input, turn) {
      const { path, from, to } = input;
      const key: Key<"handover"> = `handover:${digest(turn.key)}`;
      const previous = turn.get(handovers, key);
      const now = await (await desk.notes).read({ file: previous?.file ?? path }, turn);
      const update: Update = current => {
        if (!current.people) return refuse("no-properties");
        if (!shared(current.path, turn)) refuse("left");
        if (unclear(current, ...ownerNames)) refuse("unclear");
        if (previous && previous.to === current.people.owner) return {};
        if (previous?.done || current.people.owner !== from) refuse("changed");
        const by = turn.by.person;
        if (by !== from && (from || !current.people.authors?.includes(by)) && !localRights(context, turn.by).maintains)
          refuse("not-yours");
        const Owner = member(desk, to);
        return Owner === from ? {} : { Owner, updated: localDay(context.now()) as Day };
      };
      const plan = prepare(desk, now, turn, update);
      if (!plan.changes.length) {
        if (previous && !previous.done) await history.complete(turn, key);
        return plan.result;
      }
      const destination = plan.result.people!.owner!;
      const file = previous?.file ?? (await turn.call(ensureFile, { path: now.path })).out.file;
      if (!shared(now.path, turn)) refuse("left");
      if (!previous) await history.begin(turn, key, { file, ...from && { from }, to: destination });
      const result = await write(desk, file, turn.key, { operation: handOver, input, turn }, update, "none");
      if (result.people?.owner !== destination) return refuse("changed");
      await history.complete(turn, key);
      return result;
    } },
  };
};
