import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Socket } from "node:net";
import { Screen } from "./screen.ts";

const places = [process.env.CHROME_PATH, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/chromium", "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe"];
const flags = ["--headless=new", "--remote-debugging-pipe", "--no-first-run", "--no-default-browser-check", "--disable-extensions", "--disable-background-networking", "--disable-component-update", "--mute-audio", "--hide-scrollbars", "--disable-popup-blocking", "--use-mock-keychain", "--blink-settings=primaryPointerType=4,primaryHoverType=2,availablePointerTypes=4,availableHoverTypes=2"];
const signals = ["SIGINT", "SIGTERM", "SIGHUP"] as const;
type Answer = { id?: number; result?: Record<string, unknown>; error?: { message: string }; method?: string; params?: Record<string, unknown>; sessionId?: string };
type Call = { done(value: Record<string, unknown>): void; fail(error: Error): void; readonly method: string; readonly sessionId: string | undefined; readonly timer: NodeJS.Timeout };
type Target = { readonly targetId: string; readonly type: string; readonly openerId?: string };

/** Until `work` has ended, but not for ever: then the sentence says what was waited for. */
export async function within<T>(ms: number, what: string, work: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, fail) => { timer = setTimeout(() => fail(new Error(`${what} within ${ms / 1000} s`)), ms); });
  try { return await Promise.race([work, late]); } finally { clearTimeout(timer); }
}

/** Chrome without a window. Only a call that waits keeps this program running, never the open Chrome; it ends with the program. Every call has an end after `patience`; when Chrome itself is silent or gone, all calls end at once, also those that come later. */
/** With `bars` a scroll bar takes room, as it does on Windows and in Obsidian's own styles. */
export async function openChrome({ patience = 20_000, bars = false } = {}) {
  const program = places.find(place => place && existsSync(place));
  if (!program) throw new Error("Chrome not found; set CHROME_PATH");
  const profile = mkdtempSync(join(tmpdir(), "orbit-ui-"));
  const chrome = spawn(program, [...flags.filter(flag => !bars || flag !== "--hide-scrollbars"), `--user-data-dir=${profile}`, "about:blank"], { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] });
  const to = chrome.stdio[3] as Socket, from = chrome.stdio[4] as Socket, gone = once(chrome, "close").catch(() => {});
  const waiting = new Map<number, Call>(), windows = new Set<string>(), ids = new WeakMap<Screen, string>(), logs: string[] = [];
  let rest = Buffer.alloc(0), serial = 0, ended: string | undefined, asking: Promise<unknown> | undefined;

  const settle = (id: number) => { const one = waiting.get(id); waiting.delete(id); clearTimeout(one?.timer); return one; };
  const drop = (why: string, sessionId?: string) => { for (const [id, one] of waiting) if (!sessionId || one.sessionId === sessionId) settle(id)!.fail(new Error(`${why}; waited for ${one.method}`)); };
  const end = (why: string) => {
    if (ended) return;
    ended = why;
    chrome.kill("SIGKILL");
    to.destroy();
    from.destroy();
    drop(why);
  };
  const clean = () => rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  const leave = () => { end("this program ends"); clean(); };
  const interrupted = (signal: NodeJS.Signals) => { leave(); if (!process.listenerCount(signal)) process.kill(process.pid, signal); };
  process.once("exit", leave);
  for (const signal of signals) process.once(signal, interrupted);
  for (const one of [chrome, to, from]) one.unref();
  chrome.once("error", error => end(`Chrome did not start: ${error.message}`));
  chrome.once("exit", (code, signal) => end(`Chrome has ended by itself (${signal ?? code})`));
  to.on("error", error => end(`Chrome takes no more calls: ${error.message}`));

  from.on("data", (part: Buffer) => {
    rest = Buffer.concat([rest, part]);
    for (let stop = rest.indexOf(0); stop >= 0; stop = rest.indexOf(0)) {
      const answer = JSON.parse(rest.subarray(0, stop).toString()) as Answer;
      rest = rest.subarray(stop + 1);
      if (answer.id !== undefined) {
        const one = settle(answer.id);
        if (answer.error) one?.fail(new Error(`${one.method}: ${answer.error.message}`)); else one?.done(answer.result ?? {});
      } else if (answer.method === "Target.detachedFromTarget") {
        const { sessionId } = answer.params as { sessionId: string };
        windows.delete(sessionId);
        drop("the window was closed", sessionId);
      } else if (answer.method === "Runtime.exceptionThrown") logs.push(JSON.stringify((answer.params as { exceptionDetails: { exception?: { description?: string }; text: string } }).exceptionDetails.exception?.description ?? answer.params).slice(0, 400));
    }
  });

  const call = (method: string, params: Record<string, unknown> = {}, sessionId?: string) => new Promise<Record<string, unknown>>((done, fail) => {
    if (ended) { fail(new Error(`${ended}; ${method} was not sent`)); return; }
    const id = ++serial, timer = setTimeout(() => {
      settle(id);
      fail(new Error(`${sessionId ? "the window" : "Chrome"} did not answer ${method} within ${patience / 1000} s`));
      if (sessionId) alive(); else end(`Chrome did not answer ${method} within ${patience / 1000} s and was ended`);
    }, patience);
    waiting.set(id, { done, fail, method, sessionId, timer });
    to.write(`${JSON.stringify({ id, method, params, sessionId })}\0`);
  });
  /** A silent window may be alone with that; whether Chrome is silent too shows its own answer, and `call` ends it. */
  const alive = () => { asking ??= call("Browser.getVersion").catch(() => {}).finally(() => { asking = undefined; }); };

  const close = async () => {
    end("Chrome was closed");
    process.off("exit", leave);
    for (const signal of signals) process.off(signal, interrupted);
    try { await within(patience, "Chrome was killed and did not end", gone); } finally { clean(); }
  };
  const attach = async (targetId: string) => {
    const { sessionId } = await call("Target.attachToTarget", { targetId, flatten: true }) as { sessionId: string };
    windows.add(sessionId);
    const screen = new Screen((method, params) => call(method, params, sessionId), async () => {
      if (!windows.has(sessionId)) return;
      await call("Target.closeTarget", { targetId }).catch(error => { if (windows.has(sessionId)) throw error; });
    });
    ids.set(screen, targetId);
    try {
      await screen.send("Page.enable");
      await screen.send("Runtime.enable");
      await screen.send("Emulation.setFocusEmulationEnabled", { enabled: true });
    } catch (error) { await screen.close(); throw error; }
    return screen;
  };
  const targets = async () => (await call("Target.getTargets") as { targetInfos: Target[] }).targetInfos;

  try { await call("Browser.getVersion"); } catch (error) { await close(); throw new Error("Chrome did not start", { cause: error }); }
  return {
    logs, close, pid: chrome.pid!,
    async page(url: string): Promise<Screen> {
      /** A window of its own: as a tab it would take the focus from the others, which ends what an input method composes there, and slow their clocks. */
      const { targetId } = await call("Target.createTarget", { url: "about:blank", newWindow: true }) as { targetId: string };
      const screen = await attach(targetId);
      try { await screen.send("Page.navigate", { url }); } catch (error) { await screen.close(); throw error; }
      return screen;
    },
    /** The window that this page has opened since; other pages may open some at the same time. */
    async popout(opener: Screen, open: () => Promise<unknown>): Promise<Screen> {
      const known = new Set((await targets()).map(target => target.targetId));
      await open();
      const target = (await targets()).find(info => info.type === "page" && info.openerId === ids.get(opener) && !known.has(info.targetId));
      if (!target) throw new Error("no window was opened");
      return attach(target.targetId);
    },
  };
}
