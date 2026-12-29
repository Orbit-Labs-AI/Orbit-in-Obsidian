import assert from "node:assert/strict";
import type { Bench } from "../gallery/bench.ts";
import type { Proof } from "../kit/prove.ts";

declare const orbit: Bench;

export const pages: readonly Proof[] = [
  { name: "the main search starts focused, stays open on blur, and Escape only clears the query", async run({ screen }) {
    await screen.run(() => {
      const { createElement: e, Page, state } = orbit, query = state("");
      orbit.stand("search", () => e(Page, { title: ["搜索", "Search"], find: { label: ["搜索笔记", "Search notes"], value: query, stays: true } }), "width:900px;height:300px");
    });
    await screen.rest();
    const look = () => screen.run(() => {
      const field = document.querySelector<HTMLInputElement>(".orbit-page-find input")!;
      return [document.activeElement === field, field.value, field.getBoundingClientRect().width];
    });
    assert.deepEqual(await look(), [true, "", 208]);
    await screen.type("notes");
    await screen.key("Escape");
    await screen.key("Escape");
    assert.deepEqual(await look(), [true, "", 208]);
    await screen.run(() => (document.activeElement as HTMLElement).blur());
    await screen.run(async () => { await Promise.all(document.querySelector(".orbit-page-field")!.getAnimations().map(one => one.finished)); });
    assert.deepEqual(await look(), [false, "", 208]);
  } },
  { name: "a heading that is cut is a stop for the keys and says its whole name there; one that has room is none", async run({ screen }) {
    const name = "一个很长的名称".repeat(5), at = () => screen.run(() => [document.activeElement!.tagName, ...[...document.querySelectorAll(".orbit-layer")].map(one => one.textContent)]);
    await screen.run((name: string) => {
      const { createElement: e, Page, state } = orbit, wide = state(500);
      Object.assign(window, { wide });
      orbit.stand("view", () => e("div", { style: { inlineSize: `${wide.value}px`, blockSize: "300px" } }, e(Page, { title: [name, name], act: { label: ["新建", "New"], onPress: () => {} } })));
    }, name);
    await screen.rest(60);
    await screen.key("Tab");
    await screen.rest(160);
    assert.deepEqual(await at(), ["H2", name]);
    await screen.key("Tab");
    await screen.rest(160);
    assert.deepEqual(await at(), ["BUTTON"]);
    await screen.size(2200, 800);
    await screen.run(() => { (window as unknown as { wide: { value: number } }).wide.value = 2200; });
    await screen.rest(60);
    await screen.key("Shift+Tab");
    assert.notEqual((await at())[0], "H2");
  } },
  { name: "the last line of a page stays above Obsidian's floating bottom bar at 360 by 760 and after switching views", async run({ screen }) {
    await screen.size(360, 760);
    await screen.run(() => {
      document.body.style.setProperty("--view-bottom-spacing", "48px");
      const nav = document.createElement("div");
      nav.className = "mobile-navbar";
      nav.style.cssText = "position:fixed;left:12px;right:12px;top:676px;height:52px;z-index:20;background:#222;";
      const tabs = document.createElement("div");
      tabs.className = "mobile-navbar-tabs-number";
      tabs.style.cssText = "width:100%;height:100%;";
      nav.append(tabs);
      document.body.append(nav);
      const { createElement: e, Button, FootLine, Page, state } = orbit, mode = state<"today" | "list">("list");
      Object.assign(window, { mode, nav });
      orbit.stand("view", () => e(Page, {
        title: ["看板", "Board"],
        foot: e(FootLine, {}, mode.value === "today"
          ? e("span", {}, "1 项在今天的页面上")
          : e(Button, { label: ["显示已完成的", "Show finished ones"], onPress: () => {} })),
      }, e("div", {}, "Tasks")), "width:360px;height:760px");
    });
    const probe = () => screen.run(() => {
      const btn = [...document.querySelectorAll<HTMLElement>(".orbit-page-foot button")].find(el => el.innerText.includes("显示已完成的"));
      const nav = document.querySelector<HTMLElement>(".mobile-navbar")!;
      if (!btn) return null;
      const r = btn.getBoundingClientRect(), nr = nav.getBoundingClientRect();
      const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      const bottom = document.elementFromPoint(r.left + r.width / 2, r.bottom - 1);
      return { btnBottom: Math.round(r.bottom), navTop: Math.round(nr.top), centerOk: btn.contains(top), bottomOk: btn.contains(bottom), hit: top?.className ?? top?.tagName ?? null };
    });
    await screen.rest(80);
    const first = await probe();
    assert.ok(first && first.centerOk && first.bottomOk && first.btnBottom <= first.navTop, "first check covered: " + JSON.stringify(first));
    await screen.run(() => { (window as unknown as { mode: { value: string } }).mode.value = "today"; });
    await screen.rest(60);
    await screen.run(() => { (window as unknown as { mode: { value: string } }).mode.value = "list"; });
    await screen.rest(80);
    const second = await probe();
    assert.ok(second && second.centerOk && second.bottomOk && second.btnBottom <= second.navTop, "after Today->List covered: " + JSON.stringify(second));
    await screen.run(() => { (window as unknown as { nav: HTMLElement }).nav.style.top = "630px"; });
    await screen.rest(80);
    const raised = await probe();
    assert.ok(raised && raised.centerOk && raised.btnBottom <= raised.navTop, "after navbar moved up covered: " + JSON.stringify(raised));
    await screen.run(() => {
      const nav = (window as unknown as { nav: HTMLElement }).nav;
      nav.style.display = "none";
    });
    await screen.rest(80);
    const hidden = await screen.run(() => document.querySelector<HTMLElement>(".orbit-page")!.style.getPropertyValue("--orbit-page-bottom"));
    assert.equal(hidden, "0px");
    await screen.run(() => {
      (window as unknown as { nav: HTMLElement }).nav.remove();
      document.body.style.removeProperty("--view-bottom-spacing");
    });
  } },
];
