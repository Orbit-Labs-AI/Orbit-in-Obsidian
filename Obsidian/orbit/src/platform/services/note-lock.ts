import { Compartment, EditorState, Prec, Transaction, type Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import type { App, MarkdownView } from "obsidian";
import type { LockPane, NoteLock } from "../../contracts/access.ts";
import { onNoteEditor } from "../../ui/note-layer/index.ts";

type Page = MarkdownView & {
  readonly inlineTitleEl?: HTMLElement;
  readonly metadataEditor?: { readonly containerEl?: HTMLElement };
};

const editorOf = (page: Page) => {
  const cm = (page.editor as unknown as { cm?: EditorView } | undefined)?.cm;
  return cm && page.containerEl.contains(cm.contentDOM) ? cm : undefined;
};

const open: Extension = [];

function follow(page: Page, path: string, cm: EditorView | undefined, slot: Compartment, shown: (pane: LockPane) => () => void) {
  const root = page.contentEl, win = root.ownerDocument.defaultView!;
  let locked = false, composing = !!cm?.composing, frame: number | undefined;
  const held = new Map<HTMLElement, { name: string; was: string | null }>();
  const protect = (el: HTMLElement | null | undefined, name: string, value: string) => {
    if (!el) return;
    if (!held.has(el)) held.set(el, { name, was: el.getAttribute(name) });
    if (el.getAttribute(name) !== value) el.setAttribute(name, value);
  };
  const fields = () => {
    if (!locked || composing) return;
    protect(page.inlineTitleEl ?? root.querySelector<HTMLElement>(".inline-title"), "contenteditable", "false");
    protect(page.metadataEditor?.containerEl ?? root.querySelector<HTMLElement>(".metadata-container"), "inert", "");
  };
  const observer = new win.MutationObserver(fields);
  const closed: Extension = [
    Prec.highest(EditorState.readOnly.of(true)),
    EditorView.editable.of(false),
    EditorView.contentAttributes.of({ tabindex: "0", "aria-readonly": "true" }),
    EditorState.changeFilter.of(tr => !tr.docChanged || page.file?.path !== path || tr.isUserEvent("orbit.mirror") ||
      !!tr.annotation(Transaction.remote) || (!tr.annotation(Transaction.userEvent) && tr.newDoc.toString() === page.data)),
  ];
  const apply = () => {
    if (locked && composing) return;
    if (cm) {
      const current = slot.get(cm.state), next = locked ? closed : open;
      if (current !== undefined && current !== next && cm.dom.isConnected) cm.dispatch({ effects: slot.reconfigure(next) });
    }
    if (locked) {
      fields();
      observer.observe(root, { subtree: true, childList: true, attributeFilter: ["contenteditable", "inert"] });
    } else {
      observer.disconnect();
      for (const [el, { name, was }] of held) {
        if (was === null) el.removeAttribute(name);
        else el.setAttribute(name, was);
      }
      held.clear();
    }
  };
  const begin = () => {
    if (frame !== undefined) win.cancelAnimationFrame(frame);
    frame = undefined;
    composing = true;
  };
  const finish = () => {
    if (!composing || frame !== undefined) return;
    frame = win.requestAnimationFrame(() => {
      frame = undefined;
      composing = false;
      apply();
    });
  };
  root.addEventListener("compositionstart", begin, true);
  root.addEventListener("compositionend", finish, true);
  root.addEventListener("focusout", finish, true);
  const stop = shown({ path: () => path, lock(on) { locked = on; apply(); } });
  return { path, cm, apply, end() {
    stop();
    root.removeEventListener("compositionstart", begin, true);
    root.removeEventListener("compositionend", finish, true);
    root.removeEventListener("focusout", finish, true);
    if (frame !== undefined) win.cancelAnimationFrame(frame);
    locked = false;
    apply();
  } };
}

export function createNoteLock(app: App, install: (extension: Extension) => void): NoteLock {
  const slot = new Compartment();
  install(slot.of(open));
  return { watch(shown) {
    const pages = new Map<Page, ReturnType<typeof follow>>();
    let active = true, queued = false;
    const refresh = () => {
      queued = false;
      if (!active) return;
      const gone = new Set(pages.keys());
      app.workspace.iterateAllLeaves(({ view }) => {
        if (view.getViewType() !== "markdown") return;
        const page = view as Page, path = page.file?.path;
        if (!path || !page.contentEl?.ownerDocument.defaultView) return;
        gone.delete(page);
        const prior = pages.get(page), cm = editorOf(page);
        if (prior && prior.path === path && prior.cm === cm) prior.apply();
        else {
          prior?.end();
          pages.set(page, follow(page, path, cm, slot, shown));
        }
      });
      for (const page of gone) {
        pages.get(page)!.end();
        pages.delete(page);
      }
    };
    const schedule = () => {
      if (queued || !active) return;
      queued = true;
      void Promise.resolve().then(refresh);
    };
    const stopEditors = onNoteEditor(schedule, schedule);
    const refs = [
      app.workspace.on("file-open", schedule), app.workspace.on("layout-change", schedule),
      app.workspace.on("active-leaf-change", schedule), app.workspace.on("window-open", schedule),
      app.workspace.on("window-close", schedule),
    ];
    const renamed = app.vault.on("rename", schedule);
    app.workspace.onLayoutReady(schedule);
    refresh();
    return () => {
      active = false;
      stopEditors();
      for (const ref of refs) app.workspace.offref(ref);
      app.vault.offref(renamed);
      for (const page of pages.values()) page.end();
      pages.clear();
    };
  } };
}
