import { Compartment, EditorState, Prec, Transaction, type Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import type { App, MarkdownView } from "obsidian";
import type { LockPane, NoteLock } from "../../contracts/access.ts";

type Page = MarkdownView & {
  readonly editor: MarkdownView["editor"] & { readonly cm?: EditorView };
  readonly inlineTitleEl?: HTMLElement;
  readonly metadataEditor?: { readonly containerEl?: HTMLElement };
};

const editorOf = (page: Page) => {
  const cm = page.editor?.cm;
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

function hints(root: HTMLElement, hint: (path: string) => string | null) {
  let clear = () => {};
  const end = () => { clear(); clear = () => {}; };
  const show = (event: Event) => {
    end();
    const row = (event.target as Element | null)?.closest?.<HTMLElement>(".nav-folder-title[data-path], .nav-file-title[data-path]");
    const text = row && hint(row.dataset.path!);
    if (!row || !text) return;
    const title = row.getAttribute("title"), description = row.getAttribute("aria-description");
    row.setAttribute("title", text);
    row.setAttribute("aria-description", text);
    clear = () => {
      for (const [name, prior] of [["title", title], ["aria-description", description]] as const) {
        if (row.getAttribute(name) !== text) continue;
        if (prior === null) row.removeAttribute(name);
        else row.setAttribute(name, prior);
      }
    };
  };
  const events = { pointerover: show, focusin: show, pointerout: end, focusout: end };
  for (const [name, listener] of Object.entries(events)) root.addEventListener(name, listener, true);
  return () => {
    end();
    for (const [name, listener] of Object.entries(events)) root.removeEventListener(name, listener, true);
  };
}

export function createNoteLock(app: App, install: (extension: Extension) => void, watchEditors?: (refresh: () => void) => () => void): NoteLock {
  const slot = new Compartment();
  install(slot.of(open));
  return { watch(shown, hint) {
    const explorers = new Map<HTMLElement, () => void>();
    const pages = new Map<Page, ReturnType<typeof follow>>();
    let active = true, queued = false;
    const refresh = () => {
      queued = false;
      if (!active) return;
      const gone = new Set(pages.keys()), absent = new Set(explorers.keys());
      app.workspace.iterateAllLeaves(({ view }) => {
        if (hint && view.getViewType() === "file-explorer") {
          const root = view.containerEl;
          absent.delete(root);
          if (!explorers.has(root)) explorers.set(root, hints(root, hint));
        }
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
      for (const root of absent) { explorers.get(root)!(); explorers.delete(root); }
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
    const stopEditors = watchEditors?.(schedule);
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
      stopEditors?.();
      for (const ref of refs) app.workspace.offref(ref);
      app.vault.offref(renamed);
      for (const page of pages.values()) page.end();
      pages.clear();
      for (const stop of explorers.values()) stop();
      explorers.clear();
    };
  } };
}
