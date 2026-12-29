import { equal, match } from "node:assert/strict";
import { test } from "node:test";
import { permission, receiveRequest } from "../../../src/contracts/agent.ts";
import { comments, createComment } from "../../../src/contracts/comment.ts";
import { getBlocks } from "../../../src/contracts/docmodel.ts";
import { ensureFile, fileRegister, getFile, type FileRegister } from "../../../src/contracts/document.ts";
import { guardModule, privateFolder } from "../../../src/contracts/guard.ts";
import { contract, give, implement, updateSettings } from "../../../src/kernel/index.ts";
import { about, here, LINE, NOTE, NOW, parts } from "../alphaino/harbour.ts";
import { Lab } from "../alphaino/lab.ts";
import { MemoryPages } from "../docmodel/pages.ts";

const delivery = contract({
  id: "delivery",
  gives: [give(permission, { id: "delivery.permission", feature: "delivery.proof", data: {} })],
});

const access = contract({ id: "access", guards: true });

for (const change of ["shared", "private", "unknown", getFile.id, getBlocks.id, "publishing"]) {
  test(`a colleague receives the note's words only if the note stays shared until the reply: ${change}`, {
    tags: ["agent.request", "context.privacy", "alphaino.program"],
  }, async t => {
    const notes = new MemoryPages();
    notes.files.set(NOTE, NOW);
    let denied = (_id: string) => false;
    const lab = new Lab({ notes, more: [
      { of: access, load: async () => ({ default: implement(access, () => ({ guard: {
        may: ({ by, operation }) => by.agent && denied(operation.id)
          ? { yes: false, code: "not-allowed", says: { en: "Cannot read", zh: "不能读" } } : { yes: true },
        sees: () => true,
      } })) }) },
      ...parts, { of: guardModule, load: () => import("../../../src/modules/guard/index.ts") },
      { of: delivery, load: async () => ({ default: implement(delivery, context => ({
        gives: { "delivery.permission": () => ({
          from: { person: "lee", device: "tablet", key: "tablet-key", letter: "letter" },
          signal: context.signal, valid: () => true,
        }) },
      })) }) },
    ] });
    const start = lab.device.setup.bind(lab.device);
    lab.device.setup = () => ({ ...start(), workspace: { kind: "team", name: "Harbour" } });
    await lab.open();
    t.after(async () => { await lab.device.close(); lab.workers.dispose(); });
    const { me } = lab.orbit;
    for (const id of ["guard", "document", "delivery"]) await lab.soon(lab.orbit.part(id).start());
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
