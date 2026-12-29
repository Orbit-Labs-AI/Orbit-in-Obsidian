import { doesNotMatch, match, ok, strictEqual } from "node:assert/strict";
import { test, type TestContext } from "node:test";
import {
  addAnswer, answerOf, chats, createQuestion, deleteChat, getChat, instructions, limits, turns,
  type Brought, type ChatKey,
} from "../../../src/contracts/alphaino.ts";
import type { Handle } from "../../../src/contracts/mention.ts";
import { privateFiles } from "../../../src/contracts/services.ts";
import { contract, implement, offer, updateSettings, type Module } from "../../../src/kernel/index.ts";
import { MODEL } from "./door.ts";
import { about, aboutLine, harbour, LINE } from "./harbour.ts";
import { Lab } from "./lab.ts";

const question = "Which berth NOW_747?", previous = "From the quay THEN_632?", answer = "Go north OLD_411.";
const instruction = "Use nautical terms RULE_937.";
const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

async function open<T extends Lab>(t: TestContext, lab: T) {
  t.after(() => lab.device.close());
  await lab.soon(lab.orbit.me.call(updateSettings, { for: "person", set: { [instructions.id]: instruction } }, { press: lab.orbit.press()! }));
  return lab;
}

async function exchange(lab: Lab, words: string, reply: string, chat?: ChatKey, whole = true) {
  const { me, store } = lab.orbit;
  const { out } = await lab.soon(me.call(createQuestion, { words, ...(chat && { chat }) }));
  const request = lab.request({ key: out.turn, words, about: [about(out.turn)] }).ask.request;
  const body = { chat: out.chat, after: out.turn, request, words: reply, names: [], files: [], about: [], whole };
  await lab.soon(store.commit({
    op: addAnswer.id, by: { person: me.by.person, agent: { id: "alphaino" } }, via: "agent",
    do: [store.table(turns).change(answerOf(request), body, true)],
  }, undefined, undefined, true));
  return out.chat;
}

async function ask(lab: Lab, chat: ChatKey, files: Brought[] = [], chosen: Handle[] = []) {
  const { out: { turn } } = await lab.soon(lab.orbit.me.call(createQuestion, { chat, words: question, files, about: chosen }));
  return lab.request({ key: turn, words: question, about: [about(turn), ...chosen] });
}

function once(body: string, markers: string[]) {
  for (const marker of markers) strictEqual(body.split(marker).length - 1, 1, marker);
}

function stored(lab: Lab) {
  const writes = JSON.stringify([...lab.disks.values()].flatMap(disk => disk.writes));
  doesNotMatch(writes, /NOW_747|THEN_632|OLD_411|RULE_937|Nine of the boats|iVBORw0KGgoAAAANSUhEU/);
  return writes;
}

for (const [provider, model] of [
  ["google", MODEL], ["anthropic", "anthropic/claude-opus-5-6"], ["openai", "openai/gpt-5.4"],
] as const) test(`${provider} receives a chat exchange, the question, instructions and a picture once, outside worker storage`, {
  tags: ["alphaino.program", "alphaino.attach", "alphaino.instructions"],
}, async t => {
  const lab = new Lab(), { door } = lab, { terms } = door, setup = lab.device.setup.bind(lab.device);
  const name = "beacon.png";
  lab.device.setup = () => {
    const base = setup();
    return { ...base, services: [...base.services!, offer(privateFiles, {
      reach: "this-device", async put() { throw new Error("read only"); },
      async get(key) { return key === name ? Buffer.from(png, "base64") : undefined; },
    })] };
  };
  await open(t, await lab.open());
  door.terms = async (...args) => ({ ...await terms(...args), provider, model });
  door.play = sent => sent.no("changed");
  const chat = await exchange(lab, previous, answer);
  const request = await ask(lab, chat, [{ name, title: "Beacon.png", type: "image/png" }]);
  await lab.send(request);
  await lab.ends(request);
  strictEqual(door.sent.length, 1);
  const { body } = door.sent[0]!.event, wire = JSON.parse(body);
  once(body, [previous, answer, question, instruction, png]);
  const parts = provider === "google" ? wire.contents.flatMap((m: { parts: object[] }) => m.parts)
    : (provider === "anthropic" ? wire.messages : wire.input).flatMap((m: { content: object[] }) => m.content);
  type Part = { type?: string; inlineData?: { mimeType: string; data: string }; source?: { media_type: string; data: string }; image_url?: string };
  ok(parts.some((part: Part) => provider === "google"
    ? part.inlineData?.mimeType === "image/png" && part.inlineData.data === png
    : provider === "anthropic"
      ? part.type === "image" && part.source?.media_type === "image/png" && part.source.data === png
      : part.type === "input_image" && part.image_url === "data:image/png;base64," + png));
  ok(lab.disks.size > 0);
  stored(lab);
});

test("the last whole exchange fits exactly; no older half, unfinished exchange or later question follows it to the model", {
  tags: ["alphaino.program", "alphaino.chat", "alphaino.answer-sources"],
}, async t => {
  const lab = await open(t, await harbour()), chat = await exchange(lab, "OLDER_1", "OLDER_2");
  await exchange(lab, previous, answer.padEnd(limits.history - question.length - previous.length, "x"), chat);
  await exchange(lab, "HALF_1", "HALF_2", chat, false);
  const passage = (await aboutLine(lab, "wharf")).request.ask.about[0];
  const request = await ask(lab, chat, [], [{ ...passage, why: "chosen" }]);
  await lab.soon(lab.orbit.me.call(createQuestion, { chat, words: "LATER_1" }));
  await lab.send(request);
  await lab.ends(request);
  strictEqual(lab.door.sent.length, 1);
  const { body } = lab.door.sent[0]!.event;
  once(body, [previous, answer, question, instruction, LINE]);
  doesNotMatch(body, /OLDER_|HALF_|LATER_/);
  ok(body.indexOf(previous) < body.indexOf(answer) && body.indexOf(answer) < body.indexOf(question));
  match(stored(lab), /Twelve/);
});

test("an interrupted turn with a long paste does not evict the previous completed exchange from a short follow-up", {
  tags: ["alphaino.program", "alphaino.chat"],
}, async t => {
  const lab = await open(t, await new Lab().open()), chat = await exchange(lab, previous, answer);
  await exchange(lab, "PASTE_536".padEnd(limits.history, "x"), "STOPPED_146", chat, false);
  const request = await ask(lab, chat);
  await lab.send(request);
  await lab.ends(request);
  strictEqual(lab.door.sent.length, 1);
  const { body } = lab.door.sent[0]!.event;
  once(body, [question, instruction]);
  doesNotMatch(body, /PASTE_536|STOPPED_146/);
  once(body, [previous, answer]);
});

for (const change of ["the chat is deleted on another device", "the chosen passage is rewritten", "the agent loses access to the chat"] as const)
  test(`nothing leaves if ${change} between the final reading and dispatch`, {
    tags: ["alphaino.program", "context.freshness", "context.privacy"],
  }, async t => {
    let allowed = true, changed = false;
    const of = contract({ id: "access", guards: true });
    const access: Module = { of, load: async () => ({ default: implement(of, () => ({ guard: {
      may: ({ by, operation }) => !allowed && by.agent && operation.id === getChat.id
        ? { yes: false, code: "not-allowed", says: { en: "Chat access withdrawn", zh: "对话读取权限已撤销" } } : { yes: true },
      sees: () => true,
    } })) }) };
    const lab = await open(t, await harbour([access]));
    const chat = await exchange(lab, previous, answer), passage = await aboutLine(lab, "wharf");
    const request = await ask(lab, chat, [], [{ ...passage.request.ask.about[0], why: "chosen" }]);
    lab.door.between = async () => {
      if (change === "the chat is deleted on another device") {
        const { me, store } = lab.orbit;
        await store.commit({ op: deleteChat.id, via: "window", by: me.by, do: [store.table(chats).change(chat, { $gone: true })] });
        if (me.get(chats, chat)) return;
      } else if (change === "the chosen passage is rewritten") passage.type(LINE, "A different group signed.");
      else allowed = false;
      changed = true;
    };
    await lab.send(request);
    await lab.ends(request);
    ok(changed, "the change happened after the body was prepared");
    strictEqual(lab.door.sent.length, 0);
    ok(lab.row(request.ask.request)?.why);
  });
