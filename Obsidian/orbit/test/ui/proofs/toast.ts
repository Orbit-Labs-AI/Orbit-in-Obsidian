import assert from "node:assert/strict";
import type { Bench } from "../gallery/bench.ts";
import type { Proof } from "../kit/prove.ts";
import type { Screen } from "../kit/screen.ts";

declare const orbit: Bench;
type Did = { did: string[]; works: boolean; pass(ms: number): void };
/** The clock of the program moves only when a proof says so. */
const wait = async (screen: Screen, seconds: number) => { await screen.run((ms: number) => (window as unknown as Did).pass(ms), seconds * 1000); await screen.rest(40); };
const texts = (screen: Screen) => screen.run(() => [...document.querySelectorAll(".orbit-toast-text")].map(text => text.textContent));
const did = (screen: Screen) => screen.run(() => (window as unknown as Did).did.splice(0));
const press = async (screen: Screen, card: number) => screen.click(await screen.at(`.orbit-toast-card:nth-of-type(${card}) .orbit-button`));

/** A view with a button to come back to, and `say(name)`, which archives something that can be brought back. */
const stand = () => {
  const did: string[] = [], timers = new Set<{ at: number; run: () => void }>();
  let now = 0;
  Object.assign(orbit.host.clock, { now: () => now, after: (ms: number, run: () => void) => { const timer = { at: now + ms, run }; timers.add(timer); return () => { timers.delete(timer); }; } });
  const pass = (ms: number) => {
    const until = now + ms;
    for (let next; (next = [...timers].filter(({ at }) => at <= until).sort((a, b) => a.at - b.at)[0]);) { timers.delete(next); now = next.at; next.run(); }
    now = until;
  };
  orbit.stand("view", () => orbit.createElement(orbit.Button, { label: ["视图里的按钮", "In the view"], onPress: () => { did.push("view"); } }), "padding:20px");
  Object.assign(window, { did, pass, works: true, say: (name: string, more = {}) => orbit.toast(orbit.grounds.get("view")!, {
    text: [`已归档${name}`, `Archived ${name}`], action: { label: ["撤销", "Undo"], onPress: async () => { if (!(window as unknown as Did).works) throw new Error("the disk is full"); did.push(name); } }, ...more,
  }) });
};
const say = (screen: Screen, ...names: string[]) => screen.run((names: string[]) => { for (const name of names) (window as unknown as { say(name: string): void }).say(name); }, names);

type Front = { pressed: string[]; front(spots: readonly string[], view?: Document): void; back(): void };
/** What stands over the views, as a dialog of the program does: buttons where they are asked for, "right: 40px; bottom: 45px". */
const front = () => {
  const pressed: string[] = [], shown: HTMLElement[] = [];
  Object.assign(window, { pressed, back: () => { shown.pop()!.remove(); }, front: (spots: readonly string[], view = document) => {
    const cover = view.createElement("div"), modal = view.createElement("div");
    cover.style.cssText = "position:fixed;inset:0;z-index:50";
    modal.className = "modal";
    modal.style.cssText = "position:absolute;inset:20px;width:auto;height:auto;max-width:none;max-height:none;background:Canvas";
    for (const spot of spots) { const button = view.createElement("button"); button.textContent = spot; button.style.cssText = `position:absolute;display:block;width:120px;height:36px;${spot}`; button.onclick = () => { pressed.push(spot); }; modal.append(button); }
    cover.append(modal);
    view.body.append(cover);
    shown.push(cover);
  } });
};
const RIGHT = "right:30px;bottom:30px", LEFT = "left:30px;bottom:30px", CORNERS = [RIGHT, LEFT, "left:30px;top:30px", "right:30px;top:30px"];
const cover = (screen: Screen, ...spots: string[]) => screen.run((spots: string[]) => { (window as unknown as Front).front(spots); }, spots);
const back = (screen: Screen) => screen.run(() => { (window as unknown as Front).back(); });
/** The messages that can be seen, and in which corner. */
const standing = (screen: Screen) => screen.run(() => [...document.querySelectorAll<HTMLElement>(".orbit-toast-card")].filter(card => getComputedStyle(card).visibility === "visible").map(card => { const { left, top, width, height } = card.getBoundingClientRect(); return `${card.querySelector(".orbit-toast-text")!.textContent} ${top + height / 2 < innerHeight / 2 ? "top" : "bottom"} ${left + width / 2 < innerWidth / 2 ? "left" : "right"}`; }));

const line = (screen: Screen) => screen.run(() => document.querySelector(".orbit-toast-waiting")?.textContent ?? null);
/** From now on, everything that a screen reader is told. */
const listen = () => {
  const heard: string[] = [];
  let last = "";
  Object.assign(window, { heard });
  new MutationObserver(() => { const now = [...document.querySelectorAll(".orbit-toast :is([role=status], [role=alert])")].map(one => one.textContent).filter(Boolean).join(" / "); if (now && now !== last) heard.push(now); last = now; }).observe(document.body, { childList: true, characterData: true, subtree: true, attributes: true });
};
const heard = (screen: Screen) => screen.run(() => (window as unknown as { heard: string[] }).heard.splice(0));
/** A view with a button that asks before it deletes, and one that opens a dialog. */
const asking = () => {
  const { createElement: e, Button, confirm } = orbit;
  orbit.stand("ask", (ground, life) => [
    e(Button, { label: ["删除", "Delete"], onPress: confirm({ title: ["永久删除 3 条评论？", "Delete 3 comments for good?"], says: ["删除后找不回来。", "They cannot be brought back."], act: { label: ["删除评论", "Delete them"], onPress: () => { (window as unknown as Did).did.push("deleted"); } } }) }),
    e(Button, { label: ["弹窗", "Dialog"], onPress: () => { orbit.openDialog(ground, life, { key: "over:2", title: ["弹窗", "Dialog"], start: {}, draw: () => null }); } }),
  ]);
};
/** The first Escape may only close the tooltip of the button that has the focus. */
const shut = async (screen: Screen) => { for (let turn = 0; turn < 3 && await screen.run(() => !!document.querySelector(".orbit-dialog")); turn += 1) { await screen.key("Escape"); await screen.rest(300); } };
const tap = async (screen: Screen, point: { x: number; y: number }) => { await screen.touch("touchStart", point); await screen.touch("touchEnd"); await screen.rest(60); };

export const toasts: readonly Proof[] = [
  { name: "only a person dismissing a toast fires closed, once for the cross or Escape", async run({ screen }) {
    await screen.size(360, 740);
    await screen.run(stand);
    await screen.run(() => {
      const w = window as unknown as Did & { say(name: string, more: object): { close(): void } };
      const say = (name: string) => w.say(name, { key: "one", closed: () => w.did.push(name) });
      say("withdrawn").close();
      say("replaced");
      say("expired");
    });
    await wait(screen, 60);
    assert.deepEqual(await texts(screen), []);
    assert.deepEqual(await did(screen), []);
    for (const name of ["action", "escape", "cross"]) {
      await screen.run((name: string) => {
        const w = window as unknown as Did & { say(name: string, more: object): void };
        w.say(name, { closed: () => w.did.push("closed:" + name) });
      }, name);
      await screen.rest(60);
      if (name === "action") await press(screen, 1);
      else if (name === "escape") {
        await screen.run(() => { document.querySelector<HTMLElement>(".orbit-toast .orbit-button")!.focus(); });
        await screen.key("Escape");
      } else await screen.click(await screen.at(".orbit-toast-card .orbit-unfolding-action"));
      await screen.rest(60);
      assert.deepEqual(await texts(screen), []);
      assert.deepEqual(await did(screen), [name === "action" ? name : "closed:" + name]);
    }
  } },
  { name: "a finger on the card never presses the button underneath its edge", async run({ screen }) {
    await screen.size(360, 740);
    await screen.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
    await screen.run(stand);
    await say(screen, "一", "二");
    await screen.rest(160);
    const hits: string[][] = [];
    const point = await screen.run(() => {
      const { left, top, width } = document.querySelector(".orbit-toast-card")!.getBoundingClientRect(), x = left + width / 2;
      const under = document.createElement("button");
      under.id = "under";
      under.textContent = "Archive";
      under.onclick = () => { (window as unknown as Did).did.push("view"); };
      document.body.append(under);
      under.style.cssText = `position:fixed;left:${x - 40}px;top:${top - 39}px;width:80px;height:35px;z-index:10`;
      return { x, y: top + 2 };
    });
    await screen.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ ...point, radiusX: 10, radiusY: 10 }] });
    await screen.touch("touchEnd");
    await screen.rest(100);
    hits.push(await did(screen));
    await tap(screen, { x: point.x, y: point.y - 25 });
    hits.push(await did(screen));
    await screen.run(() => document.querySelector("#under")!.remove());
    await tap(screen, await screen.at(".orbit-toast-card .orbit-unfolding-action"));
    assert.deepEqual(hits, [[], ["view"]]);
  } },
  { name: "a finger just inside a message presses nothing beside or below it, also where the message has its own buttons near the edge", async run({ screen }) {
    await screen.size(360, 740);
    await screen.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
    await screen.run(stand);
    await screen.run(() => { const under = document.createElement("button"); under.id = "under"; under.textContent = "Archive"; under.onclick = () => { (window as unknown as Did).did.push("under"); }; document.body.append(under); });
    for (const edge of ["bottom", "right"]) for (const along of [0.5, 0.66, 0.85]) {
      await say(screen, "一");
      await screen.rest(60);
      const point = await screen.run((edge: string, along: number) => {
        const { left, top, right, bottom, width, height } = document.querySelector(".orbit-toast-card")!.getBoundingClientRect(), below = edge === "bottom", x = below ? left + width * along : right - 1, y = below ? bottom - 1 : top + height * along;
        document.querySelector<HTMLElement>("#under")!.style.cssText = `position:fixed;left:${below ? x - 40 : right + 4}px;top:${below ? bottom + 4 : y - 17}px;width:80px;height:35px;z-index:10`;
        return { x, y };
      }, edge, along);
      await screen.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ ...point, radiusX: 10, radiusY: 10 }] });
      await screen.touch("touchEnd");
      await screen.rest(60);
      assert.ok(!(await did(screen)).includes("under"), `${edge}, ${along}`);
      await wait(screen, 11);
    }
    await screen.run(() => document.querySelector("#under")!.remove());
  } },
  ...[360, 1100].map((width): Proof => ({ name: `a finger on Undo never undoes a different message that arrives before release at ${width} px`, async run({ screen }) {
    await screen.size(width, 740, true);
    await screen.run(stand);
    await say(screen, "一");
    await screen.rest(100);
    await screen.touch("touchStart", await screen.at(".orbit-toast-card .orbit-button"));
    await say(screen, "二");
    await screen.rest(80);
    await screen.touch("touchEnd");
    await screen.rest(100);
    assert.deepEqual(await did(screen), []);
    await tap(screen, await screen.at(".orbit-toast-card:last-child .orbit-button"));
    assert.deepEqual(await did(screen), ["二"]);
    assert.deepEqual(await texts(screen), []);
  } })),
  { name: "a click on the button of a dialog that has just opened does that alone, although a message with an Undo stood in this corner", async run({ screen }) {
    await screen.run(stand);
    await screen.run(front);
    await say(screen, "一");
    await screen.rest(60);
    assert.deepEqual(await standing(screen), ["已归档一 bottom right"]);
    await cover(screen, RIGHT);
    await screen.rest(40);
    for (let at = 0; at < 5; at += 1) await screen.click({ x: 1100 - 20 - 30 - 10 - at * 24, y: 800 - 20 - 30 - 18 });
    assert.deepEqual([await screen.run(() => (window as unknown as Front).pressed.length), await did(screen), await standing(screen)], [5, [], ["已归档一 bottom left"]]);
    await press(screen, 1);
    await screen.rest(40);
    assert.deepEqual([await did(screen), await standing(screen)], [["一"], []], "the Undo is not lost");
    await back(screen);
  } },
  { name: "a message takes the first corner in which it covers nothing that can be pressed, else it waits with the time it had left", async run({ screen }) {
    await screen.run(stand);
    await screen.run(front);
    await say(screen, "一");
    await wait(screen, 4);
    await cover(screen, ...CORNERS);
    await screen.rest(40);
    assert.deepEqual(await standing(screen), []);
    await say(screen, "二");
    await wait(screen, 30);
    assert.deepEqual([await standing(screen), await line(screen)], [[], null]);
    await back(screen);
    await screen.rest(40);
    assert.deepEqual(await standing(screen), ["已归档二 bottom right"]);
    await wait(screen, 7);
    assert.deepEqual(await standing(screen), ["已归档二 bottom right"]);
    for (const [spots, corner] of [[CORNERS.slice(0, 1), "bottom left"], [CORNERS.slice(0, 2), "top left"], [CORNERS.slice(0, 3), "top right"], [[], "bottom right"]] as const) {
      await cover(screen, ...spots);
      await screen.rest(40);
      assert.deepEqual(await standing(screen), [`已归档二 ${corner}`]);
      await back(screen);
      await screen.rest(40);
      assert.deepEqual(await standing(screen), ["已归档二 bottom right"]);
    }
    await wait(screen, 11);
  } },
  { name: "a long Undo stays visible beside Export without covering its title or footer at 900 by 600", async run({ screen }) {
    await screen.size(900, 600);
    await screen.run(() => orbit.speak("en"));
    await screen.run(stand);
    const title = "Done just before the export, with a title so long that its notice is as high as the buttons below";
    await say(screen, title);
    await screen.rest(60);
    assert.equal((await standing(screen)).length, 1);
    await screen.run(() => {
      orbit.openDialog(orbit.grounds.get("view")!, orbit.lives.get("view")!, {
        key: "export:autumn", title: ["导出秋季计数", "Export the autumn count"], start: {}, width: "large",
        draw: () => orbit.createElement("div", { style: { height: "700px" } }),
        save: { label: ["导出", "Export"], run: async () => { (window as unknown as Did).did.push("export"); } },
      });
    });
    await screen.rest(300);
    assert.deepEqual(await screen.run((title: string) => {
      const card = document.querySelector<HTMLElement>(".orbit-toast-card")!, rect = card.getBoundingClientRect();
      const undo = card.querySelector<HTMLElement>(".orbit-toast-actions > .orbit-button")!;
      const clear = [".orbit-dialog-head", ".orbit-dialog-foot"].every(selector => {
        const other = document.querySelector(selector)!.getBoundingClientRect();
        return rect.bottom <= other.top || rect.top >= other.bottom || rect.right <= other.left || rect.left >= other.right;
      });
      return {
        waits: card.hasAttribute("data-waits"), clear, title: card.innerText.includes(title),
        undo: undo.innerText.trim(), visible: undo.getClientRects().length > 0 && getComputedStyle(undo).visibility === "visible",
      };
    }, title), { waits: false, clear: true, title: true, undo: "Undo", visible: true });
    await screen.click(await screen.at(".orbit-dialog-foot [data-tone=main]"));
    await screen.rest(300);
    assert.deepEqual(await did(screen), ["export"]);
    await press(screen, 1);
    assert.deepEqual(await did(screen), [title]);
  } },
  { name: "one notice avoids both a dialog title and its actions and waits when no corner is free", async run({ screen }) {
    await screen.run(stand);
    await screen.run(front);
    await cover(screen, RIGHT, LEFT, "right:30px;top:30px");
    await screen.run(() => {
      const title = document.createElement("h2");
      title.className = "modal-title";
      title.textContent = "Export the autumn count";
      title.style.cssText = "position:absolute;left:20px;top:10px;width:350px;height:80px;margin:0";
      document.querySelector(".modal")!.append(title);
    });
    await say(screen, "一", "二", "三");
    await screen.rest(70);
    assert.deepEqual([await standing(screen), await line(screen)], [[], null]);
    await back(screen);
    await screen.rest(70);
    assert.deepEqual(await standing(screen), ["已归档三 bottom right"]);
    await screen.click(await screen.at(".orbit-toast-card .orbit-unfolding-action"));
    await screen.rest(40);
    assert.deepEqual(await texts(screen), []);
  } },
  { name: "it is asked again when the window or what stands in it changes: a button that comes, a dialog that is moved, a list that scrolls", async run({ screen }) {
    await screen.run(stand);
    await screen.run(front);
    await cover(screen, "right:30px;bottom:300px");
    await say(screen, "一");
    await screen.rest(40);
    const change = async (run: () => void, expected: string) => { await screen.run(run); await screen.rest(60); assert.deepEqual(await standing(screen), [`已归档一 ${expected}`]); };
    await change(() => {}, "bottom right");
    await change(() => { document.querySelector<HTMLElement>(".modal button")!.style.bottom = "30px"; }, "bottom left");
    await change(() => { const modal = document.querySelector<HTMLElement>(".modal")!; modal.style.overflow = "auto"; modal.insertAdjacentHTML("beforeend", "<input style='position:absolute;display:block;left:30px;top:1000px;width:200px'>"); }, "bottom left");
    await change(() => { document.querySelector(".modal")!.scrollTop = 9999; }, "bottom right");
    await screen.size(1100, 1500);
    await screen.rest(60);
    assert.deepEqual(await standing(screen), ["已归档一 bottom left"]);
    await back(screen);
    await screen.rest(40);
    assert.deepEqual(await standing(screen), ["已归档一 bottom right"]);
    await wait(screen, 11);
  } },
  { name: "nor does it cover our own dialog, a question or an open menu, wide or on a phone, and above the bar of a phone it stands clear", async run({ screen }) {
    for (const [width, height] of [[1100, 420], [360, 640]] as const) {
      await screen.size(width, height, width < 600);
      await screen.run(() => { orbit.clear(); });
      await screen.run(stand);
      await screen.run(() => {
        const { createElement: e, Button, TextField, confirm, menu } = orbit;
        orbit.stand("ask", (ground, life) => [
          e(Button, { label: ["弹窗", "Dialog"], onPress: () => { orbit.openDialog(ground, life, { key: "task:C", title: ["弹窗", "Dialog"], start: { text: "" }, width: "large", draw: form => Array.from({ length: 12 }, (_, index) => e(TextField, { key: index, label: ["说明", "Note"], value: form.fields.text })), save: { label: ["保存", "Save"], run: async () => {} } }); } }),
          e(Button, { label: ["删除", "Delete"], onPress: confirm({ title: ["永久删除 3 条评论？", "Delete 3 comments for good?"], says: ["删除后找不回来。".repeat(14), "They cannot be brought back."], act: { label: ["删除评论", "Delete them"], onPress: () => {} } }) }),
          e(Button, { label: ["更多", "More"], onPress: menu(Array.from({ length: 8 }, (_, index) => ({ id: String(index), label: [`第 ${index} 项`, `Line ${index}`], onPress: () => {} }))) }),
        ], "position:fixed;right:20px;bottom:90px;display:flex");
      });
      for (const which of [0, 1, 2]) {
        await say(screen, "一");
        await screen.run((which: number) => { document.querySelectorAll<HTMLElement>("#ask .orbit-button")[which]!.click(); }, which);
        await screen.rest(300);
        const hidden = await screen.run(() => {
          const cards = [...document.querySelectorAll<HTMLElement>(".orbit-toast-card")].filter(card => getComputedStyle(card).visibility === "visible").map(card => card.getBoundingClientRect());
          return [...document.querySelectorAll<HTMLElement>(".orbit-layer:is([data-kind=dialog], [data-kind=menu]) :is(button, input, [data-line])")].filter(element => { const { left, top, width, height } = element.getBoundingClientRect(), x = left + width / 2, y = top + height / 2; return cards.some(card => x > card.left && x < card.right && y > card.top && y < card.bottom) && element.contains(document.elementsFromPoint(x, y).find(one => !one.closest(".orbit-toast")) ?? null); }).map(element => element.textContent || element.tagName);
        });
        assert.deepEqual(hidden, [], `${width}, ${which}`);
        await screen.key("Escape");
        await screen.rest(300);
        assert.equal((await standing(screen)).length, 1, `${width}, ${which}: it is there again`);
        await wait(screen, 20);
      }
    }
    await screen.run(() => { const bar = document.createElement("div"); bar.className = "bench mobile-navbar"; bar.style.cssText = "position:fixed;inset:auto 0 0 0;height:130px;background:grey"; document.body.append(bar); });
    await say(screen, "一");
    await screen.rest(40);
    assert.equal(await screen.run(() => document.querySelector(".orbit-toast-card")!.getBoundingClientRect().bottom <= innerHeight - 130), true);
    await wait(screen, 11);
  } },
  { name: "an Undo that the keyboard cannot reach does not run out: a dialog stops its time and the focus stays in the dialog, a plain message goes", async run({ screen }) {
    await screen.run(stand);
    await screen.run(front);
    await screen.run(asking);
    await screen.run(() => { (window as unknown as { say(name: string, more: object): void }).say("二", { action: undefined }); });
    await wait(screen, 5);
    assert.deepEqual(await standing(screen), []);
    await say(screen, "一");
    const focus = () => screen.run(() => document.activeElement!.closest(".orbit-toast, .orbit-dialog")?.classList[1] ?? null);
    for (const [open, close] of [[() => screen.run(() => { document.querySelectorAll<HTMLElement>("#ask button")[1]!.click(); }), () => shut(screen)], [() => cover(screen, LEFT), () => back(screen)]] as const) {
      await wait(screen, 3);
      await open();
      await screen.rest(300);
      await wait(screen, 180);
      assert.deepEqual(await standing(screen), ["已归档一 bottom right"]);
      if (await screen.run(() => !!document.querySelector(".orbit-dialog"))) for (let turn = 0; turn < 8; turn += 1) { await screen.key("Tab"); assert.equal(await focus(), "orbit-dialog"); }
      await close();
      await screen.rest(300);
    }
    await wait(screen, 3);
    assert.deepEqual(await standing(screen), ["已归档一 bottom right"], "it goes on with the time it had left");
    await screen.run(() => { document.querySelector<HTMLElement>("#ask button:last-child")!.focus(); });
    for (let turn = 0; turn < 4 && await focus() !== "orbit-toast"; turn += 1) await screen.key("Tab");
    await screen.key("Enter");
    await screen.rest(60);
    assert.deepEqual([await did(screen), await standing(screen)], [["一"], []]);
  } },
  { name: "each message is told once, when it can first be used, and closing another one says nothing again", async run({ screen }) {
    await screen.run(stand);
    await screen.run(front);
    await screen.run(asking);
    await screen.run(listen);
    for (const name of ["一", "二", "三"]) { await say(screen, name); await screen.rest(60); }
    assert.deepEqual(await heard(screen), ["已归档一", "已归档二", "已归档三"]);
    await screen.click(await screen.at(".orbit-toast-card .orbit-unfolding-action"));
    await screen.rest(60);
    assert.deepEqual(await heard(screen), []);
    await say(screen, "四", "五");
    await screen.rest(60);
    assert.deepEqual(await heard(screen), ["已归档五"], "two at once tell only the newest");
    await wait(screen, 11);
    await cover(screen, ...CORNERS);
    await say(screen, "六");
    await screen.run(() => { orbit.toast(orbit.grounds.get("view")!, { tone: "crit", lasting: true, text: ["没有发出去", "Not sent"] }); });
    await screen.rest(60);
    assert.deepEqual(await heard(screen), [], "where no corner is free, nothing is told");
    await back(screen);
    await screen.rest(60);
    assert.deepEqual(await heard(screen), ["没有发出去"]);
    await wait(screen, 60);
    assert.deepEqual(await texts(screen), ["没有发出去"]);
    await screen.click(await screen.at(".orbit-toast-card .orbit-unfolding-action"));
    await screen.rest(60);
    assert.deepEqual(await heard(screen), ["已归档六"], "the Undo that a failure has pushed aside is there again");
    await screen.run(() => { document.querySelectorAll<HTMLElement>("#ask button")[1]!.click(); });
    await screen.rest(300);
    await say(screen, "七");
    await screen.run(() => { orbit.toast(orbit.grounds.get("view")!, { text: ["已复制", "Copied"] }); });
    await screen.rest(60);
    assert.deepEqual(await heard(screen), ["已复制"], "an answer without an action is told at once even over a dialog");
    await screen.move({ x: 5, y: 5 });
    await screen.key("Escape");
    await screen.rest(300);
    assert.deepEqual(await heard(screen), []);
    await wait(screen, 5);
    assert.deepEqual(await heard(screen), ["已归档七"], "after the answer expires, the Undo returns and is told");
    await say(screen, "八");
    await screen.rest(60);
    assert.deepEqual(await heard(screen), ["已归档八"]);
    await screen.run(() => { (window as unknown as Did).works = false; });
    await screen.click(await screen.at(".orbit-toast-card .orbit-button"));
    await screen.rest(60);
    assert.deepEqual([await heard(screen), await screen.run(() => orbit.errors.splice(0))], [["“撤销”没有完成，可以再试一次。"], ["the disk is full"]]);
    await wait(screen, 11);
  } },
  { name: "there is no count over a view or over a question, and the visible notice never passes a tap through", async run({ screen }) {
    await screen.size(360, 740, true);
    await screen.run(stand);
    await screen.run(asking);
    await screen.run(() => { document.querySelector<HTMLElement>("#view button")!.style.cssText = "position:fixed;inset:0;height:auto"; });
    await say(screen, "一", "二", "三");
    await screen.rest(60);
    assert.equal(await line(screen), null);
    await tap(screen, await screen.at(".orbit-toast-text"));
    assert.deepEqual([await did(screen), await standing(screen)], [[], ["已归档三 bottom right"]]);
    await screen.run(() => { document.querySelector<HTMLElement>("#ask button")!.click(); });
    for (let height = 810; height >= 450; height -= 15) {
      await screen.size(360, height, true);
      await screen.rest(60);
      const over = await screen.run(() => {
        const painted = [...document.querySelectorAll(".orbit-toast > :not([data-waits], [data-unseen])")].map(one => one.getBoundingClientRect());
        return [...document.querySelectorAll(".orbit-confirm-foot button")].filter(button => { const { left, top, right, bottom } = button.getBoundingClientRect(); return painted.some(one => one.left < right && one.right > left && one.top < bottom && one.bottom > top); }).map(button => button.textContent);
      });
      assert.deepEqual([over, await line(screen)], [[], null], `${height} px`);
    }
    await screen.key("Escape");
    await screen.rest(300);
    assert.equal(await line(screen), null);
  } },
  { name: "in a second window a message makes room for what stands there", async run({ screen, popout }) {
    const other = await popout();
    await screen.run(stand);
    await screen.run(front);
    await screen.run(() => { const view = (window as unknown as { other: Window }).other.document; orbit.stand("there", () => null, "", view); orbit.toast(orbit.grounds.get("there")!, { text: ["没有保存", "Not saved"], lasting: true }); });
    await other.rest(60);
    assert.deepEqual(await standing(other), ["没有保存 bottom right"]);
    await screen.run((spot: string) => { (window as unknown as Front).front([spot], (window as unknown as { other: Window }).other.document); }, RIGHT);
    await other.rest(100);
    assert.notDeepEqual(await standing(other), ["没有保存 bottom right"]);
    await back(screen);
    await other.rest(100);
    assert.deepEqual(await standing(other), ["没有保存 bottom right"]);
    await other.click(await other.at(".orbit-toast-actions > :last-child"));
  } },
  { name: "one notice replaces a burst without a backlog and only its own Undo can be pressed", async run({ screen }) {
    await screen.run(stand);
    await say(screen, "一", "二", "三", "四", "五");
    await screen.rest(60);
    assert.deepEqual([await texts(screen), await line(screen)], [["已归档五"], null]);
    await press(screen, 1);
    await screen.rest(60);
    assert.deepEqual([await did(screen), await texts(screen)], [["五"], []]);
  } },
  { name: "an answer stands before an Undo, which returns with its time left; what arrives by itself waits behind the Undo", async run({ screen }) {
    await screen.run(stand);
    await say(screen, "一");
    await wait(screen, 3);
    await screen.run(() => { orbit.toast(orbit.grounds.get("view")!, { text: ["已复制", "Copied"] }); });
    await screen.rest(40);
    assert.deepEqual(await texts(screen), ["已复制"]);
    await wait(screen, 3);
    assert.deepEqual(await texts(screen), ["已复制"]);
    await wait(screen, 2);
    assert.deepEqual(await texts(screen), ["已归档一"]);
    await wait(screen, 5);
    assert.deepEqual(await texts(screen), ["已归档一"]);
    await press(screen, 1);
    await screen.move({ x: 5, y: 5 });
    await screen.rest(40);
    assert.deepEqual([await did(screen), await texts(screen)], [["一"], []]);
    await say(screen, "二");
    await wait(screen, 3);
    await screen.run(() => { orbit.toast(orbit.grounds.get("view")!, { key: "calendar.day", text: ["1 项今天到期", "1 due today"], arrives: true }); });
    await screen.rest(40);
    assert.deepEqual(await texts(screen), ["已归档二"]);
    await wait(screen, 6);
    assert.deepEqual(await texts(screen), ["已归档二"]);
    await wait(screen, 2);
    assert.deepEqual(await texts(screen), ["1 项今天到期"]);
    await wait(screen, 2);
    assert.deepEqual(await texts(screen), ["1 项今天到期"]);
    await wait(screen, 3);
    assert.deepEqual(await texts(screen), []);
  } },
  { name: "it stands in the corner of the views, beside an open side pane, and above the field in which somebody writes", async run({ screen }) {
    await screen.size(1100, 800);
    await screen.run(stand);
    await screen.run(() => {
      for (const [name, css] of [["mod-root", "left:40px;right:300px;top:0;bottom:0"], ["orbit-composer", "left:810px;width:280px;bottom:90px;height:100px"]] as const) { const place = document.createElement("div"); place.className = `bench ${name}`; place.style.cssText = `position:fixed;${css}`; document.body.append(place); }
    });
    const box = () => screen.run(() => { const { right, bottom } = document.querySelector(".orbit-toast-card")!.getBoundingClientRect(); return { right, bottom }; });
    await say(screen, "一");
    await screen.rest(60);
    assert.deepEqual(await box(), { right: 784, bottom: 760 });
    await screen.run(() => { document.querySelector<HTMLElement>(".orbit-composer")!.style.left = "500px"; });
    await say(screen, "二");
    await screen.rest(60);
    assert.deepEqual(await box(), { right: 784, bottom: 602 });
    await screen.run(() => { const field = document.querySelector<HTMLElement>(".orbit-composer")!, line = document.createElement("div"); line.className = "bench"; line.style.cssText = field.style.cssText; field.replaceWith(line); field.style.cssText = "display:contents"; line.append(field); });
    await say(screen, "三");
    await screen.rest(60);
    assert.deepEqual(await box(), { right: 784, bottom: 602 }, "a field without a box of its own has that of its line");
    await screen.run(() => { document.querySelector<HTMLElement>(".mod-root")!.style.right = "0"; });
    await screen.rest(80);
    assert.deepEqual(await box(), { right: 1084, bottom: 602 }, "when the pane closes the message goes back to the corner");
    await screen.size(390, 844, true);
    await screen.run(() => { document.querySelector<HTMLElement>(".mod-root")!.style.cssText = "position:fixed;left:-328px;width:390px;top:0;bottom:0"; dispatchEvent(new Event("resize")); });
    await screen.rest(60);
    assert.ok(await screen.run(() => document.querySelector(".orbit-toast-card")!.getBoundingClientRect().width > 300), "a drawer that pushes the views away leaves the message its width");
    await screen.run(() => { for (const place of document.querySelectorAll(".bench")) place.remove(); });
  } },
  { name: "a notice stays in the corner when a margin card is open with a reply field, and still keeps clear of a chat input", async run({ screen }) {
    await screen.size(1100, 800);
    await screen.run(stand);
    await screen.run(() => {
      const main = document.createElement("div");
      main.className = "bench mod-root";
      main.style.cssText = "position:fixed;left:40px;right:0;top:0;bottom:0";
      const card = document.createElement("div");
      card.className = "bench orbit-margin-card";
      card.setAttribute("data-open", "");
      card.style.cssText = "position:fixed;left:800px;width:280px;top:260px;height:280px;display:flex;flex-direction:column;justify-content:flex-end;padding:12px;box-sizing:border-box";
      const composer = document.createElement("div");
      composer.className = "orbit-composer";
      composer.style.cssText = "height:110px;display:flex;flex-direction:column;justify-content:space-between";
      const input = document.createElement("textarea");
      input.style.cssText = "height:60px";
      const reply = document.createElement("button");
      reply.type = "button";
      reply.textContent = "回复";
      reply.style.cssText = "height:32px";
      composer.append(input, reply);
      card.append(composer);
      document.body.append(main, card);
    });
    const measure = () => screen.run(() => {
      const toast = document.querySelector<HTMLElement>(".orbit-toast-card")!.getBoundingClientRect();
      const card = document.querySelector<HTMLElement>(".orbit-margin-card")!.getBoundingClientRect();
      const stack = document.querySelector<HTMLElement>('.orbit-toast[data-place="corner"]')!;
      const chat = document.querySelector<HTMLElement>(".bench.chat-field")?.getBoundingClientRect() ?? null;
      const overlaps = (a: DOMRect, b: DOMRect) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
      return {
        corner: stack.dataset.corner,
        left: toast.left,
        right: toast.right,
        bottom: toast.bottom,
        overCard: overlaps(toast, card),
        overChat: chat ? overlaps(toast, chat) : false,
      };
    });
    await say(screen, "一");
    await screen.rest(60);
    const mid = await measure();
    assert.deepEqual({ corner: mid.corner, right: mid.right, bottom: mid.bottom, overCard: mid.overCard }, { corner: "below-end", right: 1084, bottom: 760, overCard: false }, "a margin card reply field mid-note does not lift the notice");
    await screen.run(() => { document.querySelector<HTMLElement>(".orbit-margin-card")!.style.top = "480px"; });
    await say(screen, "二");
    await screen.rest(60);
    const low = await measure();
    assert.deepEqual({ corner: low.corner, left: low.left, bottom: low.bottom, overCard: low.overCard }, { corner: "below-start", left: 56, bottom: 760, overCard: false }, "an open margin card at the bottom-right moves the notice to the free corner without lifting it");
    await screen.run(() => {
      document.querySelector<HTMLElement>(".mod-root")!.style.right = "300px";
      document.querySelector<HTMLElement>(".orbit-margin-card")!.style.left = "500px";
      const chat = document.createElement("div");
      chat.className = "bench chat-field orbit-composer";
      chat.style.cssText = "position:fixed;left:810px;width:280px;bottom:90px;height:100px";
      document.body.append(chat);
    });
    await say(screen, "三");
    await screen.rest(80);
    const side = await measure();
    assert.deepEqual({ corner: side.corner, left: side.left, bottom: side.bottom, overCard: side.overCard, overChat: side.overChat }, { corner: "below-start", left: 56, bottom: 760, overCard: false, overChat: false }, "with a chat in the side pane the notice stays in the corner clear of both card and chat");
    await screen.run(() => {
      document.querySelector<HTMLElement>(".orbit-margin-card")!.style.top = "260px";
      document.querySelector<HTMLElement>(".bench.chat-field")!.style.left = "480px";
    });
    await say(screen, "四");
    await screen.rest(60);
    const inView = await measure();
    assert.deepEqual({ bottom: inView.bottom, overCard: inView.overCard, overChat: inView.overChat }, { bottom: 602, overCard: false, overChat: false }, "a chat input in the views still lifts the notice above it without being hoisted by the margin card");
    await screen.run(() => { for (const place of document.querySelectorAll(".bench")) place.remove(); });
  } },
  { name: "over a dialog that leaves no free corner an answer to a press stands where nothing can be pressed or written; what arrives by itself waits", async run({ screen }) {
    for (const [width, height, touch] of [[1100, 800, false], [390, 844, true]] as const) {
      await screen.size(width, height, touch);
      await screen.run(() => { orbit.clear(); });
      await screen.run(stand);
      await screen.run(front);
      await cover(screen, RIGHT);
      await screen.run(() => {
        const composer = document.createElement("div");
        composer.className = "orbit-composer";
        composer.style.cssText = "position:absolute;left:20px;bottom:20px;width:240px;height:60px";
        composer.append(document.createElement("textarea"));
        document.querySelector(".modal")!.append(composer);
      });
      const plain = () => screen.run(() => { orbit.toast(orbit.grounds.get("view")!, { key: "news", arrives: true, text: ["等你决定", "Waits for you"], action: { label: ["打开", "Open"], onPress: () => {} } }); });
      await plain();
      await screen.rest(60);
      assert.deepEqual(await standing(screen), [], `${width}`);
      await screen.run(() => { orbit.toast(orbit.grounds.get("view")!, { key: "system.clean-device", text: ["已重建设备缓存", "Rebuilt device caches"] }); });
      await screen.rest(60);
      assert.match((await standing(screen)).join(), /已重建设备缓存 top/, `${width}: answer stands over dialog clear of button and composer`);
      await screen.click(await screen.at(".orbit-toast-card .orbit-unfolding-action"));
      await screen.rest(60);
      assert.deepEqual(await standing(screen), [], `${width}: arriving notice still waits after answer closes`);
      await say(screen, "一");
      await screen.rest(60);
      assert.equal((await standing(screen)).length, 1);
      await wait(screen, 1);
      await screen.click(await screen.at(".orbit-toast-card .orbit-unfolding-action"));
      await screen.run(() => { orbit.toast(orbit.grounds.get("view")!, { text: ["没有保存", "Not saved"], tone: "crit" }); });
      await screen.rest(60);
      assert.equal((await standing(screen)).length, 1);
      await screen.click(await screen.at(".orbit-toast-card .orbit-unfolding-action"));
      await plain();
      await screen.rest(60);
      assert.deepEqual(await standing(screen), []);
      await screen.run(() => { document.querySelector<HTMLElement>(".modal")!.style.top = "60%"; dispatchEvent(new Event("resize")); });
      await screen.rest(60);
      assert.match((await standing(screen)).join(), /等你决定 top/, "above a sheet there is room");
      await back(screen);
      await screen.rest(60);
      assert.match((await standing(screen)).join(), /等你决定 bottom/);
      await wait(screen, 20);
    }
  } },
  { name: "one notice keeps a failure until it is read and remembers only the latest ordinary message", async run({ screen }) {
    await screen.run(stand);
    await screen.run(() => { orbit.toast(orbit.grounds.get("view")!, { text: ["没有保存", "Not saved"], tone: "crit" }); });
    await say(screen, "一", "二");
    await wait(screen, 60);
    assert.deepEqual([await texts(screen), await line(screen)], [["没有保存"], null]);
    await screen.click(await screen.at(".orbit-toast-card .orbit-unfolding-action"));
    await screen.rest(80);
    assert.deepEqual(await texts(screen), ["已归档二"]);
  } },
  { name: "a plain one goes sooner than one with an undo; pointer and focus hold the time; what would be lost stays", async run({ screen }) {
    await screen.run(stand);
    await screen.run(() => { const at = orbit.grounds.get("view")!; orbit.toast(at, { text: ["已复制", "Copied"] }); });
    await say(screen, "一");
    await wait(screen, 6);
    assert.deepEqual(await texts(screen), ["已归档一"]);
    await screen.move(await screen.at(".orbit-toast-card"));
    await wait(screen, 14);
    assert.deepEqual(await texts(screen), ["已归档一"], "a pointer rests on it");
    await screen.run(() => { document.querySelector<HTMLElement>(".orbit-toast .orbit-button")!.focus(); });
    await screen.move({ x: 5, y: 5 });
    await wait(screen, 14);
    assert.deepEqual(await texts(screen), ["已归档一"], "the focus is in it");
    await screen.run(() => { document.querySelector<HTMLElement>("#view button")!.focus(); orbit.toast(orbit.grounds.get("view")!, { text: ["存不下", "No room"], lasting: true }); });
    await wait(screen, 16);
    assert.deepEqual(await texts(screen), ["存不下"]);
    await screen.click(await screen.at(".orbit-toast-actions > :last-child"));
    await screen.move({ x: 5, y: 5 });
    await screen.rest(40);
    assert.deepEqual(await texts(screen), ["已归档一"]);
    await wait(screen, 5);
    assert.deepEqual(await texts(screen), []);
  } },
  { name: "it outlives the view that said it, stands above a dialog, and a press on it closes nothing", async run({ screen }) {
    await screen.run(stand);
    await say(screen, "一");
    await screen.run(() => { orbit.stand("other", (ground, life) => orbit.createElement(orbit.Button, { label: ["弹窗", "Dialog"], onPress: () => { orbit.openDialog(ground, life, { key: "wide:1", title: ["弹窗", "Dialog"], start: {}, draw: () => null }); } })); });
    await screen.click(await screen.at("#other button"));
    await screen.rest(60);
    const top = await screen.run(() => { const { left, top, width, height } = document.querySelector(".orbit-toast .orbit-button")!.getBoundingClientRect(); return document.elementFromPoint(left + width / 2, top + height / 2)!.closest(".orbit-button") !== null; });
    assert.equal(top, true);
    await press(screen, 1);
    await screen.rest(60);
    assert.deepEqual([await did(screen), await texts(screen), await screen.run(() => document.querySelectorAll(".orbit-dialog").length)], [["一"], [], 1]);
    await screen.key("Escape");
  } },
  { name: "an undo that fails says so, stays, and can be tried again", async run({ screen }) {
    await screen.run(stand);
    await say(screen, "一");
    await screen.run(() => { (window as unknown as Did).works = false; });
    await press(screen, 1);
    await screen.rest(40);
    assert.deepEqual([await texts(screen), await screen.run(() => orbit.errors.splice(0))], [["“撤销”没有完成，可以再试一次。"], ["the disk is full"]]);
    await screen.run(() => { (window as unknown as Did).works = true; });
    await press(screen, 1);
    await screen.rest(40);
    assert.deepEqual([await did(screen), await texts(screen)], [["一"], []]);
  } },
  { name: "the same sentence keeps its count, replacement by key discards stale text, and undoable changes never share a count", async run({ screen }) {
    await screen.run(stand);
    await screen.run(() => { const at = orbit.grounds.get("view")!; for (let turn = 0; turn < 3; turn += 1) orbit.toast(at, { text: ["已复制", "Copied"] }); });
    assert.deepEqual(await texts(screen), ["已复制 ×3"]);
    await screen.run(() => { const at = orbit.grounds.get("view")!; orbit.toast(at, { key: "sync", text: ["正在同步", "Syncing"] }); orbit.toast(at, { key: "sync", text: ["已同步", "Synced"] }); });
    assert.deepEqual(await texts(screen), ["已同步"]);
    await wait(screen, 6);
    await say(screen, "一", "一");
    assert.deepEqual(await texts(screen), ["已归档一"]);
    await wait(screen, 14);
  } },
  { name: "it is said once aloud, takes no focus, and Escape in it closes only this one and goes back", async run({ screen }) {
    await screen.run(stand);
    await screen.run(() => { document.querySelector<HTMLElement>("#view button")!.focus(); });
    await screen.run(() => { for (const name of ["一", "二"]) (window as unknown as { say(name: string, more: object): void }).say(name, { lasting: true }); });
    await screen.rest(40);
    const aloud = () => screen.run(() => document.querySelector(".orbit-toast [role=status]")!.textContent), focused = () => screen.run(() => document.activeElement!.textContent);
    assert.deepEqual([await aloud(), await focused()], ["已归档二", "视图里的按钮"]);
    await wait(screen, 4);
    assert.equal(await aloud(), "");
    await screen.run(() => { document.querySelector<HTMLElement>(".orbit-toast .orbit-button")!.focus(); });
    await screen.key("Escape");
    await screen.rest(40);
    assert.deepEqual([await texts(screen), await focused()], [["已归档一"], "视图里的按钮"]);
  } },
  { name: "a view with a foot line says it there, one at a time and without covering a row; a dialog or the end of the view sends it to the corner", async run({ screen }) {
    await screen.run(stand);
    await screen.run(() => {
      orbit.stand("board", (ground, life) => [orbit.createElement(orbit.Button, { label: ["弹窗", "Dialog"], onPress: () => { orbit.openDialog(ground, life, { key: "over:1", title: ["弹窗", "Dialog"], start: {}, draw: () => null }); } }), orbit.createElement("div", { style: { height: "900px" } }), orbit.createElement(orbit.FootLine, {}, orbit.sentence(["200 项任务。", "200 tasks."], {}))], "height:300px;overflow:auto");
      const own = window as unknown as Did & { tell(name: string): void };
      own.tell = name => { orbit.toast(orbit.grounds.get("board")!, { text: [`已归档${name}`, `Archived ${name}`], action: { label: ["撤销", "Undo"], onPress: () => { own.did.push(name); } } }); };
    });
    const tell = (name: string) => screen.run((name: string) => { (window as unknown as { tell(name: string): void }).tell(name); }, name);
    const line = () => screen.run(() => [document.querySelector(".orbit-foot-line")?.querySelector(".orbit-toast-text, .orbit-sentence-pattern")?.textContent ?? null, document.querySelectorAll(".orbit-layer[data-kind=message]").length]), height = () => screen.run(() => Math.round(document.querySelector(".orbit-foot-line")!.getBoundingClientRect().height));
    await screen.rest(60);
    const before = await height();
    await tell("一");
    await tell("二");
    await screen.rest(60);
    assert.deepEqual([await line(), await height()], [["已归档二", 0], before], "nothing moves");
    await screen.click(await screen.at(".orbit-foot-line .orbit-button"));
    await screen.rest(60);
    assert.deepEqual([await did(screen), await line()], [["二"], ["200 项任务。", 0]]);
    await screen.move({ x: 5, y: 5 });
    await tell("零");
    await screen.rest(60);
    await screen.run(() => { document.querySelector<HTMLElement>("#board button")!.click(); });
    await screen.rest(60);
    await wait(screen, 30);
    assert.deepEqual(await line(), ["已归档零", 0], "the dialog stops its time here too");
    await shut(screen);
    await wait(screen, 11);
    assert.deepEqual(await line(), ["200 项任务。", 0]);
    await screen.run(() => { document.querySelector<HTMLElement>("#board button")!.click(); });
    await tell("三");
    await screen.rest(60);
    assert.deepEqual(await line(), ["200 项任务。", 1], "below a dialog nobody would see it");
    await shut(screen);
    await wait(screen, 11);
    await tell("四");
    await screen.rest(60);
    await screen.run(() => { document.querySelector("#board")!.remove(); for (const life of [orbit.lives.get("board")!]) life.end(); });
    await screen.run(() => { orbit.grounds.get("board")!.view.end(); });
    await screen.rest(60);
    assert.deepEqual([await texts(screen), await line()], [["已归档四"], [null, 1]]);
    await press(screen, 1);
    await screen.rest(60);
    assert.deepEqual(await did(screen), ["四"]);
  } },
  { name: "an undo that is under way when its view goes runs once: the message moves with its work, and with its failure", async run({ screen }) {
    type Work = { calls: number; end(works: boolean): void; line: { end(): void }; note: { close(): void } };
    const calls = () => screen.run(() => (window as unknown as Work).calls), end = async (works: boolean) => { await screen.run((works: boolean) => { (window as unknown as Work).end(works); }, works); await screen.rest(40); };
    const begin = async () => {
      await screen.run(() => {
        const own = window as unknown as Work, { createElement: e, FootLine } = orbit;
        own.calls = 0;
        own.line = orbit.stand("board", () => e(FootLine, {}));
        own.note = orbit.toast(orbit.grounds.get("board")!, { text: ["已归档一", "Archived one"], action: { label: ["撤销", "Undo"], onPress: () => { own.calls += 1; return new Promise<void>((done, fail) => { own.end = works => { if (works) done(); else fail(new Error("the disk is full")); }; }); } } });
      });
      await screen.rest(60);
      await screen.click(await screen.at(".orbit-foot-line .orbit-button"));
    };
    await screen.run(stand);
    await begin();
    await screen.run(() => { (window as unknown as Work).line.end(); });
    await screen.rest(60);
    assert.deepEqual(await texts(screen), ["已归档一"], "it has come to the corner");
    await press(screen, 1);
    await wait(screen, 20);
    assert.deepEqual([await calls(), await texts(screen)], [1, ["已归档一"]], "pressed again it runs no second time, and the message waits for its work");
    await end(true);
    assert.deepEqual([await calls(), await texts(screen)], [1, []]);
    await begin();
    await screen.run(() => { (window as unknown as Work).line.end(); });
    await end(false);
    assert.deepEqual([await texts(screen), await screen.run(() => orbit.errors.splice(0))], [["“撤销”没有完成，可以再试一次。"], ["the disk is full"]]);
    await press(screen, 1);
    await end(true);
    assert.deepEqual([await calls(), await texts(screen)], [2, []], "after a failure it can be tried again");
    await begin();
    await screen.run(() => { orbit.toast(orbit.grounds.get("board")!, { text: ["已归档二", "Archived two"], key: "two" }); });
    await screen.move({ x: 5, y: 5 });
    await screen.rest(40);
    await wait(screen, 5);
    await screen.click(await screen.at(".orbit-foot-line .orbit-button"));
    assert.deepEqual([await calls(), await texts(screen)], [1, ["已归档一"]], "covered by a newer one and seen again, it is still the same work");
    await end(true);
    await begin();
    await screen.run(() => { (window as unknown as Work).line.end(); (window as unknown as Work).note.close(); });
    await screen.rest(40);
    assert.deepEqual(await texts(screen), [], "whoever said it takes it back wherever it stands");
    await end(true);
  } },
  { name: "in a narrow window one message stands there so that a question behind it can be answered", async run({ screen }) {
    await screen.size(360, 690, true);
    await screen.run(stand);
    await screen.run(() => { orbit.stand("ask", () => orbit.createElement(orbit.Button, { label: ["删除", "Delete"], onPress: orbit.confirm({ title: ["永久删除 3 条评论？", "Delete 3 comments for good?"], says: ["删除后找不回来。", "They cannot be brought back."], act: { label: ["删除评论", "Delete them"], onPress: () => {} } }) })); });
    await screen.click(await screen.at("#ask button"));
    await say(screen, ..."一二三".split("").map(name => name + "：核对潮间带样线记录并把结果写回项目页".repeat(2)));
    await screen.rest(60);
    const seen = await screen.run(() => [".orbit-toast-card", ".orbit-confirm-foot button:last-child", ".orbit-confirm-foot button:first-child"].map(selector => { const element = document.querySelector(selector)!, { left, top, width, height } = element.getBoundingClientRect(); return top >= 0 && element.contains(document.elementFromPoint(left + width / 2, top + height / 2)); }));
    assert.deepEqual([seen, (await texts(screen)).length], [[true, true, true], 1]);
    await screen.key("Escape");
  } },
  { name: "it stands in the window in which it happened, and comes to the first one when that window closes", async run({ screen, popout }) {
    const other = await popout();
    await screen.run(stand);
    await screen.run(() => { orbit.stand("there", () => null, "", (window as unknown as { other: Window }).other.document); orbit.toast(orbit.grounds.get("there")!, { text: ["没有保存", "Not saved"], lasting: true }); });
    assert.deepEqual([await texts(screen), await texts(other)], [[], ["没有保存"]]);
    await screen.run(() => { (window as unknown as { other: Window }).other.close(); });
    await screen.rest(200);
    assert.deepEqual(await texts(screen), ["没有保存"]);
    await screen.click(await screen.at(".orbit-toast-actions > :last-child"));
  } },
  { name: "its action is a flat word beside the sentence, set apart by room and weight and readable in light and dark", async run({ screen }) {
    await screen.run(stand);
    await say(screen, "一");
    await screen.rest(60);
    const check = await screen.run(async () => {
      const themes = await (await fetch("/test/ui/host/themes.json")).json() as Record<string, Record<string, string>>;
      const before = [document.body.className, document.body.style.cssText];
      const text = document.querySelector<HTMLElement>(".orbit-toast-text")!;
      const btn = document.querySelector<HTMLElement>(".orbit-toast-actions > .orbit-button")!;
      const card = document.querySelector<HTMLElement>(".orbit-toast-card")!;
      const problems: string[] = [];
      const pen = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d", { willReadFrequently: true })!;
      const light = (color: string) => { pen.fillStyle = color; pen.fillRect(0, 0, 1, 1); const [r, g, b] = [...pen.getImageData(0, 0, 1, 1).data].slice(0, 3).map(value => { const part = value / 255; return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4; }) as [number, number, number]; return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
      const contrast = (a: string, b: string) => { const [high, low] = [light(a), light(b)].sort((x, y) => y - x) as [number, number]; return (high + 0.05) / (low + 0.05); };
      for (const theme of ["orbit-light", "orbit-dark", "default-light", "default-dark", "blue-topaz-light", "blue-topaz-dark"] as const) {
        document.body.className = `theme-${theme.endsWith("-dark") ? "dark" : "light"} mod-macos`;
        document.body.style.cssText = Object.entries(themes[theme]!).map(([k, v]) => `${k}:${v}`).join(";");
        const gap = Math.round(btn.getBoundingClientRect().left - text.getBoundingClientRect().right);
        const s = getComputedStyle(btn), cs = getComputedStyle(card);
        if (gap < 8) problems.push(`${theme}: gap ${gap} < 8`);
        if (parseFloat(s.borderTopWidth) > 0) problems.push(`${theme}: a frame (${s.borderTopWidth})`);
        if (s.backgroundColor !== "rgba(0, 0, 0, 0)") problems.push(`${theme}: a ground at rest (${s.backgroundColor})`);
        if (contrast(s.color, cs.backgroundColor) < 4.5) problems.push(`${theme}: ${s.color} on ${cs.backgroundColor}`);
        if (Number(s.fontWeight) < 600) problems.push(`${theme}: weight ${s.fontWeight} < 600`);
      }
      [document.body.className, document.body.style.cssText] = before as [string, string];
      return problems;
    });
    await screen.click(await screen.at(".orbit-toast-actions > :last-child"));
    assert.deepEqual(check, []);
  } },
  { name: "messages from a view with a foot line and from elsewhere in the same window share one stack without covering each other or foot-line buttons", async run({ screen }) {
    await screen.run(stand);
    await screen.run(() => {
      const own = window as unknown as Did & { trash: number };
      own.trash = 0;
      orbit.stand("board", () => orbit.createElement(orbit.FootLine, {}, [
        orbit.sentence(["2 项任务。", "2 tasks."], {}),
        orbit.createElement("span", { style: { flex: "1 1 auto" } }),
        orbit.createElement(orbit.Button, { label: ["1 项已删除", "1 deleted"], onPress: () => { own.trash += 1; } }),
      ]), "position:fixed;inset:0;display:flex;flex-direction:column;justify-content:flex-end");
    });
    await screen.rest(60);
    await screen.run(() => {
      const own = window as unknown as Did;
      orbit.toast(orbit.grounds.get("view")!, { text: ["尚未创建；已保留草稿。", "Not created yet; draft kept."], action: { label: ["接着写", "Go on with it"], onPress: () => { own.did.push("draft"); } } });
    });
    await screen.rest(80);
    const trashHit = await screen.run(() => {
      const btn = document.querySelector<HTMLElement>(".orbit-foot-line .orbit-button")!;
      const { left, top, width, height } = btn.getBoundingClientRect();
      return btn.contains(document.elementFromPoint(left + width / 2, top + height / 2));
    });
    assert.equal(trashHit, true, "corner toast must not cover foot-line Trash button");
    await screen.click(await screen.at(".orbit-foot-line .orbit-button"));
    assert.equal(await screen.run(() => (window as unknown as { trash: number }).trash), 1);

    await screen.run(() => {
      const own = window as unknown as Did;
      orbit.toast(orbit.grounds.get("board")!, { text: ["已改为进行中", "Moved to In progress"], action: { label: ["撤销", "Undo"], onPress: () => { own.did.push("board-undo"); } } });
    });
    await screen.rest(80);
    const stacked = await screen.run(() => {
      const cornerCards = [...document.querySelectorAll<HTMLElement>('.orbit-toast[data-place="corner"] .orbit-toast-card')];
      const footCards = [...document.querySelectorAll<HTMLElement>('.orbit-toast[data-place="foot"] .orbit-toast-card')];
      const hits = cornerCards.map(card => {
        const btn = card.querySelector<HTMLElement>(".orbit-toast-actions > .orbit-button")!;
        const { left, top, width, height } = btn.getBoundingClientRect();
        return { text: btn.textContent, hit: btn.contains(document.elementFromPoint(left + width / 2, top + height / 2)) };
      });
      return { corner: cornerCards.length, foot: footCards.length, hits };
    });
    assert.deepEqual(stacked, { corner: 1, foot: 0, hits: [{ text: "撤销", hit: true }] });
    await press(screen, 1);
    await screen.rest(60);
    assert.deepEqual([await did(screen), await texts(screen)], [["board-undo"], []]);

    await screen.run(() => {
      const own = window as unknown as Did;
      orbit.toast(orbit.grounds.get("board")!, { text: ["已归档一", "Archived one"], action: { label: ["撤销", "Undo"], onPress: () => { own.did.push("foot-first"); } } });
    });
    await screen.rest(60);
    assert.equal(await screen.run(() => document.querySelectorAll('.orbit-toast[data-place="foot"] .orbit-toast-card').length), 1);
    await screen.run(() => {
      const own = window as unknown as Did;
      orbit.toast(orbit.grounds.get("view")!, { text: ["尚未创建；已保留草稿。", "Not created yet; draft kept."], action: { label: ["接着写", "Go on with it"], onPress: () => { own.did.push("draft-2"); } } });
    });
    await screen.rest(80);
    const reverse = await screen.run(() => ({
      corner: document.querySelectorAll('.orbit-toast[data-place="corner"] .orbit-toast-card').length,
      foot: document.querySelectorAll('.orbit-toast[data-place="foot"] .orbit-toast-card').length,
    }));
    assert.deepEqual(reverse, { corner: 1, foot: 0 });
    await press(screen, 1);
    await screen.rest(60);
    assert.deepEqual([await did(screen), await texts(screen)], [["draft-2"], ["已归档一"]]);
    await press(screen, 1);
    await screen.rest(60);
    assert.deepEqual([await did(screen), await texts(screen)], [["foot-first"], []]);
  } },
  { name: "a plain reply on a crowded phone waits instead of taking the Undo banner and keeps its time", async run({ screen }) {
    await screen.size(390, 780, true);
    await screen.run(stand);
    await screen.run(front);
    await screen.run(listen);
    await cover(screen, ...CORNERS);
    await screen.run(() => { orbit.toast(orbit.grounds.get("view")!, { text: ["已复制", "Copied"] }); });
    await screen.rest(60);
    assert.deepEqual([await standing(screen), await heard(screen)], [[], []]);
    await wait(screen, 10);
    await back(screen);
    await screen.rest(60);
    assert.deepEqual([(await standing(screen)).length, await heard(screen)], [1, ["已复制"]]);
    await wait(screen, 5);
    assert.deepEqual(await standing(screen), []);
  } },
  { name: "on a phone an Undo answering a press stays reachable when the open dialog has controls in every corner", async run({ screen }) {
    await screen.size(390, 780, true);
    await screen.run(stand);
    await screen.run(front);
    await cover(screen, ...CORNERS);
    await say(screen, "一");
    await screen.rest(60);
    assert.equal((await standing(screen)).length, 1);
    await tap(screen, await screen.at(".orbit-toast-actions .orbit-button"));
    assert.deepEqual(await did(screen), ["一"]);
    assert.ok(await screen.run(() => !!document.querySelector(".modal")));
  } },
  { name: "a refusal on a phone stays readable in a non-blocking banner when every corner covers a control", async run({ screen }) {
    await screen.size(390, 780, true);
    await screen.run(stand);
    await screen.run(front);
    await cover(screen, ...CORNERS);
    await screen.run(() => {
      orbit.toast(orbit.grounds.get("view")!, {
        tone: "warn", lasting: true,
        text: ["这项操作需要本人确认。请亲自点击，或用键盘确认。", "This action needs your own confirmation. Do it yourself, or confirm with the keyboard."],
      });
    });
    await screen.rest(80);
    assert.deepEqual(await screen.run(() => {
      const stack = document.querySelector<HTMLElement>('.orbit-toast[data-place="corner"]')!;
      const card = stack.querySelector<HTMLElement>(".orbit-toast-card")!;
      const rect = card.getBoundingClientRect();
      return {
        fallback: stack.hasAttribute("data-fallback"),
        waits: card.hasAttribute("data-waits"),
        visible: getComputedStyle(card).visibility,
        inside: rect.top >= 0 && rect.left >= 0 && rect.bottom <= innerHeight && rect.right <= innerWidth,
        text: card.querySelector(".orbit-toast-text")?.textContent,
      };
    }), { fallback: true, waits: false, visible: "visible", inside: true, text: "这项操作需要本人确认。请亲自点击，或用键盘确认。" });
    const under = await screen.run(() => {
      const rect = document.querySelector<HTMLElement>(".orbit-toast-card")!.getBoundingClientRect();
      const button = [...document.querySelectorAll<HTMLElement>(".modal button")].find(one => {
        const box = one.getBoundingClientRect(), x = box.left + box.width / 2, y = box.top + box.height / 2;
        return x > rect.left && x < rect.right && y > rect.top && y < rect.bottom;
      });
      if (!button) throw new Error("no covered control under the banner");
      const box = button.getBoundingClientRect();
      return { x: box.left + box.width / 2, y: box.top + box.height / 2, spot: button.textContent };
    });
    await screen.click({ x: under.x, y: under.y });
    await screen.rest(60);
    assert.ok(await screen.run((spot: string) => (window as unknown as Front).pressed.includes(spot), under.spot), `${under.spot} under the banner is still pressed`);
    await back(screen);
    await screen.rest(60);
    assert.deepEqual(await screen.run(() => {
      const stack = document.querySelector<HTMLElement>('.orbit-toast[data-place="corner"]')!;
      return [stack.hasAttribute("data-fallback"), getComputedStyle(stack.querySelector(".orbit-toast-card")!).visibility];
    }), [false, "visible"]);
    await wait(screen, 60);
  } },
  { name: "one command puts the keyboard on the Undo of the newest message from anywhere", async run({ screen }) {
    await screen.run(stand);
    await say(screen, "一");
    await screen.rest(40);
    const moved = await screen.run(() => ({ focused: orbit.focusNewestMessage(orbit.grounds.get("view")!), inside: Boolean(document.activeElement?.closest(".orbit-toast")) }));
    assert.deepEqual(moved, { focused: true, inside: true });
    await screen.key("Enter");
    await screen.rest(60);
    assert.deepEqual([await did(screen), await standing(screen)], [["一"], []]);
  } },
  { name: "a notice never covers an open popover and re-settles immediately when one opens or closes", async run({ screen }) {
    await screen.size(390, 780, true);
    await screen.run(stand);
    await screen.run(() => {
      const anchor = document.createElement("button");
      anchor.id = "popover-anchor";
      anchor.textContent = "Anchor";
      anchor.style.cssText = "position:fixed;top:16px;left:16px;width:96px;height:44px;";
      document.body.appendChild(anchor);
      const ground = orbit.grounds.get("view")!;
      orbit.toast(ground, { text: ["有一套自己的外观", "Has a look of its own"], action: { label: ["切回", "Switch"], onPress: () => {} } });
    });
    await screen.rest(80);
    const before = await screen.run(() => {
      const stack = document.querySelector<HTMLElement>('.orbit-toast[data-place="corner"]')!;
      const card = stack.querySelector<HTMLElement>(".orbit-toast-card")!;
      return { corner: stack.dataset.corner, waits: card.hasAttribute("data-waits") };
    });
    assert.equal(before.waits, false);
    assert.equal(before.corner, "below-end");
    await screen.run(() => {
      const anchor = document.getElementById("popover-anchor")!;
      const ground = orbit.grounds.get("view")!;
      const handle = orbit.popover({
        title: ["操作引导", "Guide"],
        stays: true,
        quiet: true,
        draw: () => orbit.createElement(orbit.Button, { label: ["下一步", "Next"], tone: "main", onPress: () => {} }),
      })({ at: anchor, ground, life: ground.host.life });
      (window as unknown as { __guideCard: typeof handle }).__guideCard = handle;
    });
    await screen.rest(120);
    const during = await screen.run(() => {
      const pop = document.querySelector<HTMLElement>('.orbit-layer[data-kind="popover"]')!.getBoundingClientRect();
      const card = document.querySelector<HTMLElement>(".orbit-toast-card")!;
      const waits = card.hasAttribute("data-waits");
      const toastRect = card.getBoundingClientRect();
      const overlaps = !waits && toastRect.left < pop.right && pop.left < toastRect.right && toastRect.top < pop.bottom && pop.top < toastRect.bottom;
      return { waits, overlaps, corner: document.querySelector<HTMLElement>('.orbit-toast[data-place="corner"]')?.dataset.corner };
    });
    assert.equal(during.overlaps, false, "toast must never overlap the open popover sheet: " + JSON.stringify(during));
    await screen.run(() => {
      (window as unknown as { __guideCard: { close(): void } | null }).__guideCard?.close();
    });
    await screen.rest(120);
    const after = await screen.run(() => {
      const card = document.querySelector<HTMLElement>(".orbit-toast-card")!;
      return { waits: card.hasAttribute("data-waits"), corner: document.querySelector<HTMLElement>('.orbit-toast[data-place="corner"]')?.dataset.corner };
    });
    assert.equal(after.waits, false, "closing the popover lets the toast re-settle visibly");
  } },
  { name: "a lasting notice leaves room at the end of every page and of Obsidian's settings pane for what it reaches up", async run({ screen }) {
    await screen.size(1100, 800);
    await screen.run(() => {
      const { createElement: e, Page } = orbit;
      orbit.stand("long", () => e(Page, { title: ["观鸟记录", "Bird log"] },
        e("div", { style: { height: "1600px", display: "flex", flexDirection: "column", justifyContent: "flex-end" } }, e("button", { id: "last-act", style: { height: "44px" } }, "最后一行"))), "height:760px");
    });
    await screen.rest(60);
    await screen.run(() => { orbit.toast(orbit.grounds.get("long")!, { text: ["Orbit 有一套自己的外观。", "Orbit has a look of its own."], lasting: true }); });
    await screen.rest(80);
    const room = await screen.run(() => parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--orbit-toast-room")));
    assert.ok(room >= 44, `the room follows the standing notice: ${room}`);
    const reached = await screen.run(() => {
      const body = document.querySelector<HTMLElement>(".orbit-page-body")!, card = document.querySelector<HTMLElement>(".orbit-toast-card")!.getBoundingClientRect();
      body.scrollTop = body.scrollHeight;
      const last = document.querySelector<HTMLElement>("#last-act")!.getBoundingClientRect();
      return { lastBottom: last.bottom, cardTop: card.top, scrolled: body.scrollTop, max: body.scrollHeight - body.clientHeight, padding: getComputedStyle(document.querySelector<HTMLElement>(".orbit-page")!).paddingBlockEnd };
    });
    assert.ok(reached.scrolled > 100 && reached.lastBottom <= reached.cardTop + 1, `the last row scrolls above the notice: ${JSON.stringify(reached)}`);
    const settings = await screen.run((room: number) => {
      const container = document.createElement("div");
      container.className = "modal-container";
      const content = document.createElement("div");
      content.className = "vertical-tab-content";
      content.style.cssText = "height:200px;overflow-y:auto;padding:16px;box-sizing:border-box";
      const long = document.createElement("div");
      long.style.height = "400px";
      content.append(long);
      container.append(content);
      document.body.append(container);
      const grown = content.scrollHeight;
      content.scrollTop = grown;
      const result = { grown, scrolled: content.scrollTop, room };
      container.remove();
      return result;
    }, room);
    assert.ok(settings.grown >= 400 + 32 + room - 1, `Obsidian's settings scroll goes on below the notice: ${JSON.stringify(settings)}`);
    await screen.click(await screen.at(".orbit-toast-card .orbit-unfolding-action"));
    await screen.rest(60);
    assert.equal(await screen.run(() => document.documentElement.style.getPropertyValue("--orbit-toast-room")), "", "the room goes with the notice");
  } },
  { name: "what arrives by itself waits for Orbit's first window and for Obsidian's Sync question, then stands last", async run({ screen }) {
    await screen.size(1100, 800);
    await screen.run(stand);
    await screen.run(() => {
      orbit.openDialog(orbit.grounds.get("view")!, orbit.lives.get("view")!, {
        key: "config.start", title: ["Orbit 可以用了", "Orbit is ready"], start: {}, width: "small",
        draw: () => orbit.createElement("div", { className: "orbit-setting-sheet" }, "Orbit 可以用了"),
      });
    });
    await screen.rest(120);
    await screen.run(() => { orbit.toast(orbit.grounds.get("view")!, { key: "ui.look.offer", text: ["Orbit 有一套自己的外观。", "Orbit has a look of its own."], arrives: true, action: { label: ["试试看", "Try it"], onPress: () => {} } }); });
    await screen.rest(80);
    assert.deepEqual(await standing(screen), [], "the look offer waits for the first window");
    await screen.run(() => {
      const container = document.createElement("div");
      container.className = "notice-container";
      const notice = document.createElement("div");
      notice.className = "notice";
      const button = document.createElement("button");
      button.textContent = "Only I use it";
      notice.append(button);
      container.append(notice);
      document.body.append(container);
      (window as unknown as { __question: HTMLElement }).__question = notice;
    });
    await screen.key("Escape");
    await screen.rest(200);
    assert.deepEqual(await standing(screen), [], "the first window closes and the look offer still waits for the Sync question");
    await screen.run(() => { (window as unknown as { __question: HTMLElement }).__question.remove(); });
    await screen.rest(160);
    assert.deepEqual(await texts(screen), ["Orbit 有一套自己的外观。"], "the look offer comes last, after the first window and the Sync question");
    await screen.click(await screen.at(".orbit-toast-card .orbit-unfolding-action"));
  } },
  { name: "an offer on a phone shows the cross alone, 44 px, with its name for a screen reader", async run({ screen }) {
    await screen.size(390, 844, true);
    await screen.run(stand);
    await screen.run(() => { orbit.toast(orbit.grounds.get("view")!, { key: "ui.look.offer", text: ["Orbit 有一套自己的外观。", "Orbit has a look of its own."], arrives: true, action: { label: ["试试看", "Try it"], onPress: () => {} } }); });
    await screen.rest(80);
    const cross = await screen.run(() => {
      const button = document.querySelector<HTMLElement>(".orbit-toast-card .orbit-unfolding-action")!;
      const words = button.querySelector<HTMLElement>(".orbit-unfolding-action-words")!;
      const box = button.getBoundingClientRect(), word = words.getBoundingClientRect();
      return { words: button.dataset.words, unseen: words.hasAttribute("data-unseen"), width: box.width, height: box.height, wordWidth: word.width, wordHeight: word.height, name: words.textContent?.trim() };
    });
    assert.equal(cross.words, "icon");
    assert.equal(cross.unseen, true);
    assert.ok(cross.width >= 44 && cross.height >= 44, `the cross is 44 px: ${JSON.stringify(cross)}`);
    assert.ok(cross.wordWidth <= 1 && cross.wordHeight <= 1, `the word is not drawn: ${JSON.stringify(cross)}`);
    assert.equal(cross.name, "关闭", "the cross is named for a screen reader");
    await screen.click(await screen.at(".orbit-toast-card .orbit-unfolding-action"));
  } },
];
