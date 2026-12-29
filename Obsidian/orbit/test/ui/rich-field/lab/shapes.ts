import { OTHERS, sleep, type LabHost, type Reporter } from "./harness.ts";

export const setup = {};

interface LabWindow {
  app: {
    vault: { getFileByPath(p: string): unknown };
    workspace: {
      getLeaf(newLeaf: boolean): { openFile(file: unknown, state: unknown): Promise<void> };
      openLinkText(link: string, source: string, newLeaf?: unknown): Promise<void>;
      on(name: string, cb: (data: { linktext: string }) => void): unknown;
      offref(ref: unknown): void;
    };
    commands: { executeCommandById(id: string): void };
    internalPlugins: {
      getEnabledPluginById(id: string): { openGlobalSearch(q: string): void };
    };
  };
  __lab: {
    open(options: Record<string, unknown>): number;
    close(id: number): void;
    show(parent: HTMLElement, text: string, note?: string): { unload(): void; el: HTMLElement };
    shownLine(parent: HTMLElement, text: string, note?: string): { unload(): void; el: HTMLElement };
    held: Array<{
      readonly modal: { readonly modalEl: HTMLElement };
      readonly field: {
        text: string;
        focus(): void;
        readonly el: HTMLElement;
        readonly view: {
          readonly contentDOM: HTMLElement;
          readonly scrollDOM: HTMLElement;
          readonly hasFocus: boolean;
          readonly state: { readonly selection: { readonly main: { readonly head: number } } };
          coordsAtPos(pos: number): { top: number; bottom: number; left: number; right: number } | null;
        };
      } | null;
      readonly box?: {
        readonly el: HTMLElement;
        readonly field: {
          readonly text: string;
          readonly view: {
            readonly hasFocus: boolean;
            readonly state: { readonly selection: { readonly main: { readonly head: number } } };
            coordsAtPos(pos: number): { top: number; bottom: number; left: number; right: number } | null;
          };
        } | null;
      };
      readonly log: unknown[];
    }>;
  };
  __v10xss?: number;
}

export async function run(lab: LabHost, { check, note }: Reporter): Promise<void> {
  await lab.eval(async (path: string) => {
    const w = globalThis as unknown as LabWindow;
    await w.app.workspace
      .getLeaf(false)
      .openFile(w.app.vault.getFileByPath(path), { state: { mode: "source", source: false } });
    return true;
  }, OTHERS);

  let id = -1;
  const open = async (options: Record<string, unknown> = {}): Promise<number> => {
    id = await lab.eval(
      (opts: Record<string, unknown>) => (globalThis as unknown as LabWindow).__lab.open(opts),
      { note: OTHERS, ...options },
    );
    return id;
  };
  const focus = () =>
    lab.eval((i: number) => {
      (globalThis as unknown as LabWindow).__lab.held[i]!.field!.focus();
      return true;
    }, id);
  const get = () => lab.eval((i: number) => (globalThis as unknown as LabWindow).__lab.held[i]!.field!.text, id);
  const set = (text: string) =>
    lab.eval(
      (i: number, value: string) => {
        const field = (globalThis as unknown as LabWindow).__lab.held[i]!.field!;
        field.text = value;
        field.focus();
        return true;
      },
      id,
      text,
    );
  const close = () =>
    lab.eval((i: number) => {
      (globalThis as unknown as LabWindow).__lab.close(i);
      return true;
    }, id);
  const count = (selector: string) =>
    lab.eval(
      (i: number, sel: string) =>
        (globalThis as unknown as LabWindow).__lab.held[i]!.field!.el.querySelectorAll(sel).length,
      id,
      selector,
    );
  const height = () =>
    lab.eval((i: number) => {
      const { el, view } = (globalThis as unknown as LabWindow).__lab.held[i]!.field!;
      return {
        field: Math.round(el.getBoundingClientRect().height),
        text: Math.round(view.contentDOM.getBoundingClientRect().height),
        scrolls: view.scrollDOM.scrollHeight > view.scrollDOM.clientHeight + 1,
      };
    }, id);
  const paste = (text: string) =>
    lab.eval((value: string) => {
      const data = new DataTransfer();
      data.setData("text/plain", value);
      document.activeElement?.dispatchEvent(
        new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
      );
      return true;
    }, text);

  await open({ shape: "line", text: "" });
  await focus();
  await lab.type("one");
  await lab.enter();
  check(
    "line: Enter sends and makes no second line",
    (await get()) === "one"
      && (await lab.eval((i: number) => (globalThis as unknown as LabWindow).__lab.held[i]!.log.join(), id))
        === "submit",
    await get(),
  );
  await set("");
  await paste("first\n  second\nthird");
  await sleep(80);
  check("line: pasted lines become one", (await get()) === "first second third", await get());

  const literal: Record<string, number> = {};
  for (const text of ["# 1 in the list", "- not a list", "1. first of all", "> not a quote", "---", "- [ ] no box"]) {
    await set(`${text} and x`);
    await sleep(40);
    literal[text] = await count(
      ".HyperMD-header, .HyperMD-list-line, .HyperMD-quote, .cm-hr, .hr, .task-list-item-checkbox, .list-bullet",
    );
  }
  check("line: signs of blocks stay words", Object.values(literal).every(found => !found), literal);

  await set("see [[使用说明]] and $e^x$ by @陈一 **now** end");
  await sleep(250);
  const inline = {
    link: await count(".cm-hmd-internal-link"),
    formula: await count("mjx-container, .math"),
    bold: await count(".cm-strong"),
  };
  check("line: links, formulas and marks of words are drawn", Object.values(inline).every(Boolean), inline);

  await set("title");
  await lab.letter("l", { mod: true });
  await sleep(60);
  check("line: the shortcut for a list does nothing", (await get()) === "title", await get());
  await lab.eval(() => {
    (globalThis as unknown as LabWindow).app.commands.executeCommandById("editor:insert-table");
    return true;
  });
  await sleep(60);
  check("line: a command that needs lines does nothing", (await get()) === "title", await get());
  await set("");
  await lab.type("/");
  await sleep(200);
  const menu = await lab.suggestions(20);
  await lab.escape();
  check(
    "line: / offers only what fits into a line",
    (menu?.length ?? 0) > 4 && !(menu ?? []).some(item => /heading|list|table|callout|quote/i.test(item)),
    menu,
  );
  await set("short");
  const low = await height();
  await set("a long title that goes on and on ".repeat(8));
  await sleep(60);
  const high = await height();
  check("line: a long title wraps and stays readable", high.field > low.field * 1.8 && !high.scrolls, { low, high });
  await close();

  const shown = await lab.eval(async () => {
    const w = globalThis as unknown as LabWindow;
    const place = document.body.createDiv();
    const out: Record<string, { blocks: number; text: string; drawn: number }> = {};
    for (const text of [
      "# 1 in the list",
      "- not a list",
      "> not a quote",
      "---",
      "see [[使用说明]] and $e^x$ **now**",
    ]) {
      const each = place.createDiv();
      const one = w.__lab.shownLine(each, text);
      await new Promise(resolve => setTimeout(resolve, 140));
      out[text] = {
        blocks: each.querySelectorAll("h1,ul,ol,blockquote,hr").length,
        text: each.textContent ?? "",
        drawn: each.querySelectorAll("a.internal-link, mjx-container, strong").length,
      };
      one.unload();
    }
    place.remove();
    return out;
  });
  const lastShown = Object.values(shown).at(-1);
  check(
    "line: the same when nobody edits it",
    Object.values(shown).every(({ blocks }) => !blocks)
      && shown["# 1 in the list"]?.text === "# 1 in the list"
      && lastShown?.drawn === 3,
    shown,
  );

  const b32AndV10 = await lab.eval(async () => {
    const w = globalThis as unknown as LabWindow;
    delete w.__v10xss;
    const place = document.body.createDiv();
    const cases: Record<string, string> = {
      mathStart: "$e^x$ text",
      tagStart: "#sample text",
      zhTagStart: "#中文标签 text",
      h1Line: "<h1>Title</h1> and **bold**",
      xssLine: '<div>block</div><script>window.__v10xss=1</script><img src=x onerror="window.__v10xss=2">',
    };
    const res: Record<string, unknown> = {};
    for (const [k, text] of Object.entries(cases)) {
      const each = place.createDiv();
      const one = w.__lab.shownLine(each, text);
      await new Promise(resolve => setTimeout(resolve, 180));
      res[k] = {
        math: each.querySelectorAll("mjx-container, .math").length,
        tag: each.querySelectorAll("a.tag").length,
        blocks: each.querySelectorAll("h1,h2,h3,h4,h5,h6,ul,ol,blockquote,hr,table,pre,script,iframe").length,
        divsInsideShown: each.querySelectorAll(".orbit-shown div").length,
        strong: each.querySelectorAll("strong").length,
        text: each.textContent ?? "",
      };
      one.unload();
    }
    const xss = w.__v10xss ?? 0;
    place.remove();
    return { res, xss };
  });
  const b32 = b32AndV10.res as Record<string, { math: number; tag: number; blocks: number; divsInsideShown: number; strong: number; text: string }>;
  check(
    "line at rest: formulas and tags at position 0 render as math and tags (B3.2)",
    (b32["mathStart"]?.math ?? 0) > 0
      && (b32["tagStart"]?.tag ?? 0) > 0
      && (b32["zhTagStart"]?.tag ?? 0) > 0,
    b32,
  );
  check(
    "line at rest: block HTML and XSS vectors are escaped and flattened with zero block tags (V10)",
    b32AndV10.xss === 0
      && (b32["h1Line"]?.blocks ?? 1) === 0
      && (b32["h1Line"]?.strong ?? 0) === 1
      && (b32["xssLine"]?.blocks ?? 1) === 0
      && (b32["xssLine"]?.divsInsideShown ?? 1) === 0,
    b32AndV10,
  );

  await open({ text: "" });
  await focus();
  const steps: Record<number, { field: number; text: number; scrolls: boolean }> = {};
  for (const lines of [1, 3, 6, 12, 60]) {
    await set(Array.from({ length: lines }, (_, n) => `line ${n + 1}`).join("\n"));
    await sleep(80);
    steps[lines] = await height();
  }
  check(
    "short: three lines at rest, grows with the text, then scrolls",
    steps[1]!.field === steps[3]!.field
      && steps[6]!.field > steps[3]!.field
      && steps[12]!.field > steps[6]!.field
      && steps[60]!.scrolls
      && !steps[12]!.scrolls,
    steps,
  );
  await lab.type("\nlast");
  await sleep(80);
  const caret = await lab.eval((i: number) => {
    const { view } = (globalThis as unknown as LabWindow).__lab.held[i]!.field!;
    const at = view.coordsAtPos(view.state.selection.main.head)!;
    const box = view.scrollDOM.getBoundingClientRect();
    return at.bottom <= box.bottom + 1 && at.top >= box.top - 1;
  }, id);
  check("short: the caret stays in sight while it scrolls", caret);
  await close();

  await open({ shape: "long", text: "words\n".repeat(80), height: "420px", width: "560px" });
  await focus();
  await sleep(80);
  const atHeights: Record<number, { field: number; text: number; scrolls: boolean }> = {};
  atHeights[420] = await height();
  for (const size of [640, 300]) {
    await lab.eval(
      (i: number, h: number) => {
        (globalThis as unknown as LabWindow).__lab.held[i]!.modal.modalEl.style.height = `${h}px`;
        return true;
      },
      id,
      size,
    );
    await sleep(150);
    atHeights[size] = await height();
  }
  const rows = await lab.eval(
    (i: number) =>
      (globalThis as unknown as LabWindow).__lab.held[i]!.field!.view.contentDOM.querySelectorAll(".cm-line").length,
    id,
  );
  check(
    "long: fills its place and follows the dialog",
    atHeights[640]!.field - atHeights[420]!.field > 200
      && atHeights[420]!.field - atHeights[300]!.field > 100
      && atHeights[640]!.scrolls,
    atHeights,
  );
  check("long: draws the lines that came into sight", rows >= 10, rows);
  await close();

  const hundred = await lab.eval(async () => {
    const w = globalThis as unknown as LabWindow;
    const place = document.body.createDiv();
    const text = "A comment with **weight**, a [[使用说明]] and a second sentence.\n\nAnother paragraph 中文。";
    const begin = performance.now();
    const all = Array.from({ length: 100 }, () => w.__lab.show(place, text));
    await new Promise(resolve => setTimeout(resolve, 0));
    const ms = performance.now() - begin;
    await new Promise(resolve => setTimeout(resolve, 400));
    const seen = {
      editors: place.querySelectorAll(".cm-editor").length,
      nodes: place.querySelectorAll("*").length / 100,
      ms: Math.round(ms),
      drawn: place.querySelectorAll("strong").length,
    };
    for (const each of all) each.unload();
    place.remove();
    return seen;
  });
  check("a hundred comments cost no editor", hundred.editors === 0 && hundred.drawn === 100, hundred);

  const rests = await lab.eval(async (path: string) => {
    const w = globalThis as unknown as LabWindow;
    const { app } = w;
    const place = document.body.createDiv();
    const hovered: string[] = [];
    const searched: string[] = [];
    const opened: string[] = [];
    const all = w.__lab.show(place, "See [[使用说明]] and #sample.\n\n- [ ] not mine\n\n![[图片]]", path);
    await new Promise(resolve => setTimeout(resolve, 500));
    const search = app.internalPlugins.getEnabledPluginById("global-search");
    const { openGlobalSearch } = search;
    const { openLinkText } = app.workspace;
    const ref = app.workspace.on("hover-link", ({ linktext }) => hovered.push(linktext));
    search.openGlobalSearch = (query: string) => searched.push(query);
    app.workspace.openLinkText = (link: string) => {
      opened.push(link);
      return Promise.resolve();
    };
    const el = <T extends Element>(sel: string) => place.querySelector<T>(sel);
    const click = (sel: string) =>
      el(sel)?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    el("a.internal-link")?.dispatchEvent(new MouseEvent("mouseover", { bubbles: true, relatedTarget: place }));
    click("a.internal-link");
    click("a.tag");
    const boxEl = el<HTMLInputElement>("input[type=checkbox]");
    const disabled = Boolean(boxEl?.disabled);
    boxEl?.click();
    const box = Boolean(boxEl?.checked);
    const embedded = Boolean(el(".markdown-embed .markdown-preview-view a.tag"));
    click(".markdown-embed .markdown-preview-view a.tag");
    app.workspace.offref(ref);
    search.openGlobalSearch = openGlobalSearch;
    app.workspace.openLinkText = openLinkText;
    all.unload();
    place.remove();
    return { hovered, searched, opened, box, disabled, embedded };
  }, OTHERS);
  check(
    "at rest: a link opens and shows its page, a tag is searched, an embedded note answers for itself, a check box without onTick stays disabled",
    rests.hovered[0] === "使用说明"
      && rests.opened.join() === "使用说明"
      && rests.searched.join() === "tag:#sample,tag:#sample"
      && !rests.box
      && rests.disabled
      && rests.embedded,
    rests,
  );

  const jumps: Record<string, { across: number; down: number; height: number; caret: number; focus: boolean } | null> = {};
  const TEXTS: Record<string, readonly string[]> = {
    sentence: ["A comment with **weight** and a word TARGET in it."],
    paragraphs: ["First paragraph.", "", "Second with TARGET here.", "", "Third one."],
    list: ["Before the list:", "- one", "- two TARGET", "- three", "", "After it."],
    numbers: ["Before:", "", "1. one", "2. two TARGET"],
    parts: ["- one", "- two", "", "- three", "", "  more of three", "", "After TARGET the list."],
    nested: ["- one", "\t- two", "\t\t- three TARGET"],
    numbered: ["- one", "\t1. two TARGET"],
    tasks: ["- one", "", "- [ ] two", "\t- [x] three TARGET"],
    quote: ["> one", ">", "> two TARGET"],
    twice: ["the word TARGE and", "", "again TARGET and TARGET"],
    heading: ["## Heading", "", "Text with TARGET."],
    table: ["Before", "", "| a | b |", "| - | - |", "| 1 | 2 |", "", "After TARGET the table."],
    callout: ["> [!note] Title", "> body", "", "After TARGET the callout."],
    code: ["```js", "const a = 1;", "```", "", "After TARGET the code."],
  };
  for (const [name, lines] of Object.entries(TEXTS)) {
    const joined = lines.join("\n");
    await open({ kind: "text", text: joined, base: { text: joined, revision: "1" }, draft: ["lab", "jump", name] });
    await sleep(260);
    const rest = await lab.eval((i: number) => {
      const { el } = (globalThis as unknown as LabWindow).__lab.held[i]!.box!;
      const words = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let node = words.nextNode(); node; node = words.nextNode()) {
        const from = (node.nodeValue ?? "").indexOf("TARGET");
        if (from < 0) continue;
        const range = document.createRange();
        range.setStart(node, from);
        range.setEnd(node, from + 6);
        const box = range.getBoundingClientRect();
        return { x: box.x, y: box.y, w: box.width, h: box.height, height: el.getBoundingClientRect().height };
      }
      return null;
    }, id);
    if (!rest) {
      jumps[name] = null;
      await close();
      continue;
    }
    await lab.clickAt({ x: rest.x + rest.w / 2 + 1, y: rest.y + rest.h / 2 }, { wait: 200 });
    const edited = await lab.eval((i: number) => {
      const { field, el } = (globalThis as unknown as LabWindow).__lab.held[i]!.box!;
      if (!field) return null;
      const from = field.text.indexOf("TARGET");
      const at = field.view.coordsAtPos(from);
      if (!at) return null;
      const head = field.view.state.selection.main.head - from;
      return {
        x: at.left,
        y: (at.top + at.bottom) / 2,
        head,
        height: el.getBoundingClientRect().height,
        focus: field.view.hasFocus,
      };
    }, id);
    jumps[name] = edited && {
      across: Math.round((edited.x - rest.x) * 10) / 10,
      down: Math.round((edited.y - rest.y - rest.h / 2) * 10) / 10,
      height: Math.round(edited.height - rest.height),
      caret: edited.head,
      focus: edited.focus,
    };
    await close();
  }
  note("jumps", jumps);
  note("hundred", hundred);
  note("short", steps);
  check(
    "the click that starts editing: the word under the pointer stays where it is, the caret stands in it",
    Object.values(jumps).every(
      jump => jump && Math.abs(jump.down) <= 2.5 && Math.abs(jump.across) <= 2 && jump.caret >= 2 && jump.caret <= 4,
    ),
    jumps,
  );

  const richText = [
    "设计说明：包含图片、表格和公式 $e^{i\\pi} + 1 = 0$。",
    "",
    "![[near.png]]",
    "",
    "| 指标 | 数值 | 说明 |",
    "| --- | --- | --- |",
    "| 延迟 | 12 ms | 实测均值 |",
    "| 节点 | 26 | 单个编辑框 |",
    "",
    "点击 TARGET 开始就地编辑，文字与光标不跳动。",
  ].join("\n");

  const responsive: Record<string, unknown> = {};
  for (const theme of ["light", "dark"] as const) {
    await lab.eval((mode: "light" | "dark") => {
      document.body.classList.toggle("theme-dark", mode === "dark");
      document.body.classList.toggle("theme-light", mode === "light");
      return true;
    }, theme);
    for (const width of [1440, 760, 360] as const) {
      await lab.size(width, 860);
      await open({
        kind: "text",
        shape: "long",
        title: width === 360 ? "任务说明" : `任务说明 (${theme} ${width}px)`,
        width: width <= 360 ? "344px" : width <= 760 ? "680px" : "760px",
        height: "620px",
        text: richText,
        base: { text: richText, revision: "1" },
        draft: ["lab", "resp", theme, String(width)],
      });
      await sleep(350);
      const rest = await lab.eval((i: number) => {
        const held = (globalThis as unknown as LabWindow).__lab.held[i]!;
        const { el } = held.box!;
        const modal = held.modal.modalEl;
        const shownEl = el.querySelector<HTMLElement>(".orbit-shown")!;
        const hasImg = shownEl.querySelectorAll("img").length;
        const hasTable = shownEl.querySelectorAll("table").length;
        const hasMath = shownEl.querySelectorAll("mjx-container, .math").length;
        const modalOverflow = Math.round(modal.scrollWidth - modal.clientWidth);
        const words = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        let target: { x: number; y: number; w: number; h: number } | null = null;
        for (let node = words.nextNode(); node; node = words.nextNode()) {
          const from = (node.nodeValue ?? "").indexOf("TARGET");
          if (from < 0) continue;
          const range = document.createRange();
          range.setStart(node, from);
          range.setEnd(node, from + 6);
          const box = range.getBoundingClientRect();
          target = { x: box.x, y: box.y, w: box.width, h: box.height };
          break;
        }
        return { hasImg, hasTable, hasMath, modalOverflow, target };
      }, id);
      const shotRest = await lab.picture(`field-text-rest-${theme}-${width}`);
      let jump: { across: number; down: number; caret: number; focus: boolean } | null = null;
      if (rest.target) {
        await lab.clickAt({ x: rest.target.x + rest.target.w / 2 + 1, y: rest.target.y + rest.target.h / 2 }, { wait: 260 });
        const edited = await lab.eval((i: number) => {
          const { field } = (globalThis as unknown as LabWindow).__lab.held[i]!.box!;
          if (!field) return null;
          const from = field.text.indexOf("TARGET");
          const at = field.view.coordsAtPos(from);
          if (!at) return null;
          return {
            x: at.left,
            y: (at.top + at.bottom) / 2,
            caret: field.view.state.selection.main.head - from,
            focus: field.view.hasFocus,
          };
        }, id);
        if (edited) {
          jump = {
            across: Math.round((edited.x - rest.target.x) * 10) / 10,
            down: Math.round((edited.y - rest.target.y - rest.target.h / 2) * 10) / 10,
            caret: edited.caret,
            focus: edited.focus,
          };
        }
      }
      const shotEdit = await lab.picture(`field-text-edit-${theme}-${width}`);
      responsive[`${theme}-${width}`] = {
        hasImg: rest.hasImg,
        hasTable: rest.hasTable,
        hasMath: rest.hasMath,
        modalOverflow: rest.modalOverflow,
        jump,
        shotRest,
        shotEdit,
      };
      await close();
    }
  }
  await lab.eval(() => {
    document.body.classList.remove("theme-dark");
    document.body.classList.add("theme-light");
    return true;
  });
  await lab.size(1280, 860);
  const scrolledLong: Record<string, unknown> = {};
  for (const width of [1280, 360] as const) {
    await lab.size(width, 800);
    const longBody =
      Array.from({ length: 40 }, (_, i) => `Paragraph number ${i} with ordinary words that wrap once or twice on a narrow screen.`).join("\n\n")
      + "\n\nThe LAST words.\n\nend";
    await open({
      kind: "text",
      shape: "long",
      height: "640px",
      draft: ["lab", `scrolled-${width}`, "d"],
      base: { text: longBody, revision: "1" },
    });
    await sleep(320);
    const at = await lab.eval(() => {
      const shown = document.querySelector(".modal .orbit-shown")!;
      const walker = document.createTreeWalker(shown, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const idx = node.nodeValue?.indexOf("LAST") ?? -1;
        if (idx >= 0) {
          const range = document.createRange();
          range.setStart(node, idx);
          range.setEnd(node, idx + 1);
          (node.parentElement as HTMLElement).scrollIntoView({ block: "center" });
          const rect = range.getBoundingClientRect();
          return { x: rect.x + 1, y: Math.round(rect.y + rect.height / 2), restScroll: Math.round(shown.scrollTop) };
        }
      }
      return null;
    });
    let entered: { visible: boolean; y: number; scrollTop: number; leftScroll: number } | null = null;
    if (at) {
      await lab.clickAt(at, { wait: 350 });
      const inEdit = await lab.eval((i: number) => {
        const field = (globalThis as unknown as LabWindow).__lab.held[i]!.box!.field;
        if (!field) return null;
        const head = field.view.state.selection.main.head;
        const coords = field.view.coordsAtPos(head);
        const scroller = (field.view as unknown as { scrollDOM: HTMLElement }).scrollDOM;
        const box = scroller.getBoundingClientRect();
        return {
          visible: Boolean(coords && coords.top >= box.top - 2 && coords.bottom <= box.bottom + 2),
          y: coords ? Math.round((coords.top + coords.bottom) / 2) : -1,
          scrollTop: Math.round(scroller.scrollTop),
        };
      }, id);
      await lab.escape({ wait: 300 });
      const leftScroll = await lab.eval(() => {
        const shown = document.querySelector(".modal .orbit-shown");
        return shown ? Math.round(shown.scrollTop) : -1;
      });
      if (inEdit) entered = { ...inEdit, leftScroll };
    }
    scrolledLong[String(width)] = { at, entered };
    await close();
    await sleep(80);
  }
  await lab.size(1280, 860);
  note("scrolledLong", scrolledLong);
  check(
    "scrolled long text keeps caret on the clicked word and keeps scroll place on leaving at 1280 and 360 px",
    Object.values(scrolledLong).every(entry => {
      const e = entry as { at: { y: number; restScroll: number } | null; entered: { visible: boolean; y: number; scrollTop: number; leftScroll: number } | null };
      return Boolean(
        e.at
        && e.at.restScroll > 1000
        && e.entered
        && e.entered.visible
        && Math.abs(e.entered.y - e.at.y) <= 8
        && e.entered.scrollTop > 1000
        && e.entered.leftScroll > 1000,
      );
    }),
    scrolledLong,
  );
  note("responsive", responsive);
  check(
    "picture, table and formula render cleanly and click-to-edit puts caret on TARGET with no jump at 1440, 760 and 360 px in light and dark",
    Object.values(responsive).every(entry => {
      const e = entry as {
        hasImg: number;
        hasTable: number;
        hasMath: number;
        modalOverflow: number;
        jump: { across: number; down: number; caret: number; focus: boolean } | null;
      };
      return (
        e.hasImg > 0
        && e.hasTable > 0
        && e.hasMath > 0
        && e.modalOverflow <= 2
        && e.jump !== null
        && e.jump.focus
        && e.jump.caret >= 1
        && e.jump.caret <= 5
        && Math.abs(e.jump.down) <= 4
      );
    }),
    responsive,
  );
}
