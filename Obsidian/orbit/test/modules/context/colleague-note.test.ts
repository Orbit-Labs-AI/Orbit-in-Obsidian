import { doesNotMatch, equal, match } from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { createComment } from "../../../src/contracts/comment.ts";
import type { ContextPacket, Handle, PrivacyClassifier, Visibility } from "../../../src/contracts/context.ts";
import { getBlocks } from "../../../src/contracts/docmodel.ts";
import { type FileKey, getFile, registeredFiles, updateRegister } from "../../../src/contracts/document.ts";
import { guardModule, privateFolder } from "../../../src/contracts/guard.ts";
import { updateSettings } from "../../../src/kernel/index.ts";
import { unconfirmedList } from "../guard/unconfirmed.ts";
import { makeAsk, openHarness } from "./harness.ts";

const note = (file: FileKey): Handle => ({ on: { to: "file", file }, why: "here", seen: null, words: null });
const colleague = { asker: "lee", toPerson: "me" };
const body = (packet: ContextPacket) => packet.sources.map(s => s.text).join("\n");

async function team(t: TestContext, classify?: PrivacyClassifier["classify"]) {
  const denied = new Set<string>();
  const lab = await openHarness({
    workspace: "team",
    extra: [{ of: guardModule, load: () => import("../../../src/modules/guard/index.ts") }],
    ...(classify && { classify }),
    guard: {
      may: ({ by, operation }) => by.agent && denied.has(operation.id)
        ? { yes: false, code: "not-allowed", says: { en: "Cannot read", zh: "不能读" } }
        : { yes: true },
      sees: () => true,
    },
  });
  t.after(lab.close);
  const folder = (name: string | null) => lab.call(updateSettings, { for: "team", set: { [privateFolder.id]: name } });
  await folder("");
  const file = await lab.addNote("Plans/Berth.md", "Meet at the west jetty.");
  const ask = makeAsk("Where do we meet?", [note(file)], colleague);
  return { ...lab, folder, file, denied, read: () => lab.pack(ask) };
}

test("a colleague's request can bring a shared team note to the named agent without a second classifier", { tags: ["context.pack", "context.privacy", "context.freshness"] }, async t => {
  const lab = await team(t);
  const packet = await lab.read();
  match(body(packet), /west jetty/);
  equal(packet.hasPrivate, false);
  equal(lab.isCurrent(packet), true);
});

test("a whole-note thread expires when its file moves into a private folder", { tags: ["context.privacy", "context.freshness"] }, async t => {
  const lab = await team(t);
  await lab.folder("Private");
  lab.notes.open("Plans/Berth.md");
  const { comment } = (await lab.call(createComment, { on: { item: lab.file }, text: "Use the south entrance." })).out;
  const here: Handle = { ...note(lab.file), on: { to: "item", item: comment } };
  const packet = await lab.pack(makeAsk("Which entrance?", [here], colleague));
  match(body(packet), /south entrance/);
  equal(lab.isCurrent(packet), true);
  await lab.world.finish(lab.orbit.store.commit({ by: { person: "lee" }, via: "window", op: updateRegister.id, do: [
    { in: registeredFiles.id, id: lab.file, seen: [], set: { path: "Private/Berth.md" } },
  ] }));
  const moved = lab.orbit.me.get(registeredFiles, lab.file)!;
  equal(moved.path, "Private/Berth.md");
  equal(moved.$.private, false);
  equal(lab.isCurrent(packet), false);
  equal(lab.isCurrent(packet, "publishing"), false);
});

test("a non-Markdown omission expires when its file is gone", { tags: ["context.privacy", "context.freshness"] }, async t => {
  const lab = await team(t);
  const file = await lab.addNote("Plans/Fees.pdf", "Fees");
  const packet = await lab.pack(makeAsk("How much?", [note(file)], colleague));
  equal(packet.omitted[0]?.title, "Fees.pdf");
  equal(lab.isCurrent(packet), true);
  lab.vault.removeSilent("Plans/Fees.pdf");
  await lab.call(updateRegister, { deleted: ["Plans/Fees.pdf"] });
  equal(lab.orbit.me.get(registeredFiles, file)?.gone, true);
  equal(lab.isCurrent(packet), false);
});

test("a shared note expires when a classifier changes its verdict", { tags: ["context.privacy", "context.freshness"] }, async t => {
  let visibility: Visibility | Promise<Visibility> = "shared";
  const lab = await team(t, () => visibility);
  const packet = await lab.read();
  match(body(packet), /west jetty/);
  equal(lab.isCurrent(packet), true);
  for (visibility of ["private", Promise.resolve("shared" as const)] as const) {
    equal(lab.isCurrent(packet), false);
    doesNotMatch(JSON.stringify(await lab.read()), /Berth|west jetty/);
  }
});

for (const read of [getFile, getBlocks]) {
  test(`a shared note stops being usable when the answering agent loses ${read.id}`, { tags: ["context.pack", "context.privacy", "context.freshness"] }, async t => {
    const lab = await team(t, () => "shared");
    const packet = await lab.read();
    match(body(packet), /west jetty/);
    lab.denied.add(read.id);
    equal(lab.isCurrent(packet), false);
    doesNotMatch(JSON.stringify(await lab.read()), /Berth|west jetty/);
  });
}

for (const [scope, folder] of [["private", "Plans"], ["unknown", null]] as const) {
  test(`a colleague's packet expires when the team folder becomes ${scope} despite an earlier shared classification`, { tags: ["context.pack", "context.privacy", "context.freshness"] }, async t => {
    const lab = await team(t, () => "shared");
    const packet = await lab.read();
    match(body(packet), /west jetty/);
    if (folder === null) await unconfirmedList(lab.world, lab.orbit);
    await lab.folder(folder);
    equal(lab.isCurrent(packet), false);
    doesNotMatch(JSON.stringify(await lab.read()), /Berth|west jetty/);
  });
}

test("the owner's private choice stays out of a colleague's request alongside a shared note", { tags: ["context.pack", "context.privacy", "context.freshness"] }, async t => {
  let mine: FileKey | undefined;
  const lab = await team(t, key => key === mine ? "private" : "shared");
  mine = await lab.addNote("Plans/Fares.md", "The refund is 42.");
  const picks = [note(lab.file), { ...note(mine), why: "chosen" }] as const;
  const local = await lab.pack(makeAsk("Compare these", picks));
  equal(local.hasPrivate, true);
  match(body(local), /refund is 42/);
  const other = await lab.pack(makeAsk("Compare these", picks, colleague));
  match(body(other), /west jetty/);
  doesNotMatch(JSON.stringify(other), /Fares|refund is 42/);
  equal(other.hasPrivate, false);
});
