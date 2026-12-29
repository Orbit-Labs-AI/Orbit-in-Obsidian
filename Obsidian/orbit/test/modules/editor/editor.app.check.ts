import assert from "node:assert/strict";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { isPidAlive, openOrbitApp, sha256Of, type CleanupProof } from "../../e2e/app.ts";
import { pastFirstPage } from "../../e2e/hand.ts";

const SEED_NOTE_PATH = "Note.md";
const SEED_NOTE_BODY = "# Seed Note\n\nOriginal untouched note content.\n";
const DRAFT_WORDS = "Unfinished draft \u672a\u5b8c\u6210\u8349\u7a3f 2026-24";
const QUIT_WORDS = " saved on quit";
const LAST_WORDS = " and the words of the last moment";
const DRAFT_KEY = ["comment", "e2e", "new", "draft-1"] as const;

async function listNonConfigFiles(vaultDir: string, relPrefix = ""): Promise<string[]> {
  const dir = relPrefix ? join(vaultDir, relPrefix) : vaultDir;
  const entries = await readdir(dir, { withFileTypes: true });
  const found: string[] = [];
  for (const entry of entries) {
    if (!relPrefix && entry.name === ".obsidian") continue;
    const rel = relPrefix ? relPrefix + "/" + entry.name : entry.name;
    if (entry.isDirectory()) {
      found.push(...(await listNonConfigFiles(vaultDir, rel)));
    } else {
      found.push(rel);
    }
  }
  return found.sort();
}

export async function runEditorAppCheck() {
  const session = await openOrbitApp({
    name: "editor-module",
    deadlineMs: 120_000,
    seedFiles: {
      [SEED_NOTE_PATH]: SEED_NOTE_BODY,
    },
  });

  let cleanup: CleanupProof | null = null;
  try {
    const seedDiskBefore = await session.readVaultFile(SEED_NOTE_PATH);
    assert.equal(seedDiskBefore.exists, true);
    assert.equal(seedDiskBefore.sha256, sha256Of(Buffer.from(SEED_NOTE_BODY, "utf8")));
    const filesBefore = await listNonConfigFiles(session.vault);
    assert.deepEqual(filesBefore, [SEED_NOTE_PATH]);

    const launch1 = await session.launch({ enableOrbit: true });
    await pastFirstPage(session);
    const inspect1 = await session.inspectOrbit();
    assert.equal(inspect1.orbit.loaded, true, "orbit plugin must be loaded");
    assert.equal(inspect1.orbit.enabled, true, "orbit plugin must be enabled");
    assert.deepEqual(inspect1.consoleErrors, [], "no console errors after initial load");

    // Wait for boot initialization (including device card log created on first boot) before snapshotting vault files
    await session.host.eval(async () => {
      const w = globalThis as unknown as { app: { plugins: { plugins: Record<string, { ready?: Promise<unknown> }> } } };
      await w.app.plugins.plugins["orbit"]?.ready;
    });
    const filesAfterBoot = await listNonConfigFiles(session.vault);
    assert.ok(filesAfterBoot.includes(SEED_NOTE_PATH), "seed note must still exist after boot");

    const phase1 = await session.host.eval(
      async ({ draftKey, draftWords }: { draftKey: readonly string[]; draftWords: string }) => {
        const w = globalThis as unknown as {
          app: {
            plugins: {
              plugins: Record<string, any>;
              disablePlugin(id: string): Promise<void>;
            };
            workspace: {
              containerEl?: HTMLElement;
              editorSuggest?: { suggests?: unknown[] };
            };
          };
          document: Document;
        };
        const plugin = w.app.plugins.plugins["orbit"];
        if (!plugin) throw new Error("orbit plugin missing");
        await plugin.ready;
        if (!plugin.running || !plugin.fields) {
          throw new Error("orbit running or fields service missing");
        }

        const makeLife = () => {
          const ends = new Set<() => void>();
          let ended = false;
          return {
            get ended() {
              return ended;
            },
            own(fn: () => void) {
              if (ended) {
                fn();
                return () => {};
              }
              const once = () => {
                if (ends.delete(once)) fn();
              };
              ends.add(once);
              return once;
            },
            end() {
              if (ended) return;
              ended = true;
              for (const fn of [...ends].reverse()) fn();
              ends.clear();
            },
          };
        };

        const root = w.document.createElement("div");
        root.className = "orbit-editor-e2e-view";
        (w.app.workspace.containerEl ?? w.document.body).appendChild(root);

        const lifeA = makeLife();
        const lifeB = makeLife();
        const boundA = plugin.fields(lifeA);
        const boundB = plugin.fields(lifeB);
        const boxA = boundA.composer(root, {
          label: "Comment A",
          draft: draftKey,
          send: async () => ({ done: true }),
        });
        const boxB = boundB.composer(root, {
          label: "Comment B",
          draft: draftKey,
          send: async () => ({ done: true }),
        });

        await Promise.all([boxA.ready, boxB.ready]);

        const viewA = boxA.field.view;
        viewA.dispatch({
          changes: { from: 0, to: viewA.state.doc.length, insert: draftWords },
          userEvent: "input.type",
        });

        const sharedInSecondBox = boxB.field.text;
        const fieldKind = boxA.field.kind;
        const suggestCountWhileEnabled = w.app.workspace.editorSuggest?.suggests?.length ?? 0;

        await new Promise(resolve => setTimeout(resolve, 750));

        const statusOp = plugin.running.orbit.operations().find((op: { id: string }) => op.id === "editor.status");
        const listOp = plugin.running.orbit.operations().find((op: { id: string }) => op.id === "editor.list-drafts");
        const statusRes = await plugin.running.orbit.me.call(statusOp, {});
        const listRes = await plugin.running.orbit.me.call(listOp, { module: "comment" });

        return {
          fieldKind,
          sharedInSecondBox,
          suggestCountWhileEnabled,
          status: statusRes.out,
          draftCount: listRes.out.drafts.length,
          draftPreview: listRes.out.drafts[0]?.preview ?? null,
        };
      },
      { draftKey: DRAFT_KEY, draftWords: DRAFT_WORDS },
    );

    assert.equal(phase1.sharedInSecondBox, DRAFT_WORDS, "two open boxes must share one draft live");
    assert.equal(phase1.draftCount, 1, "draft must be persisted in editor.drafts after typing pause");
    assert.equal(phase1.draftPreview, DRAFT_WORDS, "draft preview must match typed text");
    assert.equal(phase1.status.openFields, 2, "editor.status must report both open fields");

    const filesBeforeKill = await listNonConfigFiles(session.vault);
    assert.deepEqual(filesBeforeKill, filesAfterBoot, "no note or synced Orbit file may be created while typing");
    const seedDiskBeforeKill = await session.readVaultFile(SEED_NOTE_PATH);
    assert.equal(seedDiskBeforeKill.sha256, seedDiskBefore.sha256, "seed note must remain byte-identical");

    process.kill(launch1.pid, "SIGKILL");
    for (let i = 0; i < 40 && isPidAlive(launch1.pid); i++) {
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    const quit1 = await session.quit();
    assert.equal(quit1.gone, true, "killed Obsidian process must be fully gone before restart");
    assert.equal(quit1.portClosed, true, "debug port must be closed before restart");

    const launch2 = await session.launch({ enableOrbit: true });
    assert.notEqual(launch2.pid, launch1.pid, "restart must launch a new Obsidian process");
    const inspect2 = await session.inspectOrbit();
    assert.equal(inspect2.orbit.loaded, true, "orbit plugin must load on restart");
    assert.deepEqual(inspect2.consoleErrors, [], "no console errors after restart");

    const editAfterRestart = (lastWords: string, quit: boolean) => session.host.eval(
      async ({ draftKey, lastWords, quit }: { draftKey: readonly string[]; lastWords: string; quit: boolean }) => {
        const w = globalThis as unknown as {
          app: {
            plugins: {
              plugins: Record<string, any>;
              enablePlugin(id: string): Promise<unknown>;
              disablePlugin(id: string): Promise<void>;
            };
            workspace: {
              containerEl?: HTMLElement;
              editorSuggest?: { suggests?: unknown[] };
            };
          };
          document: Document;
        };
        const plugin = w.app.plugins.plugins["orbit"];
        if (!plugin) throw new Error("orbit plugin missing after restart");
        await plugin.ready;
        if (!plugin.running || !plugin.fields) {
          throw new Error("orbit running or fields service missing after restart");
        }

        const makeLife = () => {
          const ends = new Set<() => void>();
          let ended = false;
          return {
            get ended() {
              return ended;
            },
            own(fn: () => void) {
              if (ended) {
                fn();
                return () => {};
              }
              const once = () => {
                if (ends.delete(once)) fn();
              };
              ends.add(once);
              return once;
            },
            end() {
              if (ended) return;
              ended = true;
              for (const fn of [...ends].reverse()) fn();
              ends.clear();
            },
          };
        };

        const root = w.document.createElement("div");
        root.className = "orbit-editor-e2e-view-after";
        (w.app.workspace.containerEl ?? w.document.body).appendChild(root);

        const savedFieldsRef = plugin.fields;
        const life = makeLife();
        const composer = savedFieldsRef(life).composer(root, {
          label: "Comment After Kill",
          draft: draftKey,
          send: async () => ({ done: true }),
        });
        await composer.ready;

        const restoredText = composer.field.text;
        const type = (words: string) => {
          const view = composer.field.view;
          view.dispatch({ changes: { from: view.state.doc.length, insert: words }, userEvent: "input.type" });
        };
        type(lastWords.slice(0, 4));
        await new Promise(resolve => setTimeout(resolve, 50));
        type(lastWords.slice(4));
        if (quit) return restoredText as string;
        const composerEl = composer.el as HTMLElement;
        const connectedBeforeDisable = composerEl.isConnected;
        const suggestsBeforeDisable = w.app.workspace.editorSuggest?.suggests?.length ?? 0;

        await w.app.plugins.disablePlugin("orbit");
        await plugin.close();

        const runningAfterDisable = plugin.running;
        const fieldsAfterDisable = plugin.fields;
        const connectedAfterDisable = composerEl.isConnected;
        const suggestsAfterDisable = w.app.workspace.editorSuggest?.suggests?.length ?? 0;
        let refusedCode: string | null = null;
        try {
          savedFieldsRef(makeLife());
        } catch (error: any) {
          refusedCode = typeof error?.code === "string" ? error.code : String(error);
        }

        await w.app.plugins.enablePlugin("orbit");
        const reopened = w.app.plugins.plugins["orbit"];
        await reopened.ready;
        const again = reopened.fields(makeLife()).composer(root, {
          label: "Comment After Reopening",
          draft: draftKey,
          send: async () => ({ done: true }),
        });
        await again.ready;
        const reopenedText = again.field.text;
        await w.app.plugins.disablePlugin("orbit");
        await reopened.close();

        root.remove();

        return {
          reopenedText,
          restoredText,
          connectedBeforeDisable,
          connectedAfterDisable,
          runningAfterDisable: runningAfterDisable !== undefined,
          fieldsAfterDisable: fieldsAfterDisable !== undefined,
          suggestsBeforeDisable,
          suggestsAfterDisable,
          refusedCode,
        };
      },
      { draftKey: DRAFT_KEY, lastWords, quit },
    );

    const afterKill = await editAfterRestart(QUIT_WORDS, true);
    const { quit } = await session.relaunch({ enableOrbit: true });
    assert.equal(quit.how, "app.quit");
    assert.equal(afterKill, DRAFT_WORDS, "draft text must survive hard process kill and restart");
    const phase2 = await editAfterRestart(LAST_WORDS, false);
    assert.ok(typeof phase2 !== "string");
    assert.equal(phase2.restoredText, DRAFT_WORDS + QUIT_WORDS, "type and quit immediately, then recover the last edit on restart");
    assert.equal(phase2.reopenedText, phase2.restoredText + LAST_WORDS, "words typed within the pause must survive switching the plugin off and on");
    assert.equal(phase2.connectedBeforeDisable, true, "composer element must be connected while plugin is enabled");
    assert.equal(phase2.connectedAfterDisable, false, "composer element must be unloaded and detached when plugin is switched off");
    assert.equal(phase2.runningAfterDisable, false, "plugin.running must be cleared after plugin is switched off");
    assert.equal(phase2.fieldsAfterDisable, false, "plugin.fields must be cleared after plugin is switched off");
    assert.equal(phase2.refusedCode, "off", "saved editor.fields reference must refuse with off after plugin is switched off");
    assert.equal(
      phase2.suggestsAfterDisable,
      phase2.suggestsBeforeDisable - 1,
      "Triggers EditorSuggest must be removed from workspace on disable",
    );

    const filesAfter: string[] = [];
    for (const path of await listNonConfigFiles(session.vault)) {
      const acts = path.startsWith("Orbit-Ob/log/") || path.startsWith("Orbit-Ob/private/log/") ? ((await session.readVaultFile(path)).text ?? "").trim().split("\n").map(line => JSON.parse(line)).filter(line => "op" in line) : [];
      if (!acts.length || acts.some(act => act.op !== "layout.save-tab-handoff" && !String(act.op).startsWith("identity."))) filesAfter.push(path);
    }
    assert.deepEqual(filesAfter, [SEED_NOTE_PATH], "beside the note only boot/tab handoff logs may exist after restart and disable");
    const seedDiskAfter = await session.readVaultFile(SEED_NOTE_PATH);
    assert.equal(seedDiskAfter.sha256, seedDiskBefore.sha256, "seed note must remain untouched throughout");

    const finalInspect = await session.inspectOrbit();
    assert.deepEqual(finalInspect.consoleErrors, [], "zero console errors across full kill/reopen/disable flow");

    cleanup = await session.close();
    assert.equal(cleanup.allPidsGone, true);
    assert.equal(cleanup.allPortsClosed, true);
    assert.equal(cleanup.leaseReleased, true);
    assert.equal(cleanup.dirGone, true);

    return {
      ok: true,
      obsidian: launch1.userAgent,
      pidBeforeKill: launch1.pid,
      pidAfterRestart: launch2.pid,
      phase1,
      afterKill,
      quit,
      phase2,
      filesBefore,
      filesAfter,
      cleanup,
    };
  } finally {
    if (!cleanup) {
      await session.close().catch(() => {});
    }
  }
}

if (import.meta.main) {
  const result = await runEditorAppCheck();
  console.log(JSON.stringify(result, null, 2));
}
