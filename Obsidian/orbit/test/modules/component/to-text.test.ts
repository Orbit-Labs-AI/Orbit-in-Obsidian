import assert from "node:assert/strict";
import test from "node:test";
import { checkBlocks, componentModule, kinds, toText, type KindCode, type KindData, type Shown } from "../../../src/contracts/component.ts";
import { getBlocks, patchNote } from "../../../src/contracts/docmodel.ts";
import { contract, give, implement, list as listType, operation, Refusal, shape, text } from "../../../src/kernel/index.ts";
import type { Module } from "../../../src/kernel/index.ts";
import { words } from "../../../src/shared/block/words.ts";
import { desk } from "../docmodel/desk.ts";

const readItems = operation({
  id: "demo.to-text-list",
  feature: "demo.to-text",
  does: "read",
  agent: "may",
  name: words("List items", "列出条目"),
  what: words("Returns rows for component.to-text tests.", "返回转成文字测试用条目。"),
  input: shape({}),
  output: shape({ items: listType(shape({ id: text(40), title: text(200), status: text(40) }), 20) }),
});

const demoData: KindData = {
  name: "items",
  words: words("Items", "条目列表"),
  when: words("Shows synthetic items.", "显示示例条目。"),
  icon: "list",
  examples: [words("items: Demo", "items: 示例")],
};

const demoCode: KindCode = {
  lines: {},
  wants: () => ({ ask: { read: readItems, with: {} } }),
  shows(_values, { answer }, here, title): Shown {
    const rows = ((answer as { items: readonly { id: string; title: string; status: string }[] })?.items ?? []).map(item => ({
      id: item.id,
      text: item.title,
      level: 0,
      state: item.status === "done" ? "done" as const : "open" as const,
      status: item.status,
      facts: [],
      open: { does: "detail.open", with: { item: item.id } },
    }));
    return {
      title,
      says: here.language === "zh" ? `共 ${rows.length} 条` : `${rows.length} items`,
      parts: [{ part: "list", head: here.language === "zh" ? "条目" : "Item", facts: [], statusSaid: false, groups: [{ name: null, count: rows.length, rows }] }],
      alive: true,
    };
  },
};

const demoContract = contract({
  id: "demo-to-text",
  name: words("Demo", "示例"),
  what: words("Synthetic block kind.", "示例交互块。"),
  operations: { readItems },
  gives: [give(kinds, { id: "demo.to-text-items", feature: "demo.to-text", data: demoData })],
});

const demoModule: Module = {
  of: demoContract,
  async load() {
    return {
      default: implement(demoContract, () => ({
        operations: {
          readItems: () => ({
            items: [
              { id: "task:1", title: "Confirm print run", status: "open" },
              { id: "task:2", title: "Ship proofs", status: "done" },
            ],
          }),
        },
        gives: { "demo.to-text-items": demoCode },
      })),
    };
  },
};

const compMod: Module = { of: componentModule, load: () => import("../../../src/modules/component/index.ts") };

test("component.to-text replaces an interactive block with frozen Markdown in one undoable patch and refuses archived or broken blocks", { tags: ["component.to-text"] }, async () => {
  const original = [
    "# Weekly notes",
    "",
    "```orbit",
    "items: Release checklist",
    "```",
    "",
    "Trailing prose stays untouched.",
  ].join("\n") + "\n";
  const archivedNote = [
    "# Old notes",
    "",
    "```orbit",
    "items: Archived list",
    "```",
  ].join("\n") + "\n";
  const brokenNote = [
    "```orbit",
    "unknownkind: Oops",
    "```",
  ].join("\n") + "\n";

  const one = await desk(
    {
      "Notes/Weekly.md": original,
      "Archive/Old.md": archivedNote,
      "Notes/Broken.md": brokenNote,
    },
    true,
    [compMod, demoModule],
  );
  await one.world.finish(one.orbit.part("component").start());
  await one.world.finish(one.orbit.part("demo-to-text").start());

  try {
    const checked = (await one.world.finish(one.orbit.me.call(checkBlocks, { file: "Notes/Weekly.md" }))).out;
    assert.equal(checked.blocks.length, 1);
    const place = checked.blocks[0]!.at!;

    const turned = (await one.world.finish(one.orbit.me.call(toText, { file: "Notes/Weekly.md", at: place, ...(checked.since ? { since: checked.since } : {}) }))).out;
    assert.equal(turned.path, "Notes/Weekly.md");
    assert.equal(turned.saved, true);
    assert.match(turned.markdown, /Release checklist/);
    assert.match(turned.markdown, /Confirm print run/);
    assert.match(turned.markdown, /Ship proofs/);
    assert.ok(turned.back.length > 0, "returns undo edits");

    const afterText = one.pages.files.get("Notes/Weekly.md")!;
    assert.ok(!afterText.includes("```orbit"), "fence replaced with plain Markdown");
    assert.ok(afterText.includes("Trailing prose stays untouched."), "surrounding prose preserved");
    assert.ok(afterText.includes("Confirm print run"), "frozen Markdown stands in the note");

    await one.world.finish(one.orbit.me.call(patchNote, { file: turned.path, since: turned.since, edits: [...turned.back] }));
    assert.equal(one.pages.files.get("Notes/Weekly.md"), original, "one undo restores exact original block");

    const archChecked = (await one.world.finish(one.orbit.me.call(checkBlocks, { file: "Archive/Old.md" }))).out;
    await assert.rejects(
      () => one.world.finish(one.orbit.me.call(toText, { file: "Archive/Old.md", at: archChecked.blocks[0]!.at!, ...(archChecked.since ? { since: archChecked.since } : {}) })),
      (error: unknown) => error instanceof Refusal && error.code === "archived",
    );
    assert.equal(one.pages.files.get("Archive/Old.md"), archivedNote, "archived note untouched");

    const brokenChecked = (await one.world.finish(one.orbit.me.call(checkBlocks, { file: "Notes/Broken.md" }))).out;
    await assert.rejects(
      () => one.world.finish(one.orbit.me.call(toText, { file: "Notes/Broken.md", at: brokenChecked.blocks[0]!.at!, ...(brokenChecked.since ? { since: brokenChecked.since } : {}) })),
      (error: unknown) => error instanceof Refusal && error.code === "wrong",
    );
    assert.equal(one.pages.files.get("Notes/Broken.md"), brokenNote, "broken block untouched");

    const headingBlocks = (await one.world.finish(one.orbit.me.call(getBlocks, { file: "Notes/Weekly.md" }))).out;
    const headingAt = headingBlocks.blocks.find(b => b.kind === "heading")!.at;
    await assert.rejects(
      () => one.world.finish(one.orbit.me.call(toText, { file: "Notes/Weekly.md", at: headingAt, since: headingBlocks.version })),
      (error: unknown) => error instanceof Refusal && error.code === "no-block",
    );
  } finally {
    await one.close();
  }
});

test("component.to-text refuses changed live blocks edited during the second read both with and without a block ID", { tags: ["component.to-text"] }, async () => {
  let onReadItems: (() => void) | null = null;
  const racingDemoModule: Module = {
    of: demoContract,
    async load() {
      return {
        default: implement(demoContract, () => ({
          operations: {
            readItems: () => {
              const hook = onReadItems;
              onReadItems = null;
              hook?.();
              return {
                items: [
                  { id: "task:1", title: "Confirm print run", status: "open" },
                  { id: "task:2", title: "Ship proofs", status: "done" },
                ],
              };
            },
          },
          gives: { "demo.to-text-items": demoCode },
        })),
      };
    },
  };

  const withoutId = [
    "# Live without ID",
    "",
    "```orbit",
    "items: Release checklist",
    "```",
    "",
    "Trailing prose.",
  ].join("\n") + "\n";

  const withId = [
    "# Live with ID",
    "",
    "```orbit",
    "items: Release checklist",
    "```",
    "",
    "^live-items",
    "",
    "Trailing prose.",
  ].join("\n") + "\n";

  const one = await desk(
    {
      "Notes/LiveNoId.md": withoutId,
      "Notes/LiveWithId.md": withId,
    },
    true,
    [compMod, racingDemoModule],
  );
  await one.world.finish(one.orbit.part("component").start());
  await one.world.finish(one.orbit.part("demo-to-text").start());

  try {
    for (const path of ["Notes/LiveNoId.md", "Notes/LiveWithId.md"] as const) {
      const pane = one.pages.open(path);
      const checked = (await one.world.finish(one.orbit.me.call(checkBlocks, { file: path }))).out;
      assert.equal(checked.blocks.length, 1);
      const at = checked.blocks[0]!.at!;

      const marker = "items: Release checklist";
      const insertAt = pane.text.indexOf(marker) + marker.length;
      assert.ok(insertAt >= marker.length);
      onReadItems = () => {
        pane.type({ from: insertAt, to: insertAt, insert: " — typed mid-flight" });
      };

      await assert.rejects(
        () => one.world.finish(one.orbit.me.call(toText, { file: path, at, ...(checked.since ? { since: checked.since } : {}) })),
        (error: unknown) => error instanceof Refusal && error.code === "changed",
        `${path} should refuse stale render after live edit`,
      );

      assert.ok(pane.text.includes("items: Release checklist — typed mid-flight"), `${path} must keep the newly typed text`);
      assert.ok(pane.text.includes("```orbit"), `${path} must keep the live interactive block`);
    }
  } finally {
    await one.close();
  }
});
