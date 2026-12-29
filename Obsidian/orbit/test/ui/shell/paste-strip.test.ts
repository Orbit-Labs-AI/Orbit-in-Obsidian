import assert from "node:assert/strict";
import { test } from "node:test";
import { history, undo } from "@codemirror/commands";
import { EditorSelection, EditorState, type TransactionSpec } from "@codemirror/state";
import { EditorView, runScopeHandlers, ViewPlugin } from "@codemirror/view";
import { createCardPasting } from "../../../src/modules/card/paste.ts";
import type { PastedAt, PasteOffer } from "../../../src/ui/host.ts";
import { openLayer } from "../../../src/ui/layers.ts";
import { createPastingExtension, PastingRegistry } from "../../../src/ui/note-layer/pasting.ts";
import { openPasteStrip } from "../../../src/ui/shell/paste-strip.ts";
import { domHost } from "../dom-host.ts";
import { styles } from "../kit/serve.ts";


const dummyPlugin = ViewPlugin.fromClass(class {});
const viewPluginFacet = (dummyPlugin.extension as unknown as [{ facet: Parameters<EditorState["facet"]>[0] }])[0].facet;

function makeClipboardEvent(plain: string, html = "", files: readonly unknown[] = []): ClipboardEvent {
  let prevented = false;
  return {
    get defaultPrevented() { return prevented; },
    preventDefault() { prevented = true; },
    clipboardData: {
      files,
      getData(type: string) {
        if (type === "text/plain") return plain;
        if (type === "text/html") return html;
        return "";
      },
    },
  } as unknown as ClipboardEvent;
}

function makeFakeEditor(
  env: ReturnType<typeof domHost>,
  registry: PastingRegistry,
  doc: string,
  pos: number,
  path: string | null = "Note.md",
) {
  const editorEl = env.dom.document.createElement("div");
  editorEl.tabIndex = 0;
  editorEl.setAttribute("contenteditable", "true");
  env.dom.document.body.appendChild(editorEl);
  editorEl.focus();

  const ext = createPastingExtension({
    host: env.host,
    registry,
    pathOf: () => path,
    openStrip: (_view, place, session, onClosed) => openPasteStrip(env.host, place, session, onClosed),
  });

  let state = EditorState.create({
    doc,
    selection: EditorSelection.cursor(pos),
    extensions: [history(), ext],
  });

  const plugins: { value: { update?(u: unknown): void; destroy?(): void } }[] = [];
  const view = {
    get state() { return state; },
    dom: editorEl,
    contentDOM: editorEl,
    focus: () => editorEl.focus(),
    coordsAtPos: () => ({ left: 40, top: 80, right: 200, bottom: 100 }),
    domAtPos: () => ({ node: editorEl, offset: 0 }),
    dispatch(spec: TransactionSpec) {
      const prev = state;
      const tr = state.update(spec);
      state = tr.state;
      const update = {
        view,
        startState: prev,
        state,
        changes: tr.changes,
        docChanged: tr.docChanged,
        selectionSet: Boolean(tr.selection),
        transactions: [tr],
      };
      for (const p of plugins) p.value.update?.(update);
    },
  };

  type PluginSpecEntry = {
    readonly plugin: {
      create?(v: unknown): { update?(u: unknown): void; destroy?(): void };
      domEventHandlers?: { paste?: (e: ClipboardEvent, v: unknown) => boolean };
    };
  };
  const specs = state.facet(viewPluginFacet) as readonly PluginSpecEntry[];
  for (const { plugin } of specs) {
    if (typeof plugin?.create === "function") plugins.push({ value: plugin.create(view) });
  }

  const paste = (plain: string, html = "") => {
    const event = makeClipboardEvent(plain, html);
    let handled = false;
    for (const { plugin } of specs) {
      if (plugin.domEventHandlers?.paste?.(event, view)) {
        handled = true;
        break;
      }
    }
    if (!handled && !event.defaultPrevented) {
      const head = state.selection.main.head;
      view.dispatch({
        changes: { from: head, to: head, insert: plain },
        selection: EditorSelection.cursor(head + plain.length),
        userEvent: "input.paste",
      });
    }
    return { handled, event };
  };

  const destroy = () => {
    for (const p of plugins) p.value.destroy?.();
    editorEl.remove();
  };

  return { view, editorEl, paste, destroy, get doc() { return state.doc.toString(); } };
}

function withDoc<T>(env: ReturnType<typeof domHost>, run: () => T): T {
  const prev = globalThis.document;
  (globalThis as unknown as { document: Document }).document = env.dom.document;
  try {
    return run();
  } finally {
    (globalThis as unknown as { document: Document }).document = prev;
  }
}

test("Alt+ArrowDown opens the current offer for keyboard selection, undo and Escape back to the caret", { tags: ["card.paste"] }, () => {
  const env = domHost();
  try {
    withDoc(env, () => {
      const registry = new PastingRegistry();
      registry.register(createCardPasting({ enabled: () => true }));
      const ed = makeFakeEditor(env, registry, "", 0);
      const doc = env.dom.document;
      const enter = () => runScopeHandlers(ed.view as unknown as EditorView, { key: "ArrowDown", altKey: true } as KeyboardEvent, "editor");
      const key = (key: string) => doc.activeElement!.dispatchEvent(new env.win.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
      const active = () => doc.activeElement?.getAttribute("data-offer");
      try {
        assert.equal(enter(), false);
        ed.paste("https://arxiv.org/abs/2401.00001");
        const card = ed.doc;
        assert.equal(enter(), true);
        assert.equal(doc.activeElement?.getAttribute("data-current"), "true");
        const strip = doc.querySelector(".orbit-paste-strip")!;
        assert.equal(doc.getElementById(strip.getAttribute("aria-labelledby")!)?.textContent, "Paste as");
        assert.equal(strip.getAttribute("aria-keyshortcuts"), "Alt+ArrowDown");
        key("End");
        assert.equal(active(), "card.paste.plain");
        key("Home");
        key("ArrowLeft");
        assert.equal(active(), "card.paste.plain");
        key("Home");
        key("ArrowRight");
        assert.equal(active(), "card.paste.short");
        assert.deepEqual([...doc.querySelectorAll<HTMLButtonElement>(".orbit-paste-strip-offer")].map(b => b.tabIndex), [-1, 0, -1]);
        key("Enter");
        assert.equal(ed.doc, '[arxiv.org · 2401.00001](https://arxiv.org/abs/2401.00001)');
        assert.equal(enter(), false);
        assert.equal(undo(ed.view as unknown as EditorView), true);
        assert.equal(ed.doc, card);
        ed.view.dispatch({ changes: { from: 0, to: ed.doc.length, insert: "" }, selection: EditorSelection.cursor(0) });
        ed.paste("https://example.org/");
        enter();
        key("End");
        key(" ");
        assert.equal(ed.doc, "https://example.org/");
        ed.view.dispatch({ changes: { from: 0, to: ed.doc.length, insert: "" }, selection: EditorSelection.cursor(0) });
        ed.paste("https://example.org/again");
        enter();
        key("Escape");
        assert.equal(enter(), false);
        assert.ok(doc.activeElement === ed.editorEl);
        assert.equal(ed.view.state.selection.main.head, ed.doc.length);
      } finally {
        ed.destroy();
      }
    });
  } finally {
    env.dispose();
  }
});

test("a paste in a composer anchors below the Send row, while a note stays at the pasted line", { tags: ["card.paste"] }, () => {
  const env = domHost();
  try {
    withDoc(env, () => {
      const registry = new PastingRegistry();
      registry.register(createCardPasting({ enabled: () => true }));
      for (const inComposer of [false, true]) {
        const ed = makeFakeEditor(env, registry, "", 0, inComposer ? null : "Note.md");
        const container = env.dom.document.createElement("div");
        if (inComposer) container.className = "orbit-composer";
        container.getBoundingClientRect = () => ({ left: 20, top: 40, right: 320, bottom: 180, width: 300, height: 140, x: 20, y: 40, toJSON() {} });
        env.dom.document.body.appendChild(container);
        container.appendChild(ed.editorEl);
        try {
          ed.paste("https://example.org/");
          const layer = env.dom.document.querySelector<HTMLElement>(".orbit-paste-strip")!.closest<HTMLElement>(".orbit-layer")!;
          assert.equal(layer.style.top, inComposer ? "184px" : "104px");
          env.pressKey("Escape");
        } finally {
          ed.destroy();
          container.remove();
        }
      }
    });
  } finally {
    env.dispose();
  }
});

test("paste strip renders offers without stealing focus, highlights active form, swaps to plain address in one undo step, and keeps touch targets >= 44px", { tags: ["card.paste"] }, () => {
  const env = domHost();
  try {
    withDoc(env, () => {
      const registry = new PastingRegistry(err => env.errors.push(err));
      registry.register(createCardPasting({ enabled: () => true }));
      const ed = makeFakeEditor(env, registry, "", 0, "Notes/Read.md");
      try {
        const res = ed.paste("https://arxiv.org/abs/2401.00001");
        assert.equal(res.handled, true);
        assert.equal(ed.doc, '[arxiv.org · 2401.00001](https://arxiv.org/abs/2401.00001 "card")');
        assert.equal(env.dom.document.activeElement, ed.editorEl, "opening paste strip must not steal focus from editor");

        const buttons = [...env.dom.document.querySelectorAll<HTMLButtonElement>(".orbit-paste-strip-offer")];
        assert.deepEqual(
          buttons.map(b => [b.dataset.offer, b.dataset.current ?? "", b.textContent]),
          [
            ["card.paste.card", "true", "Link card"],
            ["card.paste.short", "", "Short link"],
            ["card.paste.plain", "", "Plain address"],
          ],
        );
        assert.deepEqual(buttons.map(b => b.tabIndex), [0, -1, -1]);

        const plainBtn = buttons[2]!;
        const mdEvent = new env.win.MouseEvent("mousedown", { bubbles: true, cancelable: true });
        plainBtn.dispatchEvent(mdEvent);
        assert.equal(mdEvent.defaultPrevented, true, "mousedown on strip button prevents focus steal");
        plainBtn.click();

        assert.equal(ed.doc, "https://arxiv.org/abs/2401.00001");
        assert.equal(env.dom.document.activeElement, ed.editorEl, "clicking strip button keeps editor focus");
        assert.equal(env.dom.document.querySelector(".orbit-paste-strip"), null, "strip dismisses after pressing an offer");

        undo(ed.view as unknown as Parameters<typeof undo>[0]);
        assert.equal(ed.doc, '[arxiv.org · 2401.00001](https://arxiv.org/abs/2401.00001 "card")', "first undo reverts replace to pasted card");
        undo(ed.view as unknown as Parameters<typeof undo>[0]);
        assert.equal(ed.doc, "", "second undo reverts entire paste in one step");
      } finally {
        ed.destroy();
      }
    });

    const css = styles();
    assert.match(css, /\.orbit-paste-strip-offer\s*\{[^}]*min-block-size:\s*var\(--orbit-target\)/, "paste strip buttons use --orbit-target min-block-size");
    assert.match(css, /@media\s*\(hover:\s*none\)[\s\S]*--orbit-target:\s*max\(44px/, "touch media sets --orbit-target to >= 44px");
    assert.match(css, /@media\s*\(hover:\s*none\)\s*\{\s*\.orbit-paste-strip-offer\s*\{\s*min-inline-size:\s*var\(--orbit-target\)/, "touch media enforces 44px min-inline-size on strip buttons");
  } finally {
    env.dispose();
  }
});

test("paste strip dismisses on Escape (without closing parent dialog), typing on, leaving the line, and outside click", { tags: ["card.paste"] }, () => {
  const env = domHost();
  try {
    withDoc(env, () => {
      const registry = new PastingRegistry(err => env.errors.push(err));
      registry.register(createCardPasting({ enabled: () => true }));
      const dialog = openLayer(env.ground, env.life, { kind: "dialog", draw: () => "Parent dialog" })!;
      assert.equal(dialog.open, true);

      const ed = makeFakeEditor(env, registry, "Line 1\n\nLine 3", 7, null);
      try {
        ed.paste("https://example.com/a");
        assert.ok(env.dom.document.querySelector(".orbit-paste-strip"), "strip opens after paste");

        assert.equal(env.pressKey("Escape"), true, "Escape handled by layer stack");
        assert.equal(env.dom.document.querySelector(".orbit-paste-strip"), null, "Escape closes paste strip");
        assert.equal(dialog.open, true, "Escape on paste strip must not close parent dialog");

        ed.view.dispatch({ changes: { from: 7, to: ed.doc.indexOf("\nLine 3"), insert: "" }, selection: EditorSelection.cursor(7) });
        ed.paste("https://example.com/b");
        assert.ok(env.dom.document.querySelector(".orbit-paste-strip"));
        const endPos = ed.view.state.selection.main.head;
        ed.view.dispatch({ changes: { from: endPos, to: endPos, insert: "x" }, selection: EditorSelection.cursor(endPos + 1), userEvent: "input.type" });
        assert.equal(env.dom.document.querySelector(".orbit-paste-strip"), null, "typing on dismisses paste strip");

        ed.view.dispatch({ changes: { from: 7, to: ed.doc.indexOf("\nLine 3"), insert: "" }, selection: EditorSelection.cursor(7) });
        ed.paste("https://example.com/c");
        assert.ok(env.dom.document.querySelector(".orbit-paste-strip"));
        ed.view.dispatch({ selection: EditorSelection.cursor(0), userEvent: "select" });
        assert.equal(env.dom.document.querySelector(".orbit-paste-strip"), null, "leaving the line dismisses paste strip");

        ed.view.dispatch({ changes: { from: 7, to: ed.doc.indexOf("\nLine 3"), insert: "" }, selection: EditorSelection.cursor(7) });
        ed.paste("https://example.com/d");
        assert.ok(env.dom.document.querySelector(".orbit-paste-strip"));
        const outside = env.dom.document.createElement("div");
        env.dom.document.body.appendChild(outside);
        outside.dispatchEvent(new env.win.Event("pointerdown", { bubbles: true }));
        assert.equal(env.dom.document.querySelector(".orbit-paste-strip"), null, "clicking outside editor dismisses paste strip");
        outside.remove();
      } finally {
        ed.destroy();
      }
      dialog.close("done");
    });
  } finally {
    env.dispose();
  }
});

test("offers-only paste opens strip on default insert, combines multiple modules, lets offer dialogs outlive strip, and reports errors", { tags: ["card.paste"] }, async () => {
  const env = domHost();
  try {
    await withDoc(env, async () => {
      (env.host.language as unknown as { value: "zh" | "en" }).value = "zh";
      const registry = new PastingRegistry(err => env.errors.push(err));
      registry.register(createCardPasting({ enabled: () => false }));

      const stateBox: { openedByOffer: ReturnType<typeof openLayer>; capturedAt: PastedAt | null } = {
        openedByOffer: null,
        capturedAt: null,
      };
      const citeOffer: PasteOffer = {
        id: "cite.paper",
        label: ["引用这篇论文", "Cite this paper"],
        icon: "book-open",
        order: 40,
        onPress(at, from) {
          stateBox.capturedAt = at;
          stateBox.openedByOffer = openLayer(from.ground, from.life, {
            kind: "popover",
            anchor: from.at,
            spot: from.spot,
            draw: () => "Cite chooser",
          });
          at.replace("[@whale2026]");
        },
      };
      registry.register({ offers: () => [citeOffer] });

      const ed = makeFakeEditor(env, registry, "", 0, "Notes/Paper.md");
      try {
        const res = ed.paste("https://arxiv.org/abs/2401.00001");
        assert.equal(res.handled, false, "offers-only paste lets default paste run");
        assert.equal(ed.doc, "https://arxiv.org/abs/2401.00001");

        const buttons = [...env.dom.document.querySelectorAll<HTMLButtonElement>(".orbit-paste-strip-offer")];
        assert.deepEqual(
          buttons.map(b => [b.dataset.offer, b.dataset.current ?? "", b.textContent]),
          [
            ["card.paste.card", "", "链接卡片"],
            ["card.paste.short", "", "短链接"],
            ["card.paste.plain", "true", "原来的网址"],
            ["cite.paper", "", "引用这篇论文"],
          ],
        );

        buttons[3]!.click();
        assert.equal(ed.doc, "[@whale2026]");
        assert.equal(stateBox.capturedAt?.path, "Notes/Paper.md");
        assert.equal(stateBox.capturedAt?.isAlone, true);
        assert.equal(env.dom.document.querySelector(".orbit-paste-strip"), null);
        assert.equal(stateBox.openedByOffer?.open, true, "popover opened by offer survives strip dismissal");
        stateBox.openedByOffer?.close("done");
      } finally {
        ed.destroy();
      }

      const errRegistry = new PastingRegistry(err => env.errors.push(err));
      errRegistry.register({
        offers: () => [
          {
            id: "sync.fail",
            label: ["同步失败", "Sync fail"],
            icon: "alert-triangle",
            onPress() { throw new Error("sync-boom"); },
          },
          {
            id: "async.fail",
            label: ["异步失败", "Async fail"],
            icon: "alert-triangle",
            async onPress() { throw new Error("async-boom"); },
          },
        ],
      });
      const ed2 = makeFakeEditor(env, errRegistry, "", 0, null);
      try {
        ed2.paste("https://example.com");
        env.dom.document.querySelector<HTMLButtonElement>('[data-offer="sync.fail"]')!.click();
        assert.equal(env.dom.document.querySelector(".orbit-paste-strip"), null);
        assert.equal(env.errors.length, 1);

        ed2.view.dispatch({ changes: { from: 0, to: ed2.doc.length, insert: "" }, selection: EditorSelection.cursor(0) });
        ed2.paste("https://example.com");
        env.dom.document.querySelector<HTMLButtonElement>('[data-offer="async.fail"]')!.click();
        await new Promise(resolve => setTimeout(resolve, 0));
        assert.equal(env.errors.length, 2);
      } finally {
        ed2.destroy();
      }
    });
  } finally {
    env.dispose();
  }
});

test("field paste with path: null formats standalone card and in-sentence short link even when note paths are skipped", { tags: ["card.paste"] }, () => {
  const env = domHost();
  try {
    withDoc(env, () => {
      const registry = new PastingRegistry(err => env.errors.push(err));
      registry.register(createCardPasting({
        enabled: () => true,
        skipped: () => true,
      }));
      const ed = makeFakeEditor(env, registry, "", 0, null);
      try {
        assert.equal(ed.paste("https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian").handled, true);
        assert.equal(
          ed.doc,
          '[Orbit-Labs-AI/Orbit-in-Obsidian](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian "card")',
        );
        assert.ok(env.dom.document.querySelector(".orbit-paste-strip"));
        env.dom.document.querySelector<HTMLButtonElement>('[data-offer="card.paste.plain"]')!.click();
        assert.equal(ed.view.state.doc.toString(), "https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian");

        ed.view.dispatch({ changes: { from: 0, to: ed.view.state.doc.length, insert: "See " }, selection: EditorSelection.cursor(4) });
        assert.equal(ed.paste("https://example.com/doc").handled, true);
        assert.equal(ed.doc, "See [example.com · doc](https://example.com/doc)");
      } finally {
        ed.destroy();
      }
    });
  } finally {
    env.dispose();
  }
});
