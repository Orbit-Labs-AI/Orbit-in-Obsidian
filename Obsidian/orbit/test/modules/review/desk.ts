import { documentModule, fileRegister, type FileRegister } from "../../../src/contracts/document.ts";
import { contract, files, filesChanged, implement, offer, type FileChange, type Module, type Operation, type Options } from "../../../src/kernel/index.ts";
import { modules } from "../../../src/modules/index.ts";
import { VaultFiles } from "../document/harness.ts";
import { Hub } from "../../kit/world/carriers.ts";
import { Device, World } from "../../kit/world/world.ts";

const bridgeContract = contract({
  id: "test-review-signals",
  fixed: true,
  name: { en: "Review test host signals", zh: "审阅测试宿主信号" },
  what: { en: "Emits filesChanged signals in review tests.", zh: "在审阅测试中发出文件变更信号。" },
});

export async function desk(seed = 51) {
  const world = new World(seed), hub = new Hub(world);
  const open = async (existing?: { readonly device: Device; readonly vault: VaultFiles }, seedFiles: Record<string, string> = {}) => {
    let emitChange: ((change: FileChange) => void) | undefined;
    const vault = existing?.vault ?? new VaultFiles(() => world.now, change => emitChange?.(change));
    if (!existing) for (const [path, text] of Object.entries(seedFiles)) vault.seed(path, text, 1000);
    const bridge: Module = {
      of: bridgeContract,
      load: async () => ({
        default: implement(bridgeContract, context => {
          emitChange = change => { if (!context.signal.aborted) context.emit(filesChanged, change); };
          return {};
        }),
      }),
    };
    let device = existing?.device;
    if (!device) {
      device = new Device(world, [...modules, bridge], "me");
      const baseSetup = device.setup.bind(device);
      device.setup = () => {
        const s = baseSetup();
        return { ...s, services: [...(s.services ?? []), offer(files, vault.service)] };
      };
    }
    const orbit = await device.open(), { me } = orbit;
    await world.finish(orbit.part(bridgeContract.id).start());
    await world.finish(orbit.part(documentModule.id).start());
    await world.finish(orbit.part("review").start());
    let reg: FileRegister | undefined;
    me.items(fileRegister, all => { reg = all[0]?.code; });
    await world.run();
    const call = <I, O>(op: Operation<I, O>, input: NoInfer<I>, options: Options = {}) =>
      world.finish(me.call(op, input, { press: orbit.press(), ...options }));
    const agent = orbit.as({ person: me.me, agent: { id: "alphaino" } }, "agent");
    const agentCall = <I, O>(op: Operation<I, O>, input: NoInfer<I>, options: Options = {}) =>
      world.finish(agent.call(op, input, options));
    return { device, vault, orbit, me, agent, reg: () => reg, call, agentCall };
  };
  const a = await open(undefined, {
    "Notes/Plan.md": "---\ntitle: Plan\n---\n# Plan\nFirst draft.\n",
    "Notes/Spec.md": "# Spec\nOriginal spec.\n",
  });
  const meet = async (b: typeof a) => {
    for (const dev of [a.device, b.device, a.device, b.device]) {
      await world.finish(hub.meet(dev, "git"));
      await world.run();
    }
  };
  return { world, hub, a, open, meet };
}
