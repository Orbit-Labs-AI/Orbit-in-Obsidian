import { differences, OTHERS, pastePicture, sleep, type LabHost, type Reporter } from "./harness.ts";

export const setup = { team: true };

const WAYS = ["today", "note", "same path", "own path", "ours"] as const;
const UNDO = "项目/协作测试/并发编辑.md";

const openNote = (lab: LabHost, filePath: string) =>
  lab.eval(async (p: string) => {
    const w = globalThis as any;
    const leaf = w.app.workspace.getLeaf(false);
    await leaf.openFile(w.app.vault.getFileByPath(p), { state: { mode: "source", source: false } });
    await new Promise(resolve => setTimeout(resolve, 200));
    return leaf.view.file?.path === p;
  }, filePath);

const read = (lab: LabHost, filePath: string): Promise<string> =>
  lab.eval(async (p: string) => {
    const w = globalThis as any;
    return w.app.vault.read(w.app.vault.getFileByPath(p));
  }, filePath);

const restore = (lab: LabHost, filePath: string, text: string) =>
  lab.eval(async (p: string, body: string) => {
    const w = globalThis as any;
    const { vault, metadataCache } = w.app;
    const file = vault.getFileByPath(p);
    if ((await vault.read(file)) === body) return false;
    const seen = new Promise<boolean>(resolve => {
      const ref = metadataCache.on("changed", (changed: unknown) => {
        if (changed === file) {
          metadataCache.offref(ref);
          resolve(true);
        }
      });
      setTimeout(() => resolve(false), 2500);
    });
    await vault.modify(file, body);
    return seen;
  }, filePath, text);

const listen = (lab: LabHost) =>
  lab.eval(() => {
    const w = globalThis as any;
    const { plugins } = w.app.plugins;
    const heard = (w.__heard = { sync: {} as Record<string, number>, credit: {} as Record<string, number> });
    const count = (bag: Record<string, number>, p: string) => {
      bag[p] = (bag[p] ?? 0) + 1;
    };
    const { tracker } = plugins["orbit-sync"];
    const credit = plugins["orbit-identity"].extension._attribution;
    const edit = tracker.edit.bind(tracker);
    const queue = credit.queueContribution.bind(credit);
    tracker.edit = (p: string, ...rest: unknown[]) => {
      count(heard.sync, p);
      return edit(p, ...rest);
    };
    credit.queueContribution = (file: { path: string }, ...rest: unknown[]) => {
      count(heard.credit, file.path);
      return queue(file, ...rest);
    };
    return true;
  });

const heard = (lab: LabHost) =>
  lab.eval(() => {
    const w = globalThis as any;
    const { __heard: ours, __nosy: nosy } = w;
    const { change, extension } = nosy.seen;
    const seen = structuredClone({ ...ours, change, extension });
    ours.sync = {};
    ours.credit = {};
    nosy.reset(nosy.seen.stamp);
    return seen;
  });

const open = async (lab: LabHost, way: (typeof WAYS)[number], note: string, text = ""): Promise<number> => {
  const id = await lab.eval(
    (wName: string, n: string, t: string) => {
      const w = globalThis as any;
      return wName === "ours" ? w.__lab.open({ note: n, text: t }) : w.__lab.raw(wName, n, t);
    },
    way,
    note,
    text,
  );
  await lab.eval((i: number) => {
    (globalThis as any).__lab.held[i].field.focus();
    return true;
  }, id);
  return id;
};

const value = (lab: LabHost, id: number): Promise<string> =>
  lab.eval((i: number) => (globalThis as any).__lab.held[i].field.text, id);

const clear = (lab: LabHost, id: number) =>
  lab.eval((i: number) => {
    const w = globalThis as any;
    w.app.workspace.editorSuggest.close();
    w.__lab.held[i].field.text = "";
    return true;
  }, id);

const close = (lab: LabHost, id: number) =>
  lab.eval((i: number) => {
    (globalThis as any).__lab.close(i);
    return true;
  }, id);

const menuTitles = (lab: LabHost): Promise<string[]> =>
  lab.eval(async () => {
    const line = document.querySelector(".modal .cm-line");
    if (!line) return [];
    const box = line.getBoundingClientRect();
    line.dispatchEvent(
      new MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
        clientX: box.left + 14,
        clientY: box.top + 8,
      }),
    );
    await new Promise(resolve => setTimeout(resolve, 200));
    const menu = document.querySelector(".menu");
    const titles = menu ? [...menu.querySelectorAll(".menu-item-title")].map(el => el.textContent ?? "") : [];
    document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    menu?.remove();
    return titles;
  });

const offered = async (lab: LabHost, id: number, typed: string, wait = 250): Promise<string[]> => {
  await lab.type(typed);
  await sleep(wait);
  const list = await lab.suggestions();
  await clear(lab, id);
  return list ?? [];
};

async function tryWay(lab: LabHost, way: (typeof WAYS)[number], original: string): Promise<Record<string, any>> {
  const seen: Record<string, any> = {};
  await restore(lab, OTHERS, original);
  await heard(lab);
  const id = await open(lab, way, OTHERS);
  await lab.type("some words 一些字");
  await sleep(120);
  seen["who"] = await lab.eval(() => {
    const w = globalThis as any;
    return {
      "activeEditor.file": w.app.workspace.activeEditor?.file?.path ?? null,
      "getActiveFile()": w.app.workspace.getActiveFile()?.path ?? null,
    };
  });
  seen["heard"] = await heard(lab);
  await clear(lab, id);
  seen["/"] = await offered(lab, id, "/bold");
  seen["[[#"] = await offered(lab, id, "[[#", 350);
  seen["[^"] = await offered(lab, id, "[^");
  await lab.type("[[#^没有块编号");
  await sleep(450);
  if (await lab.suggestions()) await lab.enter({ wait: 350 });
  const link = /\[\[#\^([\w-]+)/.exec(await value(lab, id))?.[1];
  seen["[[#^"] = !link
    ? "nothing to choose"
    : (await read(lab, OTHERS)).includes(`^${link}`)
      ? "the note got the id"
      : "dead link";
  await clear(lab, id);
  seen["picture"] = (await pastePicture(lab))[0];
  await clear(lab, id);
  await lab.type("# A heading");
  seen["menu"] = (await menuTitles(lab)).filter(title => /this heading|Comment on|Nosy/.test(title));
  await close(lab, id);
  return seen;
}

async function stamps(lab: LabHost, way: (typeof WAYS)[number], original: string): Promise<Record<string, string>> {
  const found: Record<string, string> = {};
  for (const habit of ["info", "active", "current"] as const) {
    await restore(lab, OTHERS, original);
    await lab.eval((h: string) => {
      (globalThis as any).__nosy.reset(h);
      return true;
    }, habit);
    const before = await lab.files();
    const id = await open(lab, way, OTHERS);
    await lab.type("typed in a field", 4);
    await sleep(450);
    const stamped = await lab.eval(() => (globalThis as any).__nosy.seen.stamped as string[]);
    found[habit] = differences(before, await lab.files()).length
      ? "changed the note"
      : stamped[0]
        ? "failed with an error"
        : "nothing";
    await close(lab, id);
  }
  await lab.eval(() => {
    (globalThis as any).__nosy.reset();
    return true;
  });
  return found;
}

async function undoLeak(lab: LabHost, way: (typeof WAYS)[number]): Promise<boolean> {
  await openNote(lab, UNDO);
  const length = await lab.eval(() => {
    const w = globalThis as any;
    const { editor } = w.app.workspace.activeLeaf.view;
    editor.replaceRange("SECRET OF THE NOTE ", { line: editor.lastLine(), ch: 0 });
    editor.undo();
    return editor.getValue().length as number;
  });
  await openNote(lab, OTHERS);
  const id = await open(lab, way, UNDO, "x".repeat(length));
  const leaked = await lab.eval(() => {
    const w = globalThis as any;
    const { editor } = w.app.workspace.activeEditor;
    editor.redo();
    return Boolean(editor.getValue().includes("SECRET"));
  });
  await close(lab, id);
  return leaked;
}

async function undoInNote(lab: LabHost): Promise<boolean> {
  await openNote(lab, UNDO);
  const before = await lab.eval(() => (globalThis as any).app.workspace.activeLeaf.view.editor.getValue() as string);
  await openNote(lab, OTHERS);
  const id = await open(lab, "ours", UNDO, "x".repeat(before.length));
  await lab.type("typed");
  await clear(lab, id);
  await lab.eval(
    (i: number, len: number) => {
      (globalThis as any).__lab.held[i].field.insert("y".repeat(len));
      return true;
    },
    id,
    before.length,
  );
  await close(lab, id);
  await openNote(lab, UNDO);
  const seen = await lab.eval(() => {
    const { editor } = (globalThis as any).app.workspace.activeLeaf.view;
    const out: string[] = [];
    for (const step of ["undo", "undo", "undo", "redo", "redo", "redo", "redo", "redo", "redo"]) {
      editor[step]();
      out.push(editor.getValue());
    }
    return out;
  });
  await restore(lab, UNDO, before);
  return seen.every(text => !/x{9}|y{9}|typed/.test(text));
}

export async function run(lab: LabHost, { check, note }: Reporter): Promise<void> {
  await openNote(lab, OTHERS);
  await listen(lab);
  const original = await read(lab, OTHERS);
  const ways: Record<string, Record<string, any>> = {};
  for (const way of WAYS) {
    ways[way] = { ...(await tryWay(lab, way, original)), stamps: await stamps(lab, way, original) };
    await restore(lab, OTHERS, original);
    ways[way]!["undoLeak"] = await undoLeak(lab, way);
  }
  await heard(lab);
  await lab.eval(() => {
    const { editor } = (globalThis as any).app.workspace.activeLeaf.view;
    editor.focus();
    editor.setCursor({ line: editor.lastLine(), ch: 0 });
    return true;
  });
  await lab.type("typed in the note itself");
  const control = await heard(lab);
  note("ways", ways);
  note("control", control);
  const ours = ways["ours"]!;
  const none = (bag: Record<string, unknown>) => !Object.keys(bag).length;
  check(
    "control: typing in the note itself is heard by both listeners of dev.23 and by the other plugin",
    [control.sync, control.credit, control.change.info].every((bag: Record<string, number>) => (bag[OTHERS] ?? 0) > 0),
    control,
  );
  check(
    "the headings of the own note are offered",
    (ours["[[#"] as string[]).some(item => item.startsWith("Second part")),
    ours["[[#"],
  );
  check("a link to a paragraph of the own note works", ours["[[#^"] === "the note got the id", ours["[[#^"]);
  check("no footnotes of the note are offered", !(ours["[^"] as string[]).length, ours["[^"]);
  check(
    "a pasted picture lies where the note keeps its pictures",
    String(ours["picture"] ?? "").startsWith("项目/协作测试/附件/"),
    ours["picture"],
  );
  check("the menu has no entry from other plugins or acting on the note", (ours["menu"] as string[]).length === 0, ours["menu"]);
  check(
    "nobody hears of an edit of a note",
    none(ours["heard"].sync)
      && none(ours["heard"].credit)
      && none(ours["heard"].change.info)
      && Object.keys(ours["heard"].extension).join() === "null",
    ours["heard"],
  );
  check(
    "no plugin stamps the note",
    Object.values(ours["stamps"] as Record<string, string>).every(result => result === "nothing"),
    ours["stamps"],
  );
  check("the undo history of the note stays out of the field", !ours["undoLeak"]);
  check("the undo history of the field stays out of the note", await undoInNote(lab));
}
