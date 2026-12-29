import { doesNotMatch, equal, match } from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { anchorModule } from "../../../src/contracts/anchor.ts";
import { packer, type Packer } from "../../../src/contracts/context.ts";
import { permission, receiveRequest } from "../../../src/contracts/agent.ts";
import { comments, createComment } from "../../../src/contracts/comment.ts";
import { getBlocks } from "../../../src/contracts/docmodel.ts";
import { ensureFile, fileRegister, getFile, type FileRegister } from "../../../src/contracts/document.ts";
import { unconfirmedList } from "../guard/unconfirmed.ts";
import { guardModule, privateFolder } from "../../../src/contracts/guard.ts";
import { contract, give, implement, updateSettings, type Module } from "../../../src/kernel/index.ts";
import { questionFor } from "../../../src/modules/alphaino/question.ts";
import { about, here, LINE, NOTE, NOW, parts } from "../alphaino/harbour.ts";
import { Lab } from "../alphaino/lab.ts";
import { MemoryPages } from "../docmodel/pages.ts";

const delivery = contract({
  id: "delivery",
  gives: [give(permission, { id: "delivery.permission", feature: "delivery.proof", data: {} })],
});

async function team(t: TestContext, notes: MemoryPages, extra: readonly Module[] = []) {
  const lab = new Lab({ notes, more: [
    ...parts, { of: guardModule, load: () => import("../../../src/modules/guard/index.ts") }, ...extra,
  ] });
  const start = lab.device.setup.bind(lab.device), host = lab.device.host.bind(lab.device);
  lab.device.host = () => ({ ...host(), privacy: { tell: () => {} } });
  lab.device.setup = () => ({ ...start(), workspace: { kind: "team", name: "Harbour" } });
  await lab.open();
  t.after(async () => { await lab.device.close(); lab.workers.dispose(); });
  for (const id of ["guard", "document"]) await lab.soon(lab.orbit.part(id).start());
  return lab;
}

function teamPacker(lab: Lab) {
  return lab.soon(new Promise<Packer>((resolve, reject) => {
    lab.orbit.me.items(packer, ([item]) => { if (item) void item.load().then(resolve, reject); });
  }));
}

test("a shared team note receives an answer without sending the explicitly chosen private note", {
  tags: ["agent.answer-in-note", "context.privacy", "alphaino.program"],
}, async t => {
  const notes = new MemoryPages(), secret = "Private/secret.md";
  notes.files.set(NOTE, NOW);
  notes.files.set(secret, "The private mooring code.");
  const pane = notes.open(NOTE);
  const lab = await team(t, notes, [{ of: anchorModule, load: () => import("../../../src/modules/anchor/index.ts") }]);
  const { me } = lab.orbit;
  await lab.soon(me.call(updateSettings, { for: "team", set: { [privateFolder.id]: "Private" } }));
  const { file } = (await lab.soon(me.call(ensureFile, { path: NOTE }))).out;
  const chosen = (await lab.soon(me.call(ensureFile, { path: secret }))).out.file;
  const request = lab.request({
    words: "Summarize this public note", answer: "below",
    about: [here({ to: "file", file }), { ...here({ to: "file", file: chosen }), why: "chosen" }],
  });
  const pack = await teamPacker(lab);
  const packet = await lab.soon(pack.pack(me, request.ask, 60_000));
  equal(packet.sources.find(source => source.why === "here")?.private, false);
  equal(packet.sources.find(source => source.why === "chosen")?.private, true);
  const prompt = questionFor(request.ask, packet, { length: "as-needed", instructions: "" });
  match(prompt, /Nine of the boats pay/);
  doesNotMatch(prompt, /mooring code|secret\.md/);
  lab.door.play = sent => { sent.say("Three do not pay."); sent.end(); };
  await lab.send(request);
  await lab.ends(request);
  equal(lab.door.sent.length, 1);
  match(lab.door.sent[0]!.event.body, /Nine of the boats pay/);
  doesNotMatch(lab.door.sent[0]!.event.body, /mooring code|secret\.md/);
  equal(lab.state(request)[0], "answered");
  match(pane.text, /Three do not pay/);
});

const access = contract({ id: "access", guards: true });

for (const change of ["shared", "private", "unknown", getFile.id, getBlocks.id, "publishing"]) {
  test(`a colleague receives the note's words only if the note stays shared until the reply: ${change}`, {
    tags: ["agent.request", "context.privacy", "alphaino.program"],
  }, async t => {
    const notes = new MemoryPages();
    notes.files.set(NOTE, NOW);
    let denied = (_id: string) => false;
    const lab = await team(t, notes, [
      { of: access, load: async () => ({ default: implement(access, () => ({ guard: {
        may: ({ by, operation }) => by.agent && denied(operation.id)
          ? { yes: false, code: "not-allowed", says: { en: "Cannot read", zh: "不能读" } } : { yes: true },
        sees: () => true,
      } })) }) },
      { of: delivery, load: async () => ({ default: implement(delivery, context => ({
        gives: { "delivery.permission": () => ({
          from: { person: "lee", device: "tablet", key: "tablet-key", letter: "letter" },
          signal: context.signal, valid: () => true,
        }) },
      })) }) },
    ]);
    await lab.soon(lab.orbit.part("delivery").start());
    const { me } = lab.orbit;
    const scope = (name: string | null) => lab.soon(me.call(updateSettings, { for: "team", set: { [privateFolder.id]: name } }));
    let register: FileRegister | undefined;
    me.items(fileRegister, ([item]) => { register = item?.code; });
    await scope("");
    const { file } = (await lab.soon(me.call(ensureFile, { path: NOTE }))).out;
    const words = "How many boats pay?";
    const { comment } = (await lab.soon(me.call(createComment, { on: { item: file }, text: words }))).out;
    const request = lab.request({ asker: "lee", words, about: [about(comment), here({ to: "file", file })] });
    lab.door.play = () => {};
    await lab.soon(me.call(receiveRequest, request));
    await lab.until("a question or refusal", () => lab.door.sent.length > 0 || lab.state(request)[0] === "failed");
    equal(lab.door.sent.length, 1, JSON.stringify(lab.state(request)));
    const sent = lab.door.sent[0]!;
    match(sent.event.body, /Nine of the boats pay/);
    if (change === "unknown") await unconfirmedList(lab.device.world, lab.orbit);
    if (change === "unknown" || change === "private") await scope(change === "unknown" ? null : "Notes");
    equal(register?.privacy(NOTE, me), change === "unknown" || change === "private" ? change : "shared");
    denied = id => id === change || change === "publishing" && id === getBlocks.id && lab.row(request.ask.request)?.state === "publishing";
    sent.say(LINE);
    sent.end();
    await lab.ends(request);
    const shared = [...me.all(comments)].filter(reply => reply.$.made.by?.agent && !reply.$.private);
    equal(lab.door.sent.length, 1);
    equal(shared.some(reply => reply.said.text.includes(LINE)), change === "shared", JSON.stringify(lab.state(request)));
    equal(lab.state(request)[0] === "answered", change === "shared");
  });
}

async function withSelection(t: TestContext, folder: string) {
  const notes = new MemoryPages(), secret = "Notes/Diary/secret.md";
  notes.files.set(NOTE, NOW);
  notes.files.set(secret, "The private mooring code.");
  const pane = notes.open(NOTE);
  const lab = await team(t, notes, [{ of: anchorModule, load: () => import("../../../src/modules/anchor/index.ts") }]);
  const { me } = lab.orbit;
  const scope = (name: string) => lab.soon(me.call(updateSettings, { for: "team", set: { [privateFolder.id]: name } }));
  await scope(folder);
  const { file } = (await lab.soon(me.call(ensureFile, { path: NOTE }))).out;
  const chosen = (await lab.soon(me.call(ensureFile, { path: secret }))).out.file;
  const request = lab.request({
    words: "How many boats pay?", answer: "below",
    about: [here({ to: "file", file }), { ...here({ to: "file", file: chosen }), why: "chosen" }],
  });
  return { lab, me, pane, request, scope, secret };
}

test("a chosen note that becomes private at dispatch is left out of a shared answer", {
  tags: ["agent.answer-in-note", "context.privacy", "context.freshness", "alphaino.program"],
}, async t => {
  const { lab, pane, request, scope } = await withSelection(t, "");
  lab.door.between = () => scope("Diary");
  lab.door.play = sent => {
    sent.say(sent.event.body.includes("mooring code") ? "leaked mooring code" : "Nine pay.");
    sent.end();
  };
  await lab.send(request);
  await lab.ends(request);
  equal(lab.door.sent.length, 1);
  doesNotMatch(lab.door.sent[0]!.event.body, /mooring code|secret\.md/);
  doesNotMatch(pane.text, /mooring code|secret\.md/);
  doesNotMatch(JSON.stringify([...lab.disks.values()].map(disk => disk.writes)), /mooring code|secret\.md/);
  match(pane.text, /Nine pay\./);
});

test("a private destination cannot send, and making it shared retires the packet that included a private choice", {
  tags: ["agent.answer-in-note", "context.privacy", "context.freshness", "alphaino.program"],
}, async t => {
  const { lab, me, pane, request, scope, secret } = await withSelection(t, "Notes");
  let register: FileRegister | undefined;
  me.items(fileRegister, ([item]) => { register = item?.code; });
  const pack = await teamPacker(lab);
  const before = await lab.soon(pack.pack(me, request.ask, 60_000));
  equal(before.sources.some(s => s.why === "chosen" && s.private), true);
  await lab.send(request);
  await lab.ends(request);
  equal(lab.state(request)[1], "rule");
  equal(lab.door.sent.length, 0);
  doesNotMatch(pane.text, /mooring code|secret\.md/);
  equal(pack.isCurrent(before), true);
  await scope("Diary");
  equal(register?.privacy(NOTE, me), "shared");
  equal(register?.privacy(secret, me), "private");
  equal(pack.isCurrent(before), false);
  const after = await lab.soon(pack.pack(me, request.ask, 60_000));
  const prompt = questionFor(request.ask, after, { length: "as-needed", instructions: "" });
  doesNotMatch(prompt, /mooring code|secret\.md/);
});

test("an answer based on a note made private during the run stays out of the shared note", {
  tags: ["agent.answer-in-note", "context.privacy", "alphaino.program"],
}, async t => {
  const { lab, pane, request, scope } = await withSelection(t, "");
  lab.door.play = () => {};
  await lab.send(request);
  await lab.until("the note is still shared when sent", () => lab.door.sent.length === 1);
  const sent = lab.door.sent[0]!;
  match(sent.event.body, /private mooring code/);
  await scope("Diary");
  sent.say("The private mooring code.");
  sent.end();
  await lab.ends(request);
  doesNotMatch(pane.text, /mooring code/);
  equal(lab.kept(request)?.state, "kept");
  match(lab.kept(request)?.text ?? "", /mooring code/);
});
