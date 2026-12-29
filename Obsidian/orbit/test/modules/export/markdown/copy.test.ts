import assert from "node:assert/strict";
import test from "node:test";
import { getOutline } from "../../../../src/contracts/docmodel.ts";
import { registeredFiles } from "../../../../src/contracts/document.ts";
import { copyMarkdown, getMarkdown, markdownOperations } from "../../../../src/contracts/export.ts";
import { noteLinks } from "../../../../src/contracts/lifecycle.ts";
import { clipboard, type ClipboardData } from "../../../../src/contracts/services.ts";
import { contract, implement, offer, type Module, type Setup } from "../../../../src/kernel/index.ts";
import { markdownFor } from "../../../../src/modules/export/markdown/copy.ts";
import { apply } from "../../../../src/shared/markdown/text.ts";
import type { Picked } from "../../../../src/ui/host.ts";
import { World } from "../../../kit/world/world.ts";
import { Desk } from "../../docmodel/desk.ts";
import type { MarkdownTools } from "../../../../src/modules/export/markdown/bundle.ts";

const path = "Harbour.md", table = "| Day | Port |\n| --- | --- |\n| Monday | <wind> |";
const note = "# Harbour\n\n%%secret remark%%\n\n## Report\n\n" + table + "\n";
const tools: MarkdownTools = {
  outgo(source) {
    const from = source.indexOf("%%secret remark%%");
    const cuts = from < 0 ? [] : [{ from, to: from + 17, kind: "comment" as const, does: "out" as const, insert: "", what: "secret remark" }];
    return { source, cuts, text: apply(source, cuts), heading: null, files: [], notes: [], addresses: [] };
  },
  travel: text => ({ text, changes: [], diagrams: [] }),
  slugs: items => items, join: parts => parts.map(p => p.text).join("\n"),
};

async function open() {
  const copied: ClipboardData[] = [];
  let selection: Picked | null = null;
  const of = contract({
    id: "export", name: getMarkdown.name, what: getMarkdown.what, operations: markdownOperations,
    reads: [registeredFiles], uses: [clipboard, noteLinks],
  });
  const exports: Module = { of, load: async () => ({ default: implement(of, context => {
    const api = markdownFor(context, {
      picked: () => selection, getVaultName: () => "SecretVault", getVaultConfig: () => false,
      getLanguage: () => "en",
    }, tools);
    return { operations: api.operations };
  }) }) };
  class CopyDesk extends Desk {
    override setup(): Setup {
      const base = super.setup();
      return { ...base, language: "en", services: [...base.services!,
        offer(clipboard, { async write(data) { copied.push(data); } }),
        offer(noteLinks, { complete: true, usedBy: () => [], uses: () => [], leads: () => null, follow: () => null, write: p => p, watch: () => () => {} })] };
    }
  }
  const desk = new CopyDesk(new World(), undefined, true, [exports]);
  desk.pages.files.set(path, note);
  await desk.open();
  const copy = () => desk.finish(desk.orbit.me.call(copyMarkdown, { path }, { press: desk.orbit.press() }));
  return { desk, copied, copy, select: (text: string, words: string) => {
    const from = text.indexOf(words);
    selection = { path, text, spans: [{ from, to: from + words.length }] };
  } };
}

test("export.markdown: the real read caller sees live editor text, only the requested section and no private omission details", { tags: ["export.markdown"] }, async t => {
  const { desk, copied } = await open();
  t.after(() => desk.close());
  const pane = desk.pages.open(path);
  pane.type({ from: note.length, to: note.length, insert: "\nFresh.\n" });
  const full = await desk.finish(desk.agent.call(getMarkdown, { file: path }));
  assert.match(full.text, /Fresh/);
  assert.doesNotMatch(JSON.stringify(full), /secret remark/);
  assert.deepEqual(full.stays, [{ kind: "comment", says: "Comments", what: [] }]);
  const outline = await desk.finish(desk.agent.call(getOutline, { file: path }));
  const section = await desk.finish(desk.agent.call(getMarkdown, { file: path, at: outline.headings[1]!.at }));
  assert.ok(section.text.startsWith("## Report"));
  assert.doesNotMatch(section.text, /Harbour/);
  await assert.rejects(desk.finish(desk.agent.call(getMarkdown, { file: "missing.md" })), { code: "no-note" });
  await assert.rejects(desk.finish(desk.agent.call(getMarkdown, { file: path, at: "/missing" })), { code: "gone" });
  assert.deepEqual(copied, []);
});

test("export.markdown-copy: the clipboard gets Markdown plus styled, escaped headings and table cells; a selection never expands to a whole note", { tags: ["export.markdown-copy"] }, async t => {
  const { desk, copy, copied, select } = await open();
  t.after(() => desk.close());
  assert.equal((await copy()).copied, "note");
  assert.match(copied[0]!.text, /## Report/);
  assert.match(copied[0]!.html!, /<h1 style=/);
  assert.match(copied[0]!.html!, /<table style=/);
  assert.match(copied[0]!.html!, /<th style=/);
  assert.doesNotMatch(copied[0]!.html!, /<wind>|secret remark/);
  select(note, table);
  assert.equal((await copy()).copied, "selection");
  assert.equal(copied[1]!.text, table);
  assert.doesNotMatch(copied[1]!.html!, /Harbour/);
  select(note, "secret remark");
  await copy();
  assert.doesNotMatch(JSON.stringify(copied[2]), /secret remark|Harbour/);
  select(note + "edited", "Harbour");
  await assert.rejects(copy(), { code: "gone" });
  assert.equal(copied.length, 3);
});
