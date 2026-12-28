import assert from "node:assert/strict";
import { test } from "node:test";
import { StreamLanguage, syntaxTree } from "@codemirror/language";
import { EditorState, Text } from "@codemirror/state";
import { installObsidianStub } from "./obsidian-stub.ts";

installObsidianStub();

const { isInsideCodeFence, markdownParser, plainContinuesEnter } = await import(
  "../../../src/ui/rich-field/plain.ts"
);

function tokenNames(doc: string, inlineOnly: boolean): string[] {
  const state = EditorState.create({
    doc,
    extensions: [StreamLanguage.define(markdownParser(inlineOnly))],
  });
  const names: string[] = [];
  syntaxTree(state).iterate({
    enter(node) {
      if (node.name !== "Document") names.push(node.name);
    },
  });
  return names;
}

test("markdownParser(true) keeps # 1, - item, > quote and fences inline while still styling inline marks", () => {
  assert.equal(tokenNames("# 1", true).some(name => name.includes("heading")), false);
  assert.equal(tokenNames("# 1", false).some(name => name.includes("heading")), true);

  assert.equal(tokenNames("- item", true).includes("list"), false);
  assert.equal(tokenNames("- item", false).includes("list"), true);

  assert.equal(tokenNames("> quote", true).includes("quote"), false);
  assert.equal(tokenNames("> quote", false).includes("quote"), true);

  assert.equal(tokenNames("~~~js\nconst a = 1;", true).includes("monospace"), false);
  assert.equal(tokenNames("~~~js\nconst a = 1;", false).includes("monospace"), true);

  const inlineStyled = tokenNames("**bold** $x^2$ [[note]] #tag", true);
  assert.equal(inlineStyled.includes("strong"), true);
  assert.equal(inlineStyled.includes("number"), true);
  assert.equal(inlineStyled.includes("link"), true);
  assert.equal(inlineStyled.includes("labelName"), true);
});

test("isInsideCodeFence tracks backtick and tilde fences including unclosed fences and ignores shorter closers", () => {
  const unclosed = Text.of(["intro", "```js", "const a = 1;"]);
  assert.equal(isInsideCodeFence(unclosed, 1), false);
  assert.equal(isInsideCodeFence(unclosed, 2), true);
  assert.equal(isInsideCodeFence(unclosed, 3), true);

  const closed = Text.of(["```js", "const a = 1;", "```", "after"]);
  assert.equal(isInsideCodeFence(closed, 2), true);
  assert.equal(isInsideCodeFence(closed, 3), false);
  assert.equal(isInsideCodeFence(closed, 4), false);

  const longer = Text.of(["~~~~md", "```", "~~~", "still inside", "~~~~", "outside"]);
  assert.equal(isInsideCodeFence(longer, 2), true);
  assert.equal(isInsideCodeFence(longer, 3), true);
  assert.equal(isInsideCodeFence(longer, 4), true);
  assert.equal(isInsideCodeFence(longer, 5), false);
  assert.equal(isInsideCodeFence(longer, 6), false);
});

test("plainContinuesEnter continues Enter in lists, tables, code fences, and multi-line selections, and submits on prose", () => {
  const atEnd = (doc: string) => EditorState.create({ doc, selection: { anchor: doc.length } });

  assert.equal(plainContinuesEnter(atEnd("plain chat message")), false);
  assert.equal(plainContinuesEnter(atEnd("- item one")), true);
  assert.equal(plainContinuesEnter(atEnd("1. numbered")), true);
  assert.equal(plainContinuesEnter(atEnd("  - [ ] task")), true);
  assert.equal(plainContinuesEnter(atEnd("| a | b |")), true);
  assert.equal(plainContinuesEnter(atEnd("  | 1 | 2 |")), true);
  assert.equal(plainContinuesEnter(atEnd("```js\nconst a = 1;")), true);
  assert.equal(plainContinuesEnter(atEnd("```js\nconst a = 1;\n```\ndone")), false);

  const multiLineSel = EditorState.create({
    doc: "line one\nline two",
    selection: { anchor: 2, head: 12 },
  });
  assert.equal(plainContinuesEnter(multiLineSel), true);
});
