import { closeModals, settingsWindow, snapClip, type Stage } from "../kit.ts";
import { GAP, INNER } from "../plates.ts";
import { gatherSolo, paths, TODAY } from "../story.ts";

const WIDTH = (INNER - GAP) / 2;
const CONTENT = ".modal.mod-settings .vertical-tab-content";
const LOGS = '.workspace-leaf-content[data-type="orbit-logs.page"] .view-content';

async function settings(stage: Stage, pane: "accounts" | "programs") {
  await settingsWindow(stage, "agents", pane === "accounts" ? "model.month-limit" : "agent.program-paths", WIDTH);
  await stage.hand.run((pane: string) => {
    const page = [...document.querySelectorAll<HTMLElement>(".modal.mod-settings .vertical-tab-content")].find(el => el.getClientRects().length)!;
    const title = page.querySelector<HTMLElement>(".setting-page-title")!;
    const box = page.getBoundingClientRect();
    const rows = [...page.querySelectorAll<HTMLElement>(".setting-item")].filter(row => row.getClientRects().length);
    const limit = rows.find(row => [...row.querySelectorAll<HTMLInputElement>("input")].some(el => el.value === "25"));
    const connect = rows.find(row => row.innerText.includes("Claude Code") && row.innerText.includes("Codex") && row.innerText.includes("MCP"));
    const accounts = [...window.orbitPictureLines(page)].find(line => /^(Accounts|账号)$/.test(line.text));
    const first = pane === "accounts" ? accounts?.rect.top : connect?.getBoundingClientRect().top;
    const last = pane === "accounts" ? limit : connect;
    if (!first || !last) throw new Error("missing settings rows " + pane + ": " + rows.map(row => row.innerText.slice(0, 18)).join("/"));
    const head = title.parentElement!.getBoundingClientRect().bottom - box.top + (pane === "accounts" ? 12 : 0);
    const height = Math.ceil(last.getBoundingClientRect().bottom - first + head);
    page.style.height = height + "px";
    page.style.overflowY = "auto";
    page.scrollTop = Math.round(first - box.top - head);
    if (Math.abs(last.getBoundingClientRect().bottom - box.top - height) > 1) throw new Error("settings did not scroll to the last complete row");
  }, pane);
  await stage.still();
  const page = await stage.rect(CONTENT);
  const header = await stage.rect(CONTENT + " .setting-page-title");
  if (header.y < page.y || header.y + header.height > page.y + page.height) throw new Error("settings page title is out of view");
  const shot = await snapClip(stage, "models-tools-" + pane, page, { rootSelector: CONTENT });
  if (shot.cutY || shot.notices) {
    const cuts = await stage.hand.run((clip: { x: number; y: number; width: number; height: number }, sel: string) =>
      Array.from(window.orbitPictureLines(document.querySelector(sel)!, clip)).filter(line => line.cutY).map(line => [line.text, line.rect.top, line.rect.bottom]), page, CONTENT);
    throw new Error("incomplete " + pane + " page: " + JSON.stringify(cuts));
  }
  await closeModals(stage);
  return page.height;
}

export default async function modelsTools(stage: Stage): Promise<void> {
  await gatherSolo(stage);
  await stage.at("2026-11-17T19:10:00");
  await stage.model();
  await stage.call("config.update", { for: "device", set: { "model.month-limit": 25 } });
  await stage.call("tool.create-access", { agent: "claude-code", name: "Claude Code" });
  await stage.call("tool.create-access", { agent: "codex", name: "Codex" });
  const at = paths(stage.language);
  const person = await stage.hand.run(() => (window as any).app.plugins.plugins.orbit.running.orbit.me.me as string);
  const question = stage.say("B2 的贻贝为什么少了？", "Why did B2 lose so many mussels?");
  const read = [];
  for (const path of [at.report, at.first, at.gale, at.second]) {
    const { file } = await stage.call("document.ensure-key", { path });
    read.push({ at: file, kind: "note", title: path.split("/").at(-1)!.replace(/\.md$/, ""), private: false });
  }
  const start = Date.parse("2026-11-18T10:22:00");
  await stage.at(TODAY);
  await stage.call("logs.record-run", {
    run: "run:mt000001", request: "request:mt000001", agent: "alphaino", person, question,
    started: new Date(start).toISOString(), ended: new Date(start + 24_000).toISOString(), outcome: "answered",
    read, changed: [], steps: 3, private: false,
  });

  const height = await settings(stage, "accounts") - GAP - await settings(stage, "programs");
  await stage.bare();
  await stage.command("orbit:logs.open");
  await stage.hand.until("the run in the log", (sel: string) => !!document.querySelector(sel + ' [role="row"][data-id]'), LOGS);
  const rect = await stage.fit(LOGS, WIDTH, height);
  await stage.hand.run((sel: string) => document.querySelector<HTMLElement>(sel + ' [role="row"][data-id]')!.click(), LOGS);
  await stage.hand.until("the question in the opened run", (question: string) => document.querySelector<HTMLElement>(".orbit-logs-opened-title")?.innerText.includes(question), question);
  await stage.still();
  await stage.hand.run((sel: string) => document.querySelector<HTMLElement>(sel + ' .orbit-disclosure-word[aria-expanded="false"]')?.click(), LOGS);
  await stage.still();
  const log = await snapClip(stage, "models-tools-logs", rect, { rootSelector: LOGS });
  if (log.cutY || log.notices) throw new Error("incomplete run");
}
