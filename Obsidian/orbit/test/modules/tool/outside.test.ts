import assert from "node:assert/strict";
import { request as httpRequest } from "node:http";
import { join } from "node:path";
import { test } from "node:test";
import { packGuide } from "../../../scripts/guide-pack.ts";
import { secrets, type Secrets } from "../../../src/contracts/services.ts";
import {
  accesses, createAccess, declineSteps, deleteAccess, localDoor, outside, plans, skillTexts, toolModule, viewAccess, type Outside,
} from "../../../src/contracts/tool.ts";
import { agentEntry, contract, offer, type Context } from "../../../src/kernel/index.ts";
import { modules } from "../../../src/modules/index.ts";
import { createLocalDoor } from "../../../src/platform/desktop/local-door.ts";
import { bundledSkills } from "../../../src/platform/skills.ts";
import { add, drive, notes, start, trash, words } from "../../kernel/review/desk.ts";

function rawHttp(
  port: number,
  options: { method?: string; path?: string; headers?: Record<string, string>; body?: string },
): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      {
        host: "127.0.0.1",
        port,
        method: options.method ?? "POST",
        path: options.path ?? "/mcp",
        headers: { host: `127.0.0.1:${port}`, ...options.headers },
      },
      res => {
        const chunks: Buffer[] = [];
        res.on("data", chunk => chunks.push(chunk));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString("utf8") }));
      },
    );
    req.on("error", reject);
    if (options.body) req.write(options.body);
    req.end();
  });
}

test("tool.programs secures LocalDoor, serves MCP tools, enforces link/program boundaries, and supports Outside.open", { tags: ["tool.programs"] }, async () => {
  const door = createLocalDoor();
  const guardStop = new AbortController();
  const { port: guardPort } = await door.listen(null, async (_, signal) => {
    await new Promise<void>(resolve => setImmediate(resolve));
    return { status: 200, body: JSON.stringify({ aborted: signal.aborted }) };
  }, guardStop.signal);
  try {
    const complete = await rawHttp(guardPort, { body: "{}" });
    assert.equal(JSON.parse(complete.body).aborted, false, "finishing an MCP upload must not cancel the pending decision");
    const withOrigin = await rawHttp(guardPort, { headers: { origin: "https://evil.example" }, body: "{}" });
    assert.equal(withOrigin.status, 403);

    const foreignHost = await rawHttp(guardPort, { headers: { host: "evil.example:80" }, body: "{}" });
    assert.equal(foreignHost.status, 403);

    const wrongPath = await rawHttp(guardPort, { path: "/other", body: "{}" });
    assert.equal(wrongPath.status, 404);

    const tooBig = await rawHttp(guardPort, { body: "x".repeat(1_048_577) });
    assert.equal(tooBig.status, 413);
  } finally {
    guardStop.abort();
  }

  const vaultSecrets = new Map<string, string>();
  const secretsSvc: Secrets = {
    get: async name => vaultSecrets.get(name),
    set: async (name, value) => { if (value === null) vaultSecrets.delete(name); else vaultSecrets.set(name, value); },
  };
  const part = modules.find(({ of }) => of === toolModule)!;
  const host = contract({ id: "agent", name: words("test agent"), uses: [agentEntry] });
  let context!: Context;
  const { world, device } = await start([part, drive(host, ctx => { context = ctx; return {}; })]);
  await device.close();
  const baseSetup = device.setup.bind(device);
  device.setup = () => {
    const s = baseSetup();
    return {
      ...s,
      environment: { device: "computer" },
      services: [
        ...(s.services ?? []),
        offer(secrets, secretsSvc),
        offer(localDoor, createLocalDoor()),
        offer(skillTexts, bundledSkills(packGuide(join(import.meta.dirname, "../../../../..")))),
      ],
    };
  };
  await device.open();
  await world.finish(device.orbit.part("agent").start());
  await world.finish(device.orbit.part("tool").start());

  try {
    const found = Promise.withResolvers<Outside>();
    const off = device.orbit.me.items(outside, ([item]) => { if (item) found.resolve(item.load()); });
    const hub = await world.finish(found.promise);
    off();

    const created = await world.finish(device.orbit.me.call(createAccess, { agent: "claude-code", name: "Claude Code" }, { press: device.orbit.press() }));
    const shown = await world.finish(device.orbit.me.call(viewAccess, { access: created.out.access }, { press: device.orbit.press() }));
    assert.match(shown.out.url, /^http:\/\/127\.0\.0\.1:\d+\/mcp$/);
    assert.ok(shown.out.line?.includes("claude mcp add"));
    const port = Number(new URL(shown.out.url).port);

    const noAuth = await rawHttp(port, { body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }) });
    assert.equal(noAuth.status, 401);

    const authHeaders = { authorization: `Bearer ${shown.out.secret}`, "content-type": "application/json" };
    const listNoHandshake = await rawHttp(port, {
      headers: authHeaders,
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    assert.equal(listNoHandshake.status, 200);
    const listData = JSON.parse(listNoHandshake.body);
    assert.deepEqual(listData.result.tools.map((t: { name: string }) => t.name), ["help", "read", "change"]);

    const init = await rawHttp(port, {
      headers: authHeaders,
      body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "initialize" }),
    });
    assert.equal(init.status, 200);
    assert.match(JSON.parse(init.body).result.instructions, /Orbit/i);

    const readLink = await world.finish(hub.take(
      { way: "link", agent: "link", session: "l1" },
      { operation: trash.id, input: {} },
      context.signal,
    ));
    assert.equal(readLink.ok, true, JSON.stringify(readLink));

    const cliAdd1 = await world.finish(hub.take(
      { way: "command-line", agent: "cli", session: "c1" },
      { operation: add.id, input: { title: "From CLI" }, key: "cli-once" },
      context.signal,
    ));
    assert.equal(cliAdd1.ok, true);
    const countBefore = [...device.orbit.me.all(notes)].length;
    const cliAdd2 = await world.finish(hub.take(
      { way: "command-line", agent: "cli", session: "c1" },
      { operation: add.id, input: { title: "From CLI" }, key: "cli-once" },
      context.signal,
    ));
    assert.equal(cliAdd2.ok, true);
    assert.equal([...device.orbit.me.all(notes)].length, countBefore);

    const linkStop = new AbortController();
    const linkPromise = hub.take(
      { way: "link", agent: "link", session: "l2" },
      { operation: add.id, input: { title: "From web link" }, key: "link-write-1" },
      linkStop.signal,
    );
    await world.run(world.now + 2_000);
    const waitingPlan = [...device.orbit.me.all(plans)].find(p => p.state === "waits");
    assert.ok(waitingPlan, "mutating link waits for explicit approval");
    assert.ok(waitingPlan.steps[0]?.because.includes("link"));
    assert.equal([...device.orbit.me.all(notes)].length, countBefore);
    await world.finish(device.orbit.me.call(declineSteps, { plan: waitingPlan.plan }, { press: device.orbit.press() }));
    const linkWrite = await world.finish(linkPromise);
    assert.equal(linkWrite.ok, true);
    assert.equal((linkWrite.result as { state?: string }).state, "declined");
    assert.equal([...device.orbit.me.all(notes)].length, countBefore);

    const accessRev = device.orbit.me.get(accesses, created.out.access)!.$.revision;
    await world.finish(device.orbit.me.call(deleteAccess, { access: created.out.access }, { expect: accessRev, press: device.orbit.press() }));
    let disconnected = false;
    try {
      const afterDelete = await rawHttp(port, { headers: authHeaders, body: JSON.stringify({ jsonrpc: "2.0", id: 3, method: "ping" }) });
      disconnected = afterDelete.status === 401;
    } catch {
      disconnected = true;
    }
    assert.equal(disconnected, true);

    const crewStop = new AbortController();
    const crewRun = await world.finish(context.work.run({ lane: "now", signal: crewStop.signal }, async from =>
      context.use(agentEntry).open({
        agent: { id: "codex", session: "crew-1" },
        from,
        signal: crewStop.signal,
        bounds: () => ({ yes: true }),
      })));
    const opened = await hub.open(crewRun, crewStop.signal);
    const crewPort = Number(new URL(opened.url).port);
    const crewPing = await rawHttp(crewPort, {
      headers: { authorization: `Bearer ${opened.secret}` },
      body: JSON.stringify({ jsonrpc: "2.0", id: 4, method: "ping" }),
    });
    assert.equal(crewPing.status, 200);
    crewStop.abort();
  } finally {
    await device.close();
  }
});
