import type { Change } from "../../../src/shared/markdown/tree.ts";

export const cut = (text: string, find: string, insert: string, nth = 0): Change => { let from = -1; for (let i = 0; i <= nth; i++) from = text.indexOf(find, from + 1); if (from < 0) throw new Error("no " + find); return { from, to: from + find.length, insert }; };

export const cases: [string, string, (t: string) => Change[]][] = [
  ["dead link: other name", "# Guide\n\nSee [[Habour]] and [[Tides]].\n\nMore text.\n", t => [cut(t, "Habour", "Harbour")]],
  ["dead link twice in one paragraph", "See [[Habour]], again [[Habour]].\n", t => [cut(t, "Habour", "Harbour", 1)]],
  ["dead heading link in a list in a quote", "> - one [[Harbour#Tidez|tides]]\n> - two [[Harbour#Tidez]]\n", t => [cut(t, "Tidez", "Tides", 1)]],
  ["dead link in a table cell", "| Place | Note |\n| --- | --- |\n| North | [[Habour\\|the harbour]] |\n| South | [[Habour]] |\n", t => [cut(t, "Habour", "Harbour", 1)]],
  ["duplicate id: second goes", "First thing. ^k3f9\n\nSecond thing. ^k3f9\n", t => [cut(t, " ^k3f9", "", 1)]],
  ["duplicate id on list items", "- First ^a1\n- Second ^a1\n- Third\n", t => [cut(t, " ^a1", "", 1)]],
  ["duplicate id below a table", "| a | b |\n| - | - |\n| 1 | 2 |\n\n^t1\n\nText ^t1\n", t => [cut(t, " ^t1", "")]],
  ["heading skip, whole branch", "# A\n\n#### B\n\ntext\n\n##### C\n\nmore\n\n## D\n", t => [cut(t, "#### B", "## B"), cut(t, "##### C", "### C")]],
  ["heading skip in one heading", "## A\n\n#### B\n\ntext\n", t => [cut(t, "#### B", "### B")]],
  ["open fence closed after its code", "Intro.\n\n```python\nprint(1)\n\n## Next\n\nWords.\n", t => [cut(t, "print(1)\n", "print(1)\n```\n")]],
  ["open fence at the very end", "Intro.\n\n```python\nprint(1)\n", t => [{ from: t.length, to: t.length, insert: "```\n" }]],
  ["open formula", "Before.\n\n$$\nE = mc^2\n\nAfter this.\n", t => [cut(t, "mc^2\n", "mc^2\n$$\n")]],
  ["open comment", "Before.\n\n%% hidden\n\nAfter this.\n", t => [cut(t, "hidden", "hidden %%")]],
  ["missing cells", "| a | b | c |\n| - | - | - |\n| 1 | 2 |\n| 3 | 4 | 5 |\n", t => [cut(t, "| 1 | 2 |", "| 1 | 2 |  |")]],
  ["extra cells: the head grows", "| a | b |\n| - | - |\n| 1 | 2 | 3 |\n| 4 | 5 |\n", t => [cut(t, "| a | b |", "| a | b |  |"), cut(t, "| - | - |", "| - | - | - |"), cut(t, "| 4 | 5 |", "| 4 | 5 |  |")]],
  ["conflict: keep the first", "# Plan\n\nBefore.\n\n<<<<<<< HEAD\nWe meet on Monday.\n=======\nWe meet on Tuesday.\n>>>>>>> main\n\nAfter.\n", t => [cut(t, "<<<<<<< HEAD\n", ""), cut(t, "=======\nWe meet on Tuesday.\n>>>>>>> main\n", "")]],
  ["conflict: keep both", "# Plan\n\n<<<<<<< HEAD\n- one\n- two\n=======\n- one\n- three\n>>>>>>> main\n\nAfter.\n", t => [cut(t, "<<<<<<< HEAD\n", ""), cut(t, "=======\n", ""), cut(t, ">>>>>>> main\n", "")]],
  ["conflict in a list", "- a\n<<<<<<< HEAD\n- b\n=======\n- c\n>>>>>>> main\n- d\n", t => [cut(t, "<<<<<<< HEAD\n", ""), cut(t, "=======\n- c\n>>>>>>> main\n", "")]],
  ["conflict with a base", "x\n\n<<<<<<< a\none\n||||||| base\nzero\n=======\ntwo\n>>>>>>> b\n\ny\n", t => [cut(t, "<<<<<<< a\n", ""), cut(t, "||||||| base\nzero\n=======\ntwo\n>>>>>>> b\n", "")]],
  ["a line of an orbit block", "Text.\n\n```orbit\nchart: Birds\nshwo: Dunlin\nby: month\n```\n", t => [cut(t, "shwo:", "show:")]],
  ["two repairs in one paragraph at once", "See [[Habour]] and [[Tidez]].\n", t => [cut(t, "Habour", "Harbour"), cut(t, "Tidez", "Tides")]],
  ["conflict in the properties", "---\n<<<<<<< HEAD\ntags: a\n=======\ntags: b\n>>>>>>> main\n---\n\nText.\n", t => [cut(t, "<<<<<<< HEAD\n", ""), cut(t, "=======\ntags: b\n>>>>>>> main\n", "")]],
];
