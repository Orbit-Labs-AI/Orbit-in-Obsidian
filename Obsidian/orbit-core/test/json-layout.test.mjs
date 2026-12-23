import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { formatJson, obsidianText } = require("../storage/json-layout.js");
const again = text => formatJson(JSON.parse(text), text);

const CANVAS = [
  "{", '\t"nodes":[', '\t\t{"id":"1","type":"text","text":"a \\"b\\"\\nc"},', "\t\t{",
  '\t\t\t"id":"2",', '\t\t\t"type":"file",', '\t\t\t"styleAttributes":{},', '\t\t\t"ports":[1,2]', "\t\t}", "\t],",
  '\t"edges":[],', '\t"metadata":{', '\t\t"version":"1.0-1.0",', '\t\t"frontmatter":{}', "\t}", "}",
].join("\n");

test("a canvas is written in the rows that Obsidian writes: a card on one line, and more lines only for nested values", () => {
  assert.equal(again(CANVAS), CANVAS);
  assert.equal(again('{\n\t"nodes":[],\n\t"edges":[]\n}'), '{\n\t"nodes":[],\n\t"edges":[]\n}');
  assert.equal(formatJson({ nodes: [{ id: "1" }, { id: "2" }], edges: [] }, '{\n\t"nodes":[],\n\t"edges":[]\n}'), '{\n\t"nodes":[\n\t\t{"id":"1"},\n\t\t{"id":"2"}\n\t],\n\t"edges":[]\n}');
  assert.equal(again('{\n\t"metadata":{\n\t\t"frontmatter":{}\n\t},\n\t"nodes":[]\n}'), '{\n\t"metadata":{\n\t\t"frontmatter":{}\n\t},\n\t"nodes":[]\n}');
});

test("any other JSON keeps its own indentation, its single line and its last line end", () => {
  const value = { nodes: [{ id: "1" }], edges: [] };
  for (const step of [2, 4, "\t", 0]) for (const end of ["", "\n"]) {
    const text = JSON.stringify(value, null, step) + end;
    assert.equal(again(text), text);
  }
});

test("two texts of one canvas are the same in Obsidian's rows, whatever program wrote them; an empty canvas is no text, and what is no JSON stays as it is", () => {
  for (const step of [0, 2, "\t"]) assert.equal(obsidianText(JSON.stringify(JSON.parse(CANVAS), null, step)), CANVAS);
  for (const empty of ["", "{}", "{ }"]) assert.equal(obsidianText(empty), "");
  for (const broken of [CANVAS.slice(0, -5), "<<<<<<< ours", "null"]) assert.equal(obsidianText(broken), broken);
});
