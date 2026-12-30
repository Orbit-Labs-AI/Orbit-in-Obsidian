// Decision in the real Obsidian: node test/modules/decision/decision.app.check.ts [en|zh] [folder for pictures]
import { appCheckArgs } from "../../kit/app-parts.ts";
import assert from "node:assert/strict";
import { join } from "node:path";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, MOD, walk } from "../../e2e/hand.ts";

export const appParts = ["en", "zh"] as const;
const { part: language, shots } = appCheckArgs(appParts);
const say = (zh: string, en: string) => language === "zh" ? zh : en;
const title = say("封面和彩插用哪种纸？", "Which paper for the cover and plates?");
const north = say("轻型纸", "Lightweight paper"), south = say("哑粉纸", "Matte coated paper"), reason = say("日光下不反光。", "No glare in daylight.");
const session = await openOrbitApp({ name: "decision", deadlineMs: 43_000, seedFiles: { "Guide.md": "# Guide\n" } });
const send = (name: string, input?: Record<string, unknown>) => session.host.cdp!.send(name, input);
const hand = new Hand(send, shots && join(shots, language + "-"));
const ready = () => hand.until("kernel and commands", () => !!(window as any).app?.plugins?.plugins?.orbit?.running && !!(window as any).app.commands.commands["orbit:decision.create"]);
const command = (id: string) => hand.run(id => {
  const { app } = window as any;
  app.workspace.leftSplit.collapse(); app.workspace.rightSplit.collapse();
  app.commands.executeCommandById("orbit:" + id);
}, id);
const call = (id: string, input: object) => hand.run(async (id, input) => {
  const { orbit } = (window as any).app.plugins.plugins.orbit.running;
  return (await orbit.me.call(orbit.named(id), input)).out;
}, id, input);
const area = ".orbit-dialog", choice = area + " [role=radio]", field = area + " .orbit-writing-field .cm-content";
const size = async (width: number) => {
  await send("Emulation.setDeviceMetricsOverride", { width, height: width === 360 ? 790 : 940, deviceScaleFactor: 1, mobile: false });
  await new Promise(done => setTimeout(done, 220));
};
const wider: string[] = [];
const matrix = async (name: string) => {
  for (const width of [1100, 390, 360]) {
    await size(width);
    await hand.picture(name + "-" + width);
    const { text, overflow } = await hand.run(() => {
      const el = document.querySelector<HTMLElement>(".orbit-dialog")!;
      const { left, right } = el.getBoundingClientRect();
      const overflow = [...el.querySelectorAll<HTMLElement>(".orbit-dialog-body, .orbit-dialog-text, .orbit-answers-press, .orbit-composer")].flatMap(one => {
        const box = one.getBoundingClientRect();
        const scroll = getComputedStyle(one).overflowX === "visible" ? 0 : one.scrollWidth - one.clientWidth;
        const outside = Math.max(scroll, box.right - right, left - box.left);
        return outside > 1 ? [one.className + ": " + outside] : [];
      });
      return { text: el.innerText, overflow };
    });
    assert.doesNotMatch(text, /选票|投票|参与者|同事|分配给|\b(votes?|voters?|assignee|quorum|colleague)\b/i);
    wider.push(...overflow.map(name => width + " " + name));
  }
  await size(1100);
};
const foldedSays = (fold: string, words: string, visible: readonly string[]) => hand.until(
  `folded ${fold} says: ${words}`,
  (fold, words, visible) => {
    const button = document.querySelector<HTMLElement>(`.orbit-dialog .orbit-disclosure button[data-fold="${fold}"]`);
    if (!button || button.getAttribute("aria-expanded") !== "false") return false;
    const labelled = button.getAttribute("aria-labelledby");
    const accessible = (labelled ? document.getElementById(labelled)?.textContent : button.innerText)?.trim() ?? "";
    const shown = button.innerText;
    return accessible.includes(words) && (!labelled || visible.every(part => shown.includes(part)));
  },
  fold, words, visible,
);
const into = async (selector: string) => {
  await hand.until("field " + selector, selector => !!document.querySelector(selector), selector);
  await hand.run(selector => document.querySelector(selector)?.scrollIntoView({ block: "center" }), selector);
  await hand.clickOn(selector);
};
const composer = area + " .orbit-composer :is([contenteditable=true], textarea)";
const pick = async (n: number) => {
  await hand.run((selector, n) => document.querySelectorAll<HTMLElement>(selector)[n]!.click(), choice, n);
  await hand.until("the draft follows the choice", (selector, text) => document.querySelector<HTMLElement>(selector)?.innerText.trim() === text, composer, reason);
};
const read = async () => (await call("decision.list", {})).decisions[0];
await walk(session, hand, "decision", ready, [["create by command, add alternatives, choose by keyboard, restart and look up the reason", async () => {
  if (language === "zh") { await hand.run(() => localStorage.setItem("language", "zh")); await session.relaunch(); await ready(); }
  await size(1100);
  await command("decision.create");
  await hand.until("question", () => !!document.activeElement?.closest(".orbit-dialog"));
  await hand.type(title);
  await hand.key("Enter", "Enter", 13, MOD);
  await hand.until("created", selector => !!document.querySelector(selector), field);
  await hand.run(() => new Promise<void>(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
  const focused = await hand.run(selector => !!document.activeElement?.matches(selector), field);
  console.log("first option focused:", focused);
  const row = await read();
  assert.equal(row.question, title);
  const { tasks: [task] } = await call("task.create", { title: say("订纸", "Order the paper"), prerequisites: [row.key] });
  assert.equal((await call("task.get", { task })).facts.ready, false);
  await hand.picture("question");
  const edit = say("编辑选项和优缺点", "Edit options and points");
  const newOptionLabel = say("新选项，按回车添加", "New option, Enter to add");
  for (const text of [north, south]) {
    if (text === south) { await hand.press("what can be added", say("补充信息", "Add details")); await hand.press("edit options", edit); }
    await hand.until("new option field", (selector, label) => [...document.querySelectorAll<HTMLElement>(selector)].some(el => el.getAttribute("aria-labelledby")?.split(/\s+/).map(id => document.getElementById(id)?.textContent ?? "").join(" ").trim() === label), field, newOptionLabel);
    const box = await hand.run((selector, label) => {
      const el = [...document.querySelectorAll<HTMLElement>(selector)].find(el => el.getAttribute("aria-labelledby")?.split(/\s+/).map(id => document.getElementById(id)?.textContent ?? "").join(" ").trim() === label)!;
      el.scrollIntoView({ block: "center" });
      const rect = el.getBoundingClientRect();
      return { left: rect.left + Math.min(12, rect.width / 2), top: rect.top + rect.height / 2 };
    }, field, newOptionLabel);
    await hand.click(box.left, box.top);
    await hand.until("new option focused", (selector, label) => { const el = document.activeElement as HTMLElement | null; return !!el?.matches(selector) && el.getAttribute("aria-labelledby")?.split(/\s+/).map(id => document.getElementById(id)?.textContent ?? "").join(" ").trim() === label; }, field, newOptionLabel);
    await hand.type(text);
    await hand.key("Enter", "Enter", 13);
    if (text === north) {
      await hand.until("option " + text, (selector, text) => [...document.querySelectorAll<HTMLElement>(selector)].some(el => el.innerText.includes(text)), choice, text);
    } else {
      await hand.until("option " + text, (selector, text) => [...document.querySelectorAll<HTMLElement>(selector)].some(el => el.textContent === text), field, text);
    }
  }
  for (const [index, label, words] of [
    [0, say("添加优点", "Add a point for"), say("全书轻 90 克", "The book weighs 90 g less")],
    [1, say("添加缺点", "Add a point against"), say("贵 11%", "Costs 11% more")],
  ] as const) {
    await hand.until(label, (selector, name, index) => {
      const input = [...document.querySelectorAll<HTMLElement>(selector)].filter(el => document.getElementById(el.getAttribute("aria-labelledby")!)?.textContent?.trim() === name)[index];
      if (!input) return false;
      input.scrollIntoView({ block: "center" });
      input.focus();
      return input === document.activeElement;
    }, field, label, index);
    await hand.type(words);
    await hand.key("Enter", "Enter", 13);
    await hand.until("saved point", (selector, text, forLabel, againstLabel) => [...document.querySelectorAll<HTMLElement>(selector)].some(el => el.textContent === text && [forLabel, againstLabel].includes(el.getAttribute("aria-labelledby")?.split(/\s+/).map(id => document.getElementById(id)?.textContent ?? "").join(" ").trim() ?? "")), field, words, say("优点", "For"), say("缺点", "Against"));
  }
  await hand.run(() => document.querySelector(".orbit-dialog .orbit-answers")?.scrollIntoView({ block: "center" }));
  await hand.reach("close editing", label => [...document.querySelectorAll<HTMLElement>(".orbit-dialog button")].filter(one => one.getClientRects().length).find(one => one.innerText.trim() === label), say("编辑完了", "Done editing"));
  await hand.until("options stand as choices", (selector, expected) => {
    const items = [...document.querySelectorAll<HTMLElement>(selector)];
    return items.length === 3 && expected.every(text => items.some(el => el.innerText.includes(text)));
  }, choice, [north, south, say("全书轻 90 克", "The book weighs 90 g less"), say("贵 11%", "Costs 11% more")]);
  await hand.run(selector => (document.querySelector(selector) as HTMLElement).focus(), choice);
  await hand.key("ArrowDown", "ArrowDown", 40);
  await hand.key(" ", "Space", 32);
  await hand.until("the choice stands", (selector, words) => document.querySelector<HTMLElement>(selector + '[aria-checked=true]')?.innerText.includes(words), choice, south);
  assert.equal((await read()).state, "open");
  await into(composer);
  await hand.type(reason);
  const decision = row.key;
  const lead = say("用再生纸。", "Use recycled paper.");
  const extra = lead + say("先试印。\n\n| 纸张 | 克重 |\n| --- | --- |\n| 再生纸 | 100 |\n\n- 先核对颜色", " Print a proof first.\n\n| Paper | Weight |\n| --- | --- |\n| Recycled | 100 |\n\n- Check the colours");
  const renamed = say("再生书纸", "Recycled book paper");
  await call("decision.update", { decision, options: { add: [{ words: extra }] } });
  await hand.until("a new option clears the choice", (s, c) => document.querySelectorAll(s).length === 4 && !document.querySelector(c), choice, composer);
  await hand.picture("arrived");
  const rich = await hand.run(selector => {
    const option = document.querySelectorAll(selector)[2]!;
    return { line: option.querySelector(".orbit-answers-words")?.textContent?.trim(), cell: option.querySelector("td:last-child")?.textContent?.trim(), item: option.querySelector("li")?.textContent?.trim() };
  }, choice);
  assert.deepEqual(rich, { line: lead, cell: "100", item: say("先核对颜色", "Check the colours") });
  await pick(1);
  const id = (await call("decision.get", { decision })).options.find((one: { words: string }) => one.words === extra).id;
  await call("decision.update", { decision, options: { words: [{ id, words: renamed }] } });
  await hand.until("renaming an option clears the choice", s => !document.querySelector(s), composer);
  await pick(0);
  await hand.until("Decide is within reach without scrolling the reason", label => {
    const button = [...document.querySelectorAll<HTMLElement>(".orbit-dialog .orbit-composer button")].find(one => one.innerText.trim() === label);
    if (!button) return false;
    const box = button.getBoundingClientRect();
    return button.contains(document.elementFromPoint(box.left + box.width / 2, box.bottom - 2));
  }, say("作出决定", "Decide"));
  await pick(1);
  await hand.run(() => document.body.classList.replace("theme-dark", "theme-light"));
  await hand.press("save private suggestion", say("私下保存", "Save privately"));
  await hand.until("saved privately, still editable", (selector, text, credit) => document.querySelector<HTMLElement>(selector)?.innerText.trim() === text && document.querySelector<HTMLElement>(".orbit-dialog")?.innerText.includes(credit), composer, reason, say("你拟好", "prepared by you"));
  const saved = await call("decision.get", { decision });
  assert.equal(saved.outcome, null);
  assert.deepEqual(saved.proposal.outcome, [saved.options[1].id]);
  assert.equal(saved.proposal.reason, reason);
  assert.equal((await call("task.get", { task })).facts.ready, false);
  await into(composer);
  await hand.press("review day", say("不设复盘日期", "no day to look again"));
  await hand.until("review day picker", () => !!document.querySelector("button[data-day][aria-current=date]"));
  const day = await hand.run(() => {
    const today = document.querySelector<HTMLElement>("button[data-day][aria-current=date]")!;
    today.click();
    return today.dataset["day"];
  });
  await hand.until("day selected", words => document.querySelector<HTMLElement>(".orbit-dialog")?.innerText.includes(words), say("复盘。", "look again on"));
  await into(composer);
  await matrix("choose");
  if (language === "zh") await hand.press("decide", "作出决定");
  else await hand.key("Enter", "Enter", 13, MOD);
  await hand.until("the decision", () => !document.querySelector(".orbit-dialog .orbit-composer"));
  assert.equal((await call("task.get", { task })).facts.ready, true);
  assert.deepEqual((await read()).outcome, [south]);
  assert.equal((await call("decision.get", { decision })).again, day);
  await hand.until("saved reason", reason => document.querySelector<HTMLElement>(".orbit-dialog")?.innerText.includes(reason), reason);
  await hand.picture("decided");
  assert.equal(await hand.run(selector => !!document.querySelector(selector), field), false, "the add field must not reopen after confirmation");
  await foldedSays("relations", say("1 项后续任务", "1 dependent task"), [say("关联", "Relations"), "1"]);
  await session.relaunch();
  await ready();
  await command("decision.open");
  await into(".orbit-page .orbit-list-line[data-kind=row]");
  await hand.until("found again", reason => document.querySelector<HTMLElement>(".orbit-dialog")?.innerText.includes(reason), reason);
  await hand.picture("restart");
  await hand.press("reopen", say("重新决定", "Decide again"));
  await hand.until("options after reopening", s => !!document.querySelector(s), choice);
  await pick(0);
  await into(composer);
  await hand.picture("reconsider");
  await hand.key("a", "KeyA", 65, MOD);
  await hand.key("Backspace", "Backspace", 8);
  await hand.until("the previous reason is gone", (s, text) => !document.querySelector<HTMLElement>(s)?.innerText.includes(text), composer, reason);
  await hand.press("decide without a reason", say("作出决定", "Decide"));
  await hand.until("the changed decision", s => !document.querySelector(s), composer);
  const result = await call("decision.get", { decision });
  assert.equal(result.reason, "");
  assert.equal(result.again, day);
  assert.deepEqual((await read()).outcome, [north]);
  await hand.picture("changed-mind");
  await hand.press("decide again with a proposal", say("重新决定", "Decide again"));
  await hand.until("an unanswered question", s => !!document.querySelector(s), choice);
  const next = await call("decision.get", { decision });
  const suggested = say("印刷样张确认了颜色。", "The proof confirmed the colours.");
  await call("decision.propose", { decision, wording: next.wording, review: next.revision, outcome: [next.options[1].id], reason: suggested, apply: { create: [say("寄出样张", "Send the proof")] } });
  await hand.until("the proposal appears without a second click", (selector, text) => document.querySelector<HTMLElement>(selector)?.innerText.trim() === text, composer, suggested);
  await hand.picture("prepared");
  await hand.press("decide with the proposed changes", say("作出决定", "Decide"));
  await hand.until("credit on the saved decision", (selector, words) => !document.querySelector(selector) && document.querySelector<HTMLElement>(".orbit-dialog")?.innerText.includes(words), composer, say("你拟好", "prepared by you"));
  const prepared = await call("decision.get", { decision });
  assert.deepEqual(prepared.outcome.options, [next.options[1].id]);
  assert.equal(prepared.reason, suggested);
  assert.deepEqual(prepared.outcome.preparedBy, { agent: null });
  assert.equal(prepared.proposal, undefined);
  await hand.picture("accepted");
  assert.equal(focused, true);
  assert.deepEqual(wider, []);
}]]);