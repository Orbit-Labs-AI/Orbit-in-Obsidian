import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, walk } from "../../e2e/hand.ts";

const shots = process.argv[2];
const mode = process.argv[3] ?? "both";
const langs: readonly ("en" | "zh")[] = mode === "en" ? ["en"] : mode === "zh" ? ["zh"] : ["en", "zh"];

const v1 = "---\ntitle: Plan\n---\n# Plan\nFirst draft of the rollout.\n";
const v2 = "---\ntitle: Plan\n---\n# Plan\nFirst draft of the rollout.\n\n## Rollback\nRevert to the previous tag.\n";
const v3 = "---\ntitle: Plan\n---\n# Plan\nEdited outside Obsidian after sign-off.\n\n## Rollback\nRevert to the previous tag.\n";

const session = await openOrbitApp({
  name: "review-" + mode,
  deadlineMs: 120_000,
  seedFiles: {
    "Notes/Plan.md": v1,
    "Notes/ZhPlan.md": v1,
    "Notes/Other.md": "# Other\nAn unreviewed note.\n",
  },
});
const send = (name: string, input?: Record<string, unknown>) => session.host.cdp!.send(name, input);
const baseHand = new Hand(send, shots && join(shots, "run-"));

const ready = () => baseHand.until("kernel and review module", () =>
  !!(window as any).app?.plugins?.plugins?.orbit?.running
  && !!(window as any).app.commands.commands["orbit:review.submit"]);

const lineSel = ".orbit-note-top-slot > orbit-root:not(:empty)";
const wider: string[] = [];

async function runLanguage(language: "en" | "zh") {
  const hand = new Hand(send, shots && join(shots, language + "-"));
  const say = (zh: string, en: string) => language === "zh" ? zh : en;
  const notePath = language === "zh" ? "Notes/ZhPlan.md" : "Notes/Plan.md";
  const renamedPath = language === "zh" ? "Notes/ZhPlan-Final.md" : "Notes/Plan-Final.md";
  const reasonText = say("请补全第二部分的回滚步骤。", "Add rollback steps in section 2.");

  const openNote = (path: string) => hand.run(async path => {
    const { app } = window as any;
    app.workspace.leftSplit.collapse();
    app.workspace.rightSplit.collapse();
    const file = app.vault.getAbstractFileByPath(path);
    await app.workspace.getLeaf(false).openFile(file);
  }, path);

  const agentCall = (id: string, input: object) => hand.run(async (id, input) => {
    const { orbit } = (window as any).app.plugins.plugins.orbit.running;
    const agent = orbit.as({ person: orbit.me.me, agent: { id: "alphaino" } }, "agent");
    return (await agent.call(orbit.named(id), input)).out;
  }, id, input);

  const checkState = (path: string, wanted: string) => hand.until("review.check " + wanted, async (path, wanted) => {
    const { orbit } = (window as any).app.plugins.plugins.orbit.running;
    return (await orbit.me.call(orbit.named("review.check"), { path })).out.state === wanted;
  }, path, wanted);

  const size = async (width: number) => {
    await send("Emulation.setDeviceMetricsOverride", { width, height: width === 360 ? 790 : 940, deviceScaleFactor: 1, mobile: false });
    await new Promise(done => setTimeout(done, 180));
  };

  const matrix = async (name: string, rootSelector: string) => {
    for (const dark of [false, true]) {
      await hand.run(dark => {
        document.body.classList.toggle("theme-dark", dark);
        document.body.classList.toggle("theme-light", !dark);
      }, dark);
      for (const width of [1440, 760, 360]) {
        await size(width);
        await hand.picture(name + "-" + (dark ? "dark" : "light") + "-" + width);
        const { text, overflow, bg } = await hand.run(sel => {
          const el = document.querySelector<HTMLElement>(sel)!;
          const { left, right } = el.getBoundingClientRect();
          const overflow = [el, ...el.querySelectorAll<HTMLElement>(".orbit-action-row, .orbit-button, .orbit-dialog-body, .orbit-alert-bar, .orbit-diff, .orbit-diff-row")].flatMap(one => {
            const box = one.getBoundingClientRect();
            if (!box.width) return [];
            const scroll = getComputedStyle(one).overflowX === "visible" ? 0 : one.scrollWidth - one.clientWidth;
            const outside = Math.max(scroll, box.right - right, left - box.left);
            return outside > 1 ? [one.className + ": " + Math.round(outside)] : [];
          });
          return { text: el.innerText, overflow, bg: getComputedStyle(el).backgroundColor };
        }, rootSelector);
        assert.doesNotMatch(text, /审阅人|审阅意见|成员|同事|团队|分配给|\b(reviewer|verdict|colleague|teammate|member|team)\b/i);
        if (rootSelector.includes("orbit-note-top")) assert.equal(bg, "rgba(0, 0, 0, 0)");
        wider.push(...overflow.map(item => language + " " + name + " " + width + " " + item));
      }
    }
    await size(1440);
  };

  if (language === "zh") {
    await hand.run(() => localStorage.setItem("language", "zh"));
    await session.relaunch();
    await ready();
  }
  await size(1440);

  const noteVisible = (snippet: string) => hand.until("note body visible: " + snippet, snippet => {
    const content = document.querySelector<HTMLElement>(".workspace-leaf.mod-active .view-content");
    if (!content) return false;
    const box = content.getBoundingClientRect();
    return box.height > 200 && box.top < window.innerHeight - 100 && content.innerText.includes(snippet);
  }, snippet);

  await openNote("Notes/Other.md");
  await new Promise(done => setTimeout(done, 180));
  assert.equal(await hand.run(sel => !!document.querySelector(sel), lineSel), false);
  await noteVisible("An unreviewed note.");

  await agentCall("review.submit", { path: notePath, note: say("初稿完成", "Initial draft ready") });
  await openNote(notePath);
  await hand.until("review line waiting", (sel, word) =>
    document.querySelector<HTMLElement>(sel)?.innerText.includes(word) ?? false, lineSel, say("待审阅", "Needs review"));
  await noteVisible("First draft of the rollout.");
  await matrix("line-waiting", lineSel);

  await hand.press("open send-back", say("退回修改", "Send back"));
  await hand.until("review detail dialog", () => !!document.querySelector(".orbit-dialog"));
  await hand.press("expand reason", say("退回修改", "Send back"), "left", -1);
  await hand.until("reason field", () => !!document.querySelector(".orbit-dialog .orbit-plain-field input"));
  await hand.clickOn(".orbit-dialog .orbit-plain-field input");
  await hand.type(reasonText);
  await hand.key("Enter", "Enter", 13, 4);
  await checkState(notePath, "sent-back");
  await hand.key("Escape", "Escape", 27);
  await hand.until("dialog closed", () => !document.querySelector(".orbit-dialog"));
  await hand.until("line shows sent-back", (sel, word) =>
    document.querySelector<HTMLElement>(sel)?.innerText.includes(word) ?? false, lineSel, say("已退回", "Sent back"));

  writeFileSync(join(session.vault, notePath), v2, "utf8");
  await agentCall("review.revise", { path: notePath, note: say("已补充回滚步骤", "Added rollback steps") });
  await hand.until("line shows revised", (sel, word) =>
    document.querySelector<HTMLElement>(sel)?.innerText.includes(word) ?? false, lineSel, say("已修改", "Revised"));

  await hand.press("sign off from top line", say("确认通过", "Sign off"));
  await checkState(notePath, "approved");
  await hand.until("approved state", (sel, word) =>
    document.querySelector<HTMLElement>(sel)?.innerText.includes(word) ?? false, lineSel, say("已通过", "Approved"));

  writeFileSync(join(session.vault, notePath), v3, "utf8");
  await hand.until("line flips to changed after external edit", (sel, word) =>
    document.querySelector<HTMLElement>(sel)?.innerText.includes(word) ?? false, lineSel, say("之后有修改", "changed since"));
  await checkState(notePath, "changed");

  await hand.press("view changes", say("查看修改", "View changes"));
  await hand.until("diff rendered in dialog", word => {
    const diff = document.querySelector<HTMLElement>(".orbit-dialog .orbit-diff");
    return !!diff && diff.innerText.includes(word) && diff.innerText.includes("Edited outside Obsidian after sign-off.");
  }, say("通过时的版本", "Signed-off version"));
  await matrix("dialog-changed", ".orbit-dialog");

  await hand.press("sign off again", say("再次确认通过", "Sign off again"));
  await checkState(notePath, "approved");
  await hand.key("Escape", "Escape", 27);
  await hand.until("dialog closed again", () => !document.querySelector(".orbit-dialog"));

  await hand.run(async (from, to) => {
    const { app } = window as any;
    const file = app.vault.getAbstractFileByPath(from);
    await app.fileManager.renameFile(file, to);
  }, notePath, renamedPath);
  await checkState(renamedPath, "approved");
  await hand.until("top line still shows approved after rename", (sel, word) =>
    document.querySelector<HTMLElement>(sel)?.innerText.includes(word) ?? false, lineSel, say("已通过", "Approved"));
}

await walk(session, baseHand, "review-" + mode, ready, [[
  "solo review end-to-end across languages, themes and widths",
  async () => {
    for (const lang of langs) await runLanguage(lang);
    assert.deepEqual(wider, []);
  },
]]);
