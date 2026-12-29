import { doesNotMatch, equal, match } from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { anchorModule } from "../../../src/contracts/anchor.ts";
import { packer, type Packer } from "../../../src/contracts/context.ts";
import { ensureFile, fileRegister, type FileRegister } from "../../../src/contracts/document.ts";
import { guardModule, privateFolder } from "../../../src/contracts/guard.ts";
import { updateSettings, type Module } from "../../../src/kernel/index.ts";
import { questionFor } from "../../../src/modules/alphaino/question.ts";
import { here, NOTE, NOW, parts } from "../alphaino/harbour.ts";
import { Lab } from "../alphaino/lab.ts";
import { MemoryPages } from "../docmodel/pages.ts";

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
  const pack = await lab.soon(new Promise<Packer>((resolve, reject) => {
    me.items(packer, ([item]) => { if (item) void item.load().then(resolve, reject); });
  }));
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

for (const change of ["source", "destination"] as const) {
  test(`a chosen note is not sent to a shared answer if the ${change} changes scope at dispatch`, {
    tags: ["agent.answer-in-note", "context.privacy", "context.freshness", "alphaino.program"],
  }, async t => {
    const notes = new MemoryPages(), secret = "Notes/Diary/secret.md";
    notes.files.set(NOTE, NOW);
    notes.files.set(secret, "The private mooring code.");
    const pane = notes.open(NOTE);
    const lab = await team(t, notes, [{ of: anchorModule, load: () => import("../../../src/modules/anchor/index.ts") }]);
    const { me } = lab.orbit;
    const scope = (name: string) => lab.soon(me.call(updateSettings, { for: "team", set: { [privateFolder.id]: name } }));
    let register: FileRegister | undefined;
    me.items(fileRegister, ([item]) => { register = item?.code; });
    await scope(change === "source" ? "" : "Notes");
    const { file } = (await lab.soon(me.call(ensureFile, { path: NOTE }))).out;
    const chosen = (await lab.soon(me.call(ensureFile, { path: secret }))).out.file;
    const request = lab.request({
      words: "How many boats pay?", answer: "below",
      about: [here({ to: "file", file }), { ...here({ to: "file", file: chosen }), why: "chosen" }],
    });
    lab.door.between = () => scope("Diary");
    lab.door.play = sent => {
      sent.say(sent.event.body.includes("mooring code") ? "leaked mooring code" : "Nine pay.");
      sent.end();
    };
    await lab.send(request);
    await lab.ends(request);
    equal(lab.door.asked > 0, true, JSON.stringify(lab.state(request)));
    equal(register?.privacy(NOTE, me), "shared");
    equal(register?.privacy(secret, me), "private");
    doesNotMatch(JSON.stringify(lab.door.sent.map(sent => sent.event.body)), /mooring code|secret\.md/);
    doesNotMatch(pane.text, /mooring code|secret\.md/);
    doesNotMatch(JSON.stringify([...lab.disks.values()].map(disk => disk.writes)), /mooring code|secret\.md/);
    if (change === "source") {
      equal(lab.door.sent.length, 1);
      match(pane.text, /Nine pay\./);
    }
  });
}
