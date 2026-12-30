import { appCheckArgs } from "../../kit/app-parts.ts";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, walk } from "../../e2e/hand.ts";

const { shots } = appCheckArgs();
const plan = (body: string) => `---\ntitle: Plan\n---\n# Plan\n${body}\n`;
const session = await openOrbitApp({ name: "walk-review", deadlineMs: 90_000, seedFiles: { "Notes/Plan.md": plan("First draft of the rollout."), "Notes/Other.md": "# Other\nAn unread note.\n" } });
const send = (name: string, input?: Record<string, unknown>) => session.host.cdp!.send(name, input);
const hand = new Hand(send, shots && join(shots, "zh-"), 9000);
const fin = new Hand(send, shots && join(shots, ""));
const LINE = ".workspace-leaf.mod-active .orbit-note-top > orbit-root:not(:empty):has(.orbit-action-row)";
const ready = () => hand.until("Orbit", () => !!(window as any).app?.plugins?.plugins?.orbit?.running && !!(window as any).app.commands.commands["orbit:inbox.open"]);
const call = (id: string, input: object, agent = false) => hand.run(async (id, input, agent) => {
  const { orbit } = (window as any).app.plugins.plugins.orbit.running, who = agent ? orbit.as({ person: orbit.me.me, agent: { id: "alphaino" } }, "agent") : orbit.me;
  return (await who.call(orbit.named(id), input, agent ? {} : { press: orbit.press() })).out;
}, id, input, agent);
const attempt = (id: string, input: object, agent = false) => hand.run(async (id, input, agent) => {
  const { orbit } = (window as any).app.plugins.plugins.orbit.running, who = agent ? orbit.as({ person: orbit.me.me, agent: { id: "alphaino" } }, "agent") : orbit.me;
  try { return { ok: true, out: (await who.call(orbit.named(id), input, agent ? {} : { press: orbit.press() })).out }; }
  catch (error) { return { ok: false, error: String((error as { message?: string })?.message ?? error) }; }
}, id, input, agent);
const open = (path: string) => hand.run(async (path: string) => {
  const { workspace, vault } = (window as any).app, leaf = workspace.getLeaf(false);
  workspace.leftSplit.collapse();
  workspace.rightSplit.collapse();
  await leaf.openFile(vault.getAbstractFileByPath(path), { state: { mode: "source", source: false } });
  leaf.view.editor.setCursor(leaf.view.editor.lastLine(), 0);
}, path);
const says = (words: string) => hand.until("the line says: " + words, (at: string, words: string) => document.querySelector<HTMLElement>(at)?.innerText.replace(/\s+/g, "").includes(words) ?? false, LINE, words.replace(/\s+/g, ""));
const stands = (path: string, state: string) => hand.until(path + " is " + state, async (path: string, state: string) => {
  const { orbit } = (window as any).app.plugins.plugins.orbit.running;
  return (await orbit.me.call(orbit.named("review.check"), { path })).out.state === state;
}, path, state);
const write = (path: string, text: string) => writeFileSync(join(session.vault, path), text, "utf8");
const press = (words: string) => hand.reach("press " + words, (selector: string, words: string) => {
  const all = [...document.querySelectorAll<HTMLElement>(selector)].filter(one => one.getClientRects().length > 0 && !one.closest("[inert]"));
  return all.filter(one => one.innerText.trim() === words || one.getAttribute("aria-label") === words).at(-1) ?? null;
}, "button, [role=button], [role=menuitem], [role=option], [role=radio], [role=tab], .orbit-menu-line, .orbit-disclosure, .orbit-editable-word", words);
const pressIn = (scope: string, words: string) => hand.reach(scope + ": " + words, (scope: string, words: string) => {
  const all = [...document.querySelectorAll<HTMLElement>(scope + " button, " + scope + " [role=button], " + scope + " [role=menuitem]")].filter(one => one.getClientRects().length > 0 && !one.closest("[inert]"));
  return all.filter(one => one.innerText.trim() === words || one.getAttribute("aria-label") === words).at(-1) ?? null;
}, scope, words);
const more = async (words: string) => { await press("更多"); await hand.until("menu line " + words, (words: string) => [...document.querySelectorAll<HTMLElement>(".orbit-menu-line")].some(one => one.innerText.includes(words)), words); await press(words); };
const closed = async () => { await hand.key("Escape", "Escape", 27); await hand.until("dialog closed", () => !document.querySelector(".orbit-dialog, .orbit-popover, .orbit-menu")); };
const approveLine = async () => {
  const visible = await hand.run((at: string) => [...document.querySelectorAll<HTMLElement>(at + " .orbit-button, " + at + " button")].some(one => one.getClientRects().length && one.innerText.trim() === "通过"), LINE);
  if (!visible) return await more("通过");
  await hand.reach("approve at the line", (at: string) => [...document.querySelectorAll<HTMLElement>(at + " .orbit-button, " + at + " button")].filter(one => one.getClientRects().length && one.innerText.trim() === "通过").at(-1) ?? null, LINE);
};
const size = async (width: number, height: number) => {
  await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
  await new Promise(done => setTimeout(done, 220));
};

await walk(session, hand, "walk-review", ready, [
  ["a note is submitted, listed to the inbox, and changes are requested", async () => {
    await hand.run(() => localStorage.setItem("language", "zh"));
    await session.relaunch();
    await ready();
    await size(1100, 800);
    await call("review.submit", { path: "Notes/Plan.md", note: "初稿写好了，请看看。" }, true);
    await open("Notes/Plan.md");
    await says("AlphainO 请你审阅。");
    await hand.picture("request");
    const listed = await call("review.list", {});
    assert.equal(listed.reviews.some((one: { state: string; title: string; waiting: boolean; note: string }) => one.state === "waiting" && one.title === "Plan" && one.waiting && one.note.includes("初稿")), true);
    await hand.run(() => (window as any).app.commands.executeCommandById("orbit:inbox.open"));
    const listedInInbox = () => hand.until("inbox lists the review", () => {
      const rows = document.querySelectorAll<HTMLElement>(".orbit-page .orbit-list-line[data-kind=row]");
      return [...rows].some(row => row.innerText.includes("Plan") && row.innerText.replace(/\s+/g, "").includes("AlphainO请你审阅"));
    });
    await listedInInbox();
    await size(390, 844);
    await listedInInbox();
    await hand.picture("inbox-390");
    await size(1100, 800);
    const direct = await hand.run(() => {
      const row = [...document.querySelectorAll<HTMLElement>(".orbit-page .orbit-list-line[data-kind=row]")].find(one => one.innerText.includes("Plan"));
      row?.focus();
      return [...row?.querySelectorAll<HTMLElement>(".orbit-list-actions button") ?? []].some(one => (one.getAttribute("aria-label") ?? one.innerText.trim()) === "展开原文");
    });
    if (direct) {
      await hand.reach("expand inbox excerpt", () => {
        const row = [...document.querySelectorAll<HTMLElement>(".orbit-page .orbit-list-line[data-kind=row]")].find(one => one.innerText.includes("Plan"));
        row?.focus();
        return [...row?.querySelectorAll<HTMLElement>(".orbit-list-actions button") ?? []].find(one => (one.getAttribute("aria-label") ?? one.innerText.trim()) === "展开原文") ?? null;
      });
    } else {
      await hand.reach("inbox row more", () => {
        const row = [...document.querySelectorAll<HTMLElement>(".orbit-page .orbit-list-line[data-kind=row]")].find(one => one.innerText.includes("Plan"));
        row?.focus();
        return [...row?.querySelectorAll<HTMLElement>(".orbit-list-actions button") ?? []].find(one => (one.getAttribute("aria-label") ?? one.innerText.trim()) === "更多") ?? null;
      });
      await hand.until("the rest of the row offers expand excerpt", (words: string) => [...document.querySelectorAll<HTMLElement>(".orbit-layer button, .orbit-layer [role=menuitem]")].some(one => one.getClientRects().length > 0 && one.innerText.trim() === words), "展开原文");
      await press("展开原文");
    }
    await hand.until("inbox shows expanded request", () => {
      const text = document.querySelector<HTMLElement>(".orbit-page")?.innerText ?? "";
      return text.includes("Plan") && text.includes("初稿写好了");
    });
    await hand.picture("list");
    await open("Notes/Plan.md");
    await says("AlphainO 请你审阅。");
    await more("要求修改");
    await hand.until("the question stands", () => !!document.querySelector(".orbit-popover")?.contains(document.activeElement));
    await hand.type("请补充回溯步骤。");
    await press("要求修改");
    await stands("Notes/Plan.md", "sent-back");
    await says("你要求修改：请补充回溯步骤。");
    await hand.picture("changes");
  }],
  ["the author marks it revised and the check reports the state", async () => {
    await call("review.revise", { path: "Notes/Plan.md", note: "补上了回溯步骤。" }, true);
    await says("AlphainO 已修改，请你再看一次。");
    const checked = await call("review.check", { path: "Notes/Plan.md", withText: true });
    assert.equal(checked.state, "revised");
    assert.ok(checked.currentText.includes("First draft"));
    await hand.picture("revised");
  }],
  ["only a person approves; the agent's attempts are refused, and the version and text are kept", async () => {
    const agentApprove = await attempt("review.approve", { path: "Notes/Plan.md" }, true);
    const agentChanges = await attempt("review.send-back", { path: "Notes/Plan.md", reason: "不行" }, true);
    assert.equal(agentApprove.ok, false);
    assert.equal(agentChanges.ok, false);
    await says("AlphainO 已修改，请你再看一次。");
    await hand.picture("people-decide");
    await pressIn(LINE, "通过");
    await stands("Notes/Plan.md", "approved");
    await says("你已通过。");
    await hand.picture("approved");
  }],
  ["an edit after approval is seen and check compares the present text with the approved one", async () => {
    write("Notes/Plan.md", plan("First draft of the rollout.\n\n## Way back\nThe previous tag."));
    await stands("Notes/Plan.md", "changed");
    await says("你通过之后，笔记有修改。");
    const checked = await call("review.check", { path: "Notes/Plan.md", withText: true });
    assert.equal(checked.approved, false);
    assert.equal(checked.state, "changed");
    assert.notEqual(checked.approvedVersion, checked.currentVersion);
    assert.ok(checked.answeredText.includes("First draft"));
    assert.ok(checked.currentText.includes("Way back"));
    await hand.picture("check");
  }],
  ["an approved note is reopened for another round, and its link is copied", async () => {
    await more("重新打开");
    await stands("Notes/Plan.md", "waiting");
    await hand.picture("reopen");
    await press("更多");
    await hand.until("the menu offers Copy link", () => [...document.querySelectorAll<HTMLElement>(".orbit-menu-line")].some(one => one.innerText.trim() === "复制链接"));
    await press("复制链接");
    await hand.until("link copied", () => document.body.innerText.includes("已复制链接"));
    const checked = await call("review.check", { path: "Notes/Plan.md" });
    const copied = await call("detail.copy-link", { item: checked.review }) as { link: string };
    assert.match(copied.link, /^obsidian:\/\//);
    assert.match(copied.link, /review/i);
    await hand.picture("copy-link");
  }],
  ["an answer for the version seen before the note changed is refused", async () => {
    const before = await call("review.check", { path: "Notes/Plan.md" });
    write("Notes/Plan.md", plan("First draft of the rollout.\n\n## Way back\nThe previous tag.\n\nOne more line."));
    const stale = await attempt("review.approve", { path: "Notes/Plan.md", version: before.currentVersion });
    assert.equal(stale.ok, false);
    await hand.until("still waiting", async () => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      return (await orbit.me.call(orbit.named("review.check"), { path: "Notes/Plan.md" })).out.state === "waiting";
    });
    await hand.picture("in-order");
    await approveLine();
    await stands("Notes/Plan.md", "approved");
  }],
  ["the note line in English, dark, at 390 by 844", async () => {
    await closed();
    await hand.run(() => localStorage.setItem("language", "en"));
    await session.relaunch();
    await ready();
    await hand.run(() => (window as any).app.changeTheme("obsidian"));
    await hand.until("dark", () => document.body.classList.contains("theme-dark"));
    await size(390, 844);
    await open("Notes/Plan.md");
    await says("Approved by you");
    await new Promise(done => setTimeout(done, 300));
    await fin.picture("review-en-dark-390");
  }],
]);
