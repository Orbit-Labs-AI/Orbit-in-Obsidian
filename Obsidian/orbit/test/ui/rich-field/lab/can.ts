import { OTHERS, pastePicture, sleep, type LabHost, type Reporter } from "./harness.ts";

export const setup = {};
const FENCE = "```";

export async function run(lab: LabHost, { check, note }: Reporter): Promise<void> {
  const table: Record<string, { ok: boolean; seen: unknown }> = {};
  await lab.eval(async (p: string) => {
    const w = globalThis as any;
    await w.app.workspace.getLeaf(false).openFile(w.app.vault.getFileByPath(p), { state: { mode: "source", source: false } });
    w.__e2eClipboard = [];
    return true;
  }, OTHERS);
  const before = await lab.eval(async (p: string) => {
    const w = globalThis as any;
    return w.app.vault.read(w.app.vault.getFileByPath(p)) as Promise<string>;
  }, OTHERS);

  let id = -1;
  const open = async (options: Record<string, unknown> = {}) => {
    id = await lab.eval((opts: Record<string, unknown>) => (globalThis as any).__lab.open(opts), { note: OTHERS, ...options });
    await focus();
  };
  const focus = () =>
    lab.eval((i: number) => {
      (globalThis as any).__lab.held[i].field.focus();
      return true;
    }, id);
  const close = () =>
    lab.eval((i: number) => {
      (globalThis as any).__lab.close(i);
      return true;
    }, id);
  const get = (): Promise<string> => lab.eval((i: number) => (globalThis as any).__lab.held[i].field.text, id);
  const set = (text: string) =>
    lab.eval(
      (i: number, t: string) => {
        const w = globalThis as any;
        w.app.workspace.editorSuggest.close();
        const { field } = w.__lab.held[i];
        field.text = t;
        field.focus();
        return true;
      },
      id,
      text,
    );
  const log = (): Promise<any[]> => lab.eval((i: number) => (globalThis as any).__lab.held[i].log, id);
  const isOpen = (): Promise<boolean> => lab.eval((i: number) => Boolean((globalThis as any).__lab.held[i].modal.isOpen), id);
  const focused = (): Promise<string> =>
    lab.eval((i: number) => {
      const at = document.activeElement;
      return (globalThis as any).__lab.held[i].field.el.contains(at) ? "field" : at?.className || at?.tagName || "";
    }, id);
  const count = (selector: string): Promise<number> =>
    lab.eval((i: number, sel: string) => (globalThis as any).__lab.held[i].field.el.querySelectorAll(sel).length, id, selector);
  const says = async (name: string, ok: unknown, seen?: unknown) => {
    table[name] = { ok: Boolean(ok), seen };
    check(name, ok, seen);
  };
  const typed = async (text: string, wait = 200): Promise<string[]> => {
    await set("");
    await lab.type(text);
    await sleep(wait);
    return (await lab.suggestions(8)) ?? [];
  };

  await open();

  let list = await typed("/");
  await says("/ opens with what can be put into a text", list.length >= 5, list);
  list = await typed("/delete");
  await says("/ offers nothing that acts on the note or the vault", !list.some(item => /delete current file|move|export/i.test(item)), list);
  list = await typed("/bullet");
  await lab.enter();
  await lab.type("one");
  await says("/ does what was chosen, here a list", (await get()) === "- one", await get());
  list = await typed("see [[图");
  await lab.enter({ wait: 200 });
  await says("[[ links to a note", (await get()) === "see [[图片]]", { list, text: await get() });
  list = await typed("[[使用说明#", 350);
  await says("[[ offers the headings of another note", list.some(item => item.startsWith("使用说明")), list);
  list = await typed("[[#", 350);
  await says("[[# offers the headings of its own note", list.some(item => item.startsWith("Second part")), list);
  list = await typed("#sam");
  await says("# offers the tags of the vault", list.join() === "sample", list);
  list = await typed("hey @alph");
  await lab.enter({ wait: 150 });
  await says("@ offers people and agents that a module contributes", (await get()) === "hey @AlphainO ", { list, text: await get() });

  const opens: Record<string, boolean> = {};
  for (const prefix of ["请", "**", "“", "|", "《", "（", "，", " ", "mail a", "1/", "x.", "a_"]) {
    opens[prefix] = Boolean((await typed(`${prefix}@a`)).length);
  }
  await says(
    "@ opens after Chinese, marks and brackets, and stays a letter in an address",
    Object.entries(opens).every(([prefix, didOpen]) => didOpen === !/[\w/.]$/.test(prefix)),
    opens,
  );

  list = await typed("@claude co");
  await lab.enter({ wait: 150 });
  await lab.type("x");
  await sleep(150);
  await says(
    "a name with a blank can be typed; once picked it opens the list no more",
    list.join() === "Claude Code Agent" && (await get()) === "@Claude-Code x" && !(await lab.suggestions()),
    { list, text: await get(), then: await lab.suggestions() },
  );

  list = await typed("@陈一 看一下 ::s");
  await says("words after a name close the list and leave the place to others", list.join() === "smile,sun,sea", list);

  list = await typed("@印厂");
  await lab.press("ArrowRight", { vk: 39, wait: 200 });
  const parts = await lab.suggestions();
  const way = () => lab.eval(() => document.querySelector(".suggestion-container .orbit-suggest-way")?.textContent ?? null);
  const first = await way();
  const left = await get();
  await lab.press("ArrowRight", { vk: 39, wait: 200 });
  const sentences = await lab.suggestions();
  const second = await way();
  await lab.press("ArrowLeft", { vk: 37, wait: 200 });
  const back1 = await lab.suggestions();
  await lab.press("Backspace", { vk: 8, wait: 200 });
  const back2 = await lab.suggestions(8);
  await says(
    "→ goes into an entry, from a note to a sentence, ← and Backspace come back, the list shows the way",
    left === "@"
      && parts?.join() === "第一节,第二节"
      && first === "印厂核对"
      && sentences?.join() === "数字先核对一遍。,然后再改。"
      && second === "印厂核对第一节"
      && back1?.join() === parts.join()
      && back2?.length === 8
      && (await way()) === null
      && (await get()) === "@",
    { left, parts, first, sentences, second, back1, back2, text: await get() },
  );

  await typed("@印厂");
  await lab.press("ArrowRight", { vk: 39, wait: 200 });
  await lab.type("二");
  await sleep(200);
  const narrowed = await lab.suggestions();
  await lab.enter({ wait: 150 });
  await says(
    "inside one goes on typing to find, and Enter takes it",
    narrowed?.join() === "第二节" && (await get()) === "@印厂核对/第二节 ",
    { narrowed, text: await get() },
  );

  await typed("@印厂");
  await lab.click(".suggestion-item .orbit-suggest-button");
  await sleep(200);
  const byClick = await lab.suggestions();
  await lab.click(".orbit-suggest-way");
  await sleep(200);
  await says(
    "the arrow in the row goes in, the way itself goes out again",
    byClick?.join() === "第一节,第二节" && (await lab.suggestions(8))?.length === 8,
    { byClick, then: await lab.suggestions(8) },
  );

  await lab.eval(() => {
    (globalThis as any).__lab.told.length = 0;
    return true;
  });
  await typed("@陈");
  await lab.enter({ mod: true, wait: 150 });
  let told = await lab.eval(() => (globalThis as any).__lab.told.splice(0) as any[]);
  await says(
    "Mod Enter takes an entry at once where nothing is sent",
    told[0]?.[2]?.now === true && (await get()) === "@陈一 ",
    { told, text: await get() },
  );

  list = await typed("`/bu");
  await says("no list opens in code", !list.length, list);

  list = await typed("so ::s");
  await lab.enter({ wait: 100 });
  await says("the suggestions of another plugin open too", list.length === 3 && (await get()) === "so (smile)", {
    list,
    text: await get(),
  });

  await set("- one\n- two");
  await lab.tab();
  await says("Tab in a list indents", /^- one\n(\t| {4})- two$/.test(await get()), await get());
  await lab.tab({ shift: true });
  await says("Shift Tab in a list goes back", (await get()) === "- one\n- two", await get());
  await (process.platform === "darwin" ? lab.letter("m", { ctrl: true, shift: true }) : lab.letter("m", { ctrl: true }));
  await lab.tab();
  await says(
    "out of a list with the keyboard alone (Control Shift M, elsewhere Control M, then Tab)",
    (await focused()) === "after",
    await focused(),
  );
  await set("words");
  await lab.tab();
  await says("Tab elsewhere goes on to the next thing", (await focused()) === "after", await focused());
  await lab.tab({ shift: true });
  const back = await focused();
  await lab.tab({ shift: true });
  await says("Shift Tab comes back and goes on to the thing before", back === "field" && (await focused()) === "before", {
    back,
    then: await focused(),
  });
  await set("bold");
  await lab.letter("a", { mod: true });
  await lab.letter("b", { mod: true });
  await says("the shortcut for bold", (await get()) === "**bold**", await get());
  await lab.letter("z", { mod: true });
  await says("undo", (await get()) === "bold", await get());
  await lab.enter({ mod: true });
  await says("Mod Enter sends", (await log()).includes("submit"), await log());

  await set("sea one\nsea two");
  await lab.letter("f", { mod: true, wait: 250 });
  const bar = await count(".document-search-container");
  await lab.type("sea");
  await sleep(150);
  const hits = await count(".obsidian-search-match-highlight, .cm-line span[class*=search]");
  await lab.escape({ wait: 150 });
  await says(
    "find in the field; Escape closes the bar and not the dialog",
    bar === 1 && (await count(".document-search-container")) === 0 && (await isOpen()),
    { bar, hits, open: await isOpen() },
  );

  await set(
    [
      "| a | b |",
      "| - | - |",
      "| 1 | 2 |",
      "",
      "> [!note] Title",
      "> body",
      "",
      "$$",
      "x^2",
      "$$",
      "",
      "![[near.png]]",
      "",
      "![[使用说明]]",
      "",
      `${FENCE}mermaid`,
      "flowchart LR",
      " A-->B",
      FENCE,
      "",
      `${FENCE}js`,
      "const a = 1;",
      FENCE,
      "",
      "- [ ] task",
      "",
      "inline $e^x$ and ==mark== end",
      "",
    ].join("\n"),
  );
  await lab.eval((i: number) => {
    const { view } = (globalThis as any).__lab.held[i].field;
    view.dispatch({ selection: { anchor: view.state.doc.length } });
    return true;
  }, id);
  await sleep(1800);
  const drawn = {
    table: await count(".cm-table-widget"),
    callout: await count(".cm-callout"),
    formula: await count("mjx-container, .math"),
    picture: await count(".image-embed img, img"),
    note: await count(".markdown-embed"),
    diagram: await count(".mermaid svg, .pele svg, .mermaid"),
    code: await count(".HyperMD-codeblock"),
    task: await count(".task-list-item-checkbox"),
  };
  await says(
    "tables, callouts, formulas, pictures, notes, diagrams, code and check boxes are drawn",
    Object.values(drawn).every(Boolean),
    drawn,
  );
  await lab.eval((i: number) => {
    (globalThis as any).__lab.held[i].field.el.querySelector(".task-list-item-checkbox")?.click();
    return true;
  }, id);
  await says("a check box can be ticked", (await get()).includes("- [x] task"), (await get()).slice(-60));

  await lab.eval(async () => {
    const w = globalThis as any;
    const p = "项目/协作测试/清单.base";
    if (!w.app.vault.getAbstractFileByPath(p)) {
      await w.app.vault.create(p, "views:\n  - type: table\n    name: All\n");
    }
    return true;
  });
  await sleep(300);
  await set("![[清单.base]]\n\nend");
  await lab.eval((i: number) => {
    const { view } = (globalThis as any).__lab.held[i].field;
    view.dispatch({ selection: { anchor: view.state.doc.length } });
    return true;
  }, id);
  await sleep(700);
  await says("a base is drawn", (await count(".bases-embed, .bases-view")) > 0, await count(".bases-embed, .bases-view"));

  await set("שלום עולם\n\nwords");
  await sleep(150);
  const letters = await lab.eval((i: number) => {
    const { view } = (globalThis as any).__lab.held[i].field;
    const lines = [...view.contentDOM.querySelectorAll(".cm-line")];
    const style = (el: Element) => getComputedStyle(el);
    const inNote = document.querySelector(".workspace-leaf .cm-content")!;
    document.body.style.setProperty("--font-text-override", "Courier");
    const font = [style(view.contentDOM).fontFamily, style(inNote).fontFamily];
    document.body.style.removeProperty("--font-text-override");
    return { directions: [lines[0]!, lines[2]!].map(el => style(el).direction), font };
  }, id);
  await says(
    "Hebrew runs from right to left, the font is the one of notes",
    letters.directions.join() === "rtl,ltr" && letters.font[0] === letters.font[1] && letters.font[0]!.includes("Courier"),
    letters,
  );

  await set("see [[使用说明]] there");
  await lab.eval((i: number) => {
    const { view } = (globalThis as any).__lab.held[i].field;
    view.dispatch({ selection: { anchor: view.state.doc.length } });
    return true;
  }, id);
  await sleep(150);
  const spot = await lab.eval((i: number) => {
    const w = globalThis as any;
    w.__hovered = [];
    w.__hover = w.app.workspace.on("hover-link", ({ linktext, sourcePath }: { linktext: string; sourcePath: string }) =>
      w.__hovered.push([linktext, sourcePath]),
    );
    const { x, y, width, height } = w.__lab.held[i].field.el
      .querySelector(".cm-hmd-internal-link .cm-underline")
      .getBoundingClientRect();
    return { x: x + width / 2, y: y + height / 2 };
  }, id);
  for (const [dx, dy] of [
    [0, 60],
    [0, 0],
  ] as const) {
    await lab.host.cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: spot.x + dx, y: spot.y + dy });
  }
  await sleep(150);
  const hovered = await lab.eval(() => {
    const w = globalThis as any;
    w.app.workspace.offref(w.__hover);
    return w.__hovered as string[][];
  });
  await says("a link under the pointer shows its page, seen from the note", hovered[0]?.join() === `使用说明,${OTHERS}`, hovered);

  await set("sea one, sea two");
  await lab.eval(() => {
    (globalThis as any).app.commands.executeCommandById("editor:open-search-replace");
    return true;
  });
  await sleep(250);
  const inputs = () =>
    lab.eval(
      (i: number, n: number) => {
        const all = [...(globalThis as any).__lab.held[i].field.el.querySelectorAll(".document-search-container input")];
        all[n]?.focus();
        return all.length as number;
      },
      id,
      1,
    );
  await lab.type("sea");
  await sleep(100);
  const fields = await inputs();
  await lab.type("sky");
  await lab.enter({ wait: 120 });
  await lab.escape({ wait: 120 });
  await says("replace", fields === 2 && /sky/.test(await get()) && /sea/.test(await get()), { fields, text: await get() });

  await set("| a | b |\n| --- | --- |\n| 1 | 2 |\n\nend");
  await sleep(300);
  await lab.click(".modal .cm-table-widget td:first-child");
  await sleep(150);
  await lab.type("x");
  await lab.tab({ wait: 150 });
  await lab.type("y");
  await sleep(150);
  await says("typing in a cell, Tab to the next one", /^\| (x1|1x) +\| (y2|2y|y) +\|$/m.test(await get()), await get());
  await lab.type(" @陈");
  await sleep(250);
  const inCell = await lab.suggestions();
  await lab.enter({ wait: 200 });
  await says("@ in a cell", inCell?.join() === "陈一" && (await get()).includes("@陈一"), { inCell, text: await get() });
  await lab.type(" [[#");
  await sleep(400);
  list = (await lab.suggestions()) ?? [];
  await says("[[# in a cell knows the note too", list.some(item => item.startsWith("Second part")), list);
  await lab.eval(() => {
    (globalThis as any).app.workspace.editorSuggest.close();
    return true;
  });
  const sentBefore = (await log()).filter(entry => entry === "submit").length;
  const cells = await get();
  await lab.enter({ mod: true });
  const sameCells = (await get()) === cells;
  const sentInCell = (await log()).filter(entry => entry === "submit").length - sentBefore;
  await lab.escape();
  await sleep(60);
  const stays = await isOpen();
  await set("");
  await lab.type("and on");
  await says(
    "in a cell: Mod Enter sends, Escape leaves the cell and not the dialog, afterwards one goes on typing",
    sentInCell === 1 && sameCells && stays && (await get()) === "and on",
    { sentInCell, sameCells, stays, text: await get() },
  );

  await set("");
  const picture = (await pastePicture(lab))[0];
  await says(
    "a pasted picture is kept beside the note and drawn",
    picture?.startsWith("项目/协作测试/附件/") && /!\[\[/.test(await get()),
    { picture, text: await get() },
  );
  await set("");
  await lab.eval(() => {
    const data = new DataTransfer();
    data.setData("text/html", "<h2>Title</h2><ul><li><b>one</b></li></ul>");
    data.setData("text/plain", "Title one");
    document.activeElement?.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
    );
    return true;
  });
  await sleep(150);
  await says("pasted HTML becomes Markdown", /^## Title\n\n[-*] +\*\*one\*\*/.test(await get()), await get());
  await set("word");
  await lab.letter("a", { mod: true });
  await lab.eval(() => {
    const data = new DataTransfer();
    data.setData("text/plain", "https://example.org/a");
    document.activeElement?.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
    );
    return true;
  });
  await sleep(100);
  await says("an address pasted over words makes a link", (await get()) === "[word](https://example.org/a)", await get());
  await set("");
  const dropped = await lab.eval(async (i: number) => {
    const w = globalThis as any;
    const { el } = w.__lab.held[i].field;
    const line = el.querySelector(".cm-line");
    const box = line.getBoundingClientRect();
    const known = new Set(w.app.vault.getFiles().map((file: { path: string }) => file.path));
    const data = new DataTransfer();
    data.items.add(new File([new Uint8Array([137, 80, 78, 71])], "dropped.png", { type: "image/png" }));
    for (const type of ["dragenter", "dragover", "drop"]) {
      line.dispatchEvent(
        new DragEvent(type, {
          dataTransfer: data,
          bubbles: true,
          cancelable: true,
          clientX: box.left + 5,
          clientY: box.top + 5,
        }),
      );
    }
    for (let step = 0; step < 30; step++) {
      await new Promise(resolve => setTimeout(resolve, 50));
      const made = w.app.vault.getFiles().find((file: { path: string }) => !known.has(file.path));
      if (made) return made.path as string;
    }
    return null;
  }, id);
  await sleep(100);
  await says(
    "a dropped picture is kept beside the note",
    dropped?.startsWith("项目/协作测试/附件/") && /!\[\[/.test(await get()),
    { dropped, text: await get() },
  );

  await set("");
  const linked = await lab.eval(async (i: number) => {
    const w = globalThis as any;
    const line = w.__lab.held[i].field.el.querySelector(".cm-line");
    const box = line.getBoundingClientRect();
    const { dragManager, vault } = w.app;
    dragManager.draggable = {
      type: "file",
      file: vault.getFiles().find((file: { basename: string }) => file.basename === "项目说明"),
      title: "x",
    };
    for (const type of ["dragover", "drop"]) {
      line.dispatchEvent(
        new DragEvent(type, {
          dataTransfer: new DataTransfer(),
          bubbles: true,
          cancelable: true,
          clientX: box.left + 5,
          clientY: box.top + 5,
        }),
      );
    }
    dragManager.draggable = null;
    await new Promise(resolve => setTimeout(resolve, 80));
    return w.__lab.held[i].field.text as string;
  }, id);
  await says("a note dragged out of the file list becomes a link", linked === "[[项目说明]]", linked);

  await set("palette");
  await lab.letter("a", { mod: true });
  await lab.letter("p", { mod: true, wait: 300 });
  const prompt = await lab.eval(() => Boolean(document.querySelector(".prompt")));
  await lab.type("Toggle bold", 4);
  await sleep(200);
  await lab.enter({ wait: 300 });
  await says(
    "a command from the palette works on the field and not on the note",
    prompt && (await get()) === "**palette**",
    { prompt, text: await get() },
  );
  await says("after the palette the caret is in the field again", (await focused()) === "field", await focused());

  await set("to [[使用说明]] end");
  const menu = await lab.eval(async (i: number) => {
    const line = (globalThis as any).__lab.held[i].field.el.querySelector(".cm-line");
    const box = line.getBoundingClientRect();
    line.dispatchEvent(
      new MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
        clientX: box.left + 3,
        clientY: box.top + 8,
      }),
    );
    await new Promise(resolve => setTimeout(resolve, 200));
    const openMenu = document.querySelector(".menu");
    const titles = openMenu ? [...openMenu.querySelectorAll(".menu-item-title")].map(el => el.textContent ?? "") : [];
    document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    openMenu?.remove();
    return titles;
  }, id);
  await says("the menu", menu.length > 3 && !menu.some(title => /this heading|block link/i.test(title)), menu);

  const attributes = await lab.eval((i: number): Record<string, string | null> => {
    const box = (globalThis as any).__lab.held[i].field.view.contentDOM;
    const labelledBy = box.getAttribute("aria-labelledby");
    const labelText = labelledBy ? box.ownerDocument.getElementById(labelledBy)?.textContent ?? "" : "";
    return {
      ...Object.fromEntries(
        ["spellcheck", "role", "aria-multiline", "aria-label", "aria-labelledby", "contenteditable"].map(name => [name, box.getAttribute(name)]),
      ),
      labelText,
    };
  }, id);
  await says(
    "spell check and name for a screen reader",
    attributes["spellcheck"] === "true" && attributes["role"] === "textbox" && attributes["aria-label"] === null && Boolean(attributes["labelText"]),
    attributes,
  );
  await set("---\ntitle: x\n---\ntext");
  await says(
    "properties are not a thing of a field",
    (await count(".metadata-container, .cm-hmd-frontmatter")) === 0,
    await count(".metadata-container, .cm-hmd-frontmatter"),
  );

  await set("stays");
  const tabs = () =>
    lab.eval(() => {
      const w = globalThis as any;
      let total = 0;
      w.app.workspace.iterateRootLeaves(() => {
        total++;
      });
      return [total, w.app.workspace.getActiveFile()?.path, w.app.workspace.activeLeaf.view.getMode?.()].join();
    });
  const tab = await tabs();
  for (const key of ["w", "e", "n", "o"]) await lab.letter(key, { mod: true, wait: 120 });
  await says(
    "Mod W, E, N, O do nothing to what lies behind the dialog",
    (await tabs()) === tab && (await isOpen()) && !(await lab.eval(() => Boolean(document.querySelector(".prompt")))),
    { before: tab, after: await tabs() },
  );

  await set("to [[使用说明]] end");
  await lab.eval((i: number) => {
    const { view } = (globalThis as any).__lab.held[i].field;
    view.dispatch({ selection: { anchor: view.state.doc.length } });
    return true;
  }, id);
  await sleep(120);
  await lab.click(".modal .cm-hmd-internal-link .cm-underline");
  const opened = await lab.eval(
    async (p: string, expected: number) => {
      const w = globalThis as any;
      for (let step = 0; step < 30; step++) {
        let openCount = 0;
        w.app.workspace.iterateRootLeaves((leaf: any) => {
          if (leaf.view.file) openCount++;
        });
        if (openCount > expected) break;
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      const files: Array<string | undefined> = [];
      w.app.workspace.iterateRootLeaves((leaf: any) => {
        files.push(leaf.view.file?.path);
      });
      return { files, kept: files.includes(p) };
    },
    OTHERS,
    Number(tab.split(",")[0]),
  );
  await says(
    "a link clicked in a dialog opens a tab of its own",
    opened.kept && opened.files.length === Number(tab.split(",")[0]) + 1,
    opened,
  );
  await lab.eval((p: string) => {
    const w = globalThis as any;
    const others: any[] = [];
    w.app.workspace.iterateRootLeaves((leaf: any) => {
      if (leaf.view.file?.path !== p) others.push(leaf);
    });
    for (const leaf of others) leaf.detach();
    return true;
  }, OTHERS);
  await focus();

  await close();
  await sleep(100);
  await lab.eval(() => {
    const w = globalThis as any;
    const { editor } = w.app.workspace.activeLeaf.view;
    w.__lab.told.length = 0;
    w.__lab.held.length = 0;
    editor.focus();
    editor.setCursor({ line: 11, ch: editor.getLine(11).length });
    return true;
  });
  const noteText = (): Promise<string> =>
    lab.eval(() => (globalThis as any).app.workspace.getLeavesOfType("markdown")[0].view.editor.getValue());
  const noteBefore = await noteText();
  await lab.type("@alph", 15);
  await sleep(200);
  const inNote = await lab.suggestions();
  await lab.enter({ wait: 300 });
  const small = await lab.eval(() => {
    const [held] = (globalThis as any).__lab.held;
    held?.field.focus();
    return held
      ? { inNote: Boolean(held.field.el.closest(".markdown-source-view .cm-content")), focus: Boolean(held.field.view.hasFocus) }
      : null;
  });
  id = 0;
  await lab.type("why this number? @陈", 12);
  await sleep(200);
  const inside2 = await lab.suggestions();
  await lab.enter({ wait: 120 });
  await lab.letter("a", { mod: true, wait: 30 });
  await lab.letter("b", { mod: true, wait: 60 });
  await lab.letter("z", { mod: true, wait: 60 });
  const menus = await lab.eval(async (i: number) => {
    const line = (globalThis as any).__lab.held[i].field.el.querySelector(".cm-line");
    const box = line.getBoundingClientRect();
    line.dispatchEvent(
      new MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
        clientX: box.left + 3,
        clientY: box.top + 8,
      }),
    );
    await new Promise(resolve => setTimeout(resolve, 200));
    const all = document.querySelectorAll(".menu").length;
    document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    for (const m of document.querySelectorAll(".menu")) m.remove();
    return all;
  }, id);
  await lab.eval((i: number) => {
    (globalThis as any).__lab.held[i].field.focus();
    return true;
  }, id);
  await lab.enter({ wait: 250 });
  const [asked] = (await log()).filter((entry: any) => entry.text);
  const noteAfter = await noteText();
  told = await lab.eval(() => (globalThis as any).__lab.told.splice(0) as any[]);
  await says(
    "an agent taken in a note writes nothing there and opens a composer under the paragraph",
    inNote?.length === 2 && Boolean(small?.inNote) && Boolean(small?.focus) && told[0]?.[2]?.where === "note" && !told[0]?.[2]?.pick,
    { inNote, small, told },
  );
  await says(
    "what is typed there, its list, its shortcuts, its undo and its menu stay there; Enter sends",
    inside2?.join() === "陈一"
      && asked?.text === "why this number? @陈一 "
      && asked?.picks?.length === 1
      && menus === 1
      && noteAfter === noteBefore,
    { inside2, asked, menus, note: noteAfter === noteBefore ? "" : noteAfter.slice(0, 400) },
  );
  await lab.eval((i: number) => {
    (globalThis as any).__lab.close(i);
    return true;
  }, id);
  await open();

  await lab.eval(() => {
    (globalThis as any).app.vault.setConfig("vimMode", true);
    return true;
  });
  await sleep(250);
  await set("word");
  await lab.press("0", { code: "Digit0", vk: 48, text: "0" });
  await lab.letter("i", { text: "i" });
  await lab.type("A ");
  await lab.escape();
  await sleep(60);
  const inside = await isOpen();
  await lab.letter("x", { text: "x" });
  await sleep(60);
  const vim = await get();
  await lab.escape();
  await sleep(60);
  await says(
    "vim: Escape ends typing first, then goes on to the dialog",
    inside && vim === "Aword" && !(await isOpen()),
    { inside, vim, open: await isOpen() },
  );
  await lab.eval(() => {
    (globalThis as any).app.vault.setConfig("vimMode", false);
    return true;
  });
  await sleep(250);
  await open();

  await set("");
  await lab.escape();
  await says("Escape goes on to the dialog when the field has no use for it", !(await isOpen()), await isOpen());
  const after = await lab.eval(async (p: string) => {
    const w = globalThis as any;
    return w.app.vault.read(w.app.vault.getFileByPath(p)) as Promise<string>;
  }, OTHERS);
  await says("the note behind has not changed", after === before, after === before ? "" : after.slice(0, 300));
  note("table", table);
}
