// The way from @ to the answer in the real Obsidian, with a stand-in for the program that answers: node test/modules/agent/first-answer.app.check.ts [folder for pictures]
import { appCheckArgs } from "../../kit/app-parts.ts";
import assert from "node:assert/strict";
import { utimes, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, installWith, shows, walk } from "../../e2e/hand.ts";
import { VIEW } from "../comment/side-walk.ts";
import type { StandIn } from "./stand-in.modules.ts";

const { shots } = appCheckArgs();
const session = await openOrbitApp({ name: "first-answer", deadlineMs: 150_000, seedFiles: {
  "Notes/Harbour.md": "# Harbour fees\n\nTwelve boats lie in the harbour, and nine of them pay.\n\n## Night rate\n\nDouble after ten.\n", "Notes/Tide.md": "# Tide\n",
} });
await installWith(session.pluginDir, resolve(import.meta.dirname, "stand-in.modules.ts"));
const hand = new Hand((method, params) => session.host.cdp!.send(method, params), shots && join(shots, "comment-"))
  , SURFACE = `:is(${VIEW}, .orbit-margin-card[data-open], .orbit-dialog)`
  , COMMENT_BOX = SURFACE + " .orbit-composer .cm-content";
const composerFocused = (surface: string) => {
  const active = document.activeElement as HTMLElement | null;
  return !!active?.classList.contains("cm-content") && active.getClientRects().length > 0 && !!active.closest(".orbit-composer")?.closest(surface);
};

const rows = () => [...document.querySelectorAll<HTMLElement>(".suggestion-container .suggestion-item")].map(row => row.innerText.replace(/\s+/g, " ").trim());
const letters = async (text: string) => { for (const one of text) await hand.type(one); };
const enter = () => hand.key("Enter", "Enter", 13);
const states = (): Promise<{ state: string; why: string | null; answer: string | null }[]> => hand.run(() => {
  const { orbit } = (window as any).app.plugins.plugins.orbit.running, { of } = orbit.part("agent");
  return [...orbit.me.all(of.collections.find((one: any) => one.id === "agent.requests"))].map(({ state, why, answer }: any) => ({ state, why: why ?? null, answer: answer ?? null }));
});
const state = async (wanted: string, count: number) => {
  let is: { state: string }[] = [];
  for (const end = Date.now() + 6000; Date.now() < end; await new Promise(done => setTimeout(done, 60))) if ((is = await states()).length === count && is.some(one => one.state === wanted)) return;
  assert.fail(`no request is ${wanted}: ${JSON.stringify(is)}`);
};
const standIn = <K extends keyof StandIn>(what: K, ...input: unknown[]) => hand.run((what: string, input: unknown[]) => { const it = (window as any).standIn; if (typeof it[what] === "function") it[what](...input); else return it[what]; }, what, input);
const entries = () => hand.run((surface: string) => [...document.querySelectorAll<HTMLElement>(surface + " [data-entry]")].map(one => one.innerText.replace(/\s+/g, " ").trim()), SURFACE);
const mention = async (before: string, after: string) => {
  await letters(before + "@al");
  await hand.until("the list", () => [...document.querySelectorAll<HTMLElement>(".suggestion-container .suggestion-item")][0]?.innerText.includes("AlphainO"));
  assert.match((await hand.run(rows))[0]!, /^AlphainO Agent$/);
  await enter();
  await letters(after);
};

const steps: [string, () => Promise<void>][] = [
  ["a comment on the open note names the agent, and the line above Send says that it is asked", async () => {
    await hand.run(async () => {
      const { app } = window as any;
      await app.workspace.openLinkText("Notes/Harbour.md", "", false);
      await new Promise(done => setTimeout(done, 300));
      app.commands.executeCommandById("orbit:comment.open-new");
    });
    await hand.until("the box", composerFocused, SURFACE);
    await mention("", "how many boats pay?");
    await hand.until("the line", (surface: string) => {
      const text = document.querySelector<HTMLElement>(surface + " .orbit-composer-strip")?.innerText.replace(/\s+/g, " ") ?? "";
      return text.includes("stand-in") && text.includes("on the account nobody · The words go to nowhere.example.");
    }, SURFACE);
    await hand.picture("1-before-send");
  }],
  ["one press on Comment writes the words and starts one request", async () => {
    await hand.press("send", "Comment");
    await state("working", 1);
    await hand.until("the question in the thread", (surface: string) => document.querySelector(surface)?.querySelectorAll("[data-entry]").length === 1, SURFACE);
    await hand.picture("2-at-work");
    await standIn("say", "Nine of");
    await hand.until("the growing words", shows, "Nine of");
    await hand.picture("3-growing");
  }],
  ["the finished answer stands below the question", async () => {
    await standIn("say", "Nine of the twelve boats pay.");
    await standIn("finish");
    await hand.until("the answer", (surface: string) => {
      const box = document.querySelector<HTMLElement>(surface);
      return !!box && box.querySelectorAll("[data-entry]").length === 2 && document.body.innerText.includes("Nine of the twelve boats pay.");
    }, SURFACE);
    await state("answered", 1);
    await hand.picture("4-answer");
  }],
  ["a request that is stopped places the unfinished reply once with Undo", async () => {
    await hand.reach("the reply box", (selector: string) => document.querySelector<HTMLElement>(selector), COMMENT_BOX);
    await mention("", "and at night?");
    await hand.press("reply", "Reply");
    await state("working", 2);
    await standIn("say", "Twice as");
    await hand.picture("5-second-at-work");
    await hand.press("stop", "Stop");
    await state("stopped", 2);
    await standIn("finish");
    await hand.until("the stopped partial reply with Undo", (surface: string) => {
      const box = document.querySelector<HTMLElement>(surface);
      const partial = box && [...box.querySelectorAll<HTMLElement>("[data-entry]")].find(one => one.innerText.includes("Twice as"));
      return !!box && box.innerText.includes("Stopped; the unfinished answer was added") && !!partial
        && [...partial.querySelectorAll<HTMLElement>("button")].some(one => [one.innerText.trim(), one.textContent?.trim() ?? "", one.getAttribute("aria-label") ?? ""].some(words => words === "Undo the answer"));
    }, SURFACE);
    assert.equal((await entries()).length, 4);
    await hand.picture("6-stopped");
  }],
  ["the answer is signed with the name that was asked", async () => {
    assert.match((await entries())[1]!, /^AlphainO /);
  }],
  ["one press takes the answer back, and the question stays", async () => {
    await hand.reach("undo the finished answer", (surface: string) => {
      const entry = [...document.querySelectorAll<HTMLElement>(surface + " [data-entry]")].find(one => one.innerText.includes("Nine of the twelve boats pay."));
      return [...(entry?.querySelectorAll<HTMLElement>("button") ?? [])].find(one => [one.innerText.trim(), one.textContent?.trim() ?? "", one.getAttribute("aria-label") ?? ""].some(words => words === "Undo the answer")) ?? null;
    }, SURFACE);
    await hand.until("the answer is gone", () => !document.body.innerText.includes("Nine of the twelve boats pay."));
    assert.ok((await entries()).some(one => one.includes("how many boats pay?")));
    assert.ok((await entries()).some(one => one.includes("Twice as")), "the stopped partial reply stays");
    await hand.picture("7-undone");
  }],
  ["a file written from outside, with a fraction of a millisecond in its time, has a key and can be read", async () => {
    const path = join(session.vault, "Notes/Outside.md");
    await writeFile(path, "# Outside\n\nThree boats.\n");
    await utimes(path, 1_766_900_000.123_456, 1_766_900_000.123_456);
    await hand.until("the file", () => !!(window as any).app.vault.getFileByPath("Notes/Outside.md"));
    const found = await hand.run(async () => {
      const { app } = window as any, { orbit } = app.plugins.plugins.orbit.running, ask = async (name: string, input: unknown) => {
        try { return { out: (await orbit.me.call(orbit.named(name), input)).out }; } catch (error: any) { return { refused: error.code, says: error.says?.en ?? String(error) }; }
      };
      return { time: app.vault.getFileByPath("Notes/Outside.md").stat.mtime, key: await ask("document.get-key", { path: "Notes/Outside.md" }), read: await ask("docmodel.get", { file: "Notes/Outside.md" }) };
    });
    console.log("    " + JSON.stringify(found).slice(0, 600));
    assert.ok("out" in found.key && "out" in found.read, JSON.stringify(found).slice(0, 600));
  }],
];
await walk(session, hand, "the first answer", () => hand.until("the kernel runs", () => !!(window as any).app?.plugins?.plugins?.orbit?.running), steps);
