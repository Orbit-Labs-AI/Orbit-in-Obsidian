// The person's own agent in the real Obsidian with the build that people get; only the provider stands on this machine: node test/modules/agent/own-agent.app.check.ts [folder for pictures]
import assert from "node:assert/strict";
import { join } from "node:path";
import { hosts, routeToStandIn, sampleKeys, StandInProviders } from "../../kit/accounts.ts";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, walk } from "../../e2e/hand.ts";

const [shots] = process.argv.slice(2), providers = new StandInProviders(), server = await providers.serve();
const session = await openOrbitApp({ name: "own-agent", deadlineMs: 150_000, seedFiles: { "Notes/Harbour.md": "# Harbour fees\n\nTwelve boats lie in the harbour, and nine of them pay.\n" } });
const hand = new Hand((method, params) => session.host.cdp!.send(method, params), shots && join(shots, "own-"));

const call = (name: string, input: object, press = false): Promise<any> => hand.run(async (name: string, input: object, press: boolean) => {
  const { orbit } = (window as any).app.plugins.plugins.orbit.running;
  try { return (await orbit.me.call(orbit.named(name), input, press ? { press: orbit.press() } : {})).out ?? null; }
  catch (error: any) { return { refused: error.code, says: error.says?.en ?? String(error) }; }
}, name, input, press);
const done = (out: any): any => { assert.ok(!out?.refused, JSON.stringify(out)); return out; };

let account = "", model = "";
const steps: [string, () => Promise<void>][] = [
  ["without an account the status names what is missing", async () => {
    const { blocked } = done(await call("model.status", {}));
    assert.ok(blocked, "nothing is chosen, and yet nothing is in the way");
    console.log("    " + JSON.stringify(blocked));
  }],
  ["a key of the person makes an account that is ready", async () => {
    const made = await hand.run(async (key: string) => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      const item = await new Promise<any>(found => { const stop = orbit.me.items(orbit.part("auth").of.points.find((one: any) => one.id === "auth.key-entry"), (items: any[]) => { if (items[0]) { found(items[0]); setTimeout(() => stop()); } }); });
      return await (await item.load()).connect({ provider: "google", label: "My key", key }, { caller: orbit.me, press: orbit.press() });
    }, sampleKeys.google);
    assert.equal(made.state, "ready", JSON.stringify(made));
    account = made.account;
  }],
  ["the worker lists the models, and one of this provider is chosen", async () => {
    const { models, blocked } = done(await call("model.list", { find: "gemini" })), mine = models.filter((one: any) => one.provider === "google");
    console.log(`    ${models.length} models, ${mine.length} of Google; blocked: ${JSON.stringify(blocked)}`);
    assert.ok(mine.length, "no model of Google");
    const chosen = mine.find((one: any) => /flash/i.test(one.model)) ?? mine[0], [level] = chosen.levels;
    model = chosen.model;
    done(await call("model.choose", { model, ...level && { level } }, true));
  }],
  ["the account that pays is chosen, the terms are shown, and with the yes of the person nothing stands in the way", async () => {
    done(await call("model.choose-account", { account }, true));
    const before = done(await call("model.status", {}));
    console.log("    " + JSON.stringify(before).slice(0, 900));
    assert.equal(before.blocked?.why, "consent");
    done(await call("model.create-consent", { account, model, notice: before.terms.notice }, true));
    assert.equal(done(await call("model.status", {})).blocked, null);
  }],
];
await walk(session, hand, "one's own agent", async () => {
  await hand.until("the kernel runs", () => !!(window as any).app?.plugins?.plugins?.orbit?.running);
  await hand.run(routeToStandIn, server.port, Object.values(hosts));
}, steps);
