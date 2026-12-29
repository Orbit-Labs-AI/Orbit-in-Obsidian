import assert from "node:assert/strict";
import type { Bench } from "../gallery/bench.ts";
import type { Proof } from "../kit/prove.ts";

declare const orbit: Bench;

const mountStock = () => {
  const skip = new Set(["plane", "empty-state"]);
  orbit.stand("whole", () => orbit.stock.filter(one => !skip.has(one.declaration.id)).map(one =>
    orbit.createElement("div", { key: one.declaration.id, "data-part": one.declaration.id, style: { display: "contents" } },
      one.examples.map((example, index) => orbit.createElement("div", {
        key: one.declaration.id + index,
        style: { margin: "0 0 18px", ...example.height ? { height: example.height } : {} },
      }, orbit.createElement(orbit.component({
        id: "shown", name: ["", ""], purpose: ["", ""], role: "group", props: {}, words: {}, keys: [], states: {},
      }, ui => () => example.draw(ui.ground, ui.life)), {}))))));
};

export const contrast: readonly Proof[] = [
  { name: "forced colours (light and dark): every interactive state differs from rest, no filled stock part loses its edge or fill, and a finished task keeps its tick", async run({ screen }) {
    await screen.size(1100, 1500, false);
    await screen.run(() => {
      orbit.speak("zh");
      const { createElement: e, h, state, sentence, Button, Checkbox, EditableWord, FilterChip, Metric, PersonMark, Segmented, StateMark, Switch, UnfoldingAction } = orbit;
      const opt = [{ id: "a", label: ["甲", "A"] as const }, { id: "b", label: ["乙", "B"] as const }];
      const valA = state("a"), valEmpty = state(""), swOff = state(false), swOn = state(true), swLock = state(true), cbOff = state(false), cbOn = state(true), fcOff = state(false), fcOn = state(true), segVal = state("a");
      const skip = new Set(["plane", "empty-state"]);
      orbit.stand("whole", () => orbit.stock.filter(one => !skip.has(one.declaration.id)).map(one =>
        e("div", { key: one.declaration.id, "data-part": one.declaration.id, style: { display: "contents" } },
          one.examples.map((example, index) => e("div", {
            key: one.declaration.id + index,
            style: { margin: "0 0 18px", ...example.height ? { height: example.height } : {} },
          }, e(orbit.component({
            id: "shown", name: ["", ""], purpose: ["", ""], role: "group", props: {}, words: {}, keys: [], states: {},
          }, ui => () => example.draw(ui.ground, ui.life)), {}))))));
      orbit.stand("pairs", () => [
        e("div", { id: "pair-words" }, sentence(["{a} {b} {c} {d} {e} {f}", "{a} {b} {c} {d} {e} {f}"], {
          a: h(EditableWord, { name: ["普通", "Rest"], change: { options: opt, value: valA } }),
          b: h(EditableWord, { name: ["缺失", "Missing"], change: { options: opt, value: valEmpty }, missing: ["未设", "Unset"] }),
          c: h(EditableWord, { name: ["更改中", "Changing"], change: { options: opt, value: valA }, changing: ["同步中", "Changing"] }),
          d: h(EditableWord, { name: ["已更改", "Changed"], change: { options: opt, value: valA }, changed: ["刚改过", "Changed"] }),
          e: h(EditableWord, { name: ["锁定", "Locked"], change: { options: opt, value: valA }, locked: ["管理员", "Admin"] }),
          f: h(EditableWord, { name: ["错误", "Wrong"], change: { options: opt, value: valA }, wrong: ["格式错", "Wrong"] }),
        })),
        e("div", { id: "pair-buttons" },
          h(Button, { label: ["次要", "Quiet"], tone: "quiet", onPress: () => {} }),
          h(Button, { label: ["主要", "Main"], tone: "main", onPress: () => {} }),
          h(Button, { label: ["删除", "Delete"], tone: "danger", onPress: () => {} }),
          h(Button, { label: ["禁用主", "Blocked main"], tone: "main", blocked: ["原因", "Reason"], onPress: () => {} }),
        ),
        e("div", { id: "pair-toggles" },
          h(UnfoldingAction, { icon: "pin", label: ["置顶", "Pin"], words: "shown", pressed: false, onPress: () => {} }),
          h(UnfoldingAction, { icon: "pin", label: ["已置顶", "Pinned"], words: "shown", pressed: true, onPress: () => {} }),
          h(FilterChip, { label: ["筛选", "Filter"], on: fcOff }),
          h(FilterChip, { label: ["已选", "Active"], on: fcOn }),
          h(FilterChip, { label: ["可移", "Removable"], onRemove: () => {} }),
        ),
        e("div", { id: "pair-switch" },
          h(Switch, { label: ["关", "Off"], on: swOff }),
          h(Switch, { label: ["开", "On"], on: swOn }),
          h(Switch, { label: ["锁", "Locked"], on: swLock, locked: ["管理员", "Admin"] }),
        ),
        e("div", { id: "pair-check" },
          h(Checkbox, { label: ["未勾", "Off"], checked: cbOff }),
          h(Checkbox, { label: ["已勾", "On"], checked: cbOn }),
        ),
        e("div", { id: "pair-seg" },
          h(Segmented, { label: ["模式", "Mode"], along: "well", value: segVal, options: opt }),
        ),
        e("div", { id: "pair-people" },
          h(PersonMark, { name: "林舟", seal: true }),
          h(PersonMark, { name: "我", kind: "me", seal: true }),
        ),
        e("div", { id: "pair-done" },
          h(StateMark, { state: "done", label: ["已完成", "Done"] }),
        ),
        e("div", { id: "pair-metric" },
          h(Metric, { label: ["完成率", "Done"], value: ["60%", "60%"], share: 0.6, how: ["已完成占比", "Share done"] }),
        ),
        e("div", { id: "pair-menu" },
          h(Button, { label: ["菜单", "Menu"], onPress: orbit.menu([{ id: "one", label: ["第一项", "First"], onPress: () => {} }, { id: "two", label: ["第二项", "Second"], onPress: () => {} }]) }),
        ),
      ]);
    });
    await screen.rest(200);
    await screen.run(() => {
      const clear = (colour: string) => colour === "transparent" || /^rgba\([^,]+,[^,]+,[^,]+,\s*0\)$|\/\s*0\)$/.test(colour);
      const behind = (one: Element | null): string => { for (let at = one; at; at = at.parentElement) { const { backgroundColor } = getComputedStyle(at); if (!clear(backgroundColor)) return backgroundColor; } return "none"; };
      for (const one of document.querySelectorAll<HTMLElement>("#whole .orbit")) {
        if (!one.getClientRects().length) continue;
        const style = getComputedStyle(one);
        if (!clear(style.backgroundColor) && style.backgroundColor !== behind(one.parentElement)) one.dataset.fcFilled = "1";
      }
    });
    try {
      for (const scheme of ["light", "dark"] as const) {
        await screen.media({ "forced-colors": "active", "prefers-color-scheme": scheme });
        await screen.rest(120);
        const lost = await screen.run((scheme: string) => {
          const clear = (colour: string) => colour === "transparent" || /^rgba\([^,]+,[^,]+,[^,]+,\s*0\)$|\/\s*0\)$/.test(colour);
          const behind = (one: Element | null): string => { for (let at = one; at; at = at.parentElement) { const { backgroundColor } = getComputedStyle(at); if (!clear(backgroundColor)) return backgroundColor; } return "none"; };
          const hasEdge = (style: CSSStyleDeclaration) =>
            (["Top", "Right", "Bottom", "Left"] as const).some(side => parseFloat(style[`border${side}Width`]) > 0 && style[`border${side}Style`] !== "none" && !clear(style[`border${side}Color`]))
            || (style.outlineStyle !== "none" && parseFloat(style.outlineWidth) > 0)
            || style.textDecorationLine.includes("underline");
          const out: string[] = [];
          for (const one of document.querySelectorAll<HTMLElement>('#whole .orbit[data-fc-filled="1"]')) {
            if (!one.getClientRects().length) continue;
            const style = getComputedStyle(one);
            const filled = !clear(style.backgroundColor) && style.backgroundColor !== behind(one.parentElement);
            if (!filled && !hasEdge(style)) {
              const part = (one.closest("[data-part]") as HTMLElement | null)?.dataset.part ?? "";
              out.push(`${scheme}: ${part} · ${one.className.toString().replace("orbit ", "").slice(0, 60)}`);
            }
          }
          return [...new Set(out)];
        }, scheme);
        assert.deepEqual(lost, []);
        const checks = await screen.run(() => {
          const sig = (el: Element | null) => {
            if (!el) return "MISSING";
            const s = getComputedStyle(el);
            return [s.color, s.backgroundColor, s.borderTopWidth, s.borderTopStyle, s.borderTopColor, s.outlineWidth, s.outlineStyle, s.outlineColor, s.textDecorationLine, s.textDecorationStyle, s.fontWeight].join("|");
          };
          const words = [...document.querySelectorAll("#pair-words .orbit-editable-word")].map(sig);
          const buttons = [...document.querySelectorAll("#pair-buttons .orbit-button")].map(sig);
          const toggles = [...document.querySelectorAll("#pair-toggles > *")].map(sig);
          const switchTracks = [...document.querySelectorAll("#pair-switch .orbit-switch-track")].map(sig);
          const switchThumbs = [...document.querySelectorAll("#pair-switch .orbit-switch-thumb")].map(el => `${sig(el)}|${getComputedStyle(el).transform}`);
          const checkBoxes = [...document.querySelectorAll("#pair-check .orbit-checkbox-box")].map(sig);
          const segOpts = [...document.querySelectorAll("#pair-seg .orbit-segmented-option")].map(sig);
          const seals = [...document.querySelectorAll("#pair-people .orbit-person-mark-seal")].map(sig);
          const doneFull = getComputedStyle(document.querySelector("#pair-done .orbit-state-mark-full")!).fill;
          const doneCut = getComputedStyle(document.querySelector("#pair-done .orbit-state-mark-cut")!).stroke;
          return { words, buttons, toggles, switchTracks, switchThumbs, checkBoxes, segOpts, seals, doneFull, doneCut };
        });
        assert.equal(new Set(checks.words).size, 6, `${scheme} words: ${JSON.stringify(checks.words)}`);
        assert.equal(new Set(checks.buttons).size, 4, `${scheme} buttons: ${JSON.stringify(checks.buttons)}`);
        assert.notEqual(checks.toggles[0], checks.toggles[1], `${scheme} unfolding-action rest vs pressed`);
        assert.equal(new Set(checks.toggles.slice(2)).size, 3, `${scheme} filter-chip rest/on/removable: ${JSON.stringify(checks.toggles.slice(2))}`);
        assert.equal(new Set(checks.switchTracks).size, 3, `${scheme} switch tracks`);
        assert.equal(new Set(checks.switchThumbs).size, 3, `${scheme} switch thumbs`);
        assert.notEqual(checks.checkBoxes[0], checks.checkBoxes[1], `${scheme} checkbox off vs on`);
        assert.notEqual(checks.segOpts[0], checks.segOpts[1], `${scheme} segmented checked vs unchecked`);
        assert.notEqual(checks.seals[0], checks.seals[1], `${scheme} person seal other vs me`);
        assert.notEqual(checks.doneFull, checks.doneCut, `${scheme} done tick fill vs cut: ${checks.doneFull} vs ${checks.doneCut}`);
        await screen.click(await screen.at("#pair-menu button"));
        await screen.rest(80);
        await screen.key("ArrowDown");
        await screen.rest(60);
        const menuLines = await screen.run(() => [...document.querySelectorAll(".orbit-menu-line")].map(el => {
          const s = getComputedStyle(el);
          return [s.color, s.backgroundColor, s.outlineWidth, s.outlineStyle, s.outlineColor].join("|");
        }));
        assert.equal(menuLines.length, 2, `${scheme} menu lines`);
        assert.notEqual(menuLines[0], menuLines[1], `${scheme} menu active vs rest: ${JSON.stringify(menuLines)}`);
        await screen.key("Escape");
        await screen.rest(60);
      }
    } finally {
      await screen.media({ "forced-colors": "none", "prefers-color-scheme": "light" });
    }
  } },
  { name: "wide scroll bars (12 px) at 1536, 1280 and 911 px add no new layout faults", async run({ screen }) {
    const measure = () => screen.run(() => {
      const box = document.querySelector<HTMLElement>("#whole")!, edge = box.getBoundingClientRect(), page = getComputedStyle(document.body).getPropertyValue("--background-primary");
      return [...new Set(orbit.faults(box, { edge: { left: edge.left - 14, right: edge.right + 12 }, page, aside: ".orbit-table-view, .orbit-columns-tabs" }).wrong)];
    });
    try {
      for (const [width, height, scale] of [[1536, 864, 1.25], [1280, 720, 1.5], [911, 512, 1.5]] as const) {
        await screen.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: scale, mobile: false });
        await screen.run(() => {
          document.querySelector("#wide-scrollbars")?.remove();
          document.body.classList.remove("styled-scrollbars");
          orbit.clear();
          orbit.speak("zh");
        });
        await screen.run(mountStock);
        await screen.rest(120);
        const before = await measure();
        await screen.run(() => {
          const style = Object.assign(document.createElement("style"), { id: "wide-scrollbars", textContent: "::-webkit-scrollbar { width: 12px; height: 12px; } ::-webkit-scrollbar-thumb { background: gray; }" });
          document.head.append(style);
          document.body.classList.add("styled-scrollbars");
        });
        await screen.rest(120);
        const after = await measure();
        assert.deepEqual(after.filter(one => !before.includes(one)), [], `${width}x${height}@${scale}`);
      }
    } finally {
      await screen.run(() => { document.querySelector("#wide-scrollbars")?.remove(); document.body.classList.remove("styled-scrollbars"); });
      await screen.send("Emulation.clearDeviceMetricsOverride", {});
    }
  } },
];
