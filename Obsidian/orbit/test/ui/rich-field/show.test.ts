import assert from "node:assert/strict";
import { test } from "node:test";
import { installObsidianStub } from "./obsidian-stub.ts";

installObsidianStub();

const { parse } = await import("../../../src/shared/markdown/parser.ts");
const { SAFE_BREAK } = await import("../../../src/ui/rich-field/safe-markdown.ts");
const {
  boxesIn,
  configureCheckboxes,
  gaps,
  handleCheckboxTick,
  needsLineLeader,
  prepareLineSource,
  stripHtmlCommentBlocks,
} = await import("../../../src/ui/rich-field/show.ts");
import type { Tick } from "../../../src/ui/rich-field/types.ts";

test("needsLineLeader and prepareLineSource keep inline math and tags working at position 0 while blocking Markdown block leaders (B3.2)", { tags: ["editor.line-field"] }, () => {
  assert.equal(needsLineLeader("$e^x$ text"), false);
  assert.equal(needsLineLeader("#sample text"), false);
  assert.equal(needsLineLeader("#中文标签 text"), false);
  assert.equal(needsLineLeader("#a/b/c text"), false);
  assert.equal(needsLineLeader("**bold** start"), false);
  assert.equal(needsLineLeader("*italic* start"), false);
  assert.equal(needsLineLeader("`code` start"), false);
  assert.equal(needsLineLeader("[[使用说明]] start"), false);

  assert.equal(prepareLineSource("$e^x$ text"), "$e^x$ text");
  assert.equal(prepareLineSource("#sample text"), "#sample text");

  for (const block of [
    "# 1 in the list",
    "## Heading",
    "#",
    "- not a list",
    "* star item",
    "+ plus item",
    "- [ ] no box",
    "1. first of all",
    "2) second",
    "> not a quote",
    "> [!note] callout",
    "---",
    "***",
    "___",
    "```js",
    "~~~",
    "    indented",
    "\ttabbed",
    "[ref]: https://example.com",
    "[^1]: footnote",
  ]) {
    assert.equal(needsLineLeader(block), true, `expected leader guard for: ${block}`);
  }
  assert.equal(prepareLineSource("# 1 in the list"), SAFE_BREAK + "# 1 in the list");
  assert.equal(prepareLineSource("first\n  second\nthird"), "first second third");
});

test("boxesIn uses src/shared/markdown and ignores 4-space indented code, HTML comments, Obsidian comments, and fenced code (V5)", () => {
  const indented = "Paragraph\n\n    - [ ] code box\n\n- [ ] real box";
  const htmlComment = "<!--\n- [ ] comment box\n-->\n\n- [ ] real box";
  const obsComment = "%%\n- [ ] hidden box\n%%\n\n- [ ] real box";
  const fenced = "```md\n- [ ] fenced box\n```\n\n- [ ] real box";

  for (const sample of [indented, htmlComment, obsComment, fenced]) {
    const found = boxesIn(sample);
    assert.equal(found.length, 1);
    assert.equal(found[0]?.line, 4);
    assert.equal(found[0]?.words, "real box");
    assert.equal(found[0]?.checked, false);
    assert.equal(sample[found[0]!.markAt], " ");
  }

  const rich = [
    "To do:",
    "",
    "- [ ] first **bold**",
    "- [x] second",
    "  - [ ] nested child",
    "> - [ ] quoted box",
    "> [!note] Title",
    "> - [X] callout box",
    "1. [ ] ordered item",
  ].join("\n");
  const found = boxesIn(rich);
  assert.deepEqual(
    found.map(({ line, words, checked, mark }) => ({ line, words, checked, mark })),
    [
      { line: 2, words: "first **bold**", checked: false, mark: " " },
      { line: 3, words: "second", checked: true, mark: "x" },
      { line: 4, words: "nested child", checked: false, mark: " " },
      { line: 5, words: "quoted box", checked: false, mark: " " },
      { line: 7, words: "callout box", checked: true, mark: "X" },
      { line: 8, words: "ordered item", checked: false, mark: " " },
    ],
  );
  for (const entry of found) {
    assert.equal(rich[entry.markAt], entry.mark);
  }
});

test("gaps computes exact blank-line counts between visible root blocks via src/shared/markdown", () => {
  assert.deepEqual(gaps("Single paragraph."), []);
  assert.deepEqual(gaps("First.\n\nSecond.\n\n\nThird."), [1, 2]);
  assert.deepEqual(gaps("Before the list:\n- one\n- two\n\nAfter it."), [0, 1]);
  assert.deepEqual(gaps("## Heading\nImmediate body\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\nAfter."), [0, 1, 1]);
  assert.deepEqual(gaps("First\n\n<!--\ncomment\n-->\n\nSecond"), [5]);
  assert.deepEqual(gaps("Body [a]\n\n[a]: https://example.com"), []);
});

test("stripHtmlCommentBlocks removes HTML comments without touching code blocks or trailing HTML tags", () => {
  const withBox = "<!--\n- [ ] comment box\n-->\n\n- [ ] real box";
  const stripped = stripHtmlCommentBlocks(withBox);
  assert.equal(stripped.includes("- [ ] comment box"), false);
  assert.equal(stripped.includes("- [ ] real box"), true);

  const trailingTag = "<!-- note --><script>alert(1)</script>";
  assert.equal(stripHtmlCommentBlocks(trailingTag), "<script>alert(1)</script>");

  const inFence = "```html\n<!-- keep me -->\n```";
  assert.equal(stripHtmlCommentBlocks(inFence), inFence);
});

test("boxesIn matches parse() item blocks across 200 randomized Markdown documents", () => {
  let seed = 0x5f3759df;
  const next = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
  const pick = <T,>(arr: readonly T[]): T => arr[Math.floor(next() * arr.length)]!;
  const chunks = [
    "Paragraph line.",
    "- [ ] unchecked task",
    "- [x] checked task",
    "1. [ ] ordered task",
    "> - [ ] quoted task",
    "    - [ ] indented code fake",
    "```\n- [ ] fenced fake\n```",
    "<!--\n- [ ] html comment fake\n-->",
    "%%\n- [ ] obsidian comment fake\n%%",
    "## Heading",
    "| a | b |\n| - | - |\n| 1 | 2 |",
  ];
  for (let i = 0; i < 200; i++) {
    const count = 2 + Math.floor(next() * 7);
    const doc = Array.from({ length: count }, () => pick(chunks)).join("\n\n");
    const tree = parse(doc);
    let expected = 0;
    for (const block of tree.blocks()) {
      if (block.kind === "item" && block.checkbox !== null) expected++;
    }
    const found = boxesIn(doc);
    assert.equal(found.length, expected);
    for (const entry of found) {
      assert.equal(doc[entry.markAt], entry.mark);
      assert.equal(entry.checked, entry.mark !== " ");
    }
  }
});

test("configureCheckboxes and handleCheckboxTick enforce read-only without onTick and hand ticks to caller with revert on refusal", { tags: ["editor.edit-in-place"] }, async () => {
  function makeCheckbox(checked: boolean) {
    const attrs = new Map<string, string>();
    const classes = new Set<string>();
    const liClasses = new Set<string>(checked ? ["is-checked"] : []);
    const li = {
      dataset: { task: checked ? "x" : " " } as Record<string, string>,
      classList: {
        toggle(cls: string, force?: boolean) {
          if (force) liClasses.add(cls);
          else liClasses.delete(cls);
        },
        contains(cls: string) {
          return liClasses.has(cls);
        },
      },
    };
    return {
      checked,
      disabled: false,
      tabIndex: 0,
      isConnected: true,
      attributes: attrs,
      classes,
      li,
      setAttribute(name: string, val: string) {
        attrs.set(name, val);
      },
      removeAttribute(name: string) {
        attrs.delete(name);
      },
      classList: {
        add(c: string) {
          classes.add(c);
        },
        remove(c: string) {
          classes.delete(c);
        },
      },
      closest(sel: string) {
        if (sel === "li") return li;
        return null;
      },
    };
  }

  const box0 = makeCheckbox(false);
  const box1 = makeCheckbox(true);
  const container = {
    contains: () => false,
    querySelectorAll: () => [box0, box1],
  } as unknown as HTMLElement;

  configureCheckboxes(container, false);
  assert.equal(box0.disabled, true);
  assert.equal(box0.tabIndex, -1);
  assert.equal(box0.attributes.get("aria-disabled"), "true");
  assert.equal(box0.classes.has("is-readonly"), true);

  configureCheckboxes(container, true);
  assert.equal(box0.disabled, false);
  assert.equal(box0.attributes.has("aria-disabled"), false);
  assert.equal(box0.classes.has("is-readonly"), false);

  const source = "Intro\n\n    - [ ] fake\n\n- [ ] first item\n- [x] second item";
  const ticks: Tick[] = [];
  const errors: string[] = [];
  const results: Array<{ base?: { text: string; revision: string }; text?: string }> = [];
  let release!: (val: { readonly failed: string } | { readonly done: true; readonly text: string }) => void;

  box0.checked = true;
  const fakeEvent = { type: "click", isTrusted: true } as unknown as Event;
  const accepted = handleCheckboxTick(box0 as unknown as HTMLInputElement, fakeEvent, {
    el: container,
    text: () => source,
    onTick: tick => {
      ticks.push(tick);
      return new Promise(resolve => {
        release = resolve;
      });
    },
    onResult: res => results.push(res),
    onError: reason => errors.push(reason),
    onClearError: () => {},
  });

  assert.equal(accepted, true);
  assert.equal(box0.disabled, true);
  assert.equal(box0.attributes.get("aria-busy"), "true");
  assert.equal(ticks.length, 1);
  assert.equal(ticks[0]?.line, 4);
  assert.equal(ticks[0]?.words, "first item");
  assert.equal(ticks[0]?.checked, true);
  assert.equal(ticks[0]?.event, fakeEvent);

  release({ failed: "Permission denied" });
  await new Promise(resolve => setTimeout(resolve, 0));

  assert.equal(box0.checked, false);
  assert.equal(box0.disabled, false);
  assert.equal(box0.attributes.has("aria-busy"), false);
  assert.equal(box0.li.classList.contains("is-checked"), false);
  assert.deepEqual(errors, ["Permission denied"]);
  assert.deepEqual(results, []);
});
