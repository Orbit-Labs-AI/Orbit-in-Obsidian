import { serviceScene } from "./helpers-service.mjs";

const LIST = /^- /;

function blocksOf(text) {
  const blocks = [];
  let from = null;
  const lines = text.split("\n");
  for (let line = 0; line <= lines.length; line++) {
    if (lines[line]) from ??= line;
    else if (from !== null) {
      blocks.push({ html: lines.slice(from, line).join("\n"), from, to: line - 1 });
      from = null;
    }
  }
  return blocks;
}

function fill(el, source) {
  if (LIST.test(source)) {
    const list = el.createEl("ul");
    for (const line of source.split("\n")) list.createEl("li", { text: line.replace(LIST, "") });
  } else el.createEl("p", { text: source });
}

export function readingPage(host, { container, path, text, top = 0 }) {
  const { dom, obsidian, postProcessors } = host, owner = new obsidian.Component(), sizer = container.createDiv("markdown-preview-sizer"), children = new Set();
  let sections = [], waiting = text, drawn = "";
  const sectionOf = el => sections.find(section => section.el.contains(el)) || null;
  const context = {
    docId: "page", sourcePath: path,
    addChild: child => { children.add(child); owner.addChild(child); },
    getSectionInfo: el => { const found = sectionOf(el); return found ? { text: drawn, lineStart: found.from, lineEnd: found.to } : null; },
  };
  owner.load();
  const page = {
    get sections() { return sections; },
    get text() { return waiting; },
    set(next) { waiting = next; },
    draw(next = waiting) {
      const old = sections, fresh = [];
      sections = [];
      for (const block of blocksOf(next)) {
        let section = old.find(entry => entry.html === block.html && !sections.includes(entry));
        if (!section) fresh.push(section = { html: block.html, el: container.ownerDocument.createElement("div") });
        sections.push(Object.assign(section, block));
      }
      waiting = drawn = next;
      page.show();
      for (const { el, html } of fresh) {
        fill(el, html);
        for (const run of postProcessors) run(el, context);
      }
      for (const child of children) if (!sectionOf(child.containerEl) && children.delete(child)) owner.removeChild(child);
    },
    show(count = sections.length) {
      const wanted = sections.slice(0, count).map(section => section.el);
      for (const el of [...sizer.children]) if (!wanted.includes(el)) el.remove();
      wanted.forEach((el, index) => { if (sizer.children[index] !== el) sizer.insertBefore(el, sizer.children[index] || null); });
      let at = top;
      for (const { el, from, to } of sections) {
        const height = (to - from + 1) * 20;
        dom.place(el, { left: 40, width: 600, top: at, height });
        at += height + 20;
      }
    },
    section: words => sections.find(({ html }) => html.includes(words)),
    sectionAtHeight: y => sections.find(({ el }) => { const box = el.getBoundingClientRect(); return y >= box.top - 1 && y <= box.bottom + 1; })?.html ?? null,
    close: () => owner.unload(),
  };
  return page;
}

export async function readingScene(t, { path, text, shown }) {
  const scene = await serviceScene(t, { [path]: text }), { host, app, vault, clock, plugin, api } = scene, file = vault.getFileByPath(path), { doc, dom } = host;
  const leaf = app.workspace.getLeaf("tab");
  await leaf.openFile(file, { state: { mode: "preview" } });
  app.workspace.setActiveLeaf(leaf);
  const { previewMode } = leaf.view, scroller = previewMode.containerEl;
  scroller.textContent = "";
  dom.place(scroller, { left: 0, top: 0, width: 1200, height: 700 });
  const page = readingPage(host, { container: scroller, path, text });
  host.cleanup.push(() => page.close());
  Object.assign(previewMode, { get: () => page.text, set: next => page.set(next) });
  const settle = async () => { await clock.settle(); await clock.advance(300); };
  page.draw();
  page.show(shown);
  plugin.scheduleBubbles();
  await settle();
  const run = async id => { app.commands.executeCommandById("orbit-comments:" + id); await settle(); };
  const taken = () => {
    const open = plugin.composers(), found = open.map(({ capture: { anchor } }) => (anchor.kind === "range" ? anchor.quote : anchor.kind));
    for (const composer of open) composer.close();
    return found.length ? found.join(" and ") : null;
  };
  const notices = () => host.notices.map(notice => notice.messageEl.textContent);
  return Object.assign(scene, {
    leaf, page, scroller, settle, notices, run, taken,
    async change(next, { drawn = true } = {}) {
      await scene.pull([[["M", path, next]]]);
      if (drawn) page.draw();
      await settle();
    },
    select(words) { this.selectIn(page, words); },
    selectIn(shown, words) {
      const node = shown.section(words).el.querySelector("p").firstChild, selection = doc.getSelection(), range = doc.createRange();
      range.setStart(node, 0);
      range.setEnd(node, node.length);
      selection.removeAllRanges();
      selection.addRange(range);
      doc.dispatchEvent(new doc.defaultView.Event("pointerup"));
    },
    async comment(words) {
      this.select(words);
      await run("comment-selection");
      return taken();
    },
    button: words => page.section(words).el.querySelector(".orbit-comments-passage"),
    async press(words) {
      this.button(words).click();
      await settle();
      return taken();
    },
    async commentOn(words) {
      const now = await vault.read(file), from = now.indexOf(words);
      const { documentHash } = api.comments.document(path), anchor = await api.comments.capture({ path, expectedHash: documentHash, from, to: from + words.length });
      const { id } = await clock.until(api.comments.add({ topicKind: "document", anchor, text: "Is this right?", expectedSourceHash: documentHash, expectedTopicHeads: [] }));
      plugin.scheduleBubbles();
      await settle();
      return id;
    },
    async choose(words) {
      const { PointerEvent } = doc.defaultView, node = page.section(words).el.querySelector("p"), at = { bubbles: true, cancelable: true, button: 0, clientX: 60, clientY: node.getBoundingClientRect().top + 5 };
      node.dispatchEvent(new PointerEvent("pointerdown", at));
      doc.defaultView.dispatchEvent(new PointerEvent("pointerup", at));
      await settle();
    },
    boxed() {
      const box = scroller.querySelector(".orbit-comments-structure-box.is-selected"), top = /translate\([^,]+, (-?[\d.]+)px\)/.exec(box?.style.transform || "");
      return !box || box.hidden || !top ? null : page.sectionAtHeight(Number(top[1]) + 4);
    },
    marked: () => [...new Set([...doc.querySelectorAll(".orbit-comment-reading-line")].map(line => page.sectionAtHeight(parseFloat(line.style.top))))],
    cards: () => [...scroller.querySelectorAll(".orbit-comments-note")].filter(card => !card.hidden).map(card => page.sectionAtHeight(parseFloat(card.style.getPropertyValue("--orbit-comments-note-top")))),
  });
}
