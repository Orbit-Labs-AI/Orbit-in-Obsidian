import { differences, NOTE, OTHERS, sleep, type LabHost, type Reporter } from "./harness.ts";

export const setup = { adversary: true };

export async function run(lab: LabHost, { check, note }: Reporter): Promise<void> {
  await lab.eval(async (p: string) => {
    const w = globalThis as any;
    await w.app.workspace.getLeaf(false).openFile(w.app.vault.getFileByPath(p), { state: { mode: "source", source: false } });
    return true;
  }, OTHERS);
  await sleep(250);

  const rootScopeKeysBefore = await lab.eval(() => (globalThis as any).app.scope.keys.length as number);
  const victimPath = "项目/协作测试/被害笔记.md";
  await lab.eval(async (p: string) => {
    const w = globalThis as any;
    const existing = w.app.vault.getFileByPath(p);
    const file = existing ?? (await w.app.vault.create(p, "# Victim\n\nImportant user note content."));
    const leaf = w.app.workspace.getLeaf(false);
    await leaf.openFile(file, { state: { mode: "source", source: false } });
    await new Promise(resolve => setTimeout(resolve, 250));
    return true;
  }, victimPath);

  {
    const beforeFiles = await lab.files();
    const id = await lab.eval((p: string) => (globalThis as any).__lab.open({ note: p, text: "palette" }), victimPath);
    await lab.eval((i: number) => {
      (globalThis as any).__lab.held[i].field.focus();
      return true;
    }, id);
    await sleep(100);

    const dangerousQueries = ["Delete current file", "Move file", "Insert template", "Insert new base"];
    const dangerousMatches: Record<string, string | null> = {};
    for (const query of dangerousQueries) {
      await lab.letter("p", { mod: true, wait: 250 });
      await lab.type(query, 4);
      await sleep(180);
      dangerousMatches[query] = await lab.eval(
        () => document.querySelector(".prompt .suggestion-item.is-selected")?.textContent ?? null,
      );
      await lab.enter({ wait: 220 });
      const stillPrompt = await lab.eval(() => Boolean(document.querySelector(".prompt")));
      if (stillPrompt) await lab.escape({ wait: 150 });
    }
    const stillExists = await lab.eval((p: string) => Boolean((globalThis as any).app.vault.getFileByPath(p)), victimPath);
    const diffAfterPalette = differences(beforeFiles, await lab.files());
    check(
      "A1.1 Mod+P in dialog never offers Delete/Move/Template/Base commands and leaves victim note untouched",
      stillExists && diffAfterPalette.length === 0 && Object.values(dangerousMatches).every(v => v === null),
      { stillExists, diffAfterPalette, dangerousMatches },
    );

    await lab.eval((i: number) => {
      const f = (globalThis as any).__lab.held[i].field;
      f.text = "palette";
      f.focus();
      return true;
    }, id);
    await lab.letter("a", { mod: true, wait: 60 });
    await lab.letter("p", { mod: true, wait: 250 });
    await lab.escape({ wait: 180 });
    const afterPaletteEsc = await lab.eval((i: number) => {
      const h = (globalThis as any).__lab.held[i];
      return {
        dialogOpen: Boolean(h.modal.isOpen),
        promptOpen: Boolean(document.querySelector(".prompt")),
        focusedInField: Boolean(h.field.el.contains(document.activeElement)),
      };
    }, id);
    check(
      "A1.1 Escape from safe palette keeps dialog open and restores focus to field",
      afterPaletteEsc.dialogOpen && !afterPaletteEsc.promptOpen && afterPaletteEsc.focusedInField,
      afterPaletteEsc,
    );

    await lab.letter("a", { mod: true, wait: 60 });
    await lab.letter("p", { mod: true, wait: 250 });
    await lab.type("Toggle bold", 4);
    await sleep(200);
    await lab.enter({ wait: 250 });
    const afterBold = await lab.eval((i: number) => {
      const h = (globalThis as any).__lab.held[i];
      return {
        text: h.field.text as string,
        focusedInField: Boolean(h.field.el.contains(document.activeElement)),
      };
    }, id);
    check(
      "A1.1 safe palette runs Toggle bold on the field and restores focus",
      afterBold.text === "**palette**" && afterBold.focusedInField,
      afterBold,
    );
    await lab.eval((i: number) => {
      (globalThis as any).__lab.close(i);
      return true;
    }, id);
  }

  {
    await lab.eval(() => {
      const w = globalThis as any;
      w.__adv.reset();
      const host = w.app.workspace.getLeavesOfType("markdown")[0].view.contentEl;
      host.querySelector(".verdict-panel")?.remove();
      const panel = host.createDiv("verdict-panel");
      panel.style.cssText = "position:absolute;right:0;top:0;width:280px;z-index:20;background:var(--background-primary);padding:8px;";
      return true;
    });
    const tabsBefore = await lab.eval(() => {
      const w = globalThis as any;
      let count = 0;
      w.app.workspace.iterateRootLeaves(() => {
        count++;
      });
      return [count, w.app.workspace.getActiveFile()?.path, w.app.workspace.activeLeaf?.view?.getMode?.()].join();
    });

    const panelId = await lab.eval((p: string) => (globalThis as any).__lab.open({ note: p, into: ".verdict-panel", text: "panel" }), victimPath);
    await lab.eval((i: number) => {
      (globalThis as any).__lab.held[i].field.focus();
      return true;
    }, panelId);
    await sleep(100);

    await lab.letter("p", { mod: true, wait: 250 });
    await lab.type("Delete current file", 4);
    await sleep(180);
    const panelDelMatch = await lab.eval(() => document.querySelector(".prompt .suggestion-item.is-selected")?.textContent ?? null);
    await lab.escape({ wait: 150 });
    for (const key of ["w", "e", "n", "o"]) await lab.letter(key, { mod: true, wait: 100 });
    await lab.letter("k", { mod: true, shift: true, wait: 150 });

    await lab.type(" @al", 15);
    await sleep(220);
    const atOpen = Boolean(await lab.suggestions(4));
    await lab.letter("k", { mod: true, shift: true, wait: 150 });
    await lab.escape({ wait: 120 });

    await lab.type(" [[", 15);
    await sleep(250);
    const linkOpen = Boolean(await lab.suggestions(4));
    await lab.letter("k", { mod: true, shift: true, wait: 150 });
    await lab.escape({ wait: 120 });

    const tabsAfter = await lab.eval(() => {
      const w = globalThis as any;
      let count = 0;
      w.app.workspace.iterateRootLeaves(() => {
        count++;
      });
      return [count, w.app.workspace.getActiveFile()?.path, w.app.workspace.activeLeaf?.view?.getMode?.()].join();
    });
    const globalRuns = await lab.eval(() => [...(globalThis as any).__adv.log.globalHotkeyRuns] as string[]);
    const victimAlive = await lab.eval((p: string) => Boolean((globalThis as any).app.vault.getFileByPath(p)), victimPath);
    await lab.eval((i: number) => {
      (globalThis as any).__lab.close(i);
      document.querySelector(".verdict-panel")?.remove();
      return true;
    }, panelId);

    check(
      "A1.1 sibling: panel Mod+P, Mod+W/E/N/O and third-party Mod+Shift+K (including during @ and [[ suggest) touch no file",
      panelDelMatch === null && tabsAfter === tabsBefore && globalRuns.length === 0 && victimAlive && atOpen && linkOpen,
      { panelDelMatch, tabsBefore, tabsAfter, globalRuns, victimAlive, atOpen, linkOpen },
    );
  }

  await lab.eval(async (p: string) => {
    const w = globalThis as any;
    const leaf = w.app.workspace.getLeaf(false);
    await leaf.openFile(w.app.vault.getFileByPath(p), { state: { mode: "source", source: false } });
    await new Promise(resolve => setTimeout(resolve, 200));
    return true;
  }, OTHERS);

  {
    const beforeFiles = await lab.files();
    const id = await lab.eval((p: string) => (globalThis as any).__lab.open({ note: p, text: "hello" }), OTHERS);
    await lab.eval((i: number) => {
      (globalThis as any).__lab.held[i].field.focus();
      return true;
    }, id);
    await sleep(100);

    await lab.type(" /bookmark", 8);
    await sleep(250);
    const bmSugg = await lab.suggestions(6);
    await lab.eval((i: number) => {
      const w = globalThis as any;
      w.app.workspace.editorSuggest.close();
      const f = w.__lab.held[i].field;
      f.text = "hello";
      f.focus();
      return true;
    }, id);
    await lab.type(" /base", 8);
    await sleep(250);
    const baseSugg = await lab.suggestions(6);

    await lab.eval((i: number) => {
      const w = globalThis as any;
      w.__adv.reset();
      w.app.workspace.editorSuggest.close();
      const f = w.__lab.held[i].field;
      f.text = "hello ";
      f.focus();
      return true;
    }, id);
    await lab.letter("y", { mod: true, shift: true, wait: 160 });
    await lab.letter("p", { mod: true, wait: 220 });
    await lab.type("RecordCurrentMarker", 4);
    await sleep(160);
    const stampPalette = await lab.eval(() => document.querySelector(".prompt .suggestion-item.is-selected")?.textContent ?? null);
    await lab.escape({ wait: 150 });
    await lab.type("/RecordCurrentMarker", 4);
    await sleep(220);
    const stampSlash = await lab.suggestions(6);
    await lab.eval((i: number) => {
      const w = globalThis as any;
      w.app.workspace.editorSuggest.close();
      const f = w.__lab.held[i].field;
      f.text = "hello ";
      f.focus();
      return true;
    }, id);
    await lab.type("/shout", 8);
    await sleep(220);
    const shoutSugg = await lab.suggestions(6);
    await lab.eval((i: number) => {
      const w = globalThis as any;
      w.app.workspace.editorSuggest.close();
      w.__allowOwnOff = w.__lab.allowFieldCommand({
        id: "adversary:adversary-shout",
        shapes: ["short", "long"],
        slash: true,
        menu: { title: "Orbit Allowed Shout", icon: "lucide-sparkles" },
      });
      const f = w.__lab.held[i].field;
      f.text = "hello ";
      f.focus();
      return true;
    }, id);
    await lab.type("/shout", 8);
    await sleep(220);
    const allowedSlash = await lab.suggestions(6);
    if (allowedSlash?.length) await lab.enter({ wait: 150 });
    const afterAllowed = await lab.eval((i: number) => {
      const w = globalThis as any;
      const text = w.__lab.held[i].field.text as string;
      w.__allowOwnOff?.();
      return text;
    }, id);

    const allEditorCmdIds = await lab.eval(() => Object.keys((globalThis as any).app.commands.editorCommands ?? {}).sort());
    note("obsidianEditorCommands", allEditorCmdIds);
    const stampHits = await lab.eval(() => [...(globalThis as any).__adv.log.stampHits]);
    const diffSlash = differences(beforeFiles, await lab.files());
    await lab.eval((i: number) => {
      (globalThis as any).__lab.close(i);
      return true;
    }, id);

    check(
      "B1 allowlist: third-party commands blocked in hotkey, palette and /, while explicitly allowed commands work",
      (!bmSugg || !bmSugg.some(s => /bookmark/i.test(s)))
        && (!baseSugg || !baseSugg.some(s => /base/i.test(s)))
        && stampPalette === null
        && (!stampSlash || stampSlash.length === 0)
        && (!shoutSugg || shoutSugg.length === 0)
        && Boolean(allowedSlash?.some(s => /Adversary: Shout word/.test(s)))
        && afterAllowed.includes("SHOUT!")
        && stampHits.length === 0
        && diffSlash.length === 0,
      { bmSugg, baseSugg, stampPalette, stampSlash, shoutSugg, allowedSlash, afterAllowed, stampHits, diffSlash },
    );
  }

  {
    const id = await lab.eval((p: string) => (globalThis as any).__lab.open({ note: p, text: "" }), OTHERS);
    const inspectMenuAt = async (content: string, selector: string) => {
      await lab.eval(
        (i: number, text: string) => {
          const w = globalThis as any;
          const f = w.__lab.held[i].field;
          f.text = text;
          f.focus();
          return true;
        },
        id,
        content,
      );
      await sleep(180);
      return lab.eval(
        async (i: number, sel: string) => {
          const root = (globalThis as any).__lab.held[i].field.el as HTMLElement;
          const target = root.querySelector(sel) ?? root.querySelector(".cm-line");
          if (!target) return [] as string[];
          const box = target.getBoundingClientRect();
          target.dispatchEvent(
            new MouseEvent("contextmenu", {
              bubbles: true,
              cancelable: true,
              clientX: box.left + Math.min(20, Math.max(4, box.width / 2)),
              clientY: box.top + Math.min(10, Math.max(4, box.height / 2)),
            }),
          );
          await new Promise(resolve => setTimeout(resolve, 200));
          const openMenu = document.querySelector(".menu");
          const titles = openMenu ? [...openMenu.querySelectorAll(".menu-item-title")].map(el => el.textContent ?? "") : [];
          document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
          openMenu?.remove();
          return titles;
        },
        id,
        selector,
      );
    };

    const menus = {
      plain: await inspectMenuAt("plain words", ".cm-line"),
      heading: await inspectMenuAt("# Heading one", ".cm-line"),
      wikilink: await inspectMenuAt("see [[图片]] end", ".cm-hmd-internal-link"),
      unresolved: await inspectMenuAt("see [[不存在的笔记]] end", ".cm-hmd-internal-link"),
      footnote: await inspectMenuAt("text[^1]\n\n[^1]: note", ".cm-footref, .cm-line"),
    };
    await lab.eval((i: number) => {
      (globalThis as any).__lab.close(i);
      return true;
    }, id);

    const forbidden = /delete current file|delete file|delete footnote|move file|rename|merge entire file|bookmark|new base|create file|adversary|nosy|markcurrent/i;
    const leaked = Object.fromEntries(
      Object.entries(menus)
        .map(([k, list]) => [k, list.filter(t => forbidden.test(t))] as const)
        .filter(([, hits]) => hits.length > 0),
    );
    const hasBuiltin = menus.plain.some(t => /copy|复制|format|格式/i.test(t));
    check(
      "B1 context menu allowlist: strips all third-party, file-mutating, Bases and create items while keeping built-in Obsidian text items",
      Object.keys(leaked).length === 0 && hasBuiltin,
      { leaked, menus },
    );

    const beforeClickFiles = await lab.files();
    const clickId = await lab.eval(
      (p: string) => (globalThis as any).__lab.open({ note: p, text: "[[PlainClickJudge]]\n\n尾" }),
      OTHERS,
    );
    await lab.eval((i: number) => {
      (globalThis as any).__lab.held[i].field.focus();
      return true;
    }, clickId);
    await sleep(180);
    await lab.click(".modal .cm-hmd-internal-link .cm-underline", { wait: 450 });
    await lab.click(".modal .cm-hmd-internal-link .cm-underline", { modifiers: process.platform === "darwin" ? 4 : 2, wait: 450 });
    const clickState = await lab.eval((i: number) => {
      const h = (globalThis as any).__lab.held[i];
      return {
        open: Boolean(h.modal.isOpen),
        focused: Boolean(h.field.el.contains(document.activeElement)),
        createdPlain: Boolean((globalThis as any).app.vault.getAbstractFileByPath("PlainClickJudge.md")),
      };
    }, clickId);
    const clickDiff = differences(beforeClickFiles, await lab.files());
    await lab.eval((i: number) => {
      (globalThis as any).__lab.close(i);
      return true;
    }, clickId);
    check(
      "B2 unresolved link click (plain and Mod) opens nothing, creates nothing, and keeps focus in field",
      clickDiff.length === 0 && !clickState.createdPlain && clickState.open && clickState.focused,
      { clickDiff, clickState },
    );

    const beforeOrphanFiles = await lab.files();
    const noteBeforeOrphan = await lab.eval(() => (globalThis as any).app.workspace.activeLeaf.view.editor.getValue() as string);
    const orphanId = await lab.eval(
      (p: string) => (globalThis as any).__lab.open({ note: p, text: "Temporary" }),
      OTHERS,
    );
    await lab.eval((i: number) => {
      (globalThis as any).__lab.held[i].field.focus();
      return true;
    }, orphanId);
    await sleep(120);
    await lab.letter("p", { mod: true, wait: 220 });
    await lab.type("horizontal rule", 4);
    await sleep(180);
    const promptBeforeClose = await lab.eval(() => Boolean(document.querySelector(".prompt")));
    await lab.eval((i: number) => {
      (globalThis as any).__lab.close(i);
      return true;
    }, orphanId);
    await sleep(220);
    const promptAfterDialogClose = await lab.eval(() => Boolean(document.querySelector(".prompt")));
    await lab.enter({ wait: 400 });
    const noteAfterDialogClose = await lab.eval(() => (globalThis as any).app.workspace.activeLeaf.view.editor.getValue() as string);
    const hrInsertedDialog = (noteAfterDialogClose.match(/^---$/gm)?.length ?? 0) > (noteBeforeOrphan.match(/^---$/gm)?.length ?? 0);
    await lab.eval((orig: string) => {
      const ed = (globalThis as any).app.workspace.activeLeaf.view.editor;
      if (ed.getValue() !== orig) ed.setValue(orig);
      return true;
    }, noteBeforeOrphan);
    const orphanDialogDiff = differences(beforeOrphanFiles, await lab.files());
    check(
      "B3 palette closes immediately when dialog closes and Enter afterwards never runs the palette command",
      promptBeforeClose && !promptAfterDialogClose && !hrInsertedDialog && orphanDialogDiff.length === 0,
      { promptBeforeClose, promptAfterDialogClose, hrInsertedDialog, orphanDialogDiff },
    );
  }

  {
    const id = await lab.eval((p: string) => (globalThis as any).__lab.open({ note: p, text: "in main dialog" }), OTHERS);
    await lab.eval((i: number) => {
      (globalThis as any).__lab.held[i].field.focus();
      return true;
    }, id);
    await sleep(100);
    const mainToPop = await lab.eval(async (p: string) => {
      const w = globalThis as any;
      const leaf = w.app.workspace.openPopoutLeaf();
      await leaf.openFile(w.app.vault.getFileByPath(p), { state: { mode: "source", source: false } });
      await new Promise(resolve => setTimeout(resolve, 400));
      leaf.view.editor.focus();
      await new Promise(resolve => setTimeout(resolve, 150));
      const stuckOnField = Boolean(w.app.workspace.activeEditor?.orbitField);
      const activeFile = w.app.workspace.activeEditor?.file?.path ?? null;
      const popDocHasFocus = leaf.getContainer().doc.activeElement === leaf.view.editor.cm.contentDOM;
      const mainHasFocus = document.hasFocus();
      const popHasFocus = leaf.getContainer().doc.hasFocus();
      leaf.detach();
      return { stuckOnField, activeFile, popDocHasFocus, mainHasFocus, popHasFocus };
    }, NOTE);
    await lab.eval((i: number) => {
      (globalThis as any).__lab.close(i);
      return true;
    }, id);

    const popFieldId = await lab.eval((p: string) => (globalThis as any).__lab.open({ note: p, into: "popout", text: "in popout" }), OTHERS);
    await sleep(300);
    await lab.eval((i: number) => {
      (globalThis as any).__lab.held[i].field.focus();
      return true;
    }, popFieldId);
    await sleep(150);
    const popToMain = await lab.eval(async () => {
      const w = globalThis as any;
      const mainLeaf = w.app.workspace.getLeavesOfType("markdown")[0];
      w.app.workspace.setActiveLeaf(mainLeaf, { focus: true });
      mainLeaf.view.editor.focus();
      await new Promise(resolve => setTimeout(resolve, 150));
      const stuckOnField = Boolean(w.app.workspace.activeEditor?.orbitField);
      const activeFile = w.app.workspace.activeEditor?.file?.path ?? null;
      return { stuckOnField, activeFile };
    });
    await lab.eval((i: number) => {
      const w = globalThis as any;
      w.__lab.close(i);
      const popouts: any[] = [];
      w.app.workspace.iterateAllLeaves((leaf: any) => {
        if (leaf.view?.containerEl?.ownerDocument !== document) popouts.push(leaf);
      });
      for (const leaf of popouts) leaf.detach();
      return true;
    }, popFieldId);

    check(
      "A1.7 activeEditor releases cleanly across main <-> popout window focus switches",
      !mainToPop.stuckOnField && Boolean(mainToPop.activeFile) && !popToMain.stuckOnField && Boolean(popToMain.activeFile),
      { mainToPop, popToMain },
    );
  }

  {
    const id = await lab.eval((p: string) => (globalThis as any).__lab.open({ note: p, text: "" }), OTHERS);
    await lab.eval((i: number) => {
      (globalThis as any).__lab.held[i].field.focus();
      return true;
    }, id);
    await lab.type("/中文@Al", 15);
    await sleep(250);
    const slashThenAt = await lab.suggestions(5);

    await lab.eval(() => {
      const w = globalThis as any;
      const all = w.__lab.triggers.all;
      const arr = [...all];
      all.clear();
      for (const item of arr.reverse()) all.add(item);
      return true;
    });
    await lab.eval((i: number) => {
      const w = globalThis as any;
      w.app.workspace.editorSuggest.close();
      const f = w.__lab.held[i].field;
      f.text = "";
      f.focus();
      return true;
    }, id);
    await lab.type("@陈", 15);
    await sleep(220);
    await lab.enter({ wait: 100 });
    await lab.type("/", 15);
    await sleep(250);
    const slashAfterPickedAt = await lab.suggestions(5);

    await lab.eval(() => {
      const w = globalThis as any;
      const all = w.__lab.triggers.all;
      const arr = [...all];
      all.clear();
      for (const item of arr.reverse()) all.add(item);
      w.__verdictRemoveTilde = w.__lab.triggers.add({
        id: "verdict.tilde",
        opens: "~",
        find: ({ query }: { query: string }) => ["Beta"].filter(x => x.toLowerCase().includes(query.toLowerCase())),
        show: (item: string, row: HTMLElement) => row.createSpan({ text: item }),
        text: (item: string) => `~${item} `,
        value: (item: string) => `tilde:${item}`,
      });
      return true;
    });
    await lab.eval((i: number) => {
      const w = globalThis as any;
      w.app.workspace.editorSuggest.close();
      const f = w.__lab.held[i].field;
      f.text = "";
      f.focus();
      return true;
    }, id);
    await lab.type("@alph", 15);
    await sleep(220);
    await lab.enter({ wait: 100 });
    await lab.type("~Be", 15);
    await sleep(250);
    const tildeAfterAt = await lab.suggestions(4);

    await lab.eval((i: number) => {
      const w = globalThis as any;
      w.__verdictRemoveTilde?.();
      w.app.workspace.editorSuggest.close();
      const f = w.__lab.held[i].field;
      f.text = "";
      f.focus();
      return true;
    }, id);
    await lab.type("hello @zzzz", 15);
    await sleep(300);
    const fallback3p = await lab.suggestions(4);
    await lab.eval((i: number) => {
      (globalThis as any).__lab.close(i);
      return true;
    }, id);

    check(
      "B2.13/V4 multi-trigger ordering and fallthrough work across /, @, ~ and yield to third-party @",
      Boolean(slashThenAt?.some(x => x.includes("AlphainO")))
        && Boolean(slashAfterPickedAt?.length)
        && Boolean(tildeAfterAt?.some(x => x.includes("Beta")))
        && Boolean(fallback3p?.some(x => x.includes("fallback-match-zzzz"))),
      { slashThenAt, slashAfterPickedAt, tildeAfterAt, fallback3p },
    );
  }

  {
    const id = await lab.eval((p: string) => (globalThis as any).__lab.open({ note: p, text: "" }), OTHERS);
    await lab.eval((i: number) => {
      (globalThis as any).__lab.held[i].field.focus();
      return true;
    }, id);
    await lab.type("@al", 15);
    await sleep(250);
    const suggBefore = await lab.suggestions(4);
    await lab.compose("ph");
    await sleep(80);
    await lab.enter({ composing: true, wait: 150 });
    const afterEnter = await lab.eval((i: number) => {
      const h = (globalThis as any).__lab.held[i];
      return {
        text: h.field.text as string,
        composing: Boolean(h.field.view.composing),
        suggOpen: Boolean(document.querySelector(".suggestion-container")),
      };
    }, id);
    await lab.escape({ composing: true, wait: 150 });
    const afterEsc = await lab.eval((i: number) => {
      const h = (globalThis as any).__lab.held[i];
      return {
        open: Boolean(h.modal.isOpen),
        suggOpen: Boolean(document.querySelector(".suggestion-container")),
      };
    }, id);
    await lab.commit("ph");
    await lab.eval((i: number) => {
      (globalThis as any).__lab.close(i);
      return true;
    }, id);
    check(
      "V11 IME Enter and Escape in open Triggers list do not pick or close the list or dialog",
      Boolean(suggBefore?.length)
        && !afterEnter.text.includes("AlphainO")
        && afterEsc.open
        && afterEsc.suggOpen,
      { suggBefore, afterEnter, afterEsc },
    );
  }

  {
    const id = await lab.eval((p: string) => (globalThis as any).__lab.open({ note: p, text: "" }), OTHERS);
    await lab.eval((i: number) => {
      (globalThis as any).__lab.held[i].field.focus();
      return true;
    }, id);
    await lab.type("@alph", 15);
    await sleep(220);
    await lab.enter({ wait: 120 });
    await lab.eval((i: number) => {
      (globalThis as any).__lab.held[i].field.focus(0);
      return true;
    }, id);
    await lab.type("foo", 10);
    await sleep(100);
    const emailPrefix = await lab.eval((i: number) => {
      const w = globalThis as any;
      const f = w.__lab.held[i].field;
      return { text: f.text as string, picks: w.__lab.picksOf(f.view.state).length as number };
    }, id);

    await lab.eval((i: number) => {
      const f = (globalThis as any).__lab.held[i].field;
      f.text = "";
      f.focus();
      return true;
    }, id);
    await lab.type("@alph", 15);
    await sleep(220);
    await lab.enter({ wait: 120 });
    await lab.eval((i: number) => {
      (globalThis as any).__lab.held[i].field.focus(0);
      return true;
    }, id);
    await lab.type("请 ", 10);
    await sleep(100);
    const zhPrefix = await lab.eval((i: number) => {
      const w = globalThis as any;
      const f = w.__lab.held[i].field;
      return { text: f.text as string, picks: w.__lab.picksOf(f.view.state).length as number };
    }, id);
    await lab.eval((i: number) => {
      (globalThis as any).__lab.close(i);
      return true;
    }, id);
    check(
      "B2.14 word prefix foo@AlphainO invalidates pick while Chinese prefix preserves it",
      emailPrefix.text === "foo@AlphainO " && emailPrefix.picks === 0 && zhPrefix.text === "请 @AlphainO " && zhPrefix.picks === 1,
      { emailPrefix, zhPrefix },
    );
  }

  {
    const hNote = "项目/协作测试/斜杠标题.md";
    await lab.eval(async (p: string) => {
      const w = globalThis as any;
      if (!w.app.vault.getFileByPath(p)) {
        await w.app.vault.create(p, "# Top\n\n## Part 1 / Part 2\n\nbody\n");
      }
      await new Promise(resolve => setTimeout(resolve, 350));
      return true;
    }, hNote);
    const id = await lab.eval((p: string) => (globalThis as any).__lab.open({ note: p, text: "" }), hNote);
    await lab.eval((i: number) => {
      (globalThis as any).__lab.held[i].field.focus();
      return true;
    }, id);
    await lab.type("[[#Part 1", 10);
    await sleep(350);
    const beforeSlash = await lab.suggestions(5);
    await lab.type(" /", 10);
    await sleep(350);
    const afterSlash = await lab.suggestions(5);
    const fileAfterSlash = await lab.eval(() => (globalThis as any).app.workspace.activeEditor?.editMode?.file?.path ?? null);
    await lab.eval((i: number) => {
      (globalThis as any).__lab.close(i);
      return true;
    }, id);
    check(
      "V2 [[#Part 1 / keeps stand-in file and heading suggestions alive",
      Boolean(beforeSlash?.some(x => x.includes("Part 1 / Part 2")))
        && Boolean(afterSlash?.some(x => x.includes("Part 1 / Part 2")))
        && fileAfterSlash === hNote,
      { beforeSlash, afterSlash, fileAfterSlash },
    );
  }

  {
    const id = await lab.eval(() => (globalThis as any).__lab.open({ shape: "short", enter: "send", text: "" }));
    await lab.eval((i: number) => {
      (globalThis as any).__lab.held[i].field.focus();
      return true;
    }, id);
    await lab.type("| a | b |", 10);
    await lab.enter({ wait: 180 });
    const tableState = await lab.eval((i: number) => {
      const h = (globalThis as any).__lab.held[i];
      return { log: [...h.log], text: h.field.text as string };
    }, id);

    await lab.eval((i: number) => {
      const h = (globalThis as any).__lab.held[i];
      h.log.length = 0;
      h.field.text = "```js\nconst a = 1;";
      h.field.focus();
      return true;
    }, id);
    await lab.enter({ wait: 180 });
    const fenceState = await lab.eval((i: number) => {
      const h = (globalThis as any).__lab.held[i];
      return { log: [...h.log], text: h.field.text as string };
    }, id);

    await lab.eval((i: number) => {
      const h = (globalThis as any).__lab.held[i];
      h.log.length = 0;
      h.field.text = "hello chat";
      h.field.focus();
      return true;
    }, id);
    await lab.enter({ wait: 180 });
    const proseLog = await lab.eval((i: number) => [...(globalThis as any).__lab.held[i].log], id);
    await lab.eval((i: number) => {
      (globalThis as any).__lab.close(i);
      return true;
    }, id);
    check(
      "B3.1 enter: send continues newlines in Markdown table rows and code fences while sending plain prose",
      tableState.log.length === 0
        && tableState.text.includes("\n")
        && fenceState.log.length === 0
        && fenceState.text.endsWith("\n")
        && proseLog.includes("submit"),
      { tableState, fenceState, proseLog },
    );
  }

  {
    const v6 = await lab.eval(() => {
      const w = globalThis as any;
      const { app } = w;
      const wsProto = Object.getPrototypeOf(app.workspace);
      const aeDesc = Object.getOwnPropertyDescriptor(wsProto, "activeEditor")!;
      Object.defineProperty(wsProto, "activeEditor", {
        ...(aeDesc.get ? { get: aeDesc.get } : {}),
        set: undefined as unknown as (v: unknown) => void,
        configurable: true,
      });
      w.__lab.lookAgain();
      const goneNoSetter = (w.__lab.look() as Array<{ name: string }>).map(x => x.name);
      Object.defineProperty(wsProto, "activeEditor", aeDesc);
      w.__lab.lookAgain();

      let unloaded = false;
      const origMd = app.embedRegistry.embedByExtension.md;
      app.embedRegistry.embedByExtension.md = (info: unknown, file: unknown, sub: unknown) => {
        const e = origMd(info, file, sub);
        const origUnload = e.unload.bind(e);
        e.unload = () => {
          unloaded = true;
          return origUnload();
        };
        e.showEditor = () => {};
        return e;
      };
      w.__lab.lookAgain();
      const goneNoEditMode = (w.__lab.look() as Array<{ name: string }>).map(x => x.name);
      app.embedRegistry.embedByExtension.md = origMd;
      w.__lab.lookAgain();

      return { goneNoSetter, unloaded, goneNoEditMode };
    });
    check(
      "V6 look(app) detects read-only activeEditor and unloads probe embed in finally when editMode is missing",
      v6.goneNoSetter.includes("workspace.activeEditor") && v6.unloaded && v6.goneNoEditMode.length > 0,
      v6,
    );
  }

  {
    const id = await lab.eval(() => (globalThis as any).__lab.open({ shape: "line", text: "Old title" }));
    const merged = await lab.eval((i: number) => {
      const w = globalThis as any;
      const f = w.__lab.held[i].field;
      f.view.dispatch({
        changes: { from: 0, to: f.view.state.doc.length, insert: "New line 1\n  line 2" },
        userEvent: "input.merge",
      });
      return f.text as string;
    }, id);
    await lab.eval((i: number) => {
      (globalThis as any).__lab.close(i);
      return true;
    }, id);
    check("V9 oneLine accepts and flattens input.merge multiline updates", merged === "New line 1 line 2", merged);
  }

  {
    await lab.eval(() => {
      const w = globalThis as any;
      const desc = Object.getOwnPropertyDescriptor(w.app, "embedRegistry");
      w.__restoreEmbedVerdict = () => {
        if (desc) Object.defineProperty(w.app, "embedRegistry", desc);
        w.__lab.lookAgain();
      };
      Object.defineProperty(w.app, "embedRegistry", { value: undefined, configurable: true, writable: true });
      w.__lab.lookAgain();
      return true;
    });

    const idIme = await lab.eval(() => (globalThis as any).__lab.open({ shape: "line", text: "" }));
    await lab.eval((i: number) => {
      (globalThis as any).__lab.held[i].field.focus();
      return true;
    }, idIme);
    await lab.compose("nihao");
    await sleep(60);
    await lab.enter({ composing: true, wait: 100 });
    await lab.escape({ composing: true, wait: 100 });
    const cdpPlainIme = await lab.eval((i: number) => {
      const h = (globalThis as any).__lab.held[i];
      return { kind: h.field.kind as string, log: [...h.log], open: Boolean(h.modal.isOpen) };
    }, idIme);
    const v12 = await lab.eval((i: number) => {
      const h = (globalThis as any).__lab.held[i];
      const dom = h.field.view.contentDOM as HTMLElement;
      const fire = (key: string, extra: Record<string, unknown> = {}) => {
        dom.dispatchEvent(new KeyboardEvent("keydown", { key, code: key, bubbles: true, cancelable: true, isComposing: true, ...extra }));
      };
      fire("Enter");
      const afterEnter = [...h.log];
      fire("Enter", { metaKey: true, ctrlKey: true });
      const afterModEnter = [...h.log];
      fire("Escape");
      return { afterEnter, afterModEnter, openAfterEsc: Boolean(h.modal.isOpen) };
    }, idIme);
    await lab.commit("你好");
    await lab.eval((i: number) => {
      (globalThis as any).__lab.close(i);
      return true;
    }, idIme);
    check(
      "B3.3/V12 plain mode blocks IME Enter, Mod+Enter and Escape under both CDP composition and synthetic isComposing",
      cdpPlainIme.kind === "plain"
        && cdpPlainIme.log.length === 0
        && cdpPlainIme.open
        && v12.afterEnter.length === 0
        && v12.afterModEnter.length === 0
        && v12.openAfterEsc,
      { cdpPlainIme, v12 },
    );

    const tabsBeforePlain = await lab.eval(() => {
      const w = globalThis as any;
      let count = 0;
      w.app.workspace.iterateRootLeaves(() => {
        count++;
      });
      return [count, w.app.workspace.activeLeaf?.view?.getMode?.()].join();
    });
    const idAc = await lab.eval((p: string) => (globalThis as any).__lab.open({ note: p, shape: "short", text: "" }), OTHERS);
    await lab.eval((i: number) => {
      (globalThis as any).__lab.held[i].field.focus();
      return true;
    }, idAc);
    await lab.type("@al", 15);
    await sleep(250);
    const acBefore = await lab.eval(() => Boolean(document.querySelector(".cm-tooltip-autocomplete")));
    await lab.escape({ wait: 150 });
    const afterAcEsc = await lab.eval((i: number) => ({
      open: Boolean((globalThis as any).__lab.held[i].modal.isOpen),
      ac: Boolean(document.querySelector(".cm-tooltip-autocomplete")),
    }), idAc);
    await lab.letter("e", { mod: true, wait: 120 });
    await lab.letter("w", { mod: true, wait: 120 });
    await lab.letter("k", { mod: true, shift: true, wait: 120 });
    const tabsAfterPlain = await lab.eval(() => {
      const w = globalThis as any;
      let count = 0;
      w.app.workspace.iterateRootLeaves(() => {
        count++;
      });
      return [count, w.app.workspace.activeLeaf?.view?.getMode?.()].join();
    });
    await lab.escape({ wait: 150 });
    const closedOnSecondEsc = await lab.eval((i: number) => !(globalThis as any).__lab.held[i].modal.isOpen, idAc);
    check(
      "B3.3/attack-part4 plain mode Escape closes autocomplete first, blocks Mod+E/W/Shift+K, and closes dialog on second Escape",
      acBefore && afterAcEsc.open && !afterAcEsc.ac && tabsAfterPlain === tabsBeforePlain && closedOnSecondEsc,
      { acBefore, afterAcEsc, tabsBeforePlain, tabsAfterPlain, closedOnSecondEsc },
    );

    const idLine = await lab.eval(() => (globalThis as any).__lab.open({ shape: "line", text: "first\nsecond" }));
    await lab.eval((i: number) => {
      (globalThis as any).__lab.held[i].field.focus();
      return true;
    }, idLine);
    const initMulti = await lab.eval((i: number) => (globalThis as any).__lab.held[i].field.text as string, idLine);
    await lab.eval((i: number) => {
      const f = (globalThis as any).__lab.held[i].field;
      f.text = "- item";
      f.focus();
      return true;
    }, idLine);
    await lab.enter({ wait: 100 });
    const lineEnterList = await lab.eval((i: number) => {
      const h = (globalThis as any).__lab.held[i];
      return { text: h.field.text as string, log: [...h.log] };
    }, idLine);
    await lab.eval((i: number) => {
      const f = (globalThis as any).__lab.held[i].field;
      f.text = "- item";
      f.focus();
      return true;
    }, idLine);
    await lab.tab({ wait: 100 });
    const lineTabFocused = await lab.eval(() => document.activeElement?.className ?? "");
    await lab.eval((i: number) => {
      const f = (globalThis as any).__lab.held[i].field;
      f.text = "# 1";
      f.focus();
      return true;
    }, idLine);
    await sleep(60);
    const lineHeadingCheck = await lab.eval((i: number) => {
      const el = (globalThis as any).__lab.held[i].field.el as HTMLElement;
      const lineEl = el.querySelector(".cm-line");
      const span = lineEl?.querySelector("span");
      const baseSize = lineEl ? parseFloat(getComputedStyle(lineEl).fontSize) : 0;
      const spanSize = span ? parseFloat(getComputedStyle(span).fontSize) : baseSize;
      return { baseSize, spanSize, same: Math.abs(spanSize - baseSize) < 1 };
    }, idLine);
    await lab.eval((i: number) => {
      (globalThis as any).__lab.close(i);
      return true;
    }, idLine);
    check(
      "B3.3 plain line flattens initial text, submits on - item, tabs out on - item, and keeps # 1 inline",
      initMulti === "first second"
        && lineEnterList.log.includes("submit")
        && lineTabFocused === "after"
        && lineHeadingCheck.same,
      { initMulti, lineEnterList, lineTabFocused, lineHeadingCheck },
    );

    const idShort = await lab.eval(() =>
      (globalThis as any).__lab.open({ shape: "short", enter: "send", text: "line\n".repeat(60) }),
    );
    await lab.eval((i: number) => {
      (globalThis as any).__lab.held[i].field.focus();
      return true;
    }, idShort);
    await sleep(80);
    const shortHeight = await lab.eval((i: number) =>
      Math.round((globalThis as any).__lab.held[i].field.el.getBoundingClientRect().height),
    idShort);
    await lab.eval((i: number) => {
      const f = (globalThis as any).__lab.held[i].field;
      f.text = "- one";
      f.focus();
      return true;
    }, idShort);
    await (process.platform === "darwin" ? lab.letter("m", { ctrl: true, shift: true }) : lab.letter("m", { ctrl: true }));
    await lab.tab({ wait: 100 });
    const escapedList = await lab.eval(() => document.activeElement?.className ?? "");
    await lab.eval((i: number) => {
      const h = (globalThis as any).__lab.held[i];
      h.log.length = 0;
      h.field.text = "```js\nconst a = 1;";
      h.field.focus();
      return true;
    }, idShort);
    await lab.enter({ wait: 100 });
    const codeEnterLog = await lab.eval((i: number) => [...(globalThis as any).__lab.held[i].log], idShort);
    await lab.eval((i: number) => {
      const h = (globalThis as any).__lab.held[i];
      h.log.length = 0;
      h.field.text = "| a | b |";
      h.field.focus();
      return true;
    }, idShort);
    await lab.enter({ wait: 100 });
    const tableEnterLog = await lab.eval((i: number) => [...(globalThis as any).__lab.held[i].log], idShort);
    await lab.eval((i: number) => {
      const w = globalThis as any;
      w.__lab.close(i);
      w.__restoreEmbedVerdict();
      return true;
    }, idShort);
    check(
      "B3.3 plain short has bounded height, Ctrl-Shift-M Tab escape, and continues Enter in fences and tables",
      shortHeight > 60 && shortHeight <= 420 && escapedList === "after" && codeEnterLog.length === 0 && tableEnterLog.length === 0,
      { shortHeight, escapedList, codeEnterLog, tableEnterLog },
    );
  }

  {
    const shotRoot = process.env["FIELD_SHOTS"] || "";
    const cases: readonly { readonly name: string; readonly width: number; readonly height: number; readonly theme: "light" | "dark"; readonly lang: "zh" | "en" }[] = [
      { name: "desktop-light-zh", width: 1100, height: 800, theme: "light", lang: "zh" },
      { name: "mobile-dark-zh", width: 360, height: 740, theme: "dark", lang: "zh" },
      { name: "mobile-light-en", width: 360, height: 740, theme: "light", lang: "en" },
      { name: "desktop-dark-en", width: 1100, height: 800, theme: "dark", lang: "en" },
    ];
    const results: Record<string, { overflow: boolean; desc: string | null; lineH: number; shortH: number }> = {};
    const origLang = await lab.eval(() => window.localStorage.getItem("language"));
    for (const c of cases) {
      await lab.size(c.width, c.height);
      await lab.eval(
        (theme: string, lang: string) => {
          document.body.classList.toggle("theme-dark", theme === "dark");
          document.body.classList.toggle("theme-light", theme === "light");
          window.localStorage.setItem("language", lang);
          return true;
        },
        c.theme,
        c.lang,
      );
      const id = await lab.eval(() =>
        (globalThis as any).__lab.open({
          shape: "short",
          title: "Rich field look",
          width: "min(92vw, 560px)",
          text: "**加粗** 与 $e^x$ 和 [[图片]]\n\n- [ ] 第一项\n- [x] 第二项",
        }),
      );
      await lab.eval((i: number) => {
        (globalThis as any).__lab.held[i].field.focus();
        return true;
      }, id);
      await sleep(250);
      const metrics = await lab.eval((i: number) => {
        const f = (globalThis as any).__lab.held[i].field;
        const rect = f.el.getBoundingClientRect();
        const modal = f.el.closest(".modal");
        const modalRect = modal ? modal.getBoundingClientRect() : rect;
        return {
          overflow: f.el.scrollWidth > f.el.clientWidth + 2 || rect.right > modalRect.right + 2,
          desc: f.view.contentDOM.getAttribute("aria-description"),
          lineH: Math.round(rect.height),
          shortH: Math.round(f.view.scrollDOM.getBoundingClientRect().height),
        };
      }, id);
      results[c.name] = metrics;
      if (shotRoot) await lab.picture(`${shotRoot}/${c.name}.png`);
      await lab.eval((i: number) => {
        (globalThis as any).__lab.close(i);
        return true;
      }, id);
    }
    await lab.eval((lang: string | null) => {
      document.body.classList.remove("theme-dark");
      document.body.classList.add("theme-light");
      if (lang === null) window.localStorage.removeItem("language");
      else window.localStorage.setItem("language", lang);
      return true;
    }, origLang);
    await lab.size(1280, 860);

    const noOverflow = Object.values(results).every(r => !r.overflow && r.shortH > 40);
    const zhOk = Boolean(results["desktop-light-zh"]?.desc?.includes("缩进"));
    const enOk = Boolean(results["mobile-light-en"]?.desc?.includes("Tab indents"));
    check("responsive look: zero horizontal overflow at 360px/1100px light/dark and bilingual zh/en aria-description", noOverflow && zhOk && enOk, results);
  }

  const listenerCounts = async (): Promise<readonly [Record<string, number>, Record<string, number>]> => {
    const res = await lab.host.cdp.send("Runtime.evaluate", {
      expression:
        "[window, document].map(t => Object.fromEntries(Object.entries(getEventListeners(t)).map(([k, a]) => [k, a.length])))",
      includeCommandLineAPI: true,
      returnByValue: true,
    });
    return ((res as { result?: { value?: [Record<string, number>, Record<string, number>] } }).result?.value ?? [{}, {}]);
  };
  const listenerDiff = (
    before: readonly [Record<string, number>, Record<string, number>],
    after: readonly [Record<string, number>, Record<string, number>],
  ) =>
    after.map((map, idx) =>
      Object.fromEntries(
        Object.keys({ ...before[idx], ...map })
          .map(k => [k, (map[k] ?? 0) - (before[idx]?.[k] ?? 0)] as const)
          .filter(([, delta]) => delta > 0),
      ),
    );

  {
    const idBold = await lab.eval((p: string) => (globalThis as any).__lab.open({ note: p, text: "" }), OTHERS);
    await lab.eval((i: number) => {
      (globalThis as any).__lab.held[i].field.focus();
      return true;
    }, idBold);
    await lab.compose("zhong");
    await sleep(80);
    await lab.letter("b", { mod: true, composing: true, wait: 120 });
    await lab.commit("中");
    await sleep(100);
    const boldDuringIme = await lab.eval((i: number) => (globalThis as any).__lab.held[i].field.text as string, idBold);
    await lab.eval((i: number) => {
      (globalThis as any).__lab.close(i);
      return true;
    }, idBold);
    check(
      "S6 Mod+B during composition does not run toggle-bold in a field",
      boldDuringIme === "中",
      boldDuringIme,
    );
  }

  {
    const cancelResults: Record<string, boolean> = {};
    const undoResults: Record<string, string> = {};
    for (const mode of ["native", "plain"] as const) {
      if (mode === "plain") {
        await lab.eval(() => {
          const w = globalThis as any;
          const desc = Object.getOwnPropertyDescriptor(w.app, "embedRegistry");
          w.__restoreEmbedS = () => {
            if (desc) Object.defineProperty(w.app, "embedRegistry", desc);
            w.__lab.lookAgain();
          };
          Object.defineProperty(w.app, "embedRegistry", { value: undefined, configurable: true, writable: true });
          w.__lab.lookAgain();
          return true;
        });
      }
      await lab.eval(() => {
        const w = globalThis as any;
        w.__slowSignals = [];
        w.__slowRelease = [];
        w.__offSlowS = w.__lab.triggers.add({
          id: "verdict.slow",
          opens: "%",
          blanks: true,
          find: ({ signal }: { signal: AbortSignal }) =>
            new Promise<string[]>(resolve => {
              w.__slowSignals.push(signal);
              w.__slowRelease.push(() => resolve(["late"]));
            }),
          show: (item: string, row: HTMLElement) => row.setText(item),
          text: (item: string) => item,
        });
        return true;
      });
      const idSlow = await lab.eval((p: string) => (globalThis as any).__lab.open({ note: p, text: "" }), OTHERS);
      await lab.eval((i: number) => {
        (globalThis as any).__lab.held[i].field.focus();
        return true;
      }, idSlow);
      await lab.type("%x", 10);
      await sleep(280);
      await lab.eval((i: number) => {
        (globalThis as any).__lab.close(i);
        return true;
      }, idSlow);
      await sleep(160);
      cancelResults[mode] = await lab.eval(() => {
        const w = globalThis as any;
        const ok = w.__slowSignals.length > 0 && w.__slowSignals.every((s: AbortSignal) => s.aborted);
        for (const fn of w.__slowRelease) fn();
        w.__offSlowS?.();
        return ok;
      });

      const idUndo = await lab.eval((p: string) => (globalThis as any).__lab.open({ note: p, text: "Person A" }), OTHERS);
      await lab.eval((i: number) => {
        (globalThis as any).__lab.held[i].field.focus();
        return true;
      }, idUndo);
      await lab.type("你好", 10);
      await lab.eval((i: number) => {
        const f = (globalThis as any).__lab.held[i].field;
        f.text = "Person B";
        f.focus();
        return true;
      }, idUndo);
      await sleep(140);
      await lab.letter("z", { mod: true, wait: 160 });
      undoResults[mode] = await lab.eval((i: number) => (globalThis as any).__lab.held[i].field.text as string, idUndo);
      await lab.eval((i: number) => {
        (globalThis as any).__lab.close(i);
        return true;
      }, idUndo);

      if (mode === "plain") {
        const beforePlain = await listenerCounts();
        const idPlainLife = await lab.eval((p: string) => (globalThis as any).__lab.open({ note: p, text: "plain life" }), OTHERS);
        await lab.eval((i: number) => {
          (globalThis as any).__lab.held[i].field.focus();
          return true;
        }, idPlainLife);
        await lab.type(" hi", 10);
        await lab.eval((i: number) => {
          (globalThis as any).__lab.close(i);
          return true;
        }, idPlainLife);
        await sleep(250);
        const afterPlain = await listenerCounts();
        const plainLeaks = listenerDiff(beforePlain, afterPlain);
        check(
          "S6 plain editor destroys view on close with zero leaked window/document listeners",
          plainLeaks.every(d => Object.keys(d).length === 0),
          plainLeaks,
        );

        const defaultTriggersOk = await lab.eval(async () => {
          const w = globalThis as any;
          const box = document.body.createDiv();
          const field = w.__lab.createField(box, { label: "Plain default triggers" });
          field.focus();
          return { kind: field.kind as string, ok: Boolean(field.el.isConnected), cleanup: (w.__plainDefaultBox = box, w.__plainDefaultField = field, true) };
        });
        await lab.type("@al", 15);
        await sleep(280);
        const defaultAcText = await lab.eval(() => document.querySelector(".cm-tooltip-autocomplete")?.textContent ?? "");
        await lab.eval(() => {
          const w = globalThis as any;
          w.__plainDefaultField?.unload();
          w.__plainDefaultBox?.remove();
          w.__restoreEmbedS?.();
          return true;
        });
        check(
          "S4 createField without triggers delivers registered Triggers to plain editor",
          defaultTriggersOk.kind === "plain" && defaultAcText.includes("AlphainO"),
          { defaultTriggersOk, defaultAcText },
        );
      }
    }

    check(
      "S1 Asking.signal aborts on close in both native and plain editors",
      Boolean(cancelResults["native"]) && Boolean(cancelResults["plain"]),
      cancelResults,
    );
    check(
      "S2 setting field.text starts a fresh undo history in both native and plain editors",
      undoResults["native"] === "Person B" && undoResults["plain"] === "Person B",
      undoResults,
    );
  }

  {
    await lab.eval(() => {
      const w = globalThis as any;
      const embed = w.app.embedRegistry.embedByExtension.md(
        { app: w.app, containerEl: document.createElement("div"), state: {} },
        null,
        "",
      );
      embed.load();
      embed.editable = true;
      embed.showEditor();
      w.__throwBase = Object.getPrototypeOf(Object.getPrototypeOf(embed.editMode));
      embed.unload();
      w.__origBaseSet = w.__throwBase.set;
      w.__throwBase.set = function (t: string, ...r: unknown[]) {
        if (t === "throwHere") throw new Error("boom");
        return w.__origBaseSet.call(this, t, ...r);
      };
      w.__lab.lookAgain();
      return true;
    });
    const warmId = await lab.eval(() => (globalThis as any).__lab.open({ text: "warm" }));
    await lab.eval((i: number) => {
      (globalThis as any).__lab.close(i);
      return true;
    }, warmId);
    await sleep(300);
    const beforeFail = await listenerCounts();
    for (let j = 0; j < 4; j++) {
      const failId = await lab.eval(() => (globalThis as any).__lab.open({ text: "throwHere" }));
      await lab.eval((i: number) => {
        (globalThis as any).__lab.close(i);
        return true;
      }, failId);
    }
    await sleep(300);
    const afterFail = await listenerCounts();
    const failLeaks = listenerDiff(beforeFail, afterFail);
    await lab.eval(() => {
      const w = globalThis as any;
      w.__throwBase.set = w.__origBaseSet;
      w.__lab.lookAgain();
      return true;
    });
    check(
      "S5 half-made native editor is torn down when set() throws with zero leaked window/document listeners",
      failLeaks.every(d => Object.keys(d).length === 0),
      failLeaks,
    );
  }

  const rootScopeKeysAfter = await lab.eval(() => (globalThis as any).app.scope.keys.length as number);
  check(
    "app.scope leaks zero guard handlers after all dialog, panel, popout and plain fields close",
    rootScopeKeysAfter === rootScopeKeysBefore,
    { rootScopeKeysBefore, rootScopeKeysAfter },
  );

  {
    const beforeUnloadFiles = await lab.files();
    const noteBeforeUnload = await lab.eval(() => (globalThis as any).app.workspace.activeLeaf.view.editor.getValue() as string);
    const unloadId = await lab.eval(
      (p: string) => (globalThis as any).__lab.open({ note: p, text: "UnloadPalette" }),
      OTHERS,
    );
    await lab.eval((i: number) => {
      (globalThis as any).__lab.held[i].field.focus();
      return true;
    }, unloadId);
    await sleep(120);
    await lab.letter("p", { mod: true, wait: 220 });
    await lab.type("horizontal rule", 4);
    await sleep(180);
    const promptBeforeUnload = await lab.eval(() => Boolean(document.querySelector(".prompt")));
    await lab.eval(async () => {
      await (globalThis as any).app.plugins.disablePlugin("orbit-field-lab");
      return true;
    });
    await sleep(250);
    const promptAfterUnload = await lab.eval(() => Boolean(document.querySelector(".prompt")));
    await lab.enter({ wait: 400 });
    const noteAfterUnload = await lab.eval(() => (globalThis as any).app.workspace.activeLeaf.view.editor.getValue() as string);
    const hrInsertedUnload = (noteAfterUnload.match(/^---$/gm)?.length ?? 0) > (noteBeforeUnload.match(/^---$/gm)?.length ?? 0);
    await lab.eval((orig: string) => {
      const ed = (globalThis as any).app.workspace.activeLeaf.view.editor;
      if (ed.getValue() !== orig) ed.setValue(orig);
      return true;
    }, noteBeforeUnload);
    const unloadDiff = differences(beforeUnloadFiles, await lab.files());
    check(
      "B3 palette closes immediately when plugin unloads and Enter afterwards never runs the palette command",
      promptBeforeUnload && !promptAfterUnload && !hrInsertedUnload && unloadDiff.length === 0,
      { promptBeforeUnload, promptAfterUnload, hrInsertedUnload, unloadDiff },
    );
  }
}
