import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, pastFirstPage } from "../../e2e/hand.ts";
import { Touch } from "../../e2e/touch.ts";

import { COMMENT_VIEW } from "../../kit/comment-surface.ts";

export const VIEW = COMMENT_VIEW;

/** A real Obsidian with these notes, and what a walk through the comments beside them needs. */
export async function sideWalk(name: string, seedFiles: Readonly<Record<string, string>>, deadlineMs = 240_000) {
  const session = await openOrbitApp({ name, deadlineMs, seedFiles });
  const send = (method: string, params?: Record<string, unknown>) => session.host.cdp!.send(method, params) as Promise<any>;
  const hand = new Hand(send);
  const size = (width: number, height = 800) => send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
  const note = (path: string) => hand.run(async path => { await (window as any).app.workspace.openLinkText(path, "", false); }, path);
  const command = (id: string) => hand.run(id => { (window as any).app.commands.executeCommandById("orbit:" + id); }, id);
  const until = <A extends unknown[]>(label: string, test: (...all: A) => unknown, ...all: A) => hand.until(label, test, ...all);
  const shows = (label: string, ...all: readonly string[]) => until(label, (view, all) => { const text = document.querySelector<HTMLElement>(view)?.innerText ?? ""; return (all as string[]).every(words => text.includes(words)); }, VIEW, all as string[]);
  const row = (words: string) => hand.reach(`the row "${words}"`, (view, words) => [...document.querySelectorAll<HTMLElement>(view + " [role=row]")].find(one => one.innerText.includes(words))?.querySelector("[class*=words]"), VIEW, words);
  /** On these words of the open note, or on all of it. */
  const comment = (path: string, words: string | null, ...said: readonly string[]) => hand.run(async (path, words, said) => {
    const { app } = window as any, { orbit } = app.plugins.plugins.orbit.running, { me } = orbit;
    const { file } = (await me.call(orbit.named("document.ensure-key"), { path })).out, text = await app.vault.adapter.read(path) as string;
    const engine: any = words && await new Promise(resolve => { me.items(orbit.part("anchor").of.points.find((one: any) => one.id === "anchor.anchors"), (items: any[]) => { if (items[0]?.code) resolve(items[0].code); }); });
    const from = words ? text.indexOf(words) : 0, on = words ? { passages: [{ at: file, since: engine.see(file, text).version, span: { from, to: from + words.length } }] } : { item: file };
    const { thread } = (await me.call(orbit.named("comment.create"), { on, text: (said as string[])[0] })).out;
    for (const text of (said as string[]).slice(1)) await me.call(orbit.named("comment.reply"), { thread, text });
    return thread as string;
  }, path, words, said as string[]);
  const reply = (thread: string, text: string) => hand.run(async (thread, text) => { const { orbit } = (window as any).app.plugins.plugins.orbit.running; await orbit.me.call(orbit.named("comment.reply"), { thread, text }); }, thread, text);
  const same = (label: string, now: unknown, wanted: unknown) => { if (JSON.stringify(now) !== JSON.stringify(wanted)) throw new Error(`${label}: ${JSON.stringify(now)}`); };

  /** By finger, on an iPhone with its notch and home bar or on an iPad. */
  const finger = new Touch(session);
  const mobile = async (kind: "tablet" | "phone" | "split") => {
    await finger.emulate(kind);
    await pastFirstPage(hand);
    await hand.run(phone => {
      const { classList, style } = document.body;
      classList.add("is-ios");
      style.setProperty("--safe-area-inset-top", phone ? "59px" : "24px");
      style.setProperty("--safe-area-inset-bottom", phone ? "34px" : "20px");
    }, kind === "phone");
  };
  return { finger, session, hand, send, size, note, command, until, shows, row, comment, reply, same, mobile };
}
