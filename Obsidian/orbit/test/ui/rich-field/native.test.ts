import assert from "node:assert/strict";
import { test } from "node:test";
import { installObsidianStub } from "./obsidian-stub.ts";
import type { InspectableMenuItem } from "../../../src/ui/rich-field/native.ts";

installObsidianStub();

const { blocksSuggestFile, isUnsafeMenuItem, sanitizeEditorMenu } = await import(
  "../../../src/ui/rich-field/native.ts"
);

test("blocksSuggestFile suppresses stand-in file on slash commands and footnotes while allowing / inside [[ links", () => {
  assert.equal(blocksSuggestFile("/"), true);
  assert.equal(blocksSuggestFile("/bold"), true);
  assert.equal(blocksSuggestFile("hello /bullet"), true);
  assert.equal(blocksSuggestFile("see [^1"), true);

  assert.equal(blocksSuggestFile("[[#Part 1 /"), false);
  assert.equal(blocksSuggestFile("[[#Part 1 / Part 2"), false);
  assert.equal(blocksSuggestFile("[[项目 /foo"), false);
  assert.equal(blocksSuggestFile("[[note[^1"), false);
  assert.equal(blocksSuggestFile("[[closed]] /bold"), true);
  assert.equal(blocksSuggestFile("plain words"), false);
});

test("isUnsafeMenuItem and sanitizeEditorMenu strip dangerous file/Bases/create items while keeping text and third-party items", () => {
  const withWarning = {
    section: "custom",
    dom: { classList: { contains: (cls: string) => cls === "is-warning" } },
  } as unknown as InspectableMenuItem;

  const items: InspectableMenuItem[] = [
    { section: "clipboard", icon: "lucide-copy" },
    { section: "selection.format", icon: "lucide-bold" },
    { section: "selection.insert.advanced", icon: "lucide-layout-list" },
    { section: "open", icon: "lucide-file" },
    { section: "open", icon: "lucide-external-link" },
    { section: "danger", icon: "lucide-trash" },
    { section: "action", icon: "lucide-folder" },
    { section: "action-primary", icon: "lucide-pencil" },
    { section: "system", icon: "lucide-folder-open" },
    withWarning,
    { section: "third-party" },
  ];

  assert.equal(isUnsafeMenuItem({ section: "selection.insert.advanced", icon: "lucide-layout-list" }), true);
  assert.equal(isUnsafeMenuItem({ section: "open", icon: "lucide-file" }), true);
  assert.equal(isUnsafeMenuItem({ section: "clipboard", icon: "lucide-copy" }), false);
  assert.equal(isUnsafeMenuItem(withWarning), true);

  const menu = { items };
  sanitizeEditorMenu(menu);
  assert.deepEqual(
    menu.items.map(item => `${item.section ?? ""}:${item.icon ?? ""}`),
    [
      "clipboard:lucide-copy",
      "selection.format:lucide-bold",
      "open:lucide-external-link",
      "third-party:",
    ],
  );
});
