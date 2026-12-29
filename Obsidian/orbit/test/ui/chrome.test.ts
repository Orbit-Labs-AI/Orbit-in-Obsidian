import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test } from "node:test";
import { openChrome, within } from "./kit/chrome.ts";
import { processesMatching } from "./kit/procs.ts";

const pause = (ms: number) => new Promise(done => setTimeout(done, ms));
const processesWith = (word: string) => processesMatching(word);

/** Runs a file of proofs as a program of its own, in a folder where everything it leaves can be seen. */
async function program(options: readonly string[], disturb?: (child: ReturnType<typeof spawn>, folder: string) => Promise<void>) {
  const folder = mkdtempSync(join(tmpdir(), "orbit-kit-")), { NODE_TEST_CONTEXT: _, ...env } = process.env;
  const child = spawn(process.execPath, [...options, "--test-reporter=tap", join(import.meta.dirname, "stuck.ts")], { env: { ...env, TMPDIR: folder, TEMP: folder }, stdio: ["ignore", "pipe", "inherit"] });
  const ended = once(child, "close"), said: string[] = [];
  child.stdout!.setEncoding("utf8").on("data", (part: string) => said.push(part));
  try {
    await disturb?.(child, folder);
    await within(50_000, "the program did not end", ended);
    for (let turn = 0; turn < 50 && (processesWith(folder).length || readdirSync(folder).length); turn += 1) await pause(100);
    return { said: said.join(""), processes: processesWith(folder), files: readdirSync(folder) };
  } finally { child.kill("SIGKILL"); rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
}
const started = async (_: unknown, folder: string) => {
  for (let turn = 0; turn < 200; turn += 1) { if (processesWith(folder).some(line => line.includes("--type=renderer"))) return; await pause(50); }
  throw new Error("Chrome did not start");
};

describe("every wait for Chrome ends", { concurrency: 2 }, () => {
  test("a window that doesn't answer fails alone and says to what", async () => {
    const chrome = await openChrome({ patience: 1500 });
    try {
      const [silent, sound] = await Promise.all([chrome.page("about:blank"), chrome.page("about:blank")]);
      const waits = assert.rejects(silent.run(() => { while (true); }), /^Error: the window did not answer Runtime\.evaluate within 1\.5 s$/);
      assert.equal(await sound.run(() => 1 + 1), 2);
      await waits;
      await pause(1700);
      assert.equal(await sound.run(() => 1 + 1), 2);
      await silent.close();
    } finally { await chrome.close(); }
  });

  test("desktop pages report a hovering fine pointer while touch emulation switches to coarse hover: none", async () => {
    const chrome = await openChrome();
    try {
      const screen = await chrome.page("about:blank");
      await screen.size(1280, 900, false);
      assert.deepEqual(await screen.run(() => ({ hover: matchMedia("(hover: hover)").matches, none: matchMedia("(hover: none)").matches, fine: matchMedia("(pointer: fine)").matches })), { hover: true, none: false, fine: true });
      await screen.size(360, 740, true);
      assert.deepEqual(await screen.run(() => ({ hover: matchMedia("(hover: hover)").matches, none: matchMedia("(hover: none)").matches, coarse: matchMedia("(pointer: coarse)").matches })), { hover: false, none: true, coarse: true });
      await screen.size(1280, 900, false);
      assert.deepEqual(await screen.run(() => ({ hover: matchMedia("(hover: hover)").matches, none: matchMedia("(hover: none)").matches, fine: matchMedia("(pointer: fine)").matches })), { hover: true, none: false, fine: true });
    } finally { await chrome.close(); }
  });

  test("every page gets the window that it opened itself", async () => {
    const chrome = await openChrome();
    try {
      const pages = await Promise.all([1, 2].map(() => chrome.page("about:blank")));
      const names = await Promise.all(pages.map(async (page, index) => (await chrome.popout(page, () => page.run((name: string) => { window.open("about:blank", name, "popup"); }, `of ${index}`))).run(() => window.name)));
      assert.deepEqual(names, ["of 0", "of 1"]);
    } finally { await chrome.close(); }
  });

  test("a page that opens or closes leaves the focus of the others and what they compose alone", async () => {
    const chrome = await openChrome();
    try {
      const page = await chrome.page("data:text/html,<input autofocus>");
      for (let turn = 0; ; turn += 1) {
        if (await page.run(() => Boolean(document.querySelector("input"))).catch(() => false)) break;
        if (turn >= 250) throw new Error("the page never showed its input");
        await pause(20);
      }
      await page.run(() => { const seen: string[] = []; Object.assign(window, { seen }); for (const kind of ["compositionend", "blur"]) addEventListener(kind, () => { seen.push(kind); }, true); document.querySelector("input")!.focus(); });
      await page.compose("zhong");
      const other = await chrome.page("about:blank");
      await page.rest(100);
      await other.close();
      await page.rest(100);
      assert.deepEqual(await page.run(() => (window as unknown as { seen: string[] }).seen), []);
      await page.type("中");
      assert.deepEqual(await page.run(() => [document.querySelector("input")!.value, ...(window as unknown as { seen: string[] }).seen]), ["中", "compositionend"]);
    } finally { await chrome.close(); }
  });
  test("a window that closes ends what waits for it", async () => {
    const chrome = await openChrome();
    try {
      const screen = await chrome.page("about:blank"), waits = assert.rejects(screen.run(() => new Promise(() => {})), /the window was closed; waited for Runtime\.evaluate/);
      await screen.close();
      await waits;
      await screen.close();
    } finally { await chrome.close(); }
  });

  test("a Chrome that dies ends every call, also a later one, at once", async () => {
    const chrome = await openChrome();
    try {
      const screen = await chrome.page("about:blank"), waits = assert.rejects(screen.run(() => new Promise(() => {})), /Chrome has ended by itself \((?:SIGKILL|\d+)\); waited for Runtime\.evaluate/);
      process.kill(chrome.pid, "SIGKILL");
      await waits;
      await assert.rejects(chrome.page("about:blank"), /Chrome has ended by itself \((?:SIGKILL|\d+)\); Target\.createTarget was not sent/);
    } finally { await chrome.close(); }
  });

  test("a Chrome that stands still is ended, and later calls don't wait again", { skip: process.platform === "win32" }, async () => {
    const chrome = await openChrome({ patience: 1000 });
    try {
      const screen = await chrome.page("about:blank");
      process.kill(chrome.pid, "SIGSTOP");
      await assert.rejects(screen.run(() => 1), /the window did not answer Runtime\.evaluate within 1 s/);
      await assert.rejects(chrome.page("about:blank"), /Chrome did not answer Browser\.getVersion within 1 s and was ended/);
      await assert.rejects(screen.run(() => 1), /Chrome did not answer .* was not sent/);
    } finally { await chrome.close(); }
  });

  test("a stuck proof fails by itself, and the file ends and leaves nothing", async () => {
    const { said, processes, files } = await program(["--test"]);
    assert.match(said, /not ok \d+ - stuck: a page that never answers[\s\S]*?the window did not answer Runtime\.evaluate within 4 s/);
    assert.match(said, /not ok \d+ - stuck: a window that never opens[\s\S]*?no window was opened/);
    assert.match(said, /^ +ok \d+ - stuck: sound beside them/m);
    assert.match(said, /^ +ok \d+ - stuck: sound after them/m);
    assert.deepEqual([processes, files], [[], []]);
  });

  test("a pattern that fits no proof ends and leaves nothing", async () => {
    const { said, processes, files } = await program(["--test", "--test-name-pattern=NOTHING"]);
    assert.match(said, /^# fail 0$/m);
    assert.deepEqual([processes, files], [[], []]);
  });

  for (const signal of ["SIGINT", "SIGTERM"] as const) test(`${signal} in the middle leaves nothing`, { skip: process.platform === "win32" }, async () => {
    const { processes, files } = await program(["--test"], async (child, folder) => { await started(child, folder); child.kill(signal); });
    assert.deepEqual([processes, files], [[], []]);
  });

  test("temp directories created in Chrome's own TMPDIR stay inside its owned folder and are removed on close", async () => {
    const seen: string[][] = [];
    const { processes, files } = await program(["--test", "--test-name-pattern=sound beside them"], async (child, folder) => {
      await started(child, folder);
      const top = readdirSync(folder);
      seen.push(top);
      if (top[0]) mkdirSync(join(folder, top[0], "t", "com.google.Chrome.probe"), { recursive: true });
    });
    assert.equal(seen[0]?.length, 1);
    assert.match(seen[0]![0]!, /^ou-/);
    assert.deepEqual([processes, files], [[], []]);
  });
});
