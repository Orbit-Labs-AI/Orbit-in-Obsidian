import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  FolderMapParseError,
  folderMapMermaid,
  formatFolderMap,
  parseFolderMap,
  renderFolderMapSvg,
  validateFolderMap,
  type FolderNode,
  type FolderVaultLike,
} from "../../../src/shared/diagram/folder-map.ts";

function makeVault(tree: FolderNode, name = "TeamHub"): FolderVaultLike {
  const byPath = new Map<string, FolderNode>();
  const index = (node: FolderNode) => {
    byPath.set(node.path, node);
    for (const child of node.children ?? []) {
      if (child.children) index(child);
    }
  };
  index(tree);
  return {
    name,
    root: tree,
    get(path: string) {
      return byPath.get(path) ?? null;
    },
  };
}

const sampleTree: FolderNode = {
  path: "",
  name: "",
  children: [
    { path: "Company", name: "Company", children: [] },
    { path: "Product", name: "Product", children: [{ path: "Product/Spec", name: "Spec", children: [] }] },
    { path: "Memory", name: "Memory", children: [{ path: "Memory/Tasks", name: "Tasks", children: [] }] },
    { path: "Guides", name: "Guides", children: [{ path: "Guides/Intro", name: "Intro", children: [] }] },
    { path: "Tools", name: "Tools", children: [{ path: "Tools/Scripts", name: "Scripts", children: [] }] },
    { path: "Archive", name: "Archive", children: [] },
    { path: "私有", name: "私有", children: [] },
    { path: ".obsidian", name: ".obsidian", children: [] },
  ],
};

describe("folder map parsing, validation, Mermaid generation, and headless SVG", () => {
  test("reads Team, Personal and vocabulary.md folder map forms and writes the canonical form", { tags: ["diagram.folders"] }, () => {
    const team = parseFolderMap("root: Product\ndepth: 2\nagent: all\n# comment\n%% mermaid comment");
    assert.deepEqual(team, { title: "", root: "Product", depth: 2, agent: "all" });

    const personal = parseFolderMap("title: Vault Map\nstore: false");
    assert.deepEqual(personal, { title: "Vault Map", root: "", depth: Infinity, agent: "none" });

    const personalEq = parseFolderMap("title = My Vault\nshowStore = true");
    assert.deepEqual(personalEq, { title: "My Vault", root: "", depth: Infinity, agent: "top" });

    const vocab = parseFolderMap("folders: 仓库结构\nroot：Product\ndepth：all\nagent：top");
    assert.deepEqual(vocab, { title: "仓库结构", root: "Product", depth: Infinity, agent: "top" });

    const formatted = formatFolderMap({ title: "仓库结构", root: "Product", depth: 2, agent: "none" });
    assert.equal(formatted, "folders: 仓库结构\nroot: Product\ndepth: 2\nagent: none");
    assert.deepEqual(parseFolderMap(formatted), { title: "仓库结构", root: "Product", depth: 2, agent: "none" });
  });

  test("validates folder map lines with exact line, column, and reason", { tags: ["diagram.folders", "diagram.check"] }, () => {
    const vault = makeVault(sampleTree);
    const bad: readonly [string, number, RegExp][] = [
      ["root: MissingFolder", 1, /MissingFolder/],
      ["root: Archive", 1, /never mapped/i],
      ["root: 私有", 1, /never mapped/i],
      ["depth: 99", 1, /depth/i],
      ["depth: 0", 1, /depth/i],
      ["agent: maybe", 1, /agent/i],
      ["root: Memory\nagent: none", 2, /agent: none/i],
      ["unknown: value", 1, /unknown/i],
    ];
    for (const [src, expectedLine, pattern] of bad) {
      assert.throws(
        () => validateFolderMap(src, vault),
        err => {
          assert.ok(err instanceof FolderMapParseError, String(err));
          assert.equal(err.line, expectedLine);
          assert.ok(err.column >= 1);
          assert.match(err.message, pattern);
          return true;
        },
      );
    }
  });

  test("builds Mermaid flowchart respecting agent filter, Split View panes, and never-mapped folders", { tags: ["diagram.folders", "diagram.no-trace"] }, () => {
    const vault = makeVault(sampleTree);
    const labels = { upper: "Upper", middle: "Middle", agent: "Lower (Agent)" };

    const noneMermaid = folderMapMermaid(vault, parseFolderMap("agent: none"), null, labels);
    assert.match(noneMermaid, /"Product"/);
    assert.match(noneMermaid, /"Spec"/);
    assert.doesNotMatch(noneMermaid, /"Memory"/);
    assert.doesNotMatch(noneMermaid, /"Guides"/);
    assert.doesNotMatch(noneMermaid, /"Tools"/);
    assert.doesNotMatch(noneMermaid, /"Archive"/);
    assert.doesNotMatch(noneMermaid, /"私有"/);
    assert.doesNotMatch(noneMermaid, /"\.obsidian"/);

    const topMermaid = folderMapMermaid(vault, parseFolderMap("agent: top"), null, labels);
    assert.match(topMermaid, /"Memory"/);
    assert.doesNotMatch(topMermaid, /"Tasks"/);

    const split = {
      sectionOf: (p: string) => (p.startsWith("Memory") ? "agent" : "human"),
      paneFolders: () => ({ upper: ["Company"], middle: ["Product"], agent: ["Memory"] }),
      kindOf: (p: string) => (p === "Product" ? "project" : null),
    };
    const splitMermaid = folderMapMermaid(vault, parseFolderMap("depth: all"), split, labels);
    assert.match(splitMermaid, /subgraph g0\["Upper"\]/);
    assert.match(splitMermaid, /subgraph g1\["Middle"\]/);
    assert.match(splitMermaid, /subgraph g2\["Lower \(Agent\)"\]/);
    assert.match(splitMermaid, /classDef orbitKind stroke-dasharray: 4 3/);
  });

  test("renders headless SVG for folder map in light, dark, and print themes without a window", { tags: ["diagram.folders", "diagram.theme"] }, () => {
    const vault = makeVault(sampleTree);
    const light = renderFolderMapSvg(vault, parseFolderMap("title: Structure\nagent: top"), { theme: "light" });
    const dark = renderFolderMapSvg(vault, parseFolderMap("title: Structure\nagent: top"), { theme: "dark" });
    const paper = renderFolderMapSvg(vault, parseFolderMap("title: Structure\nagent: top"), { theme: "print" });

    assert.match(light.svg, /^<svg\b[^>]*xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
    assert.ok(light.svg.includes("Structure"));
    assert.ok(light.svg.includes("Product"));
    assert.ok(light.svg.includes("Memory"));
    assert.ok(!light.svg.includes("Archive"));
    assert.ok(!light.svg.includes("私有"));
    assert.notEqual(light.svg, dark.svg);
    assert.ok(paper.width > 100 && paper.height > 60);
  });
});
