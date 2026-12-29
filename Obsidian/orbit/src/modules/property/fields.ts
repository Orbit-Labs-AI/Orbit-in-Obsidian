import { identityChanged, identityReads, type IdentityReads } from "../../contracts/identity.ts";
import {
  agentAuthor, agents, authors, handOver, owner, ownScheme, reviewers, teamScheme, updatePeople, updateProperties,
  type About, type PropertyKind, type PropertyPlace, type PropertyTakes, type PropertyValues,
} from "../../contracts/property.ts";
import type { Name, Stay } from "../../kernel/index.ts";
import { asWritten, component, confirm, fill, h, mount, Picker, s, screens, state, together, type PickerOption, type State, type Words } from "../../ui/index.ts";
import type { Desk, FieldsPart, Member, Scheme } from "./parts.ts";

type Which = "authors" | "owner" | "reviewers" | "agents";
interface Field {
  /** The name that Orbit writes, then an old one that may still stand in its place. */
  readonly names: readonly [string, ...string[]];
  readonly label: Words;
  readonly choose: Words;
  readonly of: (about: About) => readonly string[];
}
interface Around {
  readonly desk: Desk;
  readonly stay: Stay;
  /** Changes when the person may do more or less than before. */
  readonly rights: State<number>;
  /** The agents of this device, by the names that they have now. */
  readonly ownAgents: () => readonly string[];
}

const pair = ({ zh, en }: Name): Words => [zh, en];
const fieldsOf: Readonly<Record<Which, Field>> = {
  authors: { names: ["Author", "orbit_author"], label: pair(authors.name), choose: ["添加作者", "Add an author"], of: ({ people }) => people?.authors ?? [] },
  owner: { names: ["Owner", "orbit_owner"], label: pair(owner.name), choose: ["选择所有者", "Choose the owner"], of: ({ people }) => people?.owner ? [people.owner] : [] },
  reviewers: { names: ["Reviewer", "orbit_reviewers"], label: pair(reviewers.name), choose: ["添加审阅人", "Add a reviewer"], of: ({ people }) => people?.reviewers ?? [] },
  agents: { names: ["Agent"], label: pair(agents.name), choose: ["添加 Agent", "Add an agent"], of: about => about.agents ?? [] },
};
/** What a scheme lacks isn't read either, so there Obsidian's own field shows what stands in the note. */
const inScheme: Readonly<Record<Scheme, readonly Which[]>> = { none: [], dates: [], four: ["agents"], seven: ["authors", "owner", "reviewers", "agents"] };
const dates: Readonly<Record<string, PropertyKind>> = { added: "date", updated: "date", Agent: "multitext", Types: "multitext" };
const people: Readonly<Record<string, PropertyKind>> = { Author: "multitext", Owner: "text", Reviewer: "multitext" };

const without = (these: readonly string[], those: readonly string[]) => these.filter(one => !those.includes(one));
/** What was ticked and unticked between two lists, done to a third. */
const redo = (from: readonly string[], to: readonly string[], on: readonly string[]) => [...without(on, without(from, to)), ...without(without(to, from), on)];
const isNamed = (names: Iterable<string>, name: string) => [...names].some(one => one.toLowerCase() === name.toLowerCase());

const personOption = ({ key, name, left }: Member, me: string): PickerOption => ({ id: key, label: asWritten(name), keywords: [key], person: { name, kind: key === me ? "me" : "person", left } });
/** An agent stands in a note as "Claude Code · Opus 5.6": who it was, and with which model. */
function agentOption(written: string): PickerOption {
  const [name = written, ...model] = written === agentAuthor ? ["Agent"] : written.split(" · ");
  return { id: written, label: asWritten(name), person: { name, kind: "agent", ...model.length && { model: model.join(" · ") } } };
}

const People = component({
  id: "property-people",
  name: ["属性里的人员和 Agent", "People and agents in the properties"],
  purpose: ["笔记属性和标题栏里的人员与 Agent；按一下就地修改，关闭列表时写入一次。", "Whom a note names in its properties or its title bar. A press changes it in place, and it is written once, when the list closes."],
  props: { which: s.own<Which>(), place: s.own<PropertyPlace>(), bar: s.flag(), around: s.own<Around>() },
  words: {},
  role: "group",
  keys: [],
  states: { rest: ["人员", "People"] },
}, ui => {
  const { which, place: { path, follow, values }, bar, around: { desk, stay, rights, ownAgents } } = ui.props.peek(), field = fieldsOf[which];
  const chosen = state<readonly string[]>([]), one = state("");
  /** What the note says. What is chosen beyond it is a wish until the list closes. */
  const said = state<readonly string[]>([]);
  let last: Promise<unknown> = Promise.resolve();

  const hear = (about: About) => together(() => {
    const now = field.of(about);
    chosen.value = redo(said.peek(), chosen.peek(), now);
    one.value = now[0] ?? "";
    said.value = now;
  });
  const about = (now: PropertyValues) => desk.rules.read({ path, scheme: desk.schemeOf(path) }, now);
  follow(now => hear(about(now)));
  /** After a write, whether it went well or not, the note says who stands there, and only what was ticked since is still a wish. */
  const settle = (sent: readonly string[]) => together(() => { const wish = chosen.peek(); hear(about(values())); chosen.value = redo(sent, wish, said.peek()); });

  const write = () => {
    const wish = chosen.peek(), now = said.peek(), add = without(wish, now), remove = without(now, wish);
    if (!add.length && !remove.length) return;
    const change = add.length ? { add, ...remove.length && { remove } } : { remove };
    last = last.then(async () => {
      try {
        await (which === "agents" ? stay.call(updateProperties, { path, agents: change }) : stay.call(updatePeople, { path, [which]: change }));
      } catch (error) { ui.host.report(error, ui.ground); } finally { settle(wish); }
    });
  };
  const give = ({ id, label }: PickerOption, event: Event) => {
    const [from = null] = said.peek(), hand = async () => { try { await stay.call(handOver, { path, to: id, from }); } finally { settle(chosen.peek()); } };
    one.value = from ?? "";
    if (id === from) return;
    if (id === stay.me) { hand().catch((error: unknown) => ui.host.report(error, ui.ground)); return; }
    confirm({
      tone: "main",
      title: fill(["把这篇笔记转交给{name}？", "Hand this note over to {name}?"], { name: label }),
      says: fill(["之后由{name}负责这篇笔记，只有{name}或维护者可以再转交。", "{name} owns the note from then on. Only {name} or a maintainer can hand it on."], { name: label }),
      act: { label: ["转交", "Hand over"], onPress: hand },
    })({ at: ui.props.peek().place.el, ground: ui.ground, life: ui.life, event });
  };

  const options = (): readonly PickerOption[] => {
    const named = [...new Set([...said.value, ...chosen.value])];
    if (which === "agents") return [...new Set([...named, ...ownAgents()])].map(agentOption);
    const members = desk.members(), me = members.filter(({ key }) => key === stay.me), known = [...me, ...members.filter(one => !me.includes(one))];
    const strangers = without(named, [agentAuthor, ...known.map(({ key }) => key)]);
    return [
      ...strangers.map(key => personOption({ key, name: key, left: false }, stay.me)),
      ...known.filter(({ key, left }) => !left || named.includes(key)).map(member => personOption(member, stay.me)),
      ...which === "authors" ? [agentOption(agentAuthor)] : [],
    ];
  };
  const locked = (): Words | undefined => {
    void rights.value;
    const may = which === "owner" ? stay.may(handOver, { path, to: stay.me, from: said.value[0] ?? null })
      : which === "agents" ? stay.may(updateProperties, { path, agents: { add: [agentAuthor] } })
      : stay.may(updatePeople, { path, [which]: { add: [stay.me] } });
    return may.yes ? undefined : pair(may.says);
  };

  return () => {
    const why = locked(), shared = { label: field.label, placeholder: field.choose, kind: "people", workspace: stay.workspace.kind === "team" ? "team" : "personal", place: bar ? "bar" : "cell", options, ...why && { locked: why } } as const;
    return which === "owner" ? h(Picker, { ...shared, value: one, onPick: give })
      : h(Picker, { ...shared, multiple: true, selected: chosen, onClose: write, ...which === "agents" && { searchable: true, similar: false, onCreate: (typed: string) => typed.trim() } });
  };
});

export const fields: FieldsPart = desk => {
  const { context, host, rules } = desk;
  if (!context.has(screens)) return;
  const ui = context.use(screens), stay = ui.stay(context.signal), inTeam = stay.workspace.kind === "team";
  const shown: readonly [Which, ...Which[]] = inTeam ? ["authors", "owner", "reviewers", "agents"] : ["agents"], [first] = shown;
  const whichOf = new Map(shown.flatMap(which => fieldsOf[which].names.map(name => [name, which] as const)));
  let drawn = new AbortController(), reads: IdentityReads | undefined;
  const around: Around = { desk, stay, rights: state(0), ownAgents: () => reads?.localAgents().map(({ name }) => name) ?? [] };

  const about = (path: string, values: PropertyValues) => rules.read({ path, scheme: desk.schemeOf(path) }, values);
  const takes: PropertyTakes = (path, values, name) => {
    const which = whichOf.get(name)!, [proper] = fieldsOf[which].names;
    if (desk.isLeftAlone(path) || !inScheme[desk.schemeOf(path)].includes(which)) return false;
    return !isNamed(about(path, values).unclear, name) && (name === proper || !isNamed(Object.keys(values), proper));
  };
  const show = (place: PropertyPlace, which: Which, bar: boolean) => {
    const mounted = mount(ui.host, place.el, () => h(People, { which, place, bar, around }));
    mounted.life.on(place.signal as EventTarget, "abort", () => mounted.end());
  };
  const draw = () => {
    drawn.abort();
    drawn = new AbortController();
    const ends = AbortSignal.any([context.signal, drawn.signal]), scheme = inTeam ? stay.setting(teamScheme) : stay.setting(ownScheme);
    if (scheme === "none") return;
    host.kinds(scheme === "seven" ? { ...dates, ...people } : dates, context.signal);
    host.draw([...whichOf.keys()], takes, (place, name) => show(place, whichOf.get(name)!, false), ends);
    host.drawTitle(fieldsOf[first].names[0], (path, values, name) => takes(path, values, name) && fieldsOf[first].of(about(path, values)).length > 0, place => show(place, first, true), ends);
  };
  context.defer(stay.rights(() => { around.rights.value += 1; }));
  context.defer(stay.items(identityReads, ([given]) => { reads = given?.code; }));
  if (inTeam) stay.on(identityChanged, () => { around.rights.value += 1; });
  context.defer(stay.settings([inTeam ? teamScheme : ownScheme], draw));
  return draw;
};
