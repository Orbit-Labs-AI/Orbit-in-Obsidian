import { doesNotMatch, equal, match } from "node:assert/strict";
import { test, type TestContext } from "node:test";
import type { ContextPacket, Handle, Visibility } from "../../../src/contracts/context.ts";
import { getBlocks } from "../../../src/contracts/docmodel.ts";
import { type FileKey, getFile } from "../../../src/contracts/document.ts";
import { unconfirmedList } from "../guard/unconfirmed.ts";
import { guardModule, privateFolder } from "../../../src/contracts/guard.ts";
import { updateSettings, type Key } from "../../../src/kernel/index.ts";
import { makeAsk, openHarness } from "./harness.ts";

const note = (file: FileKey): Handle => ({ on: { to: "file", file }, why: "here", seen: null, words: null });
const colleague = { asker: "lee", toPerson: "me" };
const body = (packet: ContextPacket) => packet.sources.map(s => s.text).join("\n");

async function team(t: TestContext, classify?: (key: Key) => Visibility) {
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
