import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { commentModule, replyTo, type ThreadKey } from "../../../src/contracts/comment.ts";
import { identityModule, identityReads, identitySeed, thisDevice, type Card, type IdentityReads, type ThisDevice } from "../../../src/contracts/identity.ts";
import { offer, Orbit } from "../../../src/kernel/index.ts";
import { createCommentModule } from "../../../src/modules/comment/index.ts";
import { device as thisDeviceOf, person as personOf, random as hexRandom } from "../../../src/platform/host/device.ts";
import { projection } from "../../../src/platform/host/storage.ts";
import { openOrbitApp, type CleanupProof, type OrbitAppSession } from "../../e2e/app.ts";
import { pastFirstPage } from "../../e2e/hand.ts";
import { Disk, hash, random, Time } from "../../kernel/store/disk.ts";

const NOTE_PATH = "Notes/Harbour.md";
const NOTE_BODY = "# Harbour Notes\n\nCross-device comment authorship verification.\n";
const LOCAL_TEXT = "Checked tide tables on this Mac.";
const UNSIGNED_TEXT = "Confirmed swell height from my other laptop.";
const IPAD_TEXT = "Verified pier depth from my iPad.";
const FORBIDDEN_SOLO = /\b(?:member|colleague|sign in|log in|login)\b|成员|同事|登录|智能体/i;
const RAW_HEX_ID = /[0-9a-f]{24,}/i;
const MOD_MASK = process.platform === "darwin" ? 4 : 2;

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

interface EntrySnapshot {
  readonly id: string;
  readonly who: string;
  readonly kind: string;
  readonly text: string;
}

interface DialogSnapshot {
  readonly open: boolean;
  readonly text: string;
  readonly entries: readonly EntrySnapshot[];
  readonly hasComposer: boolean;
  readonly sideways: number;
}

async function readDialog(session: OrbitAppSession): Promise<DialogSnapshot> {
  return await session.host.eval(() => {
    const box = document.querySelector<HTMLElement>('[role="dialog"]');
    if (!box) return { open: false, text: "", entries: [], hasComposer: false, sideways: 0 };
    const entries = [...box.querySelectorAll<HTMLElement>("[data-entry]")].map(el => ({
      id: el.getAttribute("data-entry") ?? "",
      who: el.querySelector<HTMLElement>(".orbit-thread-who")?.innerText?.trim() ?? "",
      kind: el.getAttribute("data-author") ?? "",
      text: el.innerText ?? "",
    }));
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
      entries,
      hasComposer: Boolean(box.querySelector(".orbit-composer")),
      sideways,
    };
  });
}

async function waitDialog(
  session: OrbitAppSession,
  label: string,
  predicate: (snap: DialogSnapshot) => boolean,
  timeoutMs = 15_000,
): Promise<DialogSnapshot> {
  let latest = await readDialog(session);
  for (const end = Date.now() + timeoutMs; !predicate(latest) && Date.now() < end; ) {
    await sleep(80);
    latest = await readDialog(session);
  }
  assert.ok(predicate(latest), label + ": " + JSON.stringify(latest));
  return latest;
}

async function waitOrbitReady(session: OrbitAppSession): Promise<{ readonly person: string; readonly lang: string }> {
  return await session.host.eval(async () => {
    const plugin = (globalThis as any).app.plugins.plugins["orbit"];
    if (!plugin) throw new Error("orbit plugin missing");
    for (let i = 0; i < 120 && !plugin.ready; i += 1) await new Promise(r => setTimeout(r, 50));
    await plugin.ready;
    if (!plugin.running) throw new Error("orbit plugin not running");
    return {
      person: plugin.running.host.person.id,
      lang: plugin.shell.host.language.value,
    };
  });
}

async function setViewportAndTheme(
  session: OrbitAppSession,
  width: number,
  height: number,
  dark: boolean,
): Promise<void> {
  await session.host.cdp!.send("Emulation.setDeviceMetricsOverride", {
    width,
    height,
    deviceScaleFactor: 1,
    mobile: width <= 400,
  });
  await session.host.eval((night: boolean, narrow: boolean) => {
    const w = globalThis as any;
    w.app.changeTheme?.(night ? "obsidian" : "moonstone");
    document.body.classList.toggle("theme-dark", night);
    document.body.classList.toggle("theme-light", !night);
    if (narrow) {
      w.app.workspace.leftSplit?.collapse();
      w.app.workspace.rightSplit?.collapse();
    } else {
      w.app.workspace.leftSplit?.expand();
    }
  }, dark, width <= 420);
  await sleep(220);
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

async function readOrbitTree(session: OrbitAppSession): Promise<Map<string, string>> {
  const pairs = await session.host.eval(async () => {
    const { adapter } = (globalThis as any).app.vault;
    const out: [string, string][] = [];
    const walk = async (dir: string) => {
      if (!(await adapter.exists(dir))) return;
      const listed = await adapter.list(dir);
      for (const file of listed.files) {
        const rel = file.startsWith("Orbit-Ob/") ? file.slice("Orbit-Ob/".length) : file;
        out.push([rel, await adapter.read(file)]);
      }
      for (const sub of listed.folders) await walk(sub);
    };
    await walk("Orbit-Ob");
    return out;
  });
  return new Map(pairs);
}

async function injectOrbitFiles(session: OrbitAppSession, files: readonly (readonly [string, string])[]): Promise<void> {
  await session.host.eval(async (entries: readonly (readonly [string, string])[]) => {
    const { vault } = (globalThis as any).app;
    for (const [rel, body] of entries) {
      const full = "Orbit-Ob/" + rel;
      const parts = full.split("/");
      for (let i = 1; i < parts.length; i += 1) {
        const dir = parts.slice(0, i).join("/");
        if (!(await vault.adapter.exists(dir))) {
          await vault.createFolder(dir).catch(() => {});
        }
      }
      if (await vault.adapter.exists(full)) {
        const existing = vault.getAbstractFileByPath(full);
        if (existing) await vault.modify(existing, body);
        else await vault.adapter.write(full, body);
      } else {
        await vault.create(full, body);
      }
    }
    const orbit = (globalThis as any).app.plugins.plugins["orbit"].running.orbit;
    await orbit.still();
  }, files);
}

let peerSeq = 0;

async function producePeerReply(options: {
  readonly baseFiles: ReadonlyMap<string, string>;
  readonly thread: ThreadKey;
  readonly text: string;
  readonly name: string;
  readonly form?: Card["form"];
  readonly unsigned?: boolean;
}): Promise<{
  readonly person: string;
  readonly deviceId: string;
  readonly key: string | null;
  readonly commentId: string;
  readonly newFiles: readonly (readonly [string, string])[];
}> {
  const disk = new Disk();
  for (const [rel, body] of options.baseFiles) disk.data.set(rel, body);
  const local = new Disk();
  const secrets = projection();
  const rng = random(++peerSeq * 9137);
  let host: ThisDevice;
  if (options.unsigned) {
    const id = hexRandom(32);
    host = {
      id,
      key: null,
      async sign() { throw new Error("This device cannot sign"); },
      async renew() {},
    };
  } else {
    host = await thisDeviceOf(secrets);
  }
  const person = (await personOf(secrets, undefined, "en")).id;
  assert.match(person, /^[0-9a-f]{32}$/);
  const modules = [
    { of: identityModule, load: () => import("../../../src/modules/identity/index.ts") },
    { of: commentModule, load: async () => ({ default: createCommentModule({ privacy: () => "shared" }) }) },
  ];
  const orbit = await Orbit.open(
    {
      disk,
      local,
      clock: new Time(),
      device: { id: host.id },
      hash: async text => hash(text),
      random: length => Array.from({ length }, () => "0123456789abcdefghijklmnopqrstuvwxyz"[rng(36)]).join(""),
    },
    modules,
    {
      workspace: { kind: "solo", name: "Harbour" },
      language: "en",
      person,
      services: [
        offer(thisDevice, host),
        offer(identitySeed, { name: options.name, form: options.form ?? "computer", called: "" }),
      ],
    },
  );
  try {
    await orbit.caughtUp();
    await new Promise<IdentityReads>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("peer identity did not start")), 3000);
      timer.unref();
      orbit.me.items(identityReads, ([item]) => {
        if (item?.code) {
          clearTimeout(timer);
          resolve(item.code);
        }
      });
    });
    for (let n = 0; n < 4; n += 1) {
      await orbit.still();
      await sleep(5);
    }
    const { comment: commentId } = (await orbit.me.call(replyTo, { thread: options.thread, text: options.text })).out;
    for (let n = 0; n < 4; n += 1) {
      await orbit.still();
      await sleep(5);
    }
    const newFiles: [string, string][] = [];
    for (const [rel, body] of disk.data) {
      if (options.baseFiles.get(rel) !== body) newFiles.push([rel, body]);
    }
    assert.ok(newFiles.length > 0, "peer must write at least one Orbit file");
    return { person, deviceId: host.id, key: host.key, commentId, newFiles };
  } finally {
    await orbit.close();
  }
}

async function run(): Promise<void> {
  const shotsDir = process.argv[2];
  const session = await openOrbitApp({
    name: "comment-own-name",
    deadlineMs: 150_000,
    seedFiles: { [NOTE_PATH]: NOTE_BODY },
  });

  let cleanup: CleanupProof | null = null;
  try {
    await session.launch({ enableOrbit: true });
    await pastFirstPage(session);
    const localInfo = await waitOrbitReady(session);

    await setViewportAndTheme(session, 1100, 820, false);
    await session.host.eval(async (targetPath: string) => {
      const w = globalThis as any;
      await w.app.workspace.openLinkText(targetPath, "", false);
      await new Promise(r => setTimeout(r, 150));
      const ran = w.app.commands.executeCommandById("orbit:comment.open-new");
      if (!ran) throw new Error("Failed to run orbit:comment.open-new");
    }, NOTE_PATH);
    await waitDialog(session, "open-new dialog ready", snap => snap.open && snap.hasComposer);

    const composerPoint = await session.host.eval(() => {
      const el = document.querySelector<HTMLElement>('[role="dialog"] .orbit-composer .cm-content, [role="dialog"] .orbit-composer textarea');
      if (!el) return null;
      el.focus();
      const r = el.getBoundingClientRect();
      return { x: r.left + Math.min(20, r.width / 2), y: r.top + Math.min(16, r.height / 2) };
    });
    assert.ok(composerPoint, "Composer not found");
    for (const type of ["mouseMoved", "mousePressed", "mouseReleased"] as const) {
      await session.host.cdp!.send("Input.dispatchMouseEvent", {
        type,
        x: composerPoint.x,
        y: composerPoint.y,
        button: type === "mouseMoved" ? "none" : "left",
        clickCount: type === "mouseMoved" ? 0 : 1,
      });
    }
    await session.host.type(LOCAL_TEXT);
    for (const type of ["keyDown", "keyUp"] as const) {
      await session.host.cdp!.send("Input.dispatchKeyEvent", {
        type,
        key: "Enter",
        code: "Enter",
        windowsVirtualKeyCode: 13,
        nativeVirtualKeyCode: 13,
        modifiers: MOD_MASK,
      });
    }
    const afterLocal = await waitDialog(session, "local root comment posted", snap => snap.entries.length === 1 && snap.text.includes(LOCAL_TEXT));
    assert.equal(afterLocal.entries[0]!.who.includes("Me"), true, JSON.stringify(afterLocal.entries));

    const thread = await session.host.eval(() => {
      const orbit = (globalThis as any).app.plugins.plugins["orbit"].running.orbit;
      const threadsCol = orbit.part("comment").of.collections.find((c: any) => c.id === "comment.threads");
      const rows = [...orbit.me.all(threadsCol)];
      return rows[0]?.thread as string;
    }) as ThreadKey;
    assert.ok(thread, "Thread key missing after creating comment");

    const baseFiles = await readOrbitTree(session);
    const unsignedPeer = await producePeerReply({
      baseFiles,
      thread,
      text: UNSIGNED_TEXT,
      name: "Other Laptop",
      unsigned: true,
    });
    const ipadPeer = await producePeerReply({
      baseFiles,
      thread,
      text: IPAD_TEXT,
      name: "iPad",
      form: "tablet",
      unsigned: false,
    });
    assert.notEqual(unsignedPeer.person, localInfo.person);
    assert.notEqual(ipadPeer.person, localInfo.person);
    assert.notEqual(unsignedPeer.person, ipadPeer.person);

    await injectOrbitFiles(session, [...unsignedPeer.newFiles, ...ipadPeer.newFiles]);

    const enDialog = await waitDialog(
      session,
      "all three comments appear with solo author names in en",
      snap =>
        snap.entries.length === 3
        && snap.entries.some(e => e.id === unsignedPeer.commentId && e.who.includes("Me, on another device"))
        && snap.entries.some(e => e.id === ipadPeer.commentId && e.who.includes("Me, on iPad")),
      20_000,
    );

    const assertNoLeaks = (snap: DialogSnapshot, label: string) => {
      assert.equal(RAW_HEX_ID.test(snap.text), false, label + " leaked hex ID: " + snap.text);
      assert.equal(FORBIDDEN_SOLO.test(snap.text), false, label + " leaked forbidden solo word: " + snap.text);
      for (const secret of [localInfo.person, unsignedPeer.person, ipadPeer.person, unsignedPeer.deviceId, ipadPeer.deviceId, ipadPeer.key ?? ""]) {
        if (secret) assert.equal(snap.text.includes(secret), false, label + " leaked " + secret);
      }
    };

    assertNoLeaks(enDialog, "en-1100-light");
    assert.ok(enDialog.sideways <= 2, "en 1100px overflow: " + enDialog.sideways);
    assert.equal(enDialog.entries.find(e => e.id === unsignedPeer.commentId)?.kind, "me");
    assert.equal(enDialog.entries.find(e => e.id === ipadPeer.commentId)?.kind, "me");
    await captureShot(session, shotsDir, "en-1100-light");

    const rightsCheck = await session.host.eval(async (unsignedId: string, ipadId: string) => {
      const orbit = (globalThis as any).app.plugins.plugins["orbit"].running.orbit;
      const commentsCol = orbit.part("comment").of.collections.find((c: any) => c.id === "comment.comments");
      const all = [...orbit.me.all(commentsCol)];
      const localRow = all.find((c: any) => c.comment !== unsignedId && c.comment !== ipadId);
      const unsignedRow = all.find((c: any) => c.comment === unsignedId);
      const ipadRow = all.find((c: any) => c.comment === ipadId);
      const idPoint = orbit.part("identity").of.points.find((p: any) => p.id === "identity.reads");
      if (!idPoint) throw new Error("identity.reads point missing");
      let stop: (() => void) | undefined;
      const idReads = await new Promise<any>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("identity.reads did not resolve")), 5000);
        const finish = (code: any) => {
          clearTimeout(timer);
          queueMicrotask(() => stop?.());
          resolve(code);
        };
        stop = orbit.me.items(idPoint, ([item]: any[]) => {
          if (item?.code) finish(item.code);
          else if (item) void item.load().then(finish, reject);
        });
      });
      return {
        localAuthor: idReads.author(localRow.$.made),
        unsignedAuthor: idReads.author(unsignedRow.$.made),
        ipadAuthor: idReads.author(ipadRow.$.made),
      };
    }, unsignedPeer.commentId, ipadPeer.commentId);
    assert.equal(rightsCheck.localAuthor, localInfo.person);
    assert.equal(rightsCheck.unsignedAuthor, null);
    assert.equal(rightsCheck.ipadAuthor, null);

    await setViewportAndTheme(session, 390, 820, true);
    const enNarrow = await readDialog(session);
    assertNoLeaks(enNarrow, "en-390-dark");
    assert.ok(enNarrow.sideways <= 2, "en 390px overflow: " + enNarrow.sideways);
    await captureShot(session, shotsDir, "en-390-dark");

    await session.host.eval(() => localStorage.setItem("language", "zh"));
    await session.keepStored("language");
    await session.relaunch({ enableOrbit: false });
    const zhInfo = await waitOrbitReady(session);
    assert.equal(zhInfo.lang, "zh");

    await setViewportAndTheme(session, 1100, 820, false);
    await session.host.eval(async (targetPath: string, threadKey: string) => {
      const w = globalThis as any;
      await w.app.workspace.openLinkText(targetPath, "", false);
      await new Promise(r => setTimeout(r, 150));
      const orbit = w.app.plugins.plugins["orbit"].running.orbit;
      await orbit.me.call(orbit.named("comment.open"), { thread: threadKey });
    }, NOTE_PATH, thread);

    const zhDialog = await waitDialog(
      session,
      "all three comments appear with solo author names in zh",
      snap =>
        snap.open
        && snap.entries.length === 3
        && snap.entries.some(e => e.who.includes("我") && !e.who.includes("（"))
        && snap.entries.some(e => e.id === unsignedPeer.commentId && e.who.includes("我（另一台设备）"))
        && snap.entries.some(e => e.id === ipadPeer.commentId && e.who.includes("我（iPad）")),
      20_000,
    );
    assertNoLeaks(zhDialog, "zh-1100-light");
    assert.ok(zhDialog.sideways <= 2, "zh 1100px overflow: " + zhDialog.sideways);
    await captureShot(session, shotsDir, "zh-1100-light");

    await setViewportAndTheme(session, 390, 820, true);
    const zhNarrow = await readDialog(session);
    assertNoLeaks(zhNarrow, "zh-390-dark");
    assert.ok(zhNarrow.sideways <= 2, "zh 390px overflow: " + zhNarrow.sideways);
    await captureShot(session, shotsDir, "zh-390-dark");

    console.log(JSON.stringify({
      ok: true,
      thread,
      enEntries: enDialog.entries.map(({ id, who, kind }) => ({ id, who, kind })),
      zhEntries: zhDialog.entries.map(({ id, who, kind }) => ({ id, who, kind })),
      rightsCheck,
      shotsDir: shotsDir ?? null,
    }));
  } finally {
    cleanup = await session.close();
  }
  assert.ok(cleanup.allPidsGone && cleanup.allPortsClosed && cleanup.dirGone, JSON.stringify(cleanup));
}

await run();
