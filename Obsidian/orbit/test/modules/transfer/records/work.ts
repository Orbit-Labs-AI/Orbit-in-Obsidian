import assert from "node:assert/strict";
import { oldKinds, type OldKind } from "../../../../src/contracts/old-records.ts";
import { places } from "../../../../src/contracts/access.ts";
import { projects } from "../../../../src/contracts/project.ts";
import { tasks, TieSources } from "../../../../src/contracts/task.ts";
import { contract, implement, operation, shape, type Setup } from "../../../../src/kernel/index.ts";
import { recordMigrator } from "../../../../src/modules/transfer/records/index.ts";
import { Device, World } from "../../../kit/world/world.ts";
import { modules } from "../../../../src/modules/index.ts";
import { taskModules, proven } from "../../task/fixture.ts";
import { oldStore } from "./source.ts";

const name = { en: "Bring tasks over", zh: "接管任务" };
const read = operation({ id: "transfer.run", feature: "transfer.import-task-list", name, what: name, does: "reach", imports: true, agent: "never", input: shape({}), says: () => "run" });
const of = contract({ id: "transfer", name, points: [oldKinds], operations: { read } });

export async function setup(store: string, world = new World(), person = "keeper", reverse = false, also: readonly string[] = [], services: Setup["services"] = []) {
  const state = oldStore(store), { host, expected } = state, notices: string[] = [];
  const request = { edition: expected.edition as "team" | "personal" | "mixed", missingFields: [], dryRun: false };
  let ties: TieSources;
  let result: Awaited<ReturnType<ReturnType<typeof recordMigrator>>>;
  const device = new Device(world, [...taskModules, ...host.workspace === "team" && !also.includes("identity") ? [proven(person)] : [], ...modules.filter(m => also.includes(m.of.id)), { of, load: async () => ({ default: implement(of, context => {
    ties = new TieSources(context);
    const readers = Promise.withResolvers<readonly OldKind[]>();
    context.items(oldKinds, items => readers.resolve(Promise.all(items.map(item => item.load()))));
    return { operations: { read: { async run(_, turn) {
      const kinds = (await readers.promise).filter(kind => kind.writer.of === tasks || kind.writer.of === projects || kind.writer.of === places || also.includes(kind.writer.of.id.split(".")[0]!));
      assert.ok(kinds.some(kind => kind.writer.of === tasks), "the task owner must contribute its reader");
      result = await recordMigrator(host, turn, reverse ? kinds.toReversed() : kinds)(request);
    } } } };
  }) }) }], person, { privacy: { tell: words => { notices.push(words.en); } } });
  device.setup = (): Setup => ({ person, services, workspace: { kind: host.workspace, name: "" } });
  const orbit = await device.open();
  if (host.workspace === "team") orbit.setRole("maintainer");
  async function run() {
    await world.finish(orbit.me.call(read, {}, { press: orbit.press() }));
    return result;
  }
  return { ...state, device, world, orbit, run, request, notices, tied: (key: string) => ties.read(key, orbit.me)?.state };
}
