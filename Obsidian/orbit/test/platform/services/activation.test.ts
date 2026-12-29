import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { saveAs, web, type SaveAs, type Web } from "../../../src/contracts/services.ts";
import { contract, flag, implement, offer, operation, Orbit, shape, type Module } from "../../../src/kernel/index.ts";
import { DeviceAccess } from "../../../src/platform/services/access.ts";
import { Device, World } from "../../kit/world/world.ts";

const request = { url: "https://example.invalid/page", why: "citation", most: 1000 };
const reply = { status: 200, headers: {}, body: new Uint8Array() };

function device(t: TestContext, hold = false) {
  const access = new DeviceAccess();
  const calls: string[] = [];
  let sent: AbortSignal | undefined;
  const network = access.net({
    online: true, streams: false,
    async fetch(_, signal) {
      calls.push("fetch");
      sent = signal;
      if (hold) await new Promise<never>((_, reject) => {
        signal.addEventListener("abort", () => reject(signal.reason), { once: true });
      });
      return reply;
    },
    async open() { throw new Error("unexpected stream"); },
  });
  const programs = access.processes({
    async run() {
      calls.push("run");
      return { code: 0, out: new Uint8Array(), err: "" };
    },
    open() { throw new Error("unexpected interactive process"); },
  });
  const who = (module: string) => ({ module, by: { person: "me" }, signal: t.signal });
  const net = (module: string) => network.for(who(module));
  return {
    access, calls, net, signal: () => sent,
    fetch: (module: string) => net(module).fetch(request, t.signal),
    run: () => programs.for(who("agent")).run({ program: "fixture", args: [] }, t.signal),
  };
}

test("network and program services start closed and one feature cannot turn on another", async t => {
  const host = device(t);
  await assert.rejects(host.fetch("cite"), { code: "person-only" });
  await assert.rejects(host.run(), { code: "off" });
  assert.deepEqual(host.calls, []);
  host.access.preference("cite.ask-registers", true);
  await host.fetch("cite");
  await assert.rejects(host.fetch("export"), { code: "off" });
  await assert.rejects(host.run(), { code: "off" });
  host.access.preference("program:fixture", true);
  await host.run();
  assert.deepEqual(host.calls, ["fetch", "run"]);
});

test("turning a feature off cancels its ongoing call and stops the retained service", async t => {
  const host = device(t, true);
  host.access.preference("cite.ask-registers", true);
  const service = host.net("cite");
  const pending = service.fetch(request, t.signal);
  assert.equal(host.signal()?.aborted, false);
  host.access.preference("cite.ask-registers", false);
  assert.equal(host.signal()?.aborted, true);
  await assert.rejects(pending, { name: "AbortError" });
  await assert.rejects(service.fetch(request, t.signal), { code: "person-only" });
  assert.deepEqual(host.calls, ["fetch"]);
});

async function pressed(t: TestContext, module: "card" | "export") {
  const world = new World(43);
  const access = new DeviceAccess();
  access.preference("card.fetch-online", true);
  const calls: string[] = [];
  const page = offer<Web>(web, access.web({
    online: true, needsPress: true,
    async fetch({ url }) {
      calls.push(url);
      return { ...reply, route: ["phone"] };
    },
  }));
  const file = offer<SaveAs>(saveAs, access.saveAs({
    async save(name) { calls.push(name); return null; },
  }));
  const name = { en: "Choose", zh: "选择" };
  const choose = operation({
    id: module + ".choose", name, what: name, does: "reach", agent: "may", feature: "host.safe-fetch",
    says: (_, language) => name[language], uses: [web, saveAs],
    input: shape({}), output: shape({ first: flag(), second: flag() }),
  });
  const of = contract({ id: module, name, operations: { choose } });
  const part: Module = { of, load: async () => ({ default: implement(of, context => ({
    operations: { choose: { async run(_, turn) {
      const take = async (id: string) => {
        if (module === "card") {
          await context.use(web, turn).fetch({ url: request.url + "/" + id, kind: "page", most: 1000 }, t.signal);
        } else {
          assert.equal(await context.use(saveAs, turn).save(id + ".pdf", new Uint8Array([1])), null);
        }
      };
      const attempt = (id: string) => take(id).then(() => true, error => {
        assert.equal(error.code, "person-only");
        return false;
      });
      if (module === "export") return { first: await attempt("first"), second: await attempt("second") };
      const [first, second] = await Promise.all([attempt("first"), attempt("second")]);
      return { first, second };
    } } },
  })) }) };
  const orbit = await world.finish(Orbit.open(new Device(world, []).host(), [part], {
    person: "me", workspace: { kind: "solo", name: "" }, services: [page, file],
  }));
  t.after(() => world.finish(orbit.close()));
  return {
    calls,
    async choose(press: boolean) {
      return (await world.finish(orbit.me.call(choose, {}, press ? { press: orbit.press() } : {}))).out;
    },
  };
}

test("one mobile tap cannot preview two pages through separate lookups on the same turn", async t => {
  const host = await pressed(t, "card");
  assert.deepEqual(await host.choose(false), { first: false, second: false });
  assert.deepEqual(await host.choose(true), { first: true, second: false });
  assert.deepEqual(host.calls, [request.url + "/first"]);
});

test("a second save dialog needs a new press even if the first is cancelled", async t => {
  const host = await pressed(t, "export");
  assert.deepEqual(await host.choose(true), { first: true, second: false });
  assert.deepEqual(await host.choose(true), { first: true, second: false });
  assert.deepEqual(host.calls, ["first.pdf", "first.pdf"]);
});
