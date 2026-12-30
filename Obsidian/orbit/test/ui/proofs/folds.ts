import assert from "node:assert/strict";
import type { Bench } from "../gallery/bench.ts";
import type { Proof } from "../kit/prove.ts";
import type { Screen } from "../kit/screen.ts";

declare const orbit: Bench;
/** Which word of the line stands open, and what can be seen below it. */
const seen = (screen: Screen, box = "body") => screen.run((box: string) => [document.querySelector(`${box} .orbit-disclosure-word[aria-expanded="true"]`)?.textContent ?? null, document.querySelector<HTMLElement>(`${box} .orbit-disclosure-body`)?.innerText ?? null], box);
const stand = (screen: Screen, box: string, place: string, waits = false) => screen.run((box: string, place: string, waits: boolean) => {
  const { createElement: e, Disclosure, sentence } = orbit, fold = (id: string, zh: string, en: string, waits = false) => ({ id, waits, says: [zh, en] as const, draw: () => sentence([`${zh}的内容`, `Inside ${en}`], {}) });
  orbit.speak("en");
  orbit.stand(box, () => e(Disclosure, { label: ["其余内容", "Everything else"], place, folds: [fold("parts", "子任务", "3 subtasks", waits), fold("talk", "评论", "2 comments"), fold("facts", "信息", "1 more fact")] }), "width:330px;padding:10px");
}, box, place, waits);

export const folds: readonly Proof[] = [
  { name: "one line says what is inside; a press or a key opens one of it, another takes its place, and what is folded is no stop", async run({ screen }) {
    await stand(screen, "fold", "proof:line");
    assert.deepEqual(await seen(screen), [null, null]);
    await screen.key("Tab");
    await screen.key("Enter");
    await screen.rest(40);
    assert.deepEqual(await seen(screen), ["3 subtasks", "Inside 3 subtasks"]);
    await screen.click(await screen.at(".orbit-disclosure-word", 1));
    await screen.rest(40);
    assert.deepEqual(await seen(screen), ["2 comments", "Inside 2 comments"]);
    await screen.click(await screen.at(".orbit-disclosure-word", 1));
    await screen.rest(40);
    assert.deepEqual(await seen(screen), [null, null]);
    assert.equal(await screen.run(() => document.querySelectorAll("#fold .orbit-disclosure-body").length), 0);
  } },
  { name: "what a person has opened or folded stays so for him in the next place of that kind; until then stands open what waits", async run({ screen }) {
    await stand(screen, "one", "proof:kept", true);
    assert.deepEqual(await seen(screen, "#one"), ["3 subtasks", "Inside 3 subtasks"]);
    await screen.click(await screen.at("#one .orbit-disclosure-word", 0));
    await screen.run(() => { orbit.clear(); });
    await stand(screen, "two", "proof:kept", true);
    assert.deepEqual(await seen(screen, "#two"), [null, null]);
    await stand(screen, "other", "proof:another", true);
    assert.deepEqual(await seen(screen, "#other"), ["3 subtasks", "Inside 3 subtasks"]);
  } },
  { name: "by finger every word is 44 high, and in 330 px and English nothing leaves the line at the side", async run({ screen }) {
    await screen.size(360, 640, true);
    await stand(screen, "narrow", "proof:narrow");
    await screen.rest(40);
    const { low, over } = await screen.run(() => { const box = document.querySelector("#narrow")!.getBoundingClientRect(), all = [...document.querySelectorAll<HTMLElement>("#narrow .orbit-disclosure-word")].map(one => one.getBoundingClientRect()); return { low: Math.min(...all.map(one => one.height)), over: Math.max(...all.map(one => one.right)) - box.right }; });
    assert.ok(low >= 44 && over <= 0, JSON.stringify({ low, over }));
  } },
  { name: "Advanced is such a line as well: it says what is inside and how much was changed, resets there, and isn't there when nothing is inside", async run({ screen }) {
    await screen.run(() => {
      const changed = orbit.state(2), { createElement: e, Advanced, sentence } = orbit;
      orbit.speak("en");
      orbit.stand("settings", () => [e(Advanced, { holds: ["隔多久看一次", "how often it looks"], changed: changed.value, onReset: () => { changed.value = 0; }, place: "proof:reset" }, sentence(["里面的一句。", "A sentence inside."], {})), e(Advanced, { holds: ["没有", "nothing"], place: "proof:none" }, null)]);
    });
    await screen.click(await screen.at(".orbit-disclosure-word"));
    await screen.rest(40);
    assert.deepEqual([await screen.run(() => document.querySelectorAll(".orbit-disclosure").length), (await seen(screen))[0]], [1, "Advanced settings, 2 changed: how often it looks"]);
    await screen.click(await screen.at(".orbit-disclosure-body .orbit-button"));
    await screen.rest(40);
    assert.deepEqual(await seen(screen), ["Advanced settings: how often it looks", "A sentence inside."]);
  } },
  { name: "seven tabs at 360 px keep the open one in sight and fold the rest behind More", async run({ screen }) {
    await screen.size(360, 640, true);
    await screen.run(() => {
      const { createElement: e, Disclosure, sentence } = orbit;
      orbit.speak("en");
      const seven = [
        ["subtasks", "子任务", "Subtasks", "1/3"],
        ["alphaino", "AlphainO", "AlphainO", "1"],
        ["vote", "投票", "Vote", "2/3"],
        ["comments", "评论", "Comments", "4"],
        ["relations", "关联", "Relations", "3"],
        ["history", "历史", "History", ""],
        ["facts", "信息", "Facts", "2"],
      ].map(([id, zh, en, count]) => ({
        id: id!, name: [zh!, en!] as const, ...(count ? { count } : {}), says: [`${zh} ${count}`.trim(), `${en} ${count}`.trim()] as const,
        draw: () => sentence([`${zh}的内容`, `Inside ${en}`], {}),
      }));
      const open = orbit.state<string | null | undefined>("facts");
      orbit.stand("seven", () => e(Disclosure, { label: ["其余内容", "Everything else"], as: "tabs", place: "proof:seven", open, folds: seven }), "width:320px;padding:0");
    });
    await screen.rest(60);
    const info = await screen.run(() => {
      const box = document.querySelector("#seven")!.getBoundingClientRect();
      const openTab = document.querySelector<HTMLElement>("#seven .orbit-disclosure-tab[data-open]");
      const more = document.querySelector<HTMLElement>("#seven .orbit-disclosure-more");
      return {
        openId: openTab?.dataset["fold"] ?? null,
        inSight: openTab ? openTab.getBoundingClientRect().right <= box.right + 1 : false,
        hasMore: Boolean(more),
        body: document.querySelector<HTMLElement>("#seven .orbit-disclosure-body")?.innerText ?? null,
      };
    });
    assert.deepEqual(info, { openId: "facts", inSight: true, hasMore: true, body: "Inside Facts" });
  } },
  { name: "tabs in a 352 px grid column stay inside it and fold behind More before any frame", async run({ screen }) {
    const info = await screen.run(async () => {
      const { createElement: e, Disclosure, sentence } = orbit;
      orbit.speak("en");
      const tabs = [
        ["subtasks", "Subtasks", "1/300"],
        ["comments", "Comments", "2"],
        ["notes", "Notes", "24"],
        ["relations", "Relations", "3"],
        ["history", "History", ""],
      ].map(([id, name, count]) => ({ id: id!, name: [name!, name!] as const, ...(count ? { count } : {}), says: [name!, name!] as const, draw: () => sentence([`Inside ${name}`, `Inside ${name}`], {}) }));
      const frame = window.requestAnimationFrame, cancel = window.cancelAnimationFrame;
      window.requestAnimationFrame = () => 0;
      window.cancelAnimationFrame = () => {};
      orbit.stand("narrow-grid", () => e(Disclosure, { label: ["其余内容", "Everything else"], as: "tabs", place: "proof:352", folds: tabs }), "display:grid;grid-template-columns:minmax(0,1fr);width:352px;padding:0");
      await Promise.resolve();
      await Promise.resolve();
      window.requestAnimationFrame = frame;
      window.cancelAnimationFrame = cancel;
      const box = document.querySelector("#narrow-grid")!.getBoundingClientRect();
      const tabsRect = [...document.querySelectorAll<HTMLElement>("#narrow-grid .orbit-disclosure-tab")].map(tab => Math.round(tab.getBoundingClientRect().right));
      return { boxRight: Math.round(box.right), tabsRight: Math.max(...tabsRect), count: tabsRect.length, hasMore: Boolean(document.querySelector("#narrow-grid .orbit-disclosure-more")) };
    });
    assert.ok(info.tabsRight <= info.boxRight + 1, JSON.stringify(info));
    assert.ok(info.hasMore && info.count < 5, JSON.stringify(info));
  } },
];
