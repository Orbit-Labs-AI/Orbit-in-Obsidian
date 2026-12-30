import { activityModule, listActivity, markSeen, type Listed } from "../../../src/contracts/activity.ts";
import { commentModule } from "../../../src/contracts/comment.ts";
import { finishSeen, finishTask, tasks, type TaskKey } from "../../../src/contracts/task.ts";
import type { Key, Module, Of, Operation, Options } from "../../../src/kernel/index.ts";
import { createCommentModule } from "../../../src/modules/comment/index.ts";
import { modules as all } from "../../../src/modules/index.ts";
import { Hub, type Kind } from "../../kit/world/carriers.ts";
import { Device as Alone, World } from "../../kit/world/world.ts";
import { Device as InTeam, taskModules } from "../task/fixture.ts";

export const note: Key = "file:k7m2q9xd4p", DAY = 86_400_000, HOUR = 3_600_000;
export const comment: Module = { of: commentModule, load: async () => ({ default: createCommentModule({ privacy: () => "shared", nameOf: () => null }) }) };
export const activity: Module = { of: activityModule, load: () => import("../../../src/modules/activity/index.ts") };
export const modules: readonly Module[] = [...taskModules, ...all.filter(one => one.of.id === "decision"), comment, activity];
export type Asked = Of<typeof listActivity.input>;

export async function desk(world: World, { person = "ada", team = false, more = [] as readonly Module[], files = [] as readonly (readonly [path: string, text: string])[] } = {}) {
  const device = new (team ? InTeam : Alone)(world, [...modules, ...more], person, { privacy: { tell() {} } });
  for (const [path, text] of files) device.disk.put(path, text);
  const orbit = await device.open();
  const run = (who: Pick<typeof orbit.me, "call">) => async <I, O>(operation: Operation<I, O>, input: NoInfer<I>, options: Options = {}): Promise<O> =>
    (await world.finish(who.call(operation, input, operation.agent === "never" ? { press: orbit.press(), ...options } : options))).out;
  const me = run(orbit.me), agent = run(orbit.as({ person, agent: { id: "alphaino" } }, "agent"));
  const list = (asked: Asked = {}) => me(listActivity, asked);
  return {
    device, orbit, me, agent, list,
    seen: async () => me(markSeen, { arrived: (await list()).arrived }),
    finish: (key: TaskKey) => { const seen = finishSeen([orbit.me.get(tasks, key)!]); return me(finishTask, seen.input, seen.options); },
  };
}
export type Desk = Awaited<ReturnType<typeof desk>>;
export async function two(team = false) {
  const world = new World(11), hub = new Hub(world), mac = await desk(world, { person: team ? "gh-ada" : "ada", team }), phone = await desk(world, { person: team ? "gh-bo" : "ada", team });
  const meet = async (kind: Kind = "git") => { for (let round = 0; round < 2; round++) for (const one of [mac, phone]) { await world.finish(hub.meet(one.device, kind)); await world.run(); } };
  return { world, mac, phone, meet };
}
export const told = (lines: readonly Listed[]) => lines.map(({ says, title, by, times }) => [by?.agent ?? by?.person ?? "-", says.en, title, ...times > 1 ? [times] : []].join(" | "));
