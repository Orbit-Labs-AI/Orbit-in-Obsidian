import { deepStrictEqual, doesNotMatch, match, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { createQuestion, readingOf, readings, turns, type Brought } from "../../../src/contracts/alphaino.ts";
import { privateFiles } from "../../../src/contracts/services.ts";
import { offer, updateSettings } from "../../../src/kernel/index.ts";
import { forModel } from "../../../src/modules/alphaino/history.ts";
import { MODEL } from "./door.ts";
import { about } from "./harbour.ts";
import { Lab } from "./lab.ts";

const picture = { name: "private-picture-name", type: "image/png", title: "secret-title.png" };
const bytes = new TextEncoder().encode("the image content 123");
const words = "MY_CURRENT_QUESTION", instructions = "MY_INSTRUCTIONS";

async function written(model = MODEL, files: Brought[] = []) {
  const lab = new Lab(), setup = lab.device.setup.bind(lab.device);
  lab.device.setup = () => {
    const base = setup();
    return { ...base, services: [...base.services!, offer(privateFiles, {
      reach: "this-device", put: async () => picture.name, get: async name => name === picture.name ? bytes : undefined,
    })] };
  };
  await lab.open();
  const { me } = lab.orbit;
  me.live(turns, {}, () => undefined);
  me.live(readings, {}, () => undefined);
  const terms = lab.door.terms;
  lab.door.terms = async (...args) => ({ ...await terms(...args), model });
  await lab.soon(me.call(updateSettings, { for: "person", set: { "alphaino.instructions": instructions } }));
  await lab.soon(me.call(updateSettings, { for: "person", set: { "alphaino.answer-length": "short" } }));
  const { turn, chat } = (await lab.soon(me.call(createQuestion, { words, files }))).out;
  const request = lab.request({ key: turn, words, about: [about(turn)] });
  return { lab, request, chat, turn };
}

for (const model of [MODEL, "anthropic/claude-opus-5-6", "openai/gpt-5.4"]) {
  test(`${model}: only the host fills the names in the worker request`, { tags: ["alphaino.program", "alphaino.attach", "alphaino.instructions"] }, async t => {
    const { lab, request } = await written(model, [picture]);
    t.after(() => lab.device.close());
    lab.door.play = sent => sent.no("changed");
    await lab.send(request);
    await lab.ends(request);
    strictEqual(lab.door.sent.length, 1, String(lab.state(request)));
    const { body } = lab.door.sent[0]!.event;
    const disk = JSON.stringify([...lab.disks.values()].map(d => d.writes));
    for (const once of [words, instructions, "Keep the answer short", btoa(String.fromCharCode(...bytes))]) {
      strictEqual(body.split(once).length, 2, once);
      strictEqual(disk.includes(once), false, once);
    }
    doesNotMatch(body + disk, /private-picture-name|secret-title/);
    doesNotMatch(body, /part is missing/);
    match(body, /image\/png/);
  });
}

test("a chat confirms its own words and records what the model read before finishing", { tags: ["alphaino.answer-sources"] }, async t => {
  const { lab, request, turn } = await written();
  t.after(() => lab.device.close());
  const forged = lab.request({ key: turn, words: "different", about: [about(turn)] });
  strictEqual("cannot" in await lab.soon(lab.port().offer(forged)), true);
  await lab.send(request);
  await lab.ends(request);
  deepStrictEqual(lab.orbit.me.get(readings, readingOf(request.ask.request))?.sources, []);
  strictEqual(lab.door.sent.length, 1);
});

test("the model sees only the newest whole pairs that fit, without stray answers or interrupted text", { tags: ["alphaino.program"] }, async () => {
  const row = (word: string, after: string | null = null, whole = true) => ({
    turn: `turn:${word}` as const, after: after ? `turn:${after}` as const : null, words: word, at: null, cut: 0, about: [], files: [], whole,
  });
  const page = { title: "", about: null, model: null, thinking: null, left: 0, turns: [
    row("q0"), row("a0", "q0"), row("q1"), row("a1", "q1"), row("a2", "q1"), row("q3"), row("a3", "q3", false), row("a4", "q4"),
  ] };
  const older = async () => { throw new Error("There are no older turns"); };
  deepStrictEqual(await forModel(page, 7, older), { exchanges: [["q1", "a2"]], earlier: 6 });
  deepStrictEqual(await forModel(page, 8, older), { exchanges: [["q0", "a0"], ["q1", "a2"]], earlier: 4 });
});
