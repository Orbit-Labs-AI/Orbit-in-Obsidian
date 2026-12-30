import assert from "node:assert/strict";
import { detailModule } from "../../../src/contracts/detail.ts";
import { identityModule, identityReads, type IdentityReads, type RecordProof, type Wrote } from "../../../src/contracts/identity.ts";
import { counted, type CountedSource } from "../../../src/contracts/metrics.ts";
import { editorModule } from "../../../src/contracts/editor.ts";
import { createTask, finishSeen, finishTask, taskModule, tasks, type Assignee, type TaskKey } from "../../../src/contracts/task.ts";
import { createProject, projectModule } from "../../../src/contracts/project.ts";
import { modules } from "../../../src/modules/index.ts";
import { contract, give, implement, type Host, type Module, type Setup, type Stay } from "../../../src/kernel/index.ts";
import { proofStandIn } from "../../../src/shared/record-proof.ts";
import { TaskIndex } from "../../../src/shared/tasks.ts";
import { accepted } from "../../../src/shared/held.ts";
import { Device as Alone, World } from "../../kit/world/world.ts";
import { Hub, type Kind } from "../../kit/world/carriers.ts";

const seatOf = contract({
  id: "identity", name: { zh: "身份", en: "Identity" }, collections: identityModule.collections!, points: [identityReads],
  gives: [give(identityReads, { id: "identity.reads", feature: "identity.me", data: {} })],
});
export function proven(me: string): Module {
  const byline: IdentityReads["byline"] = ({ by }) => {
    const person = by?.person ?? null, you = person === me && !by?.agent;
    return { you, name: "", person, agent: by?.agent ? { name: "", model: null, mine: person === me } : null, sure: "known" };
  };
  const proof = proofStandIn("proven");
  return { of: seatOf, load: async () => ({ default: implement(seatOf, () => ({ gives: { "identity.reads": { here: () => null, author: (input: Wrote) => input.by?.person ?? null, byline, mine: () => [me], localAgents: () => [], proof } as unknown as IdentityReads } })) }) };
}
export class Device extends Alone {
  constructor(world: World, modules: readonly Module[], person = "me", more: Partial<Host> = {}) {
    super(world, modules.some(one => one.of.id === "identity") ? modules : [...modules, proven(person)], person, more);
  }
  override setup(): Setup { return { ...super.setup(), workspace: { kind: "team", name: "Spring guide" } }; }
}
export const module = { of: taskModule, load: () => import("../../../src/modules/task/index.ts") };
export const project = { of: projectModule, load: () => import("../../../src/modules/project/index.ts") };
export const detail = { of: detailModule, load: () => import("../../../src/modules/detail/index.ts") };
export const editor = { of: editorModule, load: () => import("../../../src/modules/editor/index.ts") };
export const anchor = { of: (modules.find(m => m.of.id === "anchor")!.of), load: () => import("../../../src/modules/anchor/index.ts") };
export const taskModules = [project, detail, editor, anchor, ...modules.filter(m => m.of.id === "access" || m.of.id === taskModule.id)] as const;
export const helper = (person: string): Assignee => ({ to: "agent", person, agent: "alphaino" });
export function proofSeat(me: string, proof: (wrote: Wrote) => RecordProof = proofStandIn("proven"), names: ReadonlyMap<string, string> = new Map(), when: () => Promise<unknown> = async () => {}, isCurrent: () => boolean = () => true): Module {
  const display = (person: string) => names.get(person) ?? person.replace(/^gh-/, "").split("-").map(part => part.charAt(0).toUpperCase() + part.slice(1)).join(" ");
  const byline: IdentityReads["byline"] = ({ by }) => {
    const person = by?.person ?? null, you = person === me && !by?.agent;
    return { you, name: person ? display(person) : "", person, agent: by?.agent ? { name: names.get(by.agent.id) ?? "", model: null, mine: person === me } : null, sure: "known" };
  };
  return { of: seatOf, load: async () => { await when(); return { default: implement(seatOf, () => ({ gives: { "identity.reads": { here: () => null, author: (input: Wrote) => input.by?.person ?? null, byline, mine: () => [me], localAgents: () => [], proof, isCurrent } as unknown as IdentityReads } })) }; } };
}
export async function taskCounts(world: World, me: Stay) {
  let source: CountedSource | undefined;
  const stop = me.items(counted, all => { source = all.find(one => one.id === "task.counted")?.code; });
  try {
    await world.run();
    assert.ok(source);
    return source;
  } finally {
    stop();
  }
}
export async function people(...names: string[]) {
  const world = new World(names.length * 7), hub = new Hub(world), devices: any[] = [];
  for (const name of names) { const device = new Device(world, [...taskModules, proofSeat(name)], name); await device.open(); await world.finish(device.orbit.part("task").start()); devices.push(device); }
  const all = devices.map(device => {
    const { orbit } = device, agent = orbit.as({ person: device.person, agent: { id: "alphaino" } }, "agent");
    const run = (who: any) => async (operation: any, input: any, options: any = {}): Promise<any> => world.finish(who.call(operation, input, operation.agent === "never" ? { press: orbit.press(), ...options } : options));
    const finish = (which: TaskKey[], options = {}) => {
      const seen = finishSeen(which.map(key => orbit.me.get(tasks, key)));
      return run(orbit.me)(finishTask, seen.input, { ...seen.options, ...options });
    };
    return {
      device, orbit, finish, me: run(orbit.me), agent: run(agent), get: (key: TaskKey): any => orbit.me.get(tasks, key), open: (key: TaskKey): any[] => orbit.me.get(tasks, key).$.open,

      yes: async (operation: any, input: any, key: string, options = {}) => {
        const { plan } = await run(agent)(operation, input, { key, ...options, dry: true });
        return run(agent)(operation, input, { key, ...options, plan: plan.seal, press: orbit.press(plan.seal) });
      },
    };
  });
  const meet = async (order: number[] = devices.map((_, n) => n), kind: Kind = "git") => {
    for (let round = 0; round < 2; round++) for (const n of order) { await world.finish(hub.meet(devices[n], kind)); await world.run(); }
  };
  return { world, all, meet };
}
export const only = (code: string | RegExp) => (error: any) => { assert.match(error.code, typeof code === "string" ? new RegExp(`^(${code})$`) : code, String(error)); return true; };
export async function two({ project: name, ...first }: { readonly project?: string } & Record<string, unknown> = {}) {
  const { all: [alice, bob], meet, world } = await people("gh-alice", "gh-bob");
  const inside = name === undefined ? {} : (await alice!.me(createProject, { name })).out;
  const { out: { tasks: [key] } } = await alice!.me(createTask, { title: "Print the book", ...inside, ...first });
  await meet();
  return { alice: alice!, bob: bob!, key: key as TaskKey, meet, world };
}

export const index = (look: import("../../../src/kernel/index.ts").Look) =>
  new TaskIndex(look.all(tasks), { today: "2026-12-29", deleted: key => look.deleted(tasks, key) });
export const judged = (one: Awaited<ReturnType<typeof two>>["alice"], key: TaskKey) =>
  accepted(one.get(key), index(one.orbit.me).openBelow(key));
