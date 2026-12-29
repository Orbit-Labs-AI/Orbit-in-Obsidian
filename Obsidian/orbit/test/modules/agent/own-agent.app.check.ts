// The person's own agent in the real Obsidian with the build that people get; only the provider stands on this machine: node test/modules/agent/own-agent.app.check.ts [folder for pictures]
import assert from "node:assert/strict";
import { join } from "node:path";
import { hosts, routeToStandIn, sampleKeys, StandInProviders } from "../../kit/accounts.ts";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, shows, walk } from "../../e2e/hand.ts";

const [shots] = process.argv.slice(2), providers = new StandInProviders(), server = await providers.serve();
const session = await openOrbitApp({ name: "own-agent", deadlineMs: 150_000, seedFiles: { "Notes/Harbour.md": "# Harbour fees\n\nTwelve boats lie in the harbour, and nine of them pay.\n" } });
const hand = new Hand((method, params) => session.host.cdp!.send(method, params), shots && join(shots, "own-"));

const call = (name: string, input: object, press = false): Promise<any> => hand.run(async (name: string, input: object, press: boolean) => {
  const { orbit } = (window as any).app.plugins.plugins.orbit.running;
  try { return (await orbit.me.call(orbit.named(name), input, press ? { press: orbit.press() } : {})).out ?? null; }
  catch (error: any) { return { refused: error.code, says: error.says?.en ?? String(error) }; }
}, name, input, press);
const done = (out: any): any => { assert.ok(!out?.refused, JSON.stringify(out)); return out; };

const next = () => Promise.race([providers.next(), new Promise<never>((_, reject) => setTimeout(async () => reject(new Error("nothing reached the provider: " + (await hand.run(() => document.querySelector<HTMLElement>('[role="dialog"]')?.innerText ?? "")).slice(0, 600))), 8000))]);
const mention = async (words: string) => {
  for (const one of "@al") await hand.type(one);
  await hand.until("the list", () => !!document.querySelector<HTMLElement>(".suggestion-container .suggestion-item")?.innerText.includes("AlphainO"));
  await hand.key("Enter", "Enter", 13);
  for (const one of words) await hand.type(one);
};

let account = "", model = "", asking: Awaited<ReturnType<typeof providers.next>>;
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
  ["one press on Comment sends the question to the provider, over the worker and the door", async () => {
    await hand.run(async () => {
      const { app } = window as any;
      await app.workspace.openLinkText("Notes/Harbour.md", "", false);
      await new Promise(done => setTimeout(done, 300));
      app.commands.executeCommandById("orbit:comment.open-new");
    });
    await hand.until("the box", () => !!document.querySelector('[role="dialog"] .orbit-composer .cm-content') && document.activeElement?.classList.contains("cm-content"));
    await mention("how many boats pay?");
    await hand.until("the line", shows, "Asks AlphainO");
    await hand.press("send", "Comment");
    asking = await next();
    assert.ok(asking.body.includes("how many boats pay?"), "the question isn't in what was sent: " + asking.body.slice(0, 600));
    assert.ok(asking.body.includes("nine of them pay"), "the note isn't in what was sent: " + asking.body.slice(0, 600));
    await hand.until("at work", shows, "AlphainO · Working");
    await hand.picture("1-at-work");
  }],
  ["the words of the model grow below the question", async () => {
    asking.say("Nine of ");
    await hand.until("the first words", shows, "Nine of");
    await hand.picture("2-growing");
    asking.say("the twelve boats pay.");
    await hand.until("more words", shows, "Nine of the twelve boats pay.");
  }],
  ["at its end the answer stands in the thread as a comment of the agent", async () => {
    asking.end();
    await hand.until("the answer", () => document.querySelectorAll('[role="dialog"] [data-entry]').length === 2 && document.body.innerText.includes("Nine of the twelve boats pay.") && !document.body.innerText.includes("Working"));
    await hand.picture("3-answer");
  }],
  ["Stop ends the call at the provider and writes nothing", async () => {
    await hand.clickOn('[role="dialog"] .orbit-composer .cm-content');
    await mention("and at night?");
    await hand.press("reply", "Reply");
    asking = await next();
    asking.say("Twice as");
    await hand.until("the first words", shows, "Twice as");
    await hand.press("stop", "Stop");
    await hand.until("stopped", shows, "AlphainO · Stopped");
    for (const end = Date.now() + 3000; !asking.left && Date.now() < end; await new Promise(done => setTimeout(done, 50)));
    assert.ok(asking.left, "the call goes on at the provider");
    assert.equal(await hand.run(() => document.querySelectorAll('[role="dialog"] [data-entry]').length), 3);
    await hand.picture("4-stopped");
  }],
  ["one press takes the answer back, and the question stays", async () => {
    await hand.press("undo", "Undo the answer");
    await hand.until("the answer is gone", () => !document.body.innerText.includes("Nine of the twelve boats pay."));
    assert.ok(await hand.run(shows, "how many boats pay?"));
    await hand.picture("5-undone");
  }],
];
await walk(session, hand, "one's own agent", async () => {
  await hand.until("the kernel runs", () => !!(window as any).app?.plugins?.plugins?.orbit?.running);
  await hand.run(routeToStandIn, server.port, Object.values(hosts));
}, steps);
