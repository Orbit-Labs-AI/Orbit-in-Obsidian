import assert from "node:assert/strict";
import { test } from "node:test";
import {
  contract, files, filesChanged, flag, implement, leaving, offer, operation, Orbit, Refusal, shape, text,
  type Context, type FileChange, type Module, type Service,
} from "../../../src/kernel/index.ts";
import { clipboard, net, printing, processes, saveAs, secrets, surroundings, surroundingsChanged, workers, type Leaving, type SaveAs, type Surroundings } from "../../../src/contracts/services.ts";
import { createTestServices, type ServiceKey } from "../../kit/services/index.ts";
import { oldSecret } from "../../../src/contracts/transfer.ts";
import { oldGitHubKey } from "../../../src/platform/services/secrets.ts";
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
  uses: [files, surroundings, net, secrets, processes, workers, clipboard, saveAs, printing],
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
                const savedPath = await save.save("out.pdf", pdf);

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
    Orbit.open(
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

const declared: readonly Service[] = [surroundings, net, secrets, processes, workers, clipboard, saveAs, printing];

type Id = `${string}.${string}`;
function naming(id: string, services: readonly Service[], seen: (context: Context) => void = () => {}) {
  const words = { en: "Check", zh: "检查" };
  const operations = Object.fromEntries(services.map(service => [service.id, operation({
    id: `${id}.${service.id.toLowerCase()}` as Id, feature: `${id}.check` as Id, does: "read", agent: "may", name: words, what: words,
    input: shape({}), output: shape({ there: flag() }), uses: [service],
  })]));
  const of = contract({ id, operations });
  const module: Module = {
    of,
    load: async () => ({ default: implement(of, context => {
      seen(context);
      return { operations: Object.fromEntries(services.map(service => [service.id, () => ({ there: Boolean(context.use(service)) })])) } as never;
    }) }),
  };
  return { module, operations };
}

test("each optional service can be absent alone with bilingual missing text while the rest work", { tags: ["runtime.missing-provider"] }, async () => {
  const optional: readonly ServiceKey[] = ["clipboard", "saveAs", "printing", "processes", "workers", "secrets"];
  for (const absent of optional) {
    const world = new World(21);
    const mac = new Device(world, []);
    const kit = createTestServices({ clock: mac.clock, omit: [absent] });
    const all = [files, ...declared], { module, operations } = naming("check", all);
    const orbit = await world.finish(Orbit.open(mac.host(), [...kit.modules, module], kit.setup({ person: "me", workspace: { kind: "solo", name: "" } })));
    await world.finish(orbit.caughtUp());
    for (const service of all) {
      assert.ok(service.missing.en.length > 8 && service.missing.zh.length > 4);
      const call = world.finish(orbit.me.call(operations[service.id]!, {}));
      if (service.id === absent) await assert.rejects(call, { code: "off", says: service.missing });
      else assert.deepEqual((await call).out, { there: true });
    }
    await world.finish(orbit.close());
    await kit.dispose();
  }
});

test("an alarm has the services of its own contract without pretending to be an operation", async () => {
  const world = new World(), mac = new Device(world, []), kit = createTestServices({ clock: mac.clock });
  const seen: string[] = [];
  const modules = [net, surroundings].map(service => {
    const of = contract({ id: "alarm-" + service.id, uses: [service], alarms: true });
    return { of, load: async () => ({ default: implement(of, context => ({ alarms() {
      seen.push(of.id + ":" + context.has(net) + ":" + context.has(surroundings));
    } })) }) };
  });
  const orbit = await world.finish(Orbit.open(mac.host(), [...kit.modules, ...modules], kit.setup({ person: "me", workspace: { kind: "solo", name: "" } })));
  await world.finish(orbit.caughtUp());
  assert.deepEqual(seen.sort(), ["alarm-net:true:false", "alarm-surroundings:false:true"]);
  await world.finish(orbit.close());
});

test("only forge can read a legacy GitHub key, and the login is never interpreted as a path", async () => {
  const world = new World(), mac = new Device(world, []), names: string[] = [];
  const api = oldGitHubKey({ getSecret(name) {
    names.push(name);
    if (name.endsWith("-missing")) return null;
    if (name.endsWith("-locked")) throw new Error("unrelated secret");
    return "synthetic";
  } });
  const seen: string[] = [];
  const modules = ["outside", "forge"].map(id => naming(id, [], context => {
    if (id === "outside") {
      assert.equal(context.has(oldSecret), false);
      assert.throws(() => context.use(oldSecret), { code: "off" });
    } else assert.ok(context.has(oldSecret));
    seen.push(id);
  }).module);
  const orbit = await world.finish(Orbit.open(mac.host(), modules, { ...mac.setup(), services: [offer(oldSecret, api)] }));
  for (const { of } of modules) await world.finish(orbit.part(of.id).start());
  assert.deepEqual(seen, ["outside", "forge"]);
  for (const id of ["orbit-projects-github-one/two", "other-user", "orbit-projects-github-user.*", "orbit-projects-github-"])
    await assert.rejects(api.get(id), { code: "invalid" });
  assert.equal(names.length, 0);
  assert.equal(await api.get("orbit-projects-github-alice"), "synthetic");
  assert.equal(await api.get("orbit-projects-github-missing"), null);
  await assert.rejects(api.get("orbit-projects-github-locked"), error => !String(error).includes("unrelated secret"));
  await world.finish(orbit.close());
});

test("a module gets the services that it names in uses and is refused every other one", { tags: ["host.offline-default"] }, async () => {
  const world = new World(22);
  const mac = new Device(world, []);
  const kit = createTestServices({ clock: mac.clock });
  await kit.secrets.service.set("model", "SYNTHETIC-KEY");
  const refused: unknown[] = [];
  const names = [...declared.map(service => [service]), []];
  const modules = names.map((named, index) => naming("names" + index, named, context => {
    for (const service of declared) {
      const mine = named.includes(service);
      assert.equal(context.has(service), mine);
      if (mine) assert.ok(context.use(service));
      else assert.throws(() => context.use(service), error => {
        assert.ok(error instanceof Refusal && error.code === "off");
        assert.deepEqual(error.detail, { module: "names" + index, unnamed: service.id });
        refused.push(error.says, error.message);
        return true;
      });
    }
  }).module);
  const orbit = await world.finish(Orbit.open(mac.host(), [...kit.modules, ...modules], kit.setup({ person: "me", workspace: { kind: "solo", name: "" } })));
  for (const { of } of modules) {
    await world.finish(orbit.part(of.id).start());
    assert.equal(orbit.part(of.id).state, "running");
  }
  assert.equal(refused.length, 2 * (declared.length * declared.length));
  assert.ok(!JSON.stringify(refused).includes("SYNTHETIC-KEY"));
  await world.finish(orbit.close());
  await kit.dispose();
});

test("only the pressed operation can use one page or file, even across repeated service lookups", { tags: ["host.offline-default", "host.safe-fetch"] }, async () => {
  const world = new World(24), mac = new Device(world, []);
  const choose = operation({
    id: "choose.one", does: "reach", feature: "host.safe-fetch", agent: "may", uses: [saveAs],
    name: { en: "Choose a file", zh: "选择文件" }, what: { en: "Save once.", zh: "保存一次。" },
    says: (_, language) => language === "zh" ? "保存文件" : "Save a file",
    input: shape({}), output: shape({ first: flag(), again: flag(), ambient: flag() }),
  });
  const of = contract({ id: "choose", name: choose.name, operations: { choose } });
  const part: Module = { of, load: async () => ({ default: implement(of, context => ({
    operations: { choose: { async run(_, turn) {
      const tryIt = async (from?: typeof turn) => !!await context.use(saveAs, from).save("one.md", new Uint8Array());
      const ambient = await tryIt();
      return { first: await tryIt(turn), again: await tryIt(turn), ambient };
    } } },
  })) }) };
  const files = offer<SaveAs>(saveAs, { for: who => ({
    async save(name) { return who.module === "choose" && who.pressed && who.takePress() ? name : null; },
  }) });
  const orbit = await world.finish(Orbit.open(mac.host(), [part], { person: "me", workspace: { kind: "solo", name: "" }, services: [files] }));
  try {
    assert.deepEqual((await world.finish(orbit.me.call(choose, {}))).out, { first: false, again: false, ambient: false });
    const press = orbit.press();
    assert.deepEqual((await world.finish(orbit.me.call(choose, {}, { press }))).out, { first: true, again: false, ambient: false });
    await assert.rejects(world.finish(orbit.me.call(choose, {}, { press })), { code: "person-only" });
  } finally {
    await world.finish(orbit.close());
  }
});
