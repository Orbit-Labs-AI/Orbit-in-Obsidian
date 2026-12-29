import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { signal } from "@preact/signals";
import { createElement } from "preact";
import type { FieldsService, MarkdownHandle, ShowOptions } from "../../src/contracts/editor.ts";
import { withoutMarks } from "../../src/shared/markdown/plain.ts";
import { h } from "../../src/ui/component.ts";
import { entryName, type EntryLayout } from "../../src/ui/entry-grid.ts";
import { mount } from "../../src/ui/mount.ts";
import { Answers } from "../../src/ui/parts/answers/answers.ts";
import { written } from "../../src/ui/written.ts";
import { domHost } from "./dom-host.ts";

function stand(t: TestContext) {
  const env = domHost(), { document } = env.win, root = document.createElement("div");
  document.body.append(root);
  t.after(env.dispose);
  const shown: { readonly options: ShowOptions; readonly el: HTMLElement }[] = [];
  const service: FieldsService = () => ({
    field() { throw new Error("unused"); }, composer() { throw new Error("unused"); }, text() { throw new Error("unused"); },
    show(parent, options) {
      const el = document.createElement("div");
      el.className = "orbit-shown markdown-rendered";
      if (options.text.includes("[[")) {
        const link = document.createElement("a");
        link.className = "internal-link";
        link.setAttribute("href", "Note");
        link.textContent = "Note";
        el.append(link);
      } else el.textContent = options.text;
      parent.append(el);
      shown.push({ options, el });
      return { unload() {}, async update() {} } satisfies MarkdownHandle;
    },
  });
  const writing = signal<FieldsService | null>(service);
  return { ...env, root, shown, host: { ...env.host, writing }, bare: env.host };
}

const asked = (shown: { readonly options: ShowOptions }[]) => shown.map(one => [one.options.text, one.options.shape]);

test("the words of an answer and the points for and against it are drawn in one line by the drawing of comments and messages", { tags: ["ui.formatted-words"] }, t => {
  const { host, root, shown } = stand(t);
  mount(host, root, () => h(Answers, { label: ["选项", "Answers"], chosen: [], answers: [{
    id: "git", words: ["用 **Git** 记 [历史](https://example.org/history) 和 `代码`", "Use **Git** for [history](https://example.org/history) and `code`"],
    points: [{ side: "for", words: ["*快*", "*fast*"] }, { side: "against", words: ["要学 [[笔记]]", "one has to learn [[Note]]"] }],
  }] }));
  assert.deepEqual(asked(shown), [["Use **Git** for [history](https://example.org/history) and `code`", "line"], ["*fast*", "line"], ["one has to learn [[Note]]", "line"]]);
});

test("the name of a row is drawn in one line where the list says its names are formatted, and stays text where it does not", { tags: ["ui.formatted-words"] }, t => {
  const { host, win, shown } = stand(t), row = { id: "1" }, say = (words: readonly [string, string]) => words[1];
  const how = (formatted: boolean, title?: () => string): EntryLayout => ({ name: () => "Ask [[Note]] about `code`", facts: [], picks: false, formatted, ...title && { title } });
  const draw = (layout: EntryLayout) => {
    const root = win.document.createElement("div");
    win.document.body.append(root);
    mount(host, root, () => createElement("div", null, ...entryName(row, layout, say, host)));
    return root;
  };
  assert.deepEqual([shown.length, draw(how(false)).textContent], [0, "Ask [[Note]] about `code`"]);
  draw(how(true));
  assert.deepEqual(asked(shown), [["Ask [[Note]] about `code`", "line"]]);
  draw(how(true, () => "Ask [[Note]] again"));
  assert.deepEqual(asked(shown), [["Ask [[Note]] about `code`", "line"], ["Ask [[Note]] again", "line"]]);
});

test("a link in words that are only shown is never pressed", { tags: ["ui.formatted-words"] }, t => {
  const { win, host, root } = stand(t);
  let pressed = 0;
  root.addEventListener("click", () => { pressed++; });
  mount(host, root, () => written("See [[Note]]", host));
  const link = root.querySelector("a")!, event = new win.MouseEvent("click", { bubbles: true, cancelable: true });
  link.dispatchEvent(event);
  assert.deepEqual([pressed, event.defaultPrevented, link.isConnected], [0, true, true]);
});

test("where only plain text is possible the marks are left out", { tags: ["ui.formatted-words"] }, t => {
  const { bare, root } = stand(t);
  mount(bare, root, () => written("Use **Git** for [history](https://example.org/history) and `code`", bare));
  assert.equal(root.textContent, "Use Git for history and code");
  assert.equal(withoutMarks("a **b** *c* `d` [[E]] [f](g)"), "a b c d E f");
  assert.equal(withoutMarks("plain words only"), "plain words only");
});
