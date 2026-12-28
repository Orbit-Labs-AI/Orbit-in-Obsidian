import { differences, NOTE, OTHERS, pastePicture, sleep, type LabHost, type Reporter } from "./harness.ts";

export const setup = { team: true, alone: true } as const;

export async function run(lab: LabHost, { check, note }: Reporter): Promise<void> {
  const paths = [OTHERS, NOTE];
  const show = (filePath: string) =>
    lab.eval(async (target: string) => {
      const w = globalThis as any;
      const leaf = w.app.workspace.getLeavesOfType("markdown")[0] ?? w.app.workspace.getLeaf(false);
      await leaf.openFile(w.app.vault.getFileByPath(target), { active: false, state: { mode: "source", source: false } });
      return leaf.view.file.path as string;
    }, filePath);
  await show(OTHERS);
  await lab.eval(() => {
    const w = globalThis as any;
    const { plugins } = w.app.plugins;
    const heard = (w.__heard = { sync: [] as string[], credit: [] as string[], written: [] as string[] });
    const { tracker } = plugins["orbit-sync"];
    const credit = plugins["orbit-identity"].extension._attribution;
    const origEdit = tracker.edit.bind(tracker);
    const origQueue = credit.queueContribution.bind(credit);
    tracker.edit = (filePath: string, ...rest: unknown[]) => {
      heard.sync.push(filePath);
      return origEdit(filePath, ...rest);
    };
    credit.queueContribution = (file: { path: string }, ...rest: unknown[]) => {
      heard.credit.push(file.path);
      return origQueue(file, ...rest);
    };
    for (const what of ["modify", "create", "delete"]) {
      w.app.vault.on(what, (file: { path: string }) => heard.written.push(`${what} ${file.path}`));
    }
    const leaf = w.app.workspace.getRightLeaf(false);
    const main = w.app.workspace.getLeavesOfType("markdown")[0].view.contentEl;
    leaf.view.containerEl.createDiv("lab-side");
    main.createDiv("lab-margin").style.cssText = "position:absolute;right:0;top:0;width:260px;z-index:5";
    w.app.workspace.rightSplit.expand();
    w.app.workspace.revealLeaf(leaf);
    w.app.workspace.setActiveLeaf(w.app.workspace.getLeavesOfType("markdown")[0], { focus: true });
    return true;
  });

  const settled = async (): Promise<void> => {
    let last = await lab.files();
    for (let quiet = 0, i = 0; quiet < 3 && i < 30; i++) {
      await sleep(1000);
      const now = await lab.files();
      quiet = i > 4 && !differences(last, now).length ? quiet + 1 : 0;
      last = now;
    }
  };
  const heard = () =>
    lab.eval(() => {
      const w = globalThis as any;
      const { __heard, __nosy } = w;
      const seen = {
        ...structuredClone(__heard),
        changes: structuredClone(__nosy.seen.change),
        stamped: [...__nosy.seen.stamped],
      };
      for (const list of Object.values(__heard) as string[][]) list.length = 0;
      __nosy.reset(__nosy.seen.stamp);
      return seen as {
        sync: string[];
        credit: string[];
        written: string[];
        changes: Record<string, Record<string, unknown>>;
        stamped: string[];
      };
    });
  const nothing = ({ sync, credit, written, changes, stamped }: Awaited<ReturnType<typeof heard>>): boolean =>
    ![sync, credit, written, stamped].some(list => list.length)
    && !Object.values(changes).some(bag => Object.keys(bag).length);

  await settled();
  await lab.eval(() => {
    (globalThis as any).__nosy.reset("current");
    return true;
  });
  await heard();
  await sleep(3000);
  const quiet = await heard();
  check("before the session: three seconds in which nobody hears, writes or stamps anything", nothing(quiet), quiet);

  const ids: number[] = [];
  const spec = (n: number) => ({ note: paths[n % 2], draft: ["session", String(n)] });
  const openBox = async (n: number, options: Record<string, unknown>): Promise<number> => {
    const id = await lab.eval(
      (opts: Record<string, unknown>) => (globalThis as any).__lab.open(opts),
      {
        ...spec(n),
        ...options,
        ...(options["kind"] === "text" ? { base: { text: "A text that stands there.", revision: "1" } } : {}),
      },
    );
    await sleep(60);
    return id;
  };
  const initialSpecs: readonly Record<string, unknown>[] = [
    { kind: "composer", into: ".lab-side" },
    { kind: "composer", into: ".lab-side" },
    { kind: "text", into: ".lab-side" },
    { kind: "composer", into: "note", at: 150, enter: "send" },
    { kind: "text", into: ".lab-margin" },
    { kind: "text", shape: "line", into: ".lab-margin" },
    { kind: "field", shape: "line", into: ".lab-side" },
    { kind: "composer", into: ".lab-margin" },
  ];
  for (const [n, options] of initialSpecs.entries()) ids.push(await openBox(n, options));
  await sleep(300);

  const before = await lab.files();
  const startedAt = Date.now();
  const did = { typed: 0, pasted: 0, dropped: 0, undone: 0, commands: 0, boxes: 0 };
  const go = (id: number) =>
    lab.eval((boxId: number) => {
      const h = (globalThis as any).__lab.held[boxId];
      if (h.box?.edit) h.box.edit();
      h.field.focus();
      if (!h.field.el.contains(document.activeElement)) throw new Error(`box ${boxId} can't be focused`);
      return true;
    }, id);

  for (let round = 0; round < 3; round++) {
    for (const n of [...ids.keys(), 8, 9]) {
      const id = ids[n] ?? (await openBox(n, { kind: "composer", shape: n === 8 ? "long" : "short" }));
      did.boxes++;
      await go(id);
      const words = `round ${round} 写几个字 and **words** `;
      await lab.type(words, 2);
      did.typed += words.length;
      await lab.eval(() => {
        const data = new DataTransfer();
        data.setData("text/html", "<p>pasted <b>text</b></p>");
        data.setData("text/plain", "pasted text");
        document.activeElement?.dispatchEvent(
          new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
        );
        return true;
      });
      did.pasted++;
      await lab.letter("z", { mod: true, wait: 10 });
      await lab.letter("z", { mod: true, shift: true, wait: 10 });
      did.undone += 2;
      await lab.letter("b", { mod: true, wait: 10 });
      await lab.type("b", 2);
      did.commands++;
      did.typed++;
      if (round === 1) {
        await lab.eval((boxId: number) => {
          const w = globalThis as any;
          const line = w.__lab.held[boxId].field.el.querySelector(".cm-line");
          const { left, top } = line.getBoundingClientRect();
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
                clientX: left + 5,
                clientY: top + 5,
              }),
            );
          }
          dragManager.draggable = null;
          return true;
        }, id);
        did.dropped++;
      }
      if (round === 2 && n === 8) {
        await show(NOTE);
        await lab.type(" another note behind", 2);
        did.typed += 20;
        await show(OTHERS);
        await go(id);
      }
      await lab.eval((boxId: number) => {
        const { field, box } = (globalThis as any).__lab.held[boxId];
        field.view.dispatch({ changes: { from: 0, insert: `${Date.now() % 10}` }, userEvent: "input.type" });
        if (box) void box.writing.flush();
        return true;
      }, id);
      if (n > 7) {
        await lab.eval((boxId: number) => {
          (globalThis as any).__lab.close(boxId);
          return true;
        }, id);
      }
    }
  }
  await sleep(3200);
  const seconds = Math.round((Date.now() - startedAt) / 1000);
  const changed = differences(before, await lab.files());
  const after = await heard();
  note("session", { ...did, seconds, changed, heard: after });
  check(`${did.boxes} boxes, ${did.typed} characters: no file of the vault has changed, by its bytes and its time`, !changed.length, changed);
  check("nobody was credited: neither Orbit Sync nor the attribution of dev.23 heard of an edit", !after.sync.length && !after.credit.length, after);
  check("Obsidian wrote, made and deleted no file", !after.written.length, after.written);
  check(
    "no plugin heard editor-change, and the one that stamps the active note stamped nothing",
    !after.stamped.length && !Object.values(after.changes).some(bag => Object.keys(bag).length),
    { changes: after.changes, stamped: after.stamped },
  );
  const kept = await lab.eval(async () => {
    const list = await (globalThis as any).__lab.shared.writings.store.list();
    return Object.fromEntries(
      list
        .filter(({ key }: { key: string[] }) => key[0] === "session")
        .map(({ key, text }: { key: string[]; text: string }) => [key[1], text]),
    ) as Record<string, string>;
  });
  check(
    "the words of the six composers are on this device",
    Object.keys(kept).sort().join() === "0,1,3,7,8,9"
      && Object.values(kept).every(text => [0, 1, 2].every(round => text.includes(`round ${round} 写几个字`))),
    Object.fromEntries(Object.entries(kept).map(([k, text]) => [k, text.length])),
  );
  const saved = await lab.eval(
    (textIds: number[]) =>
      textIds.map(id =>
        ((globalThis as any).__lab.held[id].log as Array<{ text?: string }>)
          .filter(entry => Boolean(entry.text))
          .map(({ text }) => text ?? ""),
      ),
    [ids[2]!, ids[4]!, ids[5]!],
  );
  check(
    "the three texts in place were saved each time they were left",
    saved.every(texts => texts.length === 3 && [0, 1, 2].every(round => (texts.at(-1) ?? "").includes(`round ${round} 写几个字`))),
    saved.map(texts => texts.map(text => text.length)),
  );

  await lab.eval(() => {
    const w = globalThis as any;
    const { view } = w.app.workspace.getLeavesOfType("markdown")[0];
    w.app.workspace.setActiveLeaf(view.leaf, { focus: true });
    view.editor.focus();
    view.editor.setCursor({ line: view.editor.lastLine(), ch: 0 });
    return true;
  });
  await heard();
  await lab.type("note");
  await sleep(2500);
  const control = await heard();
  note("control", {
    sync: control.sync.length,
    credit: control.credit.length,
    written: control.written.length,
    stamped: control.stamped.length,
    changes: control.changes,
  });
  check(
    "control: four letters in the note itself are heard, credited, written and stamped",
    [control.sync, control.credit, control.written, control.stamped].every(
      list => list.includes(OTHERS) || list.includes(`modify ${OTHERS}`),
    ),
    control,
  );
  await lab.eval(() => {
    (globalThis as any).__nosy.reset();
    return true;
  });

  const typing = ids[0]!;
  await go(typing);
  await lab.eval(async (filePath: string) => {
    const w = globalThis as any;
    await w.app.fileManager.renameFile(w.app.vault.getFileByPath(filePath), filePath.replace(/[^/]+$/, "新名字.md"));
    return true;
  }, OTHERS);
  await sleep(500);
  await go(typing);
  await lab.enter();
  await lab.type("[[#");
  await sleep(400);
  const headings = (await lab.suggestions()) ?? [];
  await lab.eval(() => {
    (globalThis as any).app.workspace.editorSuggest.close();
    return true;
  });
  check("the note was renamed: its headings are still offered", headings.some(item => item.startsWith("Second part")), headings);

  const wordsBeforeDelete = await lab.eval((id: number) => (globalThis as any).__lab.held[id].field.text as string, typing);
  await lab.eval(async () => {
    const w = globalThis as any;
    await w.app.vault.delete(w.app.vault.getFiles().find((file: { name: string }) => file.name === "新名字.md"));
    return true;
  });
  await sleep(500);
  await lab.eval((id: number) => {
    (globalThis as any).__lab.held[id].field.focus();
    return true;
  }, typing);
  await lab.type("still here");
  await sleep(200);
  const picture = (await pastePicture(lab))[0];
  const lastText = await lab.eval((id: number) => (globalThis as any).__lab.held[id].field.text as string, typing);
  check(
    "the note was deleted: the words stay, a picture finds a place",
    lastText.startsWith(wordsBeforeDelete) && lastText.includes("still here") && Boolean(picture),
    { picture, words: wordsBeforeDelete.slice(-60), last: lastText.slice(-80) },
  );
  check(
    "the deleted note does not come back",
    !(await lab.eval(() =>
      (globalThis as any).app.vault.getFiles().some(
        (file: { name: string }) => file.name === "新名字.md" || file.name === "别人的笔记.md",
      ),
    )),
  );

  await settled();
  const noteDigests = (files: Record<string, string>) =>
    Object.fromEntries(
      Object.entries(files)
        .filter(([rel]) => rel.endsWith(".md"))
        .map(([rel, seen]) => [rel, seen.split(" ")[0] ?? ""]),
    );
  const open2 = noteDigests(await lab.files());
  await go(ids[1]!);
  await lab.type("closed in the middle of a wo", 2);
  const { how } = await lab.host.quit();
  const shut = differences(open2, noteDigests(await lab.files()));
  check(
    "Obsidian closed in the middle of a word: every note has the same bytes",
    how === "app.quit" && !shut.length,
    { how, shut },
  );
}
