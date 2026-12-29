import type { TestContext } from "node:test";
import { documentModule } from "../../../src/contracts/document.ts";
import { guardModule } from "../../../src/contracts/guard.ts";
import { reviews, reviewTexts } from "../../../src/contracts/review.ts";
import {
  contract, files, filesChanged, implement, offer, operation, shape, writes,
  type Context, type FileChange, type Module, type Tx,
} from "../../../src/kernel/index.ts";
import { reviewFor } from "../../../src/modules/review/index.ts";
import { modules } from "../../../src/modules/index.ts";
import { screens } from "../../../src/ui/index.ts";
import { Hub } from "../../kit/world/carriers.ts";
import { Device, World } from "../../kit/world/world.ts";
import { VaultFiles } from "../document/harness.ts";

export const bridgeContract = contract({
  id: "test-verdict-signals",
  fixed: true,
  name: { en: "Signals", zh: "信号" },
  what: { en: "Signals", zh: "信号" },
});
export const batch = operation({
  id: "review.batch", feature: "review.people-decide", does: "write", agent: "may", name: bridgeContract.name, what: bridgeContract.what,
  input: shape({}), writes: [writes(reviews, { fields: ["decisions", "due"] })], says: () => "Change date and send back",
});
export const alterText = operation({
  id: "review.alter-text", feature: "review.check", does: "write", agent: "may", name: bridgeContract.name, what: bridgeContract.what,
  input: shape({}), writes: [writes(reviewTexts, { fields: ["text"] })], says: () => "Replace the approved text",
});

export async function teamDesk(t: TestContext, seed = 61, opened?: (path: string) => void) {
  const world = new World(seed), hub = new Hub(world);
  const members = ["alice", "bob", "carol", "dan", "former", "keeper"].map(key => ({ key, name: key, ids: [key], also: [] as string[], left: key === "former", maintains: key === "keeper" }));
  const contexts = new Map<string, Context>();
  const teamMods = modules.map((m): Module => {
    if (m.of.id !== "review") return m;
    const { when: _soloOnly, ...team } = m.of;
    return {
      of: { ...team, operations: { ...team.operations, alterText, batch } },
      load: async () => ({ default: async (context, caller) => {
        const here = opened ? Object.create(context, { use: { value: (service: typeof screens) => service === screens ? { notes: { show: opened } } : context.use(service) } }) as Context : context;
        contexts.set(here.me, here);
        const real = await reviewFor(() => members)(here, caller);
        return { ...real, operations: { ...real.operations, batch: { do: (tx: Tx) => {
          for (const row of tx.all(reviews)) {
            const first = row.decisions[0]!;
            tx.change(reviews, row.review, { due: "2027-01-01", decisions: { add: [{ ...first, id: "through-batch", kind: "send-back", reason: "Change it" }] } });
          }
        } }, alterText: { do: (tx: Tx) => {
          for (const row of tx.all(reviewTexts)) tx.change(reviewTexts, row.kept, { text: "different" });
        } } } };
      } }),
    };
  });
  const openDevice = async (person: string, seedNotes: Record<string, string>) => {
    let emitChange: ((c: FileChange) => void) | undefined;
    const vault = new VaultFiles(() => world.now, c => emitChange?.(c));
    for (const [p, text] of Object.entries(seedNotes)) vault.seed(p, text, 1000);
    const bridge: Module = {
      of: bridgeContract,
      load: async () => ({ default: implement(bridgeContract, ctx => { emitChange = c => { if (!ctx.signal.aborted) ctx.emit(filesChanged, c); }; return {}; }) }),
    };
    const dev = new Device(world, [...teamMods, bridge], person);
    const baseSetup = dev.setup.bind(dev);
    dev.setup = () => ({ ...baseSetup(), workspace: { kind: "team", name: "Crew" }, services: [...(baseSetup().services ?? []), offer(files, vault.service)] });
    const orbit = await dev.open();
    t.after(() => dev.close());
    await world.finish(orbit.part(bridgeContract.id).start());
    await world.finish(orbit.part(guardModule.id).start());
    await world.finish(orbit.part(documentModule.id).start());
    await world.finish(orbit.part("review").start());
    await world.run();
    return { dev, orbit, vault, context: contexts.get(person)! };
  };
  return { world, hub, openDevice, members };
}
