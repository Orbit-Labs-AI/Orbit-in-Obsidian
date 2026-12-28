import { OTHERS, pastePicture, sleep, type LabHost, type Reporter } from "./harness.ts";

export const setup = {};

export async function run(lab: LabHost, { check, note }: Reporter): Promise<void> {
  await lab.eval(async (p: string) => {
    const w = globalThis as any;
    await w.app.workspace.getLeaf(false).openFile(w.app.vault.getFileByPath(p), { state: { mode: "source", source: false } });
    return true;
  }, OTHERS);

  const whole = await lab.eval(() => {
    const w = globalThis as any;
    w.__lab.lookAgain();
    const from = performance.now();
    const gone = w.__lab.look();
    return { gone, ms: performance.now() - from };
  });
  check(`nothing is missing in Obsidian ${lab.version}`, !whole.gone.length, whole.gone);
  note("look", { ms: Math.round(whole.ms * 10) / 10 });

  const trial = async (broken: string, shape = "short") => {
    const result = await lab.eval(
      (name: string, shapeArg: string, notePath: string) => {
        const w = globalThis as any;
        const { app } = w;
        const undo: Array<() => void> = (w.__undo = []);
        const put = (object: any, key: string, value: unknown) => {
          const had = Object.getOwnPropertyDescriptor(object, key);
          Object.defineProperty(object, key, { value, configurable: true, writable: true });
          undo.push(() => {
            if (had) Object.defineProperty(object, key, had);
            else delete object[key];
          });
        };
        const md = app.embedRegistry.embedByExtension.md;
        const embed = md({ app, containerEl: document.createElement("div"), state: {} }, null, "");
        embed.load();
        embed.editable = true;
        embed.showEditor();
        const Embed = Object.getPrototypeOf(embed);
        const Base = Object.getPrototypeOf(Object.getPrototypeOf(embed.editMode));
        const Root = Object.getPrototypeOf(Base);
        const probe = embed.editMode;
        const breaks: Record<string, () => void> = {
          embedRegistry: () => put(app, "embedRegistry", undefined),
          "embedByExtension.md": () => put(app.embedRegistry.embedByExtension, "md", undefined),
          "embed.showEditor throws": () =>
            put(Embed, "showEditor", () => {
              throw new Error("changed");
            }),
          "embed.editMode renamed": () => put(Embed, "showEditor", () => {}),
          "set renamed": () => {
            put(Base, "set", undefined);
            put(Root, "set", undefined);
          },
          "buildLocalExtensions renamed": () => {
            put(Base, "buildLocalExtensions", undefined);
            put(Root, "buildLocalExtensions", undefined);
          },
          "onUpdate renamed": () => {
            put(Base, "onUpdate", undefined);
            put(Root, "onUpdate", undefined);
          },
          "file is a plain property": () => put(Root, "file", null),
          "set throws": () =>
            put(Base, "set", () => {
              throw new Error("set changed");
            }),
          "clipboardManager without getSourceFile": () => {
            put(Object.getPrototypeOf(probe.clipboardManager), "getSourceFile", undefined);
          },
          "editTableCell renamed": () => put(Root, "editTableCell", undefined),
          "search without onDocChange": () => put(Object.getPrototypeOf(probe.search), "onDocChange", undefined),
          "inTableCell gone": () => put(Object.getPrototypeOf(probe.editor), "inTableCell", undefined),
          "hypermd gone": () => {
            const { getMode } = w.CodeMirror;
            put(w.CodeMirror, "getMode", (config: unknown, mode: { name?: string }) =>
              mode?.name === "hypermd" ? getMode(config, "null") : getMode(config, mode),
            );
          },
          "unsetActiveEditor renamed": () => put(Object.getPrototypeOf(app.workspace), "unsetActiveEditor", undefined),
          "editorCommands renamed": () => put(app.commands, "editorCommands", undefined),
          "new TFile wants something else": () => {
            const File = Object.getPrototypeOf(app.vault.getFiles()[0]);
            const { setPath } = File;
            put(File, "setPath", function (this: { path?: string }, p: string) {
              if (p === "a/b.md" || (p === notePath && !this.path)) throw new Error("changed");
              return setPath.call(this, p);
            });
          },
          "internalPlugins changed": () => put(app.internalPlugins, "getEnabledPluginById", undefined),
        };
        if (name !== "nothing") breaks[name]!();
        if (name !== "unsetActiveEditor renamed") {
          embed.unload();
          w.__lab.lookAgain();
        }
        const gone = (w.__lab.look() as Array<{ name: string; without: string }>).map(
          ({ name: n, without }) => `${n}: ${without}`,
        );
        const id = w.__lab.open({ note: notePath, shape: shapeArg, text: "" });
        w.__lab.held[id].field.focus();
        return { id, gone, kind: w.__lab.held[id].field.kind as "native" | "plain" };
      },
      broken,
      shape,
      OTHERS,
    );
    const { id } = result;
    await lab.type("some **words**");
    await lab.enter({ wait: 40 });
    await lab.type("- one");
    await lab.enter({ wait: 40 });
    await lab.type("two @陈");
    await sleep(260);
    const people =
      (await lab.suggestions(3))
      ?? (await lab.eval(() => {
        const open = document.querySelector(".cm-tooltip-autocomplete");
        return open ? [...open.querySelectorAll("li")].map(el => el.textContent ?? "") : null;
      }));
    await lab.enter({ wait: 120 });
    const text = await lab.eval((i: number) => (globalThis as any).__lab.held[i].field.text as string, id);
    await lab.enter({ mod: true });
    const sent = await lab.eval((i: number) => (globalThis as any).__lab.held[i].log.includes("submit") as boolean, id);
    const picture = (await pastePicture(lab))[0] ?? null;
    await lab.letter("z", { mod: true, wait: 60 });
    await lab.escape();
    const closed = await lab.eval((i: number) => !(globalThis as any).__lab.held[i].modal.isOpen, id);
    const active = await lab.eval(() => {
      const w = globalThis as any;
      for (const undoFn of w.__undo.reverse()) undoFn();
      w.__lab.lookAgain();
      return w.app.workspace.activeEditor === w.app.workspace.activeLeaf.view;
    });
    return { gone: result.gone, kind: result.kind, people, text, sent, picture, closed, active };
  };

  const NAMES = [
    "nothing",
    "embedRegistry",
    "embedByExtension.md",
    "embed.showEditor throws",
    "embed.editMode renamed",
    "set renamed",
    "buildLocalExtensions renamed",
    "onUpdate renamed",
    "file is a plain property",
    "set throws",
    "clipboardManager without getSourceFile",
    "editTableCell renamed",
    "search without onDocChange",
    "inTableCell gone",
    "hypermd gone",
    "unsetActiveEditor renamed",
    "editorCommands renamed",
    "new TFile wants something else",
    "internalPlugins changed",
  ] as const;

  const table: Record<string, { kind: string; gone: string[]; picture: string | null }> = {};
  for (const name of NAMES) {
    const seen = await trial(name);
    table[name] = { kind: seen.kind, gone: seen.gone, picture: seen.picture };
    const works =
      seen.text === "some **words**\n- one\n- two @陈一 "
      && seen.sent
      && Boolean(seen.picture)
      && seen.closed
      && seen.active;
    check(`${name}: writing, a list, @, a picture, sending and leaving still work (${seen.kind})`, works, seen);
    if (name !== "nothing" && name !== "unsetActiveEditor renamed") {
      check(`${name}: the look at start says so`, seen.gone.length > 0, seen.gone);
    }
  }
  note("table", table);
}
