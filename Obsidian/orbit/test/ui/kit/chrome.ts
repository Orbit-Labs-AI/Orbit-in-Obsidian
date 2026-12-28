import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Writable, Readable } from "node:stream";
import { Screen } from "./screen.ts";

const places = [process.env.CHROME_PATH, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/chromium", "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe"];
const flags = ["--headless=new", "--remote-debugging-pipe", "--no-first-run", "--no-default-browser-check", "--disable-extensions", "--disable-background-networking", "--disable-component-update", "--mute-audio", "--hide-scrollbars", "--disable-popup-blocking"];
type Answer = { id?: number; result?: Record<string, unknown>; error?: { message: string }; method?: string; params?: Record<string, unknown>; sessionId?: string };

/** Chrome without a window. It talks through a pipe, so it ends with this program. */
export async function openChrome() {
  const program = places.find(place => place && existsSync(place));
  if (!program) throw new Error("Chrome not found; set CHROME_PATH");
  const profile = mkdtempSync(join(tmpdir(), "orbit-ui-"));
  const chrome = spawn(program, [...flags, `--user-data-dir=${profile}`, "about:blank"], { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] });
  const to = chrome.stdio[3] as Writable, from = chrome.stdio[4] as Readable;
  const waiting = new Map<number, { done(value: Record<string, unknown>): void; fail(error: Error): void; method: string }>();
  const opened: { targetId: string; sessionId: string }[] = [], logs: string[] = [];
  let rest = Buffer.alloc(0), serial = 0;
  from.on("data", (part: Buffer) => {
    rest = Buffer.concat([rest, part]);
    for (let end = rest.indexOf(0); end >= 0; end = rest.indexOf(0)) {
      const answer = JSON.parse(rest.subarray(0, end).toString()) as Answer;
      rest = rest.subarray(end + 1);
      if (answer.id !== undefined) {
        const one = waiting.get(answer.id);
        waiting.delete(answer.id);
        if (answer.error) one?.fail(new Error(`${one.method}: ${answer.error.message}`)); else one?.done(answer.result ?? {});
      } else if (answer.method === "Target.attachedToTarget") {
        const { sessionId, targetInfo } = answer.params as { sessionId: string; targetInfo: { targetId: string; type: string } };
        if (targetInfo.type === "page") opened.push({ targetId: targetInfo.targetId, sessionId });
      } else if (answer.method === "Runtime.exceptionThrown") logs.push(JSON.stringify((answer.params as { exceptionDetails: { exception?: { description?: string }; text: string } }).exceptionDetails.exception?.description ?? answer.params).slice(0, 400));
    }
  });
  chrome.on("exit", () => { for (const one of waiting.values()) one.fail(new Error("Chrome has ended")); });
  const send = (sessionId?: string) => (method: string, params: Record<string, unknown> = {}) => new Promise<Record<string, unknown>>((done, fail) => {
    const id = ++serial;
    waiting.set(id, { done, fail, method });
    to.write(`${JSON.stringify({ id, method, params, sessionId })}\0`);
  });
  const close = () => { chrome.kill("SIGKILL"); rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); };
  process.once("exit", close);
  const targets = new WeakMap<Screen, string>();
  const screenOf = async (sessionId: string, targetId: string) => {
    const screen = new Screen(send(sessionId), () => send()("Target.closeTarget", { targetId }));
    targets.set(screen, targetId);
    await screen.send("Page.enable");
    await screen.send("Runtime.enable");
    await screen.send("Emulation.setFocusEmulationEnabled", { enabled: true });
    return screen;
  };
  return {
    logs, close,
    async page(url: string): Promise<Screen> {
      const { targetId } = await send()("Target.createTarget", { url: "about:blank" }) as { targetId: string };
      const { sessionId } = await send()("Target.attachToTarget", { targetId, flatten: true }) as { sessionId: string };
      const screen = await screenOf(sessionId, targetId);
      await screen.send("Page.navigate", { url });
      return screen;
    },
    /** The window that this page has opened since; other pages may open some at the same time. */
    async popout(opener: Screen, open: () => Promise<unknown>): Promise<Screen> {
      const known = new Set(((await send()("Target.getTargets")) as { targetInfos: { targetId: string }[] }).targetInfos.map(info => info.targetId));
      await open();
      const { targetInfos } = await send()("Target.getTargets") as { targetInfos: { targetId: string; type: string; openerId?: string }[] };
      const target = targetInfos.find(info => info.type === "page" && info.openerId === targets.get(opener) && !known.has(info.targetId));
      if (!target) throw new Error("no window was opened");
      const { sessionId } = await send()("Target.attachToTarget", { targetId: target.targetId, flatten: true }) as { sessionId: string };
      return screenOf(sessionId, target.targetId);
    },
  };
}
