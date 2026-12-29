import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { openOrbitApp, sha256Of, type CleanupProof, type OrbitAppSession } from "../../e2e/app.ts";
import { pastFirstPage } from "../../e2e/hand.ts";

const NOTE_PATH = "Notes/Harbour.md";
const OTHER_PATH = "Notes/Tide.md";
const PRIVATE_PATH = "Notes/Private/Chart.md";
const PRIVATE_TEXT = "Chart readings for my diary";
const PRIVATE_REPLY = "Review at low tide";
const NOTE_BODY = "# Harbour Fees\n\nSynthetic harbour note for comment wiring verification.\n\nSecond paragraph for selection check.\n";
const OTHER_BODY = "# Tide Table\n\nSynthetic second note.\n";
const COMMENT_TEXT = "The **fee** is 40 crowns — ask @harbour-master";
const REPLY_TEXT = "Confirmed for *every* boat";
const DRAFT_TEXT = "half a reply before restart";
const FORBIDDEN_SOLO = /\b(?:member|colleague|sign in|log in|login)\b|成员|同事|登录/i;
const MOD_MASK = process.platform === "darwin" ? 4 : 2;

interface PersistedAct {
  readonly op?: string;
  readonly at?: string;
  readonly by?: { readonly person?: string; readonly agent?: { readonly id?: string } };
  readonly do?: readonly { readonly in?: string; readonly id?: string; readonly set?: Record<string, unknown> }[];
}

interface DialogSnapshot {
  readonly open: boolean;
  readonly text: string;
  readonly entries: number;
  readonly strong: readonly string[];
  readonly em: readonly string[];
  readonly draft: string | null;
  readonly focused: boolean;
  readonly sideways: number;
  readonly hasComposer: boolean;
}

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

async function readLogActs(vaultDir: string): Promise<PersistedAct[]> {
  const root = join(vaultDir, "Orbit-Ob", "log");
  if (!existsSync(root)) return [];
  const acts: PersistedAct[] = [];
  for (const device of (await readdir(root)).sort()) {
    const dir = join(root, device);
    for (const file of (await readdir(dir)).filter(name => name.endsWith(".jsonl")).sort()) {
      const raw = await readFile(join(dir, file), "utf8");
      for (const line of raw.split("\n")) {
        if (!line.startsWith("{")) continue;
        const parsed = JSON.parse(line) as PersistedAct;
        if (typeof parsed.op === "string") acts.push(parsed);
      }
    }
  }
  return acts.sort((a, b) => (a.at ?? "").localeCompare(b.at ?? ""));
}

async function readDialog(session: OrbitAppSession): Promise<DialogSnapshot> {
  return await session.host.eval(() => {
    const box = document.querySelector<HTMLElement>('[role="dialog"]');
    if (!box) {
      return {
        open: false,
        text: [...document.querySelectorAll(".notice, .orbit-toast-card")].map(node => node.textContent).join(" "),
        entries: 0,
        strong: [],
        em: [],
        draft: null,
        focused: false,
        sideways: 0,
        hasComposer: false,
      };
    }
    const composer = box.querySelector<HTMLElement>(".orbit-composer");
    const cm = composer?.querySelector<HTMLElement>(".cm-content");
    const textarea = composer?.querySelector<HTMLTextAreaElement>("textarea");
    let draft: string | null = null;
    if (cm) {
      const clone = cm.cloneNode(true) as HTMLElement;
      for (const ph of clone.querySelectorAll(".cm-placeholder")) ph.remove();
      draft = (clone.textContent ?? "").replace(/\n$/, "");
    } else if (textarea) {
      draft = textarea.value;
    }
    const focused = Boolean(composer && document.activeElement && composer.contains(document.activeElement));
    const rect = box.getBoundingClientRect();
    let sideways = Math.max(0, Math.round(box.scrollWidth - box.clientWidth));
    for (const el of box.querySelectorAll<HTMLElement>("*")) {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.right > rect.right + 2) {
        sideways = Math.max(sideways, Math.round(r.right - rect.right));
      }
    }
    return {
      open: true,
      text: box.innerText ?? "",
      entries: box.querySelectorAll("[data-entry]").length,
      strong: [...box.querySelectorAll(".orbit-shown strong")].map(el => el.textContent ?? ""),
      em: [...box.querySelectorAll(".orbit-shown em")].map(el => el.textContent ?? ""),
      draft,
      focused,
      sideways,
      hasComposer: Boolean(composer),
    };
  });
}

async function waitDialog(
  session: OrbitAppSession,
  label: string,
  predicate: (snap: DialogSnapshot) => boolean,
  timeoutMs = 10_000,
): Promise<DialogSnapshot> {
  let latest = await readDialog(session), notice = "";
  for (const end = Date.now() + timeoutMs; !predicate(latest) && Date.now() < end; ) {
    if (!latest.open && latest.text) notice = latest.text;
    await sleep(60);
    latest = await readDialog(session);
  }
  assert.ok(predicate(latest), label + ": " + JSON.stringify({ ...latest, notice }));
  return latest;
}

async function sendModEnter(session: OrbitAppSession): Promise<void> {
  const cdp = session.host.cdp;
  assert.ok(cdp, "CDP client must be connected");
  for (const type of ["keyDown", "keyUp"] as const) {
    await cdp.send("Input.dispatchKeyEvent", {
      type,
      key: "Enter",
      code: "Enter",
      windowsVirtualKeyCode: 13,
      nativeVirtualKeyCode: 13,
      modifiers: MOD_MASK,
    });
  }
}

async function clickCenter(session: OrbitAppSession, point: { readonly x: number; readonly y: number }): Promise<void> {
  const cdp = session.host.cdp;
  assert.ok(cdp, "CDP client must be connected");
  for (const type of ["mousePressed", "mouseReleased"] as const) {
    await cdp.send("Input.dispatchMouseEvent", {
      type,
      x: point.x,
      y: point.y,
      button: "left",
      clickCount: 1,
    });
  }
}

async function clickDialogButton(session: OrbitAppSession, labels: readonly string[]): Promise<void> {
  const point = await session.host.eval((wanted: readonly string[]) => {
    const items = [...document.querySelectorAll<HTMLElement>('[role="dialog"] button, [role="dialog"] a')];
    const found = items.find(el => {
      const texts = [el.innerText?.trim(), el.textContent?.trim(), el.getAttribute("aria-label")?.trim()];
      return wanted.some(label => texts.includes(label));
    });
    if (!found) return null;
    found.scrollIntoView({ block: "nearest" });
    const r = found.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }, labels);
  assert.ok(point, "Dialog button not found: " + labels.join(" / "));
  await clickCenter(session, point);
}

async function focusDialogComposer(session: OrbitAppSession): Promise<void> {
  const point = await session.host.eval(() => {
    const el = document.querySelector<HTMLElement>('[role="dialog"] .orbit-composer .cm-content, [role="dialog"] .orbit-composer textarea');
    if (!el) return null;
    el.scrollIntoView({ block: "nearest" });
    el.focus();
    const r = el.getBoundingClientRect();
    return { x: r.left + Math.min(20, r.width / 2), y: r.top + Math.min(16, r.height / 2) };
  });
  assert.ok(point, "Dialog composer not found");
  await clickCenter(session, point);
}

async function captureShot(session: OrbitAppSession, shotsDir: string | undefined, name: string): Promise<void> {
  if (!shotsDir) return;
  const cdp = session.host.cdp;
  if (!cdp) return;
  await mkdir(shotsDir, { recursive: true });
  const shot = await cdp.send("Page.captureScreenshot", { format: "png" }, 15_000);
  if (typeof shot.data === "string") {
    await writeFile(join(shotsDir, name + ".png"), Buffer.from(shot.data, "base64"));
  }
}

async function waitOrbitReady(session: OrbitAppSession): Promise<{ readonly person: string }> {
  return await session.host.eval(async () => {
    const w = globalThis as unknown as {
      app: {
        plugins: { plugins: Record<string, { ready?: Promise<void>; running?: { host: { person: { id: string } }; orbit: unknown } }> };
      };
    };
    const plugin = w.app.plugins.plugins["orbit"];
    if (!plugin) throw new Error("orbit plugin missing");
    for (let i = 0; i < 100 && !plugin.ready; i += 1) await new Promise(r => setTimeout(r, 50));
    await plugin.ready;
    if (!plugin.running) throw new Error("orbit plugin not running");
    return { person: plugin.running.host.person.id };
  });
}

async function openNoteAndRunCommand(session: OrbitAppSession, path: string): Promise<void> {
  await session.host.eval(async (targetPath: string) => {
    await (globalThis as any).app.workspace.openLinkText(targetPath, "", false);
  }, path);
  await session.host.waitFor((targetPath: string) => {
    const { workspace, commands } = (globalThis as any).app;
    return workspace.getActiveFile()?.path === targetPath && !!commands.commands["orbit:comment.open-new"];
  }, [path], { timeout: 10_000, interval: 50, label: "active note and comment command" });
  const ran = await session.host.eval(() => (globalThis as any).app.commands.executeCommandById("orbit:comment.open-new"));
  assert.ok(ran, "Failed to run orbit:comment.open-new");
}

export async function runCommentWireAppCheck() {
  const shotsDir = process.env.ORBIT_APP_PICTURES ?? (process.env["ORBIT_WIRE_SHOTS"]?.trim() || undefined);
  const session = await openOrbitApp({
    name: "comment-wire",
    deadlineMs: 180_000,
    seedFiles: {
      [NOTE_PATH]: NOTE_BODY,
      [OTHER_PATH]: OTHER_BODY,
      [PRIVATE_PATH]: "# Chart\n",
    },
  });

  let cleanup: CleanupProof | null = null;
  try {
    const noteBefore = await session.readVaultFile(NOTE_PATH);
    assert.equal(noteBefore.exists, true);
    assert.equal(noteBefore.sha256, sha256Of(Buffer.from(NOTE_BODY, "utf8")));

    const launch1 = await session.launch({ enableOrbit: true });
    await pastFirstPage(session);
    const inspect1 = await session.inspectOrbit();
    assert.equal(inspect1.orbit.loaded, true, "orbit plugin must be loaded");
    assert.equal(inspect1.orbit.enabled, true, "orbit plugin must be enabled");
    assert.deepEqual(inspect1.legacyOrbitIds, [], "no legacy orbit-* plugins installed");
    assert.equal(inspect1.entries.commands.includes("orbit:comment.open-new"), false, "without an open note the command is not offered");
    assert.deepEqual(inspect1.consoleErrors, [], "no console errors on initial load");

    const hostInfo1 = await waitOrbitReady(session);

    await openNoteAndRunCommand(session, PRIVATE_PATH);
    const local = await waitDialog(session, "private composer", snap => snap.open && snap.hasComposer && snap.focused);
    assert.match(local.text, /kept with your private notes|和你的私密笔记保存在一起/);
    await session.host.type(PRIVATE_TEXT);
    await sendModEnter(session);
    await waitDialog(session, "private discussion", snap => snap.entries === 1 && snap.text.includes(PRIVATE_TEXT));
    await focusDialogComposer(session);
    await session.host.type(PRIVATE_REPLY);
    await sendModEnter(session);
    await waitDialog(session, "private reply", snap => snap.entries === 2 && snap.text.includes(PRIVATE_REPLY) && snap.draft === "");
    await captureShot(session, shotsDir, "private-reply");
    await session.host.key("Escape", "Escape", 27);
    await waitDialog(session, "close private discussion", snap => !snap.open);

    await openNoteAndRunCommand(session, NOTE_PATH);
    const opened = await waitDialog(session, "open-new dialog ready", snap => snap.open && snap.hasComposer && snap.focused);
    assert.ok((await session.inspectOrbit()).entries.commands.includes("orbit:comment.open-new"), "with an open note the command is offered");
    assert.ok(opened.text.includes("Harbour"), "dialog title must reflect note name Harbour");
    assert.equal(FORBIDDEN_SOLO.test(opened.text), false, "solo dialog must contain no colleague/login words: " + opened.text);

    await session.host.type(COMMENT_TEXT);
    await sendModEnter(session);
    await sendModEnter(session);
    const posted = await waitDialog(
      session,
      "rapid double-send posts one comment as rich text",
      snap => snap.entries === 1 && snap.strong.includes("fee") && snap.draft === "",
    );
    assert.equal(posted.entries, 1);
    assert.equal(FORBIDDEN_SOLO.test(posted.text), false, "solo thread must contain no colleague/login words");

    await focusDialogComposer(session);
    await session.host.type(REPLY_TEXT);
    await sendModEnter(session);
    const replied = await waitDialog(
      session,
      "reply appears below root comment as rich text",
      snap => snap.entries === 2 && snap.em.includes("every") && snap.draft === "",
    );
    assert.match(replied.text, /fee[\s\S]*every/);

    const visualMatrix: Array<{ readonly size: string; readonly dark: boolean; readonly lang: "en" | "zh"; readonly sideways: number; readonly cleanSolo: boolean }> = [];
    for (const [size, width, height] of [["wide", 1280, 860], ["phone", 360, 740]] as const) {
      await session.host.cdp!.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: size === "phone" });
      for (const dark of [false, true]) {
        for (const lang of ["en", "zh"] as const) {
          await session.host.eval((night: boolean, nextLang: "en" | "zh") => {
            document.body.classList.toggle("theme-dark", night);
            document.body.classList.toggle("theme-light", !night);
            const plugin = (globalThis as any).app.plugins.plugins["orbit"];
            if (plugin?.shell?.host?.language) plugin.shell.host.language.value = nextLang;
          }, dark, lang);
          await sleep(180);
          const snap = await readDialog(session);
          const cleanSolo = !FORBIDDEN_SOLO.test(snap.text);
          visualMatrix.push({ size, dark, lang, sideways: snap.sideways, cleanSolo });
          assert.equal(cleanSolo, true, "forbidden solo word in " + size + "/" + (dark ? "dark" : "light") + "/" + lang + ": " + snap.text);
          assert.equal(snap.sideways, 0, "horizontal overflow in " + size + "/" + (dark ? "dark" : "light") + "/" + lang);
          await captureShot(session, shotsDir, "thread-" + size + "-" + (dark ? "dark" : "light") + "-" + lang);
        }
      }
    }
    await session.host.cdp!.send("Emulation.clearDeviceMetricsOverride");
    await session.host.eval(() => {
      document.body.classList.remove("theme-dark");
      document.body.classList.add("theme-light");
      const plugin = (globalThis as any).app.plugins.plugins["orbit"];
      if (plugin?.shell?.host?.language) plugin.shell.host.language.value = "en";
    });
    await sleep(150);

    await clickDialogButton(session, ["Resolve", "解决"]);
    const resolved = await waitDialog(
      session,
      "thread shows resolved banner while remaining readable",
      snap => snap.entries === 2 && /resolved|已解决/i.test(snap.text),
    );
    assert.equal(resolved.entries, 2);

    await clickDialogButton(session, ["Reopen", "重新打开"]);
    await waitDialog(
      session,
      "thread reopens and removes resolved banner",
      snap => snap.entries === 2 && !/This thread is resolved|这段讨论已解决/.test(snap.text),
    );

    await focusDialogComposer(session);
    await session.host.type(DRAFT_TEXT);
    await session.host.waitFor(
      async (expected: string) => {
        const plugin = (globalThis as any).app.plugins.plugins["orbit"];
        const orbit = plugin?.running?.orbit;
        if (!orbit) return false;
        const listOp = orbit.named("editor.list-drafts");
        const out = (await orbit.me.call(listOp, { module: "comment" })).out as { drafts: Array<{ preview: string }> };
        return out.drafts.some(d => d.preview.includes(expected));
      },
      [DRAFT_TEXT],
      { timeout: 10_000, interval: 150, label: "unsent reply draft saved in editor.drafts" },
    );

    const relaunch = await session.relaunch({ enableOrbit: false });
    assert.notEqual(relaunch.launch.pid, launch1.pid, "relaunch must start a fresh Obsidian process");
    const inspect2 = await session.inspectOrbit();
    assert.equal(inspect2.orbit.loaded, true, "orbit must load cleanly after restart");
    assert.deepEqual(inspect2.consoleErrors, [], "no console errors after restart");
    await waitOrbitReady(session);

    const noteAfterRestart = await session.readVaultFile(NOTE_PATH);
    assert.equal(noteAfterRestart.sha256, noteBefore.sha256, "source note must be byte-identical after comments and restart");

    const actsAfterRestart = await readLogActs(session.vault);
    const common = JSON.stringify(actsAfterRestart);
    const privateKeys = await session.host.eval(async (first: string, answer: string) => {
      const orbit = (globalThis as any).app.plugins.plugins.orbit.running.orbit;
      await orbit.part("comment").start();
      await orbit.still();
      const table = (id: string) => orbit.part("comment").of.collections.find((row: { id: string }) => row.id === id);
      const replies = [...orbit.me.all(table("comment.comments"))].filter(row => row.said.text === first || row.said.text === answer);
      const thread = replies.length && orbit.me.get(table("comment.threads"), replies[0].thread);
      if (replies.length !== 2 || !thread?.$.private || replies.some(row => !row.$.private || row.thread !== thread.thread)) throw new Error("Missing private discussion after restart");
      return [thread.thread, thread.on, ...replies.map(row => row.comment)] as string[];
    }, PRIVATE_TEXT, PRIVATE_REPLY);
    for (const token of [PRIVATE_PATH, PRIVATE_TEXT, PRIVATE_REPLY, ...privateKeys]) assert.ok(!common.includes(token));
    const commentOps = actsAfterRestart.filter(a => a.op?.startsWith("comment.")).map(a => a.op);
    assert.deepEqual(
      commentOps,
      ["comment.create", "comment.reply", "comment.resolve", "comment.reopen"],
      "persisted comment ops must match exact create, reply, resolve, reopen sequence",
    );
    assert.ok(actsAfterRestart.some(a => a.op === "document.ensure-key"), "document.ensure-key must persist durable file key");
    assert.equal(
      actsAfterRestart.some(a => a.op?.startsWith("agent.") || a.op?.startsWith("mention.")),
      false,
      "plain @ text must trigger zero agent or mention operations",
    );
    const createAct = actsAfterRestart.find(a => a.op === "comment.create")!;
    assert.equal(createAct.by?.person, hostInfo1.person, "by.person must come from host identity");
    const threadChange = createAct.do?.find(d => d.in === "comment.threads");
    const commentChange = createAct.do?.find(d => d.in === "comment.comments");
    assert.match(String(threadChange?.set?.["on"] ?? ""), /^file:[a-z0-9]{10}$/);
    assert.deepEqual(commentChange?.set?.["said"], { text: COMMENT_TEXT, names: [] });

    await openNoteAndRunCommand(session, NOTE_PATH);
    await waitDialog(session, "reopened note dialog lists persisted thread", snap => snap.open && snap.text.includes("fee"));
    const linkPoint = await session.host.eval(() => {
      const el = document.querySelector<HTMLElement>('[role="dialog"] .orbit-list-line[data-kind="row"]');
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    });
    assert.ok(linkPoint, "thread item link must appear after restart");
    await clickCenter(session, linkPoint);
    const recovered = await waitDialog(
      session,
      "persisted thread and unsent draft recover after restart",
      snap => snap.entries === 2 && snap.draft === DRAFT_TEXT,
    );
    assert.match(recovered.text, /fee[\s\S]*every/);
    await focusDialogComposer(session);
    await sendModEnter(session);
    await waitDialog(session, "recovered draft sends cleanly after restart", snap => snap.entries === 3 && snap.draft === "");

    const actsBeforeRefusals = (await readLogActs(session.vault)).filter(a => a.op?.startsWith("comment.")).length;
    assert.equal(actsBeforeRefusals, 5);

    await session.host.key("Escape", "Escape", 27);
    await waitDialog(session, "dialog closes on Escape", snap => !snap.open);

    await session.host.eval(async (targetPath: string) => {
      const w = globalThis as any;
      await w.app.workspace.openLinkText(targetPath, "", false);
      const leaf = w.app.workspace.getMostRecentLeaf();
      await leaf.setViewState({ type: "markdown", state: { file: targetPath, mode: "source" } });
      await new Promise(r => setTimeout(r, 150));
      const editor = w.app.workspace.activeEditor?.editor;
      if (!editor) throw new Error("no active editor for Live Preview selection check");
      const lines = editor.getValue().split("\n");
      const idx = lines.findIndex((line: string) => line.includes("Second paragraph"));
      editor.setSelection({ line: idx, ch: 0 }, { line: idx, ch: 6 });
      await new Promise(r => setTimeout(r, 100));
      w.app.commands.executeCommandById("orbit:comment.open-new");
    }, NOTE_PATH);
    const liveSel = await waitDialog(
      session,
      "Live Preview selection becomes the passage of a new comment, never the whole note",
      snap => snap.open && snap.hasComposer && /^Second$/m.test(snap.text),
    );
    assert.match(liveSel.text, /passages of Harbour|“Harbour”中的原文/);
    await captureShot(session, shotsDir, "selection-live");

    await session.host.key("Escape", "Escape", 27);
    await waitDialog(session, "selection dialog closes", snap => !snap.open);

    await session.host.eval(async (targetPath: string) => {
      const w = globalThis as any;
      const leaf = w.app.workspace.getMostRecentLeaf();
      await leaf.setViewState({ type: "markdown", state: { file: targetPath, mode: "preview" } });
      await new Promise(r => setTimeout(r, 250));
      const p = leaf.view.contentEl.querySelector("p");
      if (!p || !p.firstChild) throw new Error("no paragraph in Reading view");
      const range = document.createRange();
      range.setStart(p.firstChild, 0);
      range.setEnd(p.firstChild, 9);
      const sel = document.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(range);
      document.dispatchEvent(new Event("selectionchange"));
      await new Promise(r => setTimeout(r, 150));
      w.app.commands.executeCommandById("orbit:comment.open-new");
    }, NOTE_PATH);
    const readSel = await waitDialog(
      session,
      "Reading view selection becomes the passage of a new comment, never the whole note",
      snap => snap.open && snap.hasComposer && /^Synthetic$/m.test(snap.text),
    );
    assert.match(readSel.text, /passages of Harbour|“Harbour”中的原文/);

    const refusalChecks = await session.host.eval(async (otherPath: string) => {
      const w = globalThis as any;
      const orbit = w.app.plugins.plugins["orbit"].running.orbit;
      const createOp = orbit.named("comment.create");
      const ensureOp = orbit.named("document.ensure-key");

      const tryCall = async (input: unknown) => {
        try {
          await orbit.me.call(createOp, input);
          return "ok";
        } catch (err: any) {
          return String(err?.reason ?? err?.message ?? err);
        }
      };

      const selectionRefusal = await tryCall({ on: { selection: "selection:abc123" }, text: "Must refuse passage" });
      const unknownRefusal = await tryCall({ on: { item: "file:unreg99999" }, text: "Must refuse unknown" });

      const ensuredOther = await orbit.me.call(ensureOp, { path: otherPath });
      const otherKey = ensuredOther.out.file;
      const madeOther = await orbit.me.call(createOp, { on: { item: otherKey }, text: "Before delete" });
      const otherThread = madeOther.out.thread;
      const replyOp = orbit.named("comment.reply");
      const resolveOp = orbit.named("comment.resolve");
      const reopenOp = orbit.named("comment.reopen");
      const otherFile = w.app.vault.getAbstractFileByPath(otherPath);
      if (otherFile) await w.app.vault.delete(otherFile);
      await new Promise(r => setTimeout(r, 500));
      const tryOp = async (op: any, input: unknown) => {
        try {
          await orbit.me.call(op, input);
          return "ok";
        } catch (err: any) {
          return String(err?.reason ?? err?.message ?? err);
        }
      };
      const deletedCreateRefusal = await tryOp(createOp, { on: { item: otherKey }, text: "Must refuse deleted" });
      const deletedReplyRefusal = await tryOp(replyOp, { thread: otherThread, text: "Must refuse deleted reply" });
      const deletedResolveRefusal = await tryOp(resolveOp, { thread: otherThread });
      const deletedReopenRefusal = await tryOp(reopenOp, { thread: otherThread });

      return {
        selectionRefusal,
        unknownRefusal,
        deletedCreateRefusal,
        deletedReplyRefusal,
        deletedResolveRefusal,
        deletedReopenRefusal,
      };
    }, OTHER_PATH);

    assert.equal(refusalChecks.selectionRefusal, "no-passage");
    assert.equal(refusalChecks.unknownRefusal, "private");
    assert.equal(refusalChecks.deletedCreateRefusal, "private");
    assert.equal(refusalChecks.deletedReplyRefusal, "private");
    assert.equal(refusalChecks.deletedResolveRefusal, "private");
    assert.equal(refusalChecks.deletedReopenRefusal, "private");

    const actsAfterRefusals = (await readLogActs(session.vault)).filter(a => a.op?.startsWith("comment.")).length;
    assert.equal(actsAfterRefusals, actsBeforeRefusals + 1, "only the pre-delete seed comment on OTHER_PATH may be added; all 6 refused calls must write zero comment acts");

    const noteFinal = await session.readVaultFile(NOTE_PATH);
    assert.equal(noteFinal.sha256, noteBefore.sha256, "source note must remain untouched through entire run");

    cleanup = await session.close();
    assert.equal(cleanup.allPidsGone, true);
    assert.equal(cleanup.allPortsClosed, true);
    assert.equal(cleanup.dirGone, true);

    return {
      ok: true,
      launch1: { pid: launch1.pid, userAgent: launch1.userAgent },
      relaunch: { pid: relaunch.launch.pid, prevGone: relaunch.quit.gone },
      build: session.build,
      persistedCommentOps: commentOps,
      refusalChecks,
      visualMatrix,
      cleanup,
    };
  } finally {
    if (!cleanup) {
      await session.close().catch(() => {});
    }
  }
}

if (import.meta.main) {
  const result = await runCommentWireAppCheck();
  console.log(JSON.stringify(result, null, 2));
}
