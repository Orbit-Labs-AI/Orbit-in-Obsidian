import { conclude, createDecision, decisionModule, decisions, getDecision, objectToDecision, propose, reword, startVote, vote, type DecisionKey } from "../../../../src/contracts/decision.ts";
import { openItem } from "../../../../src/contracts/detail.ts";
import { fields, type FieldsService } from "../../../../src/contracts/editor.ts";
import { identityReads, members, type IdentityReads, type Member, type Members } from "../../../../src/contracts/identity.ts";
import { createTask, tasks, updateTask, type TaskKey } from "../../../../src/contracts/task.ts";
import { contract, give, implement, offer, Orbit, type Disk, type Module, type Of } from "../../../../src/kernel/index.ts";
import { screens, state } from "../../../../src/ui/index.ts";
import { pageHost } from "../../../ui/gallery/host.ts";
import { kept, standIn } from "../../detail/page/fields.ts";
import { kernel, memory, modules, wear } from "../../detail/page/page.ts";

/** Everybody who votes here, by the ID that must never be read on the page. */
export const NAMES: Readonly<Record<string, string>> = {
  "p-lin": "林澈", "p-shen": "沈以宁", "p-marta": "Marta Okafor", "p-jonas": "Jonas Weber", "p-max": "Maximiliane Hohenstein-Brückner", "p-ouyang": "欧阳若曦", "p-bart": "Bartholomew Featherstonehaugh", "p-aygul": "阿依古丽·买买提",
  "p-anna": "Anna", "p-situ": "司徒文远", "p-wei": "Wei Ning", "p-chen": "陈思源", "p-ola": "Aleksandra Wojciechowska",
};
const ME = "p-lin";
type Input = Partial<Of<typeof createDecision.input>> & { readonly question: string };

/** Several devices on one folder: whatever one writes the others are told about. */
function shared(): Disk {
  const disk = memory(), looks = new Set<(path?: string) => void>(), tell = (path: string) => { for (const look of looks) look(path); };
  return {
    ...disk, watch(look, signal) { looks.add(look); signal.addEventListener("abort", () => looks.delete(look), { once: true }); },
    async write(path, text) { await disk.write(path, text); tell(path); }, async rename(from, to) { await disk.rename(from, to); tell(to); }, async remove(path) { await disk.remove(path); tell(path); },
  };
}

export async function start() {
  const asked = new URLSearchParams(location.search), team = asked.has("team"), around = pageHost((asked.get("lang") ?? "zh") as "zh" | "en"), host = around.host, disk = shared();
  wear(asked.get("theme") ?? "default-light", asked.get("size") ?? "16");
  const wakes = new Set<() => void>();
  let ahead = 0;
  const open = async (person: string): Promise<Orbit> => {
    const of = contract({ id: "names", name: { zh: "姓名", en: "Names" }, gives: [give(identityReads, { id: "names.reads", feature: "identity.me", data: {} })] });
    const byline: IdentityReads["byline"] = ({ by }) => ({ you: by?.person === person, name: NAMES[by?.person ?? ""] ?? "", person: (by?.person ?? null) as never, agent: null, sure: "known" });
    const names: Module = { of, load: async () => ({ default: implement(of, () => ({ gives: { "names.reads": { byline, here: () => ({ device: null, called: "" }), mine: () => [person], places: () => [], localAgents: () => [] } as unknown as IdentityReads } })) }) };
    const list: readonly Member[] = Object.entries(NAMES).map(([key, name], hue) => ({ key, name, also: [], ids: [key], hue, me: false, left: false, stands: "confirmed" }));
    const everyone: Members = { list: () => list, of: id => list.find(one => one.ids.includes(id)) ?? null, groups: () => [], folder: () => null };
    const rosterOf = contract({ id: "roster", name: { zh: "名单", en: "Roster" }, points: [members], gives: [give(members, { id: "roster.members", feature: "identity.members", data: {} })] });
    const roster: Module = { of: rosterOf, load: async () => ({ default: implement(rosterOf, () => ({ gives: { "roster.members": everyone } })) }) };
    const base = kernel();
    const orbit: Orbit = await Orbit.open({ ...base, disk, privacy: { tell() {} }, clock: { ...base.clock, now: () => Date.now() + ahead, woke: (run, signal) => { wakes.add(run); signal.addEventListener("abort", () => wakes.delete(run), { once: true }); } } },
      [...modules, { of: decisionModule, load: () => import("../../../../src/modules/decision/index.ts") }, names, roster], {
        person, language: host.language.value, workspace: { kind: team ? "team" : "solo", name: "Press" },
        services: [
          offer(screens, { host, here: host.home, note: state(null), notes: { picked: () => null, cursor: () => null, text: async () => null, show: async () => "shown" as const }, open: async () => {}, lines: () => [], stay: signal => orbit.stay(orbit.me, signal), again: () => {}, pressed: event => (event as Event | undefined)?.isTrusted ? orbit.press() : undefined }),
          offer(fields, ((life: Parameters<typeof standIn>[0]) => standIn(life, host.home)) as unknown as FieldsService),
        ],
      });
    await orbit.caughtUp();
    return orbit;
  };
  const orbit = await open(ME), { me } = orbit, others = new Map<string, Orbit>([[ME, orbit]]);
  const as = async (person: string) => { let one = others.get(person); if (!one) others.set(person, one = await open(person)); return one; };
  const until = async (test: () => boolean) => { for (let turn = 0; turn < 200 && !test(); turn++) await new Promise(done => setTimeout(done, 20)); if (!test()) throw new Error(`never: ${test}`); };
  const row = (decision: DecisionKey, at = orbit) => at.me.get(decisions, decision);
  const get = async (decision: DecisionKey, at = orbit) => (await at.me.call(getDecision, { decision })).out;
  const bench = {
    orbit, me, decisions, errors: around.errors, waiting: around.waiting, speak: around.speak, kept, wear,
    async make(input: Input, begins: boolean | { readonly closes?: string } = team): Promise<DecisionKey> {
      const { decisions: [decision] } = (await me.call(createDecision, input as never)).out;
      if (begins) await me.call(startVote, { decision: decision!, ...typeof begins === "object" && begins } as never, { press: orbit.press(), expect: [row(decision!)!.$.revision] });
      return decision!;
    },
    async prepare(decision: DecisionKey, pick: number, reason: string, apply?: Of<typeof propose.input>["apply"]) {
      const { wording, revision: review, options } = await get(decision);
      await me.call(propose, { decision, wording, review, outcome: [options[pick]!.id], reason, ...apply && { apply } });
    },
    task: async (input: object): Promise<TaskKey> => (await me.call(createTask, input as never)).out.tasks[0]!,
    taskCount: () => [...me.all(tasks)].length,
    status: (key: TaskKey) => me.get(tasks, key)?.status,
    rename: async (key: TaskKey, title: string) => { await me.call(updateTask, { tasks: [key], set: { title } }, { expect: me.get(tasks, key)!.$.revision }); },
    async cast(person: string, decision: DecisionKey, picks: readonly number[], words = "") {
      const one = await as(person);
      await until(() => Boolean(row(decision, one)?.asked) && row(decision, one)?.question === row(decision)?.question);
      const shown = await get(decision, one);
      await one.me.call(vote, { decision, wording: shown.wording, options: picks.map(at => shown.options[at]!.id), ...words && { words } }, { press: one.press(), expect: [shown.revision] });
      await until(() => (row(decision)?.ballots[person]?.length ?? 0) >= (row(decision, one)?.ballots[person]?.length ?? 1));
    },
    async object(person: string, decision: DecisionKey, words: string) {
      const one = await as(person), shown = await get(decision, one);
      await one.me.call(objectToDecision, { decision, wording: shown.wording, review: shown.revision, words }, { press: one.press(), expect: [shown.revision] });
      await until(() => row(decision)?.objections[person]?.words === words);
    },
    async end(decision: DecisionKey) { const shown = await get(decision); await me.call(conclude, { decision, wording: shown.wording, review: shown.revision }, { press: orbit.press(), expect: [shown.revision] }); bench.jump(125_000); },
    async ask(decision: DecisionKey, question: string) { const shown = await get(decision); await me.call(reword, { decision, wording: shown.wording, question }, { press: orbit.press(), expect: [shown.revision] }); },
    get: async (decision: DecisionKey, person?: string) => get(decision, person ? await as(person) : orbit),
    row: (decision: DecisionKey) => row(decision)!,
    /** The hour moves on, as after a night in which the device slept. */
    jump(ms: number) { ahead += ms; for (const run of [...wakes]) run(); },
    open: (item: string) => me.call(openItem, { item } as never).then(done => done.out),
  };
  Object.assign(window, { votes: bench });
  return bench;
}
export type Bench = Awaited<ReturnType<typeof start>>;
