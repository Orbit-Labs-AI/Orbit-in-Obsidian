import assert from "node:assert/strict";
import { test } from "node:test";
import { anchorModule } from "../../../src/contracts/anchor.ts";
import type { Here } from "../../../src/contracts/component.ts";
import { decisionModule } from "../../../src/contracts/decision.ts";
import { detailModule, openItem } from "../../../src/contracts/detail.ts";
import { editorModule } from "../../../src/contracts/editor.ts";
import { inboxModule, updateEntries } from "../../../src/contracts/inbox.ts";
import { createMessage, listMessages, markedAs, messageModule, messagesBlockKind } from "../../../src/contracts/message.ts";
import { projectModule } from "../../../src/contracts/project.ts";
import { taskModule } from "../../../src/contracts/task.ts";
import type { Module } from "../../../src/kernel/index.ts";
import { messagesKindCode } from "../../../src/modules/message/blocks.ts";
import { read as readBlock } from "../../../src/shared/block/read.ts";
import { World } from "../../kit/world/world.ts";
import { VaultDevice as BaseVaultDevice } from "../document/harness.ts";

const feature = "message.block";

const extraModules: readonly Module[] = [
  { of: anchorModule, load: () => import("../../../src/modules/anchor/index.ts") },
  { of: detailModule, load: () => import("../../../src/modules/detail/index.ts") },
  { of: editorModule, load: () => import("../../../src/modules/editor/index.ts") },
  { of: inboxModule, load: () => import("../../../src/modules/inbox/index.ts") },
  { of: projectModule, load: () => import("../../../src/modules/project/index.ts") },
  { of: taskModule, load: () => import("../../../src/modules/task/index.ts") },
  { of: decisionModule, load: () => import("../../../src/modules/decision/index.ts") },
  { of: messageModule, load: () => import("../../../src/modules/message/index.ts") },
];

class VaultDevice extends BaseVaultDevice {
  constructor(world: World, person = "me") {
    super(world, extraModules, person);
  }
}

function hereOf(overrides: Partial<Here> = {}): Here {
  return {
    note: "Docs/Plan.md",
    archived: false,
    workspace: "alone",
    me: "me",
    myAgents: ["me/alpha"],
    today: "2026-12-29",
    language: "en",
    nameOf: key => key === "me/alpha" ? "Alpha" : key,
    ...overrides,
  };
}

test("messages block hides recipients in solo mode, parses Chinese and English lines, and renders clickable scoped rows", { tags: ["message.block"] }, async t => {
  assert.equal("to" in messagesKindCode.lines, true);
  assert.equal("to" in (messagesKindCode.linesAlone ?? {}), false);

  const kind = { ...messagesBlockKind.data, ...messagesKindCode };
  const parsedSolo = readBlock("messages: Unread about this note\nstatus: unread\nnote: this note", {
    kinds: [kind],
    workspace: "alone",
    act: () => null,
    acts: () => [],
  });
  assert.equal(parsedSolo.findings.filter(f => f.level === "wrong").length, 0, JSON.stringify(parsedSolo.findings));
  assert.equal(parsedSolo.title, "Unread about this note");

  const parsedSoloWithTo = readBlock("messages: Team field\nto: Bob", {
    kinds: [kind],
    workspace: "alone",
    act: () => null,
    acts: () => [],
  });
  assert.ok(parsedSoloWithTo.findings.length > 0, "recipient line must not be accepted in solo mode");

  const world = new World(701);
  const device = new VaultDevice(world, "me");
  device.vault.seed("Docs/Plan.md", "# Plan\n\nDraft.");
  device.vault.seed("Docs/Other.md", "# Other\n\nNotes.");
  const orbit = await device.open();
  await world.run();
  t.after(() => device.close());

  const alpha = orbit.as({ person: "me", agent: { id: "alpha" } }, "agent");
  const beta = orbit.as({ person: "me", agent: { id: "beta" } }, "agent");

  const { out: first } = await world.finish(alpha.call(createMessage, {
    title: "Plan reviewed",
    text: "All sections of the plan are ready.",
    notes: ["Docs/Plan.md"],
  }));
  const { out: second } = await world.finish(beta.call(createMessage, {
    title: "Other note checked",
    text: "Reviewed the other note.",
    notes: ["Docs/Other.md"],
  }));
  await world.finish(orbit.me.call(updateEntries, { entries: [markedAs(second.message)], set: { read: true } }));

  const here = hereOf();
  const want = messagesKindCode.wants(parsedSolo.values, here);
  assert.equal(want.ask?.read.id, listMessages.id);
  const { out: answer } = await world.finish(orbit.me.call(listMessages, want.ask!.with as never));
  const shown = messagesKindCode.shows(parsedSolo.values, { answer, table: null }, here, parsedSolo.title);

  assert.equal(shown.parts.length, 1);
  const listPart = shown.parts[0]!;
  assert.equal(listPart.part, "list");
  if (listPart.part === "list") {
    assert.equal(listPart.groups[0]!.rows.length, 1);
    const row = listPart.groups[0]!.rows[0]!;
    assert.equal(row.id, first.message);
    assert.equal(row.text, "Plan reviewed");
    assert.equal(row.state, "open");
    assert.deepEqual(row.open, { does: openItem.id, with: { item: first.message } });
  }
  assert.ok(shown.notes?.some(note => typeof note === "string" && note.includes("only his own messages")));

  const { out: betaAnswer } = await world.finish(beta.call(listMessages, want.ask!.with as never));
  const betaShown = messagesKindCode.shows(parsedSolo.values, { answer: betaAnswer, table: null }, here, parsedSolo.title);
  assert.equal(betaShown.parts.length, 0);
  assert.equal(betaShown.empty, "No message fits.");

  const zhHere = hereOf({ language: "zh", archived: true });
  const zhShown = messagesKindCode.shows(parsedSolo.values, { answer, table: null }, zhHere, "关于这篇笔记的未读消息");
  assert.ok(zhShown.notes?.some(note => typeof note === "string" && note.includes("只看到自己的消息")));
  if (zhShown.parts[0]?.part === "list") {
    assert.equal(zhShown.parts[0].groups[0]!.rows[0]!.open, undefined, "archived note omits interactive open action");
  }
});
