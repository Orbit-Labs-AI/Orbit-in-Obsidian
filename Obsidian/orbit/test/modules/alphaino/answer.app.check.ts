// What goes wrong while one's own agent answers, in the real Obsidian with the build that people get; only the provider stands on this machine: node test/modules/alphaino/answer.app.check.ts [folder for pictures]
import { appCheckArgs } from "../../kit/app-parts.ts";
import assert from "node:assert/strict";
import { join } from "node:path";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, walk } from "../../e2e/hand.ts";
import { hosts, routeToStandIn, sampleKeys, StandInProviders } from "../../kit/accounts.ts";
import { VIEW } from "../comment/side-walk.ts";

const { shots } = appCheckArgs(), providers = new StandInProviders(), server = await providers.serve();
const session = await openOrbitApp({ name: "answer-ends", deadlineMs: 150_000, seedFiles: { "Notes/Harbour.md": "# Harbour fees\n\nTwelve boats lie in the harbour, and nine of them pay.\n" } });
const hand = new Hand((method, params) => session.host.cdp!.send(method, params), shots && join(shots, "ends-"))
  , SURFACE = `:is(${VIEW}, .orbit-margin-card[data-open], .orbit-dialog)`
  , COMMENT_BOX = SURFACE + " .orbit-composer .cm-content";
const composerVisible = (surface: string) => {
  const box = document.querySelector<HTMLElement>(surface + " .orbit-composer .cm-content");
  return !!box && box.getClientRects().length > 0;
};

const wait = (ms: number) => new Promise(done => setTimeout(done, ms));
const ready = async () => {
  await hand.until("the kernel runs", () => !!(window as any).app?.plugins?.plugins?.orbit?.running);
  await hand.run(routeToStandIn, server.port, Object.values(hosts));
};
const states = (): Promise<string[]> => hand.run(() => {
  const { orbit } = (window as any).app.plugins.plugins.orbit.running, of = orbit.part("agent").of.collections.find((one: any) => one.id === "agent.requests");
  return [...orbit.me.all(of)].sort((a: any, b: any) => a.$.made.n - b.$.made.n).map(({ state, why }: any) => why ? `${state}: ${why}` : state);
});
const last = async (wanted: string) => {
  let is: string[] = [];
  for (const end = Date.now() + 9_000; Date.now() < end; await wait(50)) if ((is = await states()).at(-1) === wanted) return;
  assert.fail(`the last request is not "${wanted}": ${is.join(", ")}`);
};
const asked = async () => Promise.race([providers.next(), wait(9_000).then(() => assert.fail("nothing came to the provider"))]);
const entries = () => hand.run((surface: string) => document.querySelector(surface)?.querySelectorAll("[data-entry]").length ?? 0, SURFACE);
const free = () => hand.until("the worker has gone with what it kept", async () => {
  const names = [...((await navigator.locks.query()).held ?? []).map(({ name }) => name), ...(await indexedDB.databases()).map(({ name }) => name)];
  return !names.some(name => name?.startsWith("orbit.alphaino:"));
});
const openComments = async () => {
  await hand.run(async () => {
    const { app } = window as any;
    await app.workspace.openLinkText("Notes/Harbour.md", "", false);
    await new Promise(done => setTimeout(done, 300));
    app.commands.executeCommandById("orbit:comment.open-new");
  });
  await hand.until("the box", composerVisible, SURFACE);
};
const ask = async (words: string, button: "Comment" | "Reply" = "Reply") => {
  await hand.until("the box has the caret", (selector: string) => {
    const box = document.querySelector<HTMLElement>(selector)!;
    box.scrollIntoView({ block: "nearest" });
    return document.activeElement === box || (box.focus(), false);
  }, COMMENT_BOX);
  for (const one of "@al") await hand.type(one);
  await hand.until("the list", () => [...document.querySelectorAll<HTMLElement>(".suggestion-container .suggestion-item")][0]?.innerText.includes("AlphainO"));
  await hand.key("Enter", "Enter", 13);
  for (const one of words) await hand.type(one);
  await hand.press("send", button);
};

const steps: [string, () => Promise<void>][] = [
  ["a key, a model, a payer and the yes of the person", async () => {
    const refused = await hand.run(async (key: string) => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      const press = (name: string, input: object, plan?: string) => orbit.me.call(orbit.named(name), input, { press: orbit.press(), ...plan && { plan } });
      const entry = await new Promise<any>(found => { orbit.me.items(orbit.part("auth").of.points.find((one: any) => one.id === "auth.key-entry"), (items: any[]) => { if (items[0]) found(items[0]); }); });
      const { account } = await (await entry.load()).connect({ provider: "google", label: "My key", key }, { caller: orbit.me, press: orbit.press() });
      const { models } = (await orbit.me.call(orbit.named("model.list"), { find: "gemini" })).out, { model, levels: [level] } = models.find((one: any) => /flash/i.test(one.model));
      await press("model.choose", { model, ...level && { level } });
      await press("model.choose-account", { account });
      const { notice } = (await orbit.me.call(orbit.named("model.status"), {})).out.terms;
      const { plan } = await orbit.me.call(orbit.named("model.create-consent"), { account, model, notice }, { dry: true });
      await press("model.create-consent", { account, model, notice }, plan.seal);
      return (await orbit.me.call(orbit.named("model.status"), {})).out.blocked;
    }, sampleKeys.google);
    assert.equal(refused, null);
  }],
  ["an answer that is cut at its longest length is said to be unfinished and isn't published", async () => {
    await openComments();
    await ask("list them all", "Comment");
    const asking = await asked();
    asking.say("The first is");
    asking.end({}, "MAX_TOKENS");
    await last("failed: cut");
    await hand.until("the cut partial reply with Undo", (surface: string) => {
      const box = document.querySelector<HTMLElement>(surface);
      return !!box && box.innerText.includes("The first is")
        && [...box.querySelectorAll<HTMLElement>("button")].some(one => one.textContent!.trim() === "Undo the answer");
    }, SURFACE);
    assert.equal(await entries(), 2);
    await free();
    await hand.picture("1-cut");
  }],
  ["a connection that breaks in the middle, and a provider that refuses, end the request in words", async () => {
    await ask("who owns them?");
    const asking = await asked();
    asking.say("They belong");
    await wait(100);
    asking.cut();
    await last("failed: stream-cut");
    providers.refuse(429);
    await ask("and now?");
    await last("failed: rate-limit");
    await hand.until("both partial replies stand with Undo", (surface: string) => {
      const box = document.querySelector<HTMLElement>(surface);
      const undo = box ? [...box.querySelectorAll<HTMLElement>("button")].filter(one => one.textContent!.trim() === "Undo the answer").length : 0;
      return !!box && box.innerText.includes("The first is") && box.innerText.includes("They belong") && undo >= 2;
    }, SURFACE);
    assert.equal(await entries(), 5);
    await free();
    await hand.until("both questions show why and what to do next", () => {
      const text = document.body.innerText;
      return /回答中断了，请再问一次|The answer was interrupted\. Ask again/.test(text)
        && /限制了请求频率，请稍后再问|limiting requests\. Ask again later/.test(text);
    });
    await hand.picture("2-broken");
  }],
  ["a reply that comes while the model writes isn't read, and the line of the answer says so", async () => {
    await ask("and in winter?");
    const asking = await asked();
    asking.say("Only four.");
    await hand.run(async () => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running, of = orbit.part("comment").of.collections.find((one: any) => one.id === "comment.threads"), [{ thread }] = [...orbit.me.all(of)];
      await orbit.me.call(orbit.named("comment.reply"), { thread, text: "Two more came today." });
    });
    asking.end();
    await last("answered");
    await hand.until("the sentence about the newer reply", () => /有 1 条更新的回复没有读到|1 newer reply wasn’t read/.test(document.body.innerText));
    await free();
    await hand.picture("3-newer");
  }],
  ["Orbit goes off and on while it answers: the request says so, nothing goes out again, and the next question is answered", async () => {
    await ask("and at night?");
    const broken = await asked();
    broken.say("Twice as");
    await wait(200);
    await hand.run(async () => { const { plugins } = (window as any).app; await plugins.disablePlugin("orbit"); await plugins.enablePlugin("orbit"); });
    await ready();
    assert.ok(broken.left, "the call goes on at the provider");
    await openComments();
    await last("failed: interrupted");
    await ask("once more, who?", "Comment");
    const asking = await asked();
    assert.match(asking.parsed.contents[0].parts[0].text, /Question:\n@AlphainO once more, who\?$/);
    asking.say("The club owns them.");
    asking.end();
    await last("answered");
    await hand.until("the answer", () => document.body.innerText.includes("The club owns them."));
    await free();
    await hand.picture("4-after-restart");
  }],
];
await walk(session, hand, "how an answer ends", ready, steps);
