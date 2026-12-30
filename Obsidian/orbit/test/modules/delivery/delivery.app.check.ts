import { appCheckArgs } from "../../kit/app-parts.ts";
// A question to a colleague's agent that waited, was declined once and answered with a signature, in the real Obsidian: node test/modules/delivery/delivery.app.check.ts [en|zh] [folder for pictures]
import assert from "node:assert/strict";
import { join } from "node:path";
import { asks, type RequestKey } from "../../../src/contracts/ask.ts";
import { commentOf, createComment } from "../../../src/contracts/comment.ts";
import { allow, letters, send } from "../../../src/contracts/delivery.ts";
import { trustDevice, updateAgent, type Here } from "../../../src/contracts/identity.ts";
import type { TaskKey } from "../../../src/contracts/task.ts";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, walk } from "../../e2e/hand.ts";
import { agent, Mac } from "./pair.ts";

export const appParts = ["en", "zh"] as const;
const { part: language, shots } = appCheckArgs(appParts);
const say = (zh: string, en: string) => language === "zh" ? zh : en;
const secret = say("尚未公开的报价是九百元。", "Our unpublished quotation is nine hundred.");
const session = await openOrbitApp({ name: "delivery", deadlineMs: 120_000, seedFiles: { "Private/Quotation.md": secret } });
const hand = new Hand((name, input) => session.host.cdp!.send(name, input), shots && join(shots, language + "-"), 15_000);
const ready = () => hand.until("delivery kernel", () => !!(window as any).app?.plugins?.plugins?.orbit?.running);
const call = <T>(name: string, input: object, press = false) => hand.run(async (name, input, press) => {
  const { orbit } = (window as any).app.plugins.plugins.orbit.running;
  return (await orbit.me.call(orbit.named(name), input, press ? { press: orbit.press() } : undefined)).out;
}, name, input, press) as Promise<T>;

const status = (request: RequestKey) => call<Awaited<ReturnType<Mac["state"]>>>("delivery.status", { request });
const waitFor = (request: RequestKey, state: string, aside: string | null = null) =>
  hand.until(state + " receipt", async (request, state, aside) => {
    const { orbit } = (window as any).app.plugins.plugins.orbit.running;
    const { out } = await orbit.me.call(orbit.named("delivery.status"), { request });
    return out.state === state && out.aside === aside;
  }, request, state, aside);
const show = (text: string) => hand.until(text, text => document.body.innerText.includes(text), text);

function question(key: string, asker: string, task: TaskKey, words: string, quote: string | null = null) {
  const target = { to: "agent", person: asker, agent } as const;
  const mention = "@AlphainO";
  return asks({
    key, asker, words: mention + " " + words, answer: "reply", names: [{ from: 0, to: mention.length, target }],
    to: [{ agent: target, wish: null }],
    about: [
      { on: { to: "item", item: commentOf(key) }, why: "here", seen: null, words: null },
      { on: { to: "item", item: task }, why: "here", seen: null, words: quote },
    ],
  })[0]!;
}

async function toPeer(peer: Mac) {
  const files = await hand.run(async () => {
    const { orbit, host } = (window as any).app.plugins.plugins.orbit.running;
    await orbit.still();
    const files: [string, string][] = [];
    for (const { path } of await host.disk.list("log")) {
      if (path.startsWith("log/" + host.device.id + "/") && path.endsWith(".jsonl")) files.push([path, await host.disk.read(path)]);
    }
    return files;
  });
  assert.ok(files.length);
  for (const [path, text] of files) {
    assert.ok(!text.includes(secret) && !text.includes("delivery.evidence"));
    peer.disk.data.set(path, text);
  }
  peer.disk.notify();
  await peer.rest();
}

async function catchUp(peer: Mac) {
  const files = [...peer.disk.data].filter(([path]) => path.startsWith("log/" + peer.address.device + "/") && path.endsWith(".jsonl"));
  assert.ok(files.length);
  await hand.run(async files => {
    const { orbit, host } = (window as any).app.plugins.plugins.orbit.running;
    for (const [path, text] of files) if (await host.disk.read(path) === undefined) await host.disk.write(path, text);
    await orbit.caughtUp();
    await orbit.still();
  }, files);
}

await walk(session, hand, "delivery", ready, [
  ["catch up on a held request, decline it once and verify a signed answer in the other direction", async () => {
    if (language === "zh") { await hand.run(() => localStorage.setItem("language", "zh")); await session.relaunch(); await ready(); }
    const peer = new Mac("tablet", 42);
    peer.kind = "solo";
    peer.tasks = true;
    peer.clock.date = await hand.run(() => (window as any).app.plugins.plugins.orbit.running.host.clock.now());
    await peer.open();
    try {
      await peer.press(updateAgent, { name: "AlphainO", agent, answers: true });
      await call("identity.update-agent", { name: "AlphainO", agent, answers: true }, true);
      const here = await call<Here>("identity.get", {});
      assert.ok(here.key);
      const to = { device: here.device, key: here.key };
      const { tasks: [task] } = await call<{ tasks: TaskKey[] }>("task.create", { title: say("核对港口费用", "Check harbour fees") }, true);
      assert.ok(task);
      const until = new Date(peer.clock.now() + 300_000).toISOString();
      const ask = question("incoming", peer.person, task, say("请核对费率。", "Please check the rates."));
      assert.deepEqual(await status(ask.request), { state: "unheard", aside: null, events: [] });
      await toPeer(peer);
      await peer.press(trustDevice, { key: here.key, person: peer.person });
      const input = { ask, until, to };
      const { plan } = await peer.orbit.me.call(send, input, { dry: true });
      const { thread } = await peer.press(createComment, { on: { item: task }, comment: commentOf("incoming"), text: ask.words, names: ask.names });
      await peer.press(send, input, plan!.seal);
      await catchUp(peer);
      await waitFor(ask.request, "unheard", "waiting");
      assert.deepEqual((await status(ask.request)).events, []);
      await call("identity.trust-device", { key: peer.address.key, person: here.person }, true);
      await waitFor(ask.request, "arrived");
      await call("comment.open", { thread });
      await show(say("等你同意", "Your approval is needed"));
      await hand.picture("waiting");
      await hand.press("decline once", say("拒绝", "Decline"));
      await waitFor(ask.request, "refused");
      await show(say("你拒绝了这次请求", "You declined this request"));
      await hand.picture("declined");
      await toPeer(peer);
      const refused = await peer.state(ask.request);
      assert.deepEqual(refused.events.map(event => event.state), ["sent", "arrived", "refused"]);
      assert.equal(refused.events.at(-1)?.why, "declined");

      const words = say("请核对总数。", "Please check the totals.");
      const outgoing = question("outgoing", here.person, task, words);
      const remote = { ask: outgoing, until, to: peer.address };
      const invalid = { ...remote, ask: question("outgoing", here.person, task, words, secret) };
      const refusedQuote = await hand.run(async input => {
        const { orbit } = (window as any).app.plugins.plugins.orbit.running;
        return orbit.me.call(orbit.named("delivery.send"), input, { dry: true }).then(() => "accepted", (error: any) => error.code);
      }, invalid);
      assert.equal(refusedQuote, "rule");
      assert.deepEqual((await status(outgoing.request)).events, []);
      const terms = await hand.run(async (input, comment, task) => {
        const { orbit } = (window as any).app.plugins.plugins.orbit.running, op = orbit.named("delivery.send");
        const { plan } = await orbit.me.call(op, input, { dry: true });
        const { words, names } = input.ask;
        await orbit.me.call(orbit.named("comment.create"), { on: { item: task }, comment, text: words, names }, { press: orbit.press() });
        return (await orbit.me.call(op, input, { press: orbit.press(), plan: plan.seal })).out;
      }, remote, commentOf("outgoing"), task);
      assert.equal(terms.device, peer.address.device);
      assert.equal(terms.mine, true);
      const sent = await status(outgoing.request);
      assert.equal(sent.state, "unheard");
      assert.deepEqual(sent.events.map(event => event.state), ["sent"]);
      await peer.press(allow, { key: here.key, agent, allow: true });
      await toPeer(peer);
      const envelope = [...peer.orbit.me.all(letters)].filter(row => row.line.includes(outgoing.request) && row.key === here.key);
      assert.equal(envelope.length, 1);
      assert.ok(!envelope[0]!.line.includes(words) && !envelope[0]!.line.includes(secret));
      await catchUp(peer);
      await waitFor(outgoing.request, "answered");
      const answer = await status(outgoing.request);
      assert.deepEqual(answer.events.map(event => event.state), ["sent", "arrived", "started", "answered"]);
      assert.deepEqual(answer.events.map(event => event.device), [here.device, peer.address.device, peer.address.device, peer.address.device]);
      await catchUp(peer);
      assert.deepEqual(await status(outgoing.request), answer);
      assert.deepEqual(peer.program.runs.map(run => run.request), [outgoing.request]);
    } finally {
      await peer.orbit.close();
    }
  }],
]);
