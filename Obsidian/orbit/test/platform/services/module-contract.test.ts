import assert from "node:assert/strict";
import { test } from "node:test";
import {
  contract,
  implement,
  operation,
  Refusal,
  shape,
  text,
  type Module,
} from "../../../src/kernel/index.ts";
import {
  clipboard,
  files,
  filesChanged,
  hostServices,
  leaving,
  net,
  printing,
  processes,
  saveAs,
  secrets,
  surroundings,
  surroundingsChanged,
  workers,
  type FileChange,
  type Leaving,
  type Surroundings,
} from "../../../src/platform/services/contract.ts";
import { createTestServices, type ServiceKey } from "../../kit/services/index.ts";
import { Device, World } from "../../kit/world/world.ts";

const probeAll = operation({
  id: "probe.all",
  does: "read",
  feature: "host.probe",
  agent: "may",
  name: { en: "Probe services", zh: "检测服务" },
  what: { en: "Exercises every host service by name.", zh: "按名称调用每一项宿主服务。" },
  input: shape({ note: text(200) }),
  output: shape({
    summary: text(2000),
  }),
});

const probeContract = contract({
  id: "probe",
  name: { en: "Host probe", zh: "宿主检测" },
  operations: { probeAll },
});

function createProbeModule(recorded: {
  fileChanges: FileChange[];
  surroundingsChanges: Surroundings[];
  leavings: Leaving[];
}): Module {
  return {
    of: probeContract,
    async load() {
      return {
        default: implement(probeContract, context => {
          context.hear(filesChanged, change => { recorded.fileChanges.push(change); });
          context.hear(surroundingsChanged, snap => { recorded.surroundingsChanges.push(snap); });
          context.hear(leaving, event => { recorded.leavings.push(event); });
          return {
            operations: {
              probeAll: async (input, eye) => {
                const f = context.use(files);
                const s = context.use(surroundings);
                const n = context.use(net);
                const sec = context.use(secrets);
                const proc = context.use(processes);
                const wk = context.use(workers);
                const clip = context.use(clipboard);
                const save = context.use(saveAs);
                const prn = context.use(printing);

                await f.write(input.note, null, "body");
                const readBack = await f.read(input.note);
                const res = await n.fetch({ url: "https://example.test/ping", most: 512, why: "probe" }, eye.signal);
                await sec.set("probe-key", "secret-val");
                const gotSecret = await sec.get("probe-key");
                const procRes = await proc.run({ program: "echo", args: ["ok"] }, eye.signal);
                const ch = wk.start("probe", eye.signal);
                ch.post("hi");
                const workerReply = (await ch.messages[Symbol.asyncIterator]().next()).value;
                await clip.write({ text: readBack });
                const pdf = await prn.pdf("<h1>Hi</h1>", {}, eye.signal);
                const savedPath = await save.save("out.pdf", pdf, {} as never);

                return {
                  summary: JSON.stringify({
                    readBack,
                    dark: s.dark,
                    netStatus: res.status,
                    secretOk: gotSecret === "secret-val",
                    procCode: procRes.code,
                    workerReply,
                    pdfHeader: new TextDecoder().decode(pdf).slice(0, 8),
                    savedPath,
                  }),
                };
              },
            },
          };
        }),
      };
    },
  };
}

test("an unchanged module asks for every host service by name and runs end to end on test replacements", async () => {
  const world = new World(20);
  const recorded = { fileChanges: [] as FileChange[], surroundingsChanges: [] as Surroundings[], leavings: [] as Leaving[] };
  const probe = createProbeModule(recorded);
  const mac = new Device(world, []);
  const kit = createTestServices({ clock: mac.clock, surroundings: { dark: true } });
  kit.workers.register("probe", api => {
    api.onMessage(msg => api.post("worker:" + String(msg)));
  });

  const orbit = await world.finish(
    (await import("../../../src/kernel/index.ts")).Orbit.open(
      mac.host(),
      [...kit.modules, probe],
      kit.setup({ person: "me", workspace: { kind: "solo", name: "" } }),
    ),
  );
  await world.finish(orbit.caughtUp());
  await world.finish(kit.attach(orbit));

  await world.finish(orbit.part("probe").start());
  const call = await orbit.me.call(probeAll, { note: "hello.txt" });
  await world.run();
  const parsed = JSON.parse(call.out.summary);
  assert.deepEqual(parsed, {
    readBack: "body",
    dark: true,
    netStatus: 200,
    secretOk: true,
    procCode: 0,
    workerReply: "worker:hi",
    pdfHeader: "%PDF-1.4",
    savedPath: "/exports/out.pdf",
  });

  kit.surroundings.update({ dark: false, language: "en" });
  await world.finish(kit.leaving.trigger());
  await world.run();

  assert.ok(recorded.fileChanges.length >= 1);
  assert.equal(recorded.surroundingsChanges.length, 1);
  assert.equal(recorded.surroundingsChanges[0]!.dark, false);
  assert.equal(recorded.leavings.length, 1);

  await world.finish(orbit.close());
  await kit.dispose();
  assert.equal(kit.workers.activeCount, 0);
  assert.equal(kit.processes.stats.active, 0);
});

test("each optional service can be absent alone with bilingual missing text while the rest work", async () => {
  const optional: readonly ServiceKey[] = ["clipboard", "saveAs", "printing", "processes", "workers", "secrets"];
  for (const absent of optional) {
    const world = new World(21);
    const mac = new Device(world, []);
    const kit = createTestServices({ clock: mac.clock, omit: [absent] });
    const checkOp = operation({
      id: "check.absent",
      does: "read",
      feature: "host.check",
      agent: "may",
      name: { en: "Check", zh: "检查" },
      what: { en: "Checks availability.", zh: "检查可用性。" },
      input: shape({}),
      output: shape({ count: text(50) }),
    });
    const checkContract = contract({ id: "check", operations: { checkOp } });
    const mod: Module = {
      of: checkContract,
      async load() {
        return {
          default: implement(checkContract, context => ({
            operations: {
              checkOp: () => {
                let present = 0;
                for (const desc of hostServices) {
                  assert.ok(desc.missing.en.length > 8);
                  assert.ok(desc.missing.zh.length > 4);
                  if (desc.id === absent) {
                    assert.equal(context.has(desc.service), false);
                    assert.throws(() => context.use(desc.service), err => err instanceof Refusal && err.code === "off");
                  } else {
                    assert.equal(context.has(desc.service), true);
                    assert.ok(context.use(desc.service));
                    present++;
                  }
                }
                return { count: String(present) };
              },
            },
          })),
        };
      },
    };
    const { Orbit } = await import("../../../src/kernel/index.ts");
    const orbit = await world.finish(Orbit.open(mac.host(), [...kit.modules, mod], kit.setup({ person: "me", workspace: { kind: "solo", name: "" } })));
    await world.finish(orbit.caughtUp());
    const result = await world.finish(orbit.me.call(checkOp, {}));
    assert.equal(result.out.count, String(hostServices.length - 1));
    await world.finish(orbit.close());
    await kit.dispose();
  }
});
