import { noteBirth, type NoteBirth } from "../../contracts/document.ts";
import { identityReads, type IdentityReads } from "../../contracts/identity.ts";
import { agentAuthor, auto, creditNote, refusals, type About } from "../../contracts/property.ts";
import { pageChanged } from "../../contracts/services.ts";
import { digest, Refusal, type Day, type Speaker } from "../../kernel/index.ts";
import { localDay } from "../../shared/day.ts";
import { editYaml, type YamlMap, type YamlOperation } from "../../shared/markdown/yaml.ts";
import { agentLabel, boardKindOf, login, person } from "./names.ts";
import { grantsRights, ownerNames } from "./owner.ts";
import type { CreditPart, Desk, NoteAt, Scheme, SetValues } from "./parts.ts";
import { headOf, sameValue } from "./rules.ts";

const REST = 1500, QUIET = 30 * 60 * 1000;
type Applied = { readonly before: string; readonly after: string };
interface Episode {
  readonly beginning: string;
  readonly fresh: boolean;
  readonly scheme: Scheme;
  readonly last: number;
  expected: string;
  writing?: string;
  applied: Applied | null;
}

function takeBack(head: string, current: YamlMap, applied: Applied, me: string): string {
  if (head === applied.after) return applied.before;
  const before = editYaml(applied.before, []), after = editYaml(applied.after, []);
  if (!before.ok || !after.ok) return head;
  const changes: YamlOperation[] = [];
  for (const key of after.keys) {
    const was = before.values[key], wrote = after.values[key], now = current[key];
    if (sameValue(was, wrote)) continue;
    if (sameValue(wrote, now)) {
      changes.push(was === undefined ? { kind: "remove", key } : { kind: "set", key, value: was });
    } else if (key === "Author" && Array.isArray(now) && now.some(id => login(id) === me)) {
      changes.push({ kind: "set", key, value: now.filter(id => login(id) !== me) });
    }
  }
  const result = editYaml(head, changes);
  return result.ok ? result.text : head;
}

function initial(current: About, today: Day, who: string, agent?: string): SetValues {
  const { agents, people, unclear } = current;
  const addAgent = agent && !agents?.includes(agent);
  return {
    ...current.added === null && !unclear.includes("added") && { added: today },
    ...current.updated === null && !unclear.includes("updated") && { updated: today },
    ...current.types === null && !unclear.includes("Types") && { Types: [] },
    ...!unclear.includes("Agent") && (agents === null || addAgent) && { Agent: agent ? [...(agents ?? []), agent] : [] },
    ...people && { Author: [agent ? agentAuthor : who], Owner: who },
    ...people && !people.reviewers?.length && !unclear.includes("Reviewer") && !unclear.includes("orbit_reviewers") && { Reviewer: [who] },
  };
}

function contribution(desk: Desk, note: NoteAt, episode: Episode, head: string, current: YamlMap, about: About): string {
  const { context } = desk, me = context.me;
  if (episode.applied && head !== episode.applied.after) return head;
  if (about.unclear.some(key => ["updated", "Author", ...ownerNames].includes(key))) return head;
  const updated = localDay(context.now()) as Day;
  let values: SetValues = { updated };
  if (note.scheme === "seven" && context.workspace.kind === "team") {
    const authors = about.people?.authors ?? [];
    if (episode.fresh && !head) {
      values = initial(about, updated, me);
    } else if (!authors.includes(me) && !Object.hasOwn(current, "author") && !Object.hasOwn(current, "authors")) {
      const owner = about.people?.owner;
      const inherited = owner && Object.hasOwn(current, "orbit_author") && !Object.hasOwn(current, "Owner") && !Object.hasOwn(current, "orbit_owner");
      values = { updated, Author: [...authors, me], ...inherited && { Owner: owner } };
    }
  } else if (!head) return head;
  const plan = desk.rules.set(note, values);
  return plan.refused ? head : plan.after;
}

export const credit: CreditPart = desk => {
  const { context, host } = desk;
  const episodes = new Map<string, Episode>();
  let birth: NoteBirth | undefined, identity: IdentityReads | undefined;
  context.defer(context.items(noteBirth, items => { birth = items.find(item => item.module === "document")?.code; }));
  context.defer(context.items(identityReads, items => { identity = items.find(item => item.module === "identity")?.code; }));
  const member = () => context.workspace.kind === "team" && person(context.me) === context.me
    && desk.members().some(member => member.key === context.me && !member.left);
  const eligible = (path: string, creditMe = false) => {
    if (!/\.md$/i.test(path) || desk.isLeftAlone(path)) return false;
    const scheme = desk.schemeOf(path);
    return scheme !== "none" && (context.workspace.kind !== "team" || context.setting(auto) || creditMe && scheme === "seven");
  };
  const end = (path: string) => {
    if (!episodes.delete(path)) return;
    context.work.forget(path);
    context.work.forget("expire:" + path);
  };
  const schedule = (path: string, episode: Episode, turn: Speaker) => {
    context.work.after(REST, path, async job => {
      if (episodes.get(path) !== episode) return;
      if (!eligible(path)) return end(path);
      if (host.isEditing(path)) return schedule(path, episode, job);
      await job.call(creditNote, { path });
    }, turn);
  };
  context.hear(pageChanged, ({ path, origin, before, after }, turn) => {
    const old = episodes.get(path);
    if (origin.is === "orbit" && origin.module === "property" && !origin.by.agent && origin.by.person === context.me
      && old && (old.writing ?? old.expected) === digest(after)) return;
    if (origin.is !== "typed" || before === null || turn.by.agent || turn.by.person !== context.me || !eligible(path)) return end(path);
    const last = context.now(), scheme = desk.schemeOf(path);
    const prior = old && old.scheme === scheme && last >= old.last && last - old.last < QUIET && digest(before) === old.expected ? old : null;
    if (!prior && origin.history) return end(path);
    let beginning = prior?.beginning;
    if (!beginning) {
      const start = headOf(before).body;
      if (start === headOf(after).body) return end(path);
      beginning = digest(start);
    }
    const episode: Episode = {
      beginning, fresh: prior?.fresh ?? !before.trim(),
      scheme, last, expected: digest(after), applied: prior?.applied ?? null,
    };
    episodes.set(path, episode);
    context.work.after(QUIET, "expire:" + path, () => end(path), turn);
    schedule(path, episode, turn);
  });

  return { creditNote: { async run(input, turn) {
    const { path } = input, episode = episodes.get(path), notes = await desk.notes;
    const live = () => episode && episodes.get(path) === episode && !turn.by.agent && turn.by.person === context.me
      && turn.via === "automatic" && context.now() - episode.last >= REST && eligible(path) && desk.schemeOf(path) === episode.scheme
      && (episode.scheme !== "seven" || member());
    const now = await notes.read({ file: path }, turn);
    const note = { path, text: now.text, scheme: desk.schemeOf(path) };
    const { before, body } = headOf(note.text), read = editYaml(before, []);
    if (!read.ok) throw new Refusal("unclear", refusals.unclear);
    const current = desk.rules.read(note, read.values);
    if (boardKindOf(path, read.values)) return current;
    if (!episode || !live() || digest(now.text) !== episode.expected) {
      const cert = birth?.(path, turn);
      if (!cert) return current;
      let result = current;
      await notes.write({ file: path, undo: "none", make(now) {
        result = current;
        const creditMe = cert.creditMe === true && !turn.by.agent && turn.via === "window";
        if (now.path !== path || now.text !== cert.text || now.text !== note.text || !eligible(path, creditMe) || turn.by.person !== context.me
          || desk.schemeOf(path) !== note.scheme || !(note.scheme === "four" || note.scheme === "seven" && member())) return [];
        if (read.keys.some(key => grantsRights(key)) || current.unclear.some(key => grantsRights(key))) return [];
        const name = turn.by.agent && agentLabel(identity?.byline({ by: turn.by, device: context.device }).agent?.name);
        if (name === null || cert.valid() !== true) return [];
        const values = initial(current, localDay(context.now()) as Day, turn.by.person, name);
        const plan = desk.rules.set(note, values);
        if (plan.refused || plan.before === plan.after) return [];
        const after = editYaml(plan.after, []);
        if (!after.ok) return [];
        result = desk.rules.read(note, after.values);
        return [{ from: 0, to: plan.before.length, insert: plan.after }];
      } }, { operation: creditNote, input, turn });
      return result;
    }
    if (host.isEditing(path)) {
      schedule(path, episode, turn);
      return current;
    }
    const back = digest(body) === episode.beginning;
    const after = back ? episode.applied ? takeBack(before, read.values, episode.applied, context.me) : before
      : contribution(desk, note, episode, before, read.values, current);
    if (before === after) return current;
    const result = editYaml(after, []);
    if (!result.ok) throw new Refusal("unclear", refusals.unclear);
    const writing = digest(after + body);
    let changed = false;
    try {
      await notes.write({ file: path, undo: "none", make({ text }) {
        changed = false;
        if (!live() || text !== now.text) return [];
        if (host.isEditing(path)) {
          schedule(path, episode, turn);
          return [];
        }
        changed = true;
        episode.writing = writing;
        return [{ from: 0, to: before.length, insert: after }];
      } }, { operation: creditNote, input, turn });
      if (!changed) return current;
      episode.expected = writing;
      episode.applied = back ? null : { before: episode.applied?.before ?? before, after };
      return desk.rules.read(note, result.values);
    } finally {
      delete episode.writing;
    }
  } } };
};
