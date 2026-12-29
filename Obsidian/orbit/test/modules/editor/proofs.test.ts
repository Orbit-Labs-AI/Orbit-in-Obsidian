import assert from "node:assert/strict";
import { test } from "node:test";
import type { App } from "obsidian";
import type { OrbitField } from "../../../src/ui/rich-field/field.ts";
import { createDom } from "../../../../orbit-testkit/dom.mjs";
import { installObsidianStub } from "../../ui/rich-field/obsidian-stub.ts";
import { FakeClock, MemoryDraftStore, standInMergeThree } from "../../ui/rich-field/test-standins.ts";

installObsidianStub();

const { Component, MarkdownRenderer } = await import("obsidian");
const { Writings } = await import("../../../src/ui/rich-field/drafts.ts");
const { OrbitText } = await import("../../../src/ui/rich-field/text.ts");

function renderFixtureMarkdown(markdown: string, el: HTMLElement): void {
  const doc = el.ownerDocument;
  const lines = markdown.split("\n");
  let ul: HTMLUListElement | null = null;
  for (const line of lines) {
    const boxMatch = /^- \[([ xX])\] (.*)$/.exec(line);
    if (boxMatch) {
      if (!ul) {
        ul = doc.createElement("ul");
        ul.className = "contains-task-list";
        el.appendChild(ul);
      }
      const li = doc.createElement("li");
      li.className = "task-list-item";
      li.dataset["task"] = boxMatch[1]!;
      if (boxMatch[1] !== " ") li.classList.add("is-checked");
      const input = doc.createElement("input");
      input.type = "checkbox";
      input.className = "task-list-item-checkbox";
      input.checked = boxMatch[1] !== " ";
      li.appendChild(input);
      li.appendChild(doc.createTextNode(" " + boxMatch[2]!));
      ul.appendChild(li);
      continue;
    }
    ul = null;
    if (!line.trim()) continue;
    const p = doc.createElement("p");
    const tokens = line.split(/(\[\[[^\]]+\]\]|#[a-zA-Z0-9_-]+)/g);
    for (const part of tokens) {
      if (part.startsWith("[[") && part.endsWith("]]")) {
        const target = part.slice(2, -2);
        const a = doc.createElement("a");
        a.className = "internal-link";
        a.dataset["href"] = target;
        a.textContent = target;
        p.appendChild(a);
      } else if (part.startsWith("#") && part.length > 1) {
        const a = doc.createElement("a");
        a.className = "tag";
        a.textContent = part;
        p.appendChild(a);
      } else if (part) {
        p.appendChild(doc.createTextNode(part));
      }
    }
    el.appendChild(p);
  }
}

async function flush(): Promise<void> {
  for (let i = 0; i < 6; i += 1) await Promise.resolve();
  await new Promise(resolve => setTimeout(resolve, 10));
}

test("OrbitText renders links, tags and checkboxes interactively at rest, enters edit mode on click, and saves on blur", { tags: ["editor.edit-in-place"] }, async t => {
  const originalRender = MarkdownRenderer.render;
  MarkdownRenderer.render = async (_app: unknown, markdown: string, el: HTMLElement) => {
    renderFixtureMarkdown(markdown, el);
  };
  t.after(() => {
    MarkdownRenderer.render = originalRender;
  });

  const dom = createDom({ language: "en" });
  const win = dom.window as unknown as Window & typeof globalThis;
  const doc = win.document;
  const keys = [
    "window", "document", "Node", "Element", "HTMLElement", "MouseEvent", "FocusEvent",
    "MutationObserver", "requestAnimationFrame", "cancelAnimationFrame", "getComputedStyle", "Range", "Selection",
  ] as const;
  const g = globalThis as Record<string, unknown>;
  const w = win as unknown as Record<string, unknown>;
  const saved = new Map<string, { has: boolean; value: unknown }>();
  for (const k of keys) {
    saved.set(k, { has: Object.hasOwn(g, k), value: g[k] });
    if (w[k] !== undefined) g[k] = w[k];
  }
  if (!g["requestAnimationFrame"]) g["requestAnimationFrame"] = (fn: (t: number) => void) => setTimeout(() => fn(Date.now()), 0);
  if (!g["cancelAnimationFrame"]) g["cancelAnimationFrame"] = (id: ReturnType<typeof setTimeout>) => clearTimeout(id);
  t.after(() => {
    for (const [k, prev] of saved) {
      if (prev.has) g[k] = prev.value;
      else delete g[k];
    }
    dom.dispose?.();
  });

  const openedLinks: Array<{ href: string; source: string }> = [];
  const searchedTags: string[] = [];
  const tickedLog: Array<{ line: number; words: string; checked: boolean }> = [];
  const savedLog: string[] = [];

  const app = {
    keymap: { pushScope() {}, popScope() {} },
    vault: { getFileByPath: () => null },
    workspace: {
      openLinkText: async (href: string, source: string) => {
        openedLinks.push({ href, source });
      },
      trigger: () => {},
    },
    internalPlugins: {
      getEnabledPluginById: (id: string) =>
        id === "global-search"
          ? { openGlobalSearch: (query: string) => { searchedTags.push(query); } }
          : null,
    },
  } as unknown as App;

  const owner = new Component();
  owner.load();
  const clock = new FakeClock();
  const store = new MemoryDraftStore();
  const writings = new Writings(store, clock);
  const parent = doc.createElement("div");
  const outside = doc.createElement("button");
  outside.type = "button";
  outside.textContent = "Outside";
  doc.body.appendChild(parent);
  doc.body.appendChild(outside);

  let currentText = "Inspect [[Harbour]] with #tide\n\n- [ ] Check ropes\n- [ ] Log tide";
  let rev = 1;

  const textBox = new OrbitText(
    { app, owner },
    parent,
    {
      shape: "long",
      label: "Description",
      draft: ["task", "t1", "description"],
      note: () => "Notes/Harbour.md",
      base: { text: currentText, revision: `r${rev}` },
      onTick: async tick => {
        tickedLog.push({ line: tick.line, words: tick.words, checked: tick.checked });
        const lines = currentText.split("\n");
        const targetLine = lines[tick.line];
        assert.ok(targetLine !== undefined);
        lines[tick.line] = targetLine.replace(/^- \[[ xX]\] /, tick.checked ? "- [x] " : "- [ ] ");
        currentText = lines.join("\n");
        rev += 1;
        return { done: true, base: { text: currentText, revision: `r${rev}` } };
      },
      send: async next => {
        savedLog.push(next);
        currentText = next;
        rev += 1;
        return { done: true, base: { text: currentText, revision: `r${rev}` } };
      },
    },
    { triggers: [], writings, merge: standInMergeThree, clock },
  );
  t.after(() => {
    textBox.unload();
    owner.unload();
  });

  await textBox.ready;
  await flush();

  assert.equal(textBox.field, null, "starts in rendered mode");
  assert.equal(textBox.el.classList.contains("is-edited"), false);

  const link = textBox.el.querySelector<HTMLElement>("a.internal-link");
  assert.ok(link, "rendered internal link present");
  link.dispatchEvent(new win.MouseEvent("click", { bubbles: true, cancelable: true }));
  assert.deepEqual(openedLinks, [{ href: "Harbour", source: "Notes/Harbour.md" }]);
  assert.equal(textBox.field, null, "clicking link keeps rendered mode");

  const tag = textBox.el.querySelector<HTMLElement>("a.tag");
  assert.ok(tag, "rendered tag present");
  tag.dispatchEvent(new win.MouseEvent("click", { bubbles: true, cancelable: true }));
  assert.deepEqual(searchedTags, ["tag:#tide"]);
  assert.equal(textBox.field, null, "clicking tag keeps rendered mode");

  const boxes = textBox.el.querySelectorAll<HTMLInputElement>("input.task-list-item-checkbox");
  assert.equal(boxes.length, 2, "both rendered checkboxes present");
  boxes[0]!.click();
  await flush();
  assert.deepEqual(tickedLog, [{ line: 2, words: "Check ropes", checked: true }]);
  assert.equal(textBox.field, null, "ticking checkbox keeps rendered mode");
  assert.ok(currentText.includes("- [x] Check ropes"), "checkbox tick updated source");
  assert.ok(currentText.includes("- [ ] Log tide"), "second checkbox stayed unchecked");

  const prose = textBox.el.querySelector<HTMLElement>("p");
  assert.ok(prose, "rendered prose paragraph present");
  prose.dispatchEvent(new win.MouseEvent("click", { bubbles: true, cancelable: true }));
  await flush();
  const opened = (textBox as { field: OrbitField | null }).field;
  assert.ok(opened !== null, "clicking prose opens edit field in place");
  assert.equal(textBox.el.classList.contains("is-edited"), true);
  assert.equal(opened.text, currentText);

  const updated = currentText + "\n\nChecked pier lights.";
  opened.view.dispatch({
    changes: { from: 0, to: opened.view.state.doc.length, insert: updated },
    userEvent: "input.type",
  });

  textBox.el.dispatchEvent(new win.FocusEvent("focusout", { bubbles: true, relatedTarget: outside }));
  await flush();

  assert.deepEqual(savedLog, [updated]);
  assert.equal(textBox.field, null, "leaving the field saves and returns to rendered mode");
  assert.equal(textBox.el.classList.contains("is-edited"), false);
  assert.ok(textBox.el.textContent?.includes("Checked pier lights."), "rendered text shows saved words");
});
