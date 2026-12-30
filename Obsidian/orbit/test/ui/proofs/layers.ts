import assert from "node:assert/strict";
import { composes, moves, strays } from "../checks.ts";
import type { Bench } from "../gallery/bench.ts";
import type { Proof } from "../kit/prove.ts";

declare const orbit: Bench;
const open = (selector: string) => document.querySelector(selector) !== null;
const active = () => { const element = document.activeElement as HTMLElement | null; return element?.id || element?.className || element?.tagName; };

/** A button that opens a popover, which holds a button that opens another one and one that opens a dialog. */
const nest = () => {
  orbit.stand("nest", (ground, life) => orbit.createElement("button", { id: "first", onClick: (event: Event) => {
    const outer = event.currentTarget as Element;
    if (document.querySelector(".outer")) return;
    orbit.openLayer(ground, life, { kind: "popover", anchor: outer, draw: () => orbit.createElement("div", { class: "outer" },
      orbit.createElement("button", { id: "second", onClick: (event: Event) => { orbit.openLayer(ground, life, { kind: "popover", anchor: event.currentTarget as Element, draw: () => orbit.createElement("div", { class: "inner" }, orbit.createElement("button", { id: "third" }, "third")) }); } }, "second")) });
  } }, "first"), "padding:20px");
  orbit.box("aside", "position:absolute;left:500px;top:300px").append(Object.assign(document.createElement("button"), { id: "aside-button", textContent: "aside", onclick: () => { document.title = "aside pressed"; } }));
};

export const layers: readonly Proof[] = [
  { name: "an outside press applies the ticks with that gesture, a refusal keeps the slip and Escape cancels", async run({ screen }) {
    await screen.run(nest);
    await screen.run(() => {
      const anchor = document.querySelector<HTMLElement>("#first")!;
      orbit.openLayer(orbit.grounds.get("nest")!, orbit.lives.get("nest")!, {
        kind: "popover", anchor, draw: () => orbit.createElement("p", { id: "ticks" }, "three ticks"),
        holds: (_go, reason, event) => {
          if (reason !== "outside") return false;
          anchor.dataset.applied = event?.type;
          document.querySelector("#ticks")!.textContent = "Locked";
          return true;
        },
      });
    });
    await screen.click(await screen.at("#aside-button"));
    assert.deepEqual(await screen.run(() => [document.querySelector<HTMLElement>("#first")!.dataset.applied, document.querySelector("#ticks")?.textContent]), ["pointerdown", "Locked"]);
    await screen.run(() => { delete document.querySelector<HTMLElement>("#first")!.dataset.applied; });
    await screen.key("Escape");
    assert.equal(await screen.run(open, "#ticks"), false);
    assert.equal(await screen.run(open, "#first[data-applied]"), false);
  } },
  { name: "a replacement popover still listens for outside presses", async run({ screen }) {
    await screen.run(nest);
    await screen.click(await screen.at("#first"));
    await screen.run(() => {
      orbit.openLayer(orbit.grounds.get("nest")!, orbit.lives.get("nest")!, {
        kind: "popover", anchor: document.querySelector("#aside-button")!, draw: () => "replacement",
      });
    });
    assert.equal(await screen.run(open, ".outer"), false);
    assert.equal(await screen.run(open, ".orbit-layer"), true);
    await screen.click({ x: 260, y: 240 });
    await screen.rest(50);
    assert.equal(await screen.run(open, ".orbit-layer"), false);
  } },
  { name: "an anchored layer follows an anchor that moves without resizing or scrolling, and stays within horizontal room", async run({ screen }) {
    await screen.run(() => {
      orbit.stand("shift", (ground, life) => orbit.createElement("button", {
        id: "mover", style: { position: "relative", left: "0px" },
        onClick: (event: Event) => {
          orbit.openLayer(ground, life, {
            kind: "popover", anchor: event.currentTarget as Element,
            draw: () => orbit.createElement("div", { class: "shifted", style: { width: "220px", height: "40px" } }, "x"),
          });
        },
      }, "mover"), "padding:20px");
    });
    const gap = () => {
      const layer = document.querySelector(".orbit-layer")!.getBoundingClientRect();
      const anchor = document.querySelector("#mover")!.getBoundingClientRect();
      return { dx: Math.round(layer.left - anchor.left), right: Math.round(layer.right), width: window.innerWidth };
    };
    await screen.click(await screen.at("#mover"));
    await screen.rest(60);
    assert.equal((await screen.run(gap)).dx, 0);
    await screen.run(() => { document.querySelector<HTMLElement>("#mover")!.style.transform = "translateX(170px)"; });
    await screen.rest(120);
    assert.equal((await screen.run(gap)).dx, 0, "follows horizontal transform");
    await screen.run(() => { document.querySelector<HTMLElement>("#mover")!.style.transform = "translateX(980px)"; });
    await screen.rest(120);
    const edge = await screen.run(gap);
    assert.ok(edge.right <= edge.width - 8, `stays inside right edge: ${JSON.stringify(edge)}`);
  } },
  { name: "a fading layer and its timer end immediately when its owner ends", async run({ screen }) {
    await screen.run(() => {
      const style = document.createElement("style");
      style.id = "fade-user-style";
      style.textContent = "@keyframes orbit-test-fade { from { opacity: 1 } to { opacity: 0 } } @layer orbit.user { .orbit-layer[data-leaving] { animation: orbit-test-fade 220ms linear forwards; } }";
      document.head.append(style);
      orbit.stand("fader", (ground, life) => orbit.createElement("button", {
        id: "open-fade",
        onClick: () => { orbit.openLayer(ground, life, { kind: "popover", anchor: document.querySelector("#open-fade")!, draw: () => orbit.createElement("div", { class: "fading" }, "fade") }); },
      }, "open"), "padding:20px");
    });
    await screen.click(await screen.at("#open-fade"));
    await screen.rest(40);
    const immediate = await screen.run(() => {
      document.querySelector<HTMLElement>("#open-fade")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      // Trigger escape via clicking outside so layer starts fading, then end owner immediately.
      const layer = document.querySelector(".orbit-layer")!;
      if (!layer.hasAttribute("data-leaving")) document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, clientX: 500, clientY: 500 }));
      const whileFading = [document.querySelectorAll(".orbit-layer").length, orbit.waiting.size];
      orbit.lives.get("fader")!.end();
      const afterEnd = [document.querySelectorAll(".orbit-layer").length, orbit.waiting.size];
      document.querySelector("#fade-user-style")?.remove();
      return { whileFading, afterEnd };
    });
    assert.deepEqual(immediate.whileFading, [1, 1], "layer was actually fading with a fallback timer");
    assert.deepEqual(immediate.afterEnd, [0, 0], "ending owner clears fading layer and timer synchronously");
  } },
  { name: "a layer that moved to a second popout closes with its new window, not the old one", async run({ screen, popout }) {
    const first = await popout();
    await screen.run(() => { Object.assign(window, { winA: (window as unknown as { other: Window }).other, closedReasons: [] as string[] }); });
    const second = await popout();
    try {
      await screen.run(() => {
        const { winA, other: winB, closedReasons } = window as unknown as { winA: Window; other: Window; closedReasons: string[] };
        orbit.stand("travel", (ground, life) => orbit.createElement("button", {
          id: "travel-btn",
          onClick: () => {
            orbit.openLayer(ground, life, {
              kind: "popover", anchor: winA.document.querySelector("#travel-btn") ?? winB.document.querySelector("#travel-btn")!,
              onClose: reason => { closedReasons.push(reason); },
              draw: () => orbit.createElement("div", { class: "traveling" }, "hi"),
            });
          },
        }, "open"), "padding:20px", winA.document);
        winA.document.querySelector<HTMLElement>("#travel-btn")!.click();
        orbit.stage(winB.document).append(winA.document.querySelector("#travel")!);
      });
      await second.rest(80);
      assert.deepEqual([await first.run(open, ".traveling"), await second.run(open, ".traveling")], [false, true], "layer moved from first to second popout");
      await screen.run(() => { (window as unknown as { winA: Window }).winA.close(); });
      await second.rest(120);
      assert.deepEqual([await second.run(open, ".traveling"), await screen.run(() => (window as unknown as { closedReasons: string[] }).closedReasons)], [true, []], "closing origin popout keeps layer alive in target");
      await screen.run(() => { (window as unknown as { other: Window }).other.close(); });
      await screen.rest(120);
      assert.deepEqual([await screen.run(() => document.querySelectorAll(".orbit-layer").length), await screen.run(() => (window as unknown as { closedReasons: string[] }).closedReasons)], [0, ["window"]]);
    } finally {
      await screen.run(() => { const w = window as unknown as { winA?: Window; closedReasons?: string[] }; w.winA?.close(); delete w.winA; delete w.closedReasons; });
    }
  } },
  { name: "replacing the sole popover keeps working for nested layers and window close", async run({ screen, popout }) {
    const other = await popout();
    await screen.run(() => {
      const target = (window as unknown as { other: Window }).other.document;
      const closed: string[] = [];
      Object.assign(window, { replaceClosed: closed });
      orbit.stand("rep", (ground, life) => orbit.createElement("div", null,
        orbit.createElement("button", { id: "r1", onClick: (event: Event) => { orbit.openLayer(ground, life, { kind: "popover", anchor: event.currentTarget as Element, onClose: r => { closed.push("first:" + r); }, draw: () => orbit.createElement("div", { class: "rep-1" }, "one") }); } }, "one"),
        orbit.createElement("button", { id: "r2", onClick: (event: Event) => {
          orbit.openLayer(ground, life, {
            kind: "popover", anchor: event.currentTarget as Element, onClose: r => { closed.push("second:" + r); },
            draw: () => orbit.createElement("button", { id: "r3", onClick: (inner: Event) => { orbit.openLayer(ground, life, { kind: "popover", anchor: inner.currentTarget as Element, onClose: r => { closed.push("third:" + r); }, draw: () => orbit.createElement("div", { class: "rep-3" }, "three") }); } }, "two"),
          });
        } }, "two"),
      ), "padding:20px", target);
    });
    await other.click(await other.at("#r1"));
    await other.run(() => { document.querySelector<HTMLElement>("#r2")!.click(); });
    await other.click(await other.at("#r3"));
    assert.equal(await other.run(open, ".rep-3"), true);
    await screen.run(() => { (window as unknown as { other: Window }).other.close(); });
    await screen.rest(120);
    const closed = await screen.run(() => { const w = window as unknown as { replaceClosed?: string[] }; const out = w.replaceClosed ?? []; delete w.replaceClosed; return out; });
    assert.deepEqual(closed, ["first:replaced", "third:window", "second:window"]);
  } },
  { name: "an open menu moves with its anchor instead of staying in the original window", async run({ screen, popout }) {
    await screen.run(nest);
    const other = await popout();
    await screen.run(() => {
      orbit.openLayer(orbit.grounds.get("nest")!, orbit.lives.get("nest")!, {
        kind: "menu", anchor: document.querySelector("#first")!, draw: () => "choices", beside: true,
      });
      const target = (window as unknown as { other: Window }).other.document;
      orbit.stage(target).append(document.querySelector("#nest")!);
    });
    await other.rest(100);
    const selector = ".orbit-layer[data-kind=menu]";
    assert.deepEqual([await screen.run(open, selector), await other.run(open, selector)], [false, true]);
  } },
  { name: "Escape closes one layer at a time, the newest first, and the focus goes back where it came from", async run({ screen }) {
    await screen.run(nest);
    await screen.click(await screen.at("#first"));
    assert.equal(await screen.run(active), "second", "a popover takes the focus");
    await screen.key("Enter");
    assert.equal(await screen.run(active), "third");
    await screen.key("Escape");
    assert.deepEqual([await screen.run(open, ".inner"), await screen.run(open, ".outer"), await screen.run(active)], [false, true, "second"]);
    await screen.key("Escape");
    assert.deepEqual([await screen.run(open, ".outer"), await screen.run(active)], [false, "first"]);
  } },
  { name: "a press outside closes what does not hold it and still does what it was meant for", async run({ screen }) {
    await screen.run(nest);
    await screen.click(await screen.at("#first"));
    await screen.click(await screen.at("#second"));
    await screen.click(await screen.at(".outer"));
    assert.deepEqual([await screen.run(open, ".inner"), await screen.run(open, ".outer")], [true, true], "a press on its own anchor leaves it open");
    await screen.run(() => { document.querySelector<HTMLElement>(".outer")!.style.padding = "30px"; });
    await screen.rest(50);
    const corner = await screen.run(() => { const at = document.querySelector(".outer")!.getBoundingClientRect(); return { x: at.left + 5, y: at.top + 5 }; });
    await screen.click(corner);
    assert.deepEqual([await screen.run(open, ".inner"), await screen.run(open, ".outer")], [false, true]);
    await screen.click(await screen.at("#aside-button"));
    assert.deepEqual([await screen.run(open, ".outer"), await screen.run(() => document.title)], [false, "aside pressed"]);
  } },
  { name: "a card that stays is still there after a press, a menu and Tab elsewhere, and goes with Escape from inside", async run({ screen }) {
    await screen.run(() => {
      orbit.stand("tour", (ground, life) => orbit.createElement("button", { id: "place", onClick: (event: Event) => {
        orbit.popover({ title: ["看板", "The board"], stays: true, onClose: reason => { document.title = reason; }, draw: close => orbit.createElement("button", { id: "next", onClick: close }, "next") })({ at: event.currentTarget as Element, ground, life });
      } }, "place"), "padding:20px");
      orbit.stand("tried", (ground, life) => [
        orbit.createElement("input", { id: "tried-field" }),
        orbit.createElement("button", { id: "tried-menu", onClick: (event: Event) => { orbit.openLayer(ground, life, { kind: "popover", anchor: event.currentTarget as Element, draw: () => orbit.createElement("div", { class: "tried" }, "tried") }); } }, "menu"),
      ], "position:absolute;left:500px;top:300px");
    });
    await screen.click(await screen.at("#place"));
    assert.deepEqual([await screen.run(open, "[role=dialog] #next"), await screen.run(active)], [true, "next"]);
    await screen.click(await screen.at("#tried-field"));
    await screen.key("Escape");
    assert.deepEqual([await screen.run(open, "#next"), await screen.run(active)], [true, "tried-field"], "Escape belongs to the place that is tried");
    await screen.click(await screen.at("#tried-menu"));
    assert.deepEqual([await screen.run(open, ".tried"), await screen.run(open, "#next")], [true, true], "what opens elsewhere does not replace it");
    await screen.key("Escape");
    assert.deepEqual([await screen.run(open, ".tried"), await screen.run(open, "#next")], [false, true]);
    await screen.run(() => { document.querySelector<HTMLElement>("#next")!.focus(); });
    await screen.key("Tab");
    await screen.key("Tab");
    assert.equal(await screen.run(open, "#next"), true, "Tab goes on past the card");
    await screen.run(() => { document.querySelector<HTMLElement>("#next")!.focus(); });
    await screen.key("Escape");
    assert.deepEqual([await screen.run(open, "#next"), await screen.run(() => document.title)], [false, "escape"]);
  } },
  { name: "what the program puts above ours counts as inside", async run({ screen }) {
    await screen.run(nest);
    await screen.click(await screen.at("#first"));
    await screen.run(() => { const list = orbit.box("suggestions", "position:fixed;left:300px;top:300px;z-index:999"); list.classList.add("above-ours", "suggestion-container"); list.textContent = "a suggestion of Obsidian"; });
    await screen.click(await screen.at("#suggestions"));
    assert.equal(await screen.run(open, ".outer"), true);
  } },
  { name: "a layer follows its anchor, turns to the other side at the edge, and closes when the anchor is gone or scrolled away", async run({ screen }) {
    await screen.run(() => {
      orbit.stand("scroll", (ground, life) => orbit.createElement("div", { id: "scroller", style: { height: "200px", overflow: "auto" } }, orbit.createElement("div", { style: { height: "150px" } }),
        orbit.createElement("button", { id: "anchor", onClick: (event: Event) => { orbit.openLayer(ground, life, { kind: "popover", anchor: event.currentTarget as Element, draw: () => orbit.createElement("div", { class: "follows", style: { height: "120px", width: "160px" } }, orbit.createElement("input", { id: "editing" })) }); } }, "anchor"),
        orbit.createElement("div", { style: { height: "900px" } })), "position:absolute;left:0;top:0;width:400px");
    });
    const gap = () => { const layer = document.querySelector(".orbit-layer")!.getBoundingClientRect(), anchor = document.querySelector("#anchor")!.getBoundingClientRect(); return Math.round(layer.top - anchor.bottom); };
    await screen.click(await screen.at("#anchor"));
    await screen.rest(50);
    assert.equal(await screen.run(gap), 4);
    await screen.run(() => { document.querySelector("#scroller")!.scrollTop = 60; });
    await screen.rest(80);
    assert.equal(await screen.run(gap), 4, "it moves with the anchor");
    await screen.run(() => { document.querySelector("#scroller")!.scrollTop = 600; });
    await screen.rest(150);
    assert.equal(await screen.run(open, ".follows"), false, "scrolled away");
    await screen.size(844, 390);
    const edit = async () => {
      await screen.run(() => {
        const scroller = document.querySelector<HTMLElement>("#scroller")!;
        scroller.style.height = "200px";
        scroller.scrollTop = 0;
      });
      await screen.click(await screen.at("#anchor"));
      await screen.run(() => {
        document.querySelector<HTMLInputElement>("#editing")!.focus();
        document.documentElement.style.setProperty("--keyboard-height", "200px");
        document.querySelector<HTMLElement>("#scroller")!.style.height = "80px";
        window.dispatchEvent(new Event("keyboardDidShow"));
      });
      await screen.rest(150);
      assert.equal(await screen.run(() => document.activeElement?.id), "editing", "the landscape keyboard hides the anchor, not the editor");
    };
    await edit();
    await screen.run(() => document.querySelector<HTMLInputElement>("#editing")!.blur());
    await screen.rest(150);
    assert.equal(await screen.run(open, ".follows"), false, "focus left the editor with its anchor still hidden");
    await edit();
    await screen.run(() => { document.querySelector("#anchor")!.remove(); document.querySelector("#scroller")!.dispatchEvent(new Event("scroll")); });
    await screen.rest(150);
    assert.equal(await screen.run(open, ".follows"), false, "gone");
  } },
  { name: "a layer at a spot, as after a right click, stands there and moves with its anchor", async run({ screen }) {
    await screen.run(() => { orbit.stand("row", () => orbit.createElement("div", { id: "long-row", style: { height: "60px", width: "600px" } }, "a row"), "position:absolute;left:0;top:0"); });
    const at = () => screen.run(() => { const { left, top } = document.querySelector(".orbit-layer")!.getBoundingClientRect(); return [Math.round(left), Math.round(top)]; });
    await screen.run(() => { orbit.openLayer(orbit.grounds.get("row")!, orbit.lives.get("row")!, { kind: "menu", anchor: document.querySelector("#long-row")!, spot: { x: 300, y: 25 }, draw: () => "choices" }); });
    assert.deepEqual(await at(), [300, 29]);
    await screen.run(() => { document.querySelector<HTMLElement>("#row")!.style.top = "100px"; });
    await screen.rest(100);
    assert.deepEqual(await at(), [300, 129]);
    await screen.key("Escape");
  } },
  { name: "what belongs to the program outlives the view that opened it and ends when the program lets go", async run({ screen }) {
    const layers = () => screen.run(() => document.querySelectorAll(".orbit-layer").length);
    await screen.run(() => {
      const mounted = orbit.stand("short", () => null), { host } = orbit;
      Object.assign(window, { lent: new orbit.Life(host.home) });
      orbit.openLayer(host.home, (window as unknown as { lent: InstanceType<typeof orbit.Life> }).lent, { kind: "message", draw: () => "kept" });
      mounted.end();
    });
    assert.equal(await layers(), 1);
    await screen.run(() => { (window as unknown as { lent: InstanceType<typeof orbit.Life> }).lent.end(); });
    assert.equal(await layers(), 0);
  } },
  { name: "an interactive slip flips over a low anchor and becomes a sheet only when the room narrows", async run({ screen }) {
    await screen.size(640, 500);
    await screen.run(() => {
      orbit.stand("slip", () => orbit.createElement("button", { id: "date" }, "Date"), "position:absolute;top:320px");
      orbit.openLayer(orbit.grounds.get("slip")!, orbit.lives.get("slip")!, {
        kind: "popover", anchor: document.getElementById("date")!,
        draw: () => orbit.createElement("button", { style: { height: "540px" } }, "Today"),
      });
    });
    const position = () => screen.run(() => {
      const el = document.querySelector<HTMLElement>(".orbit-layer")!;
      const edge = el.dataset.stands === "sheet" ? innerHeight : document.getElementById("date")!.getBoundingClientRect().top - 4;
      return [el.dataset.stands, el.dataset.side ?? "", Math.abs(el.getBoundingClientRect().bottom - edge) <= 1, el.scrollHeight > el.clientHeight];
    });
    await screen.rest();
    assert.deepEqual(await position(), ["beside", "above", true, true]);
    await screen.size(509, 500);
    await screen.rest();
    assert.deepEqual(await position(), ["sheet", "", true, true]);
    await screen.size(510, 500);
    await screen.rest();
    assert.deepEqual(await position(), ["beside", "above", true, true]);
  } },
  { name: "the inline picker scrolls above the caret and leaves the keyboard and the writing focus alone", async run({ screen }) {
    await screen.size(390, 700, true);
    await screen.run(() => {
      orbit.stand("write", () => orbit.createElement("textarea", {
        id: "compose", style: { height: "240px", lineHeight: "20px", padding: "0", border: "0" }, value: "\n".repeat(8) + "@",
      }), "position:absolute;top:60px");
      const anchor = document.querySelector<HTMLTextAreaElement>("#compose")!;
      anchor.focus();
      anchor.setSelectionRange(anchor.value.length, anchor.value.length);
      document.body.style.setProperty("--keyboard-height", "360px");
      const value = orbit.state("");
      orbit.openLayer(orbit.grounds.get("write")!, orbit.lives.get("write")!, {
        kind: "popover", anchor, beside: true,
        draw: () => orbit.h(orbit.Picker, { label: ["人", "People"], kind: "people", workspace: "team", inline: true, value,
          options: Array.from({ length: 12 }, (_, i) => ({ id: String(i), label: [String(i), String(i)] as const })),
        }),
      });
    });
    await screen.rest();
    const result = await screen.run(() => {
      const box = document.querySelector<HTMLElement>(".orbit-picker-list-listbox")!;
      const row = box.querySelector<HTMLElement>('[role="option"]')!;
      const layer = box.closest<HTMLElement>(".orbit-layer")!;
      const { top, bottom } = box.getBoundingClientRect();
      const caret = orbit.caretRectOf(window, document.getElementById("compose")!);
      document.body.style.removeProperty("--keyboard-height");
      return {
        side: layer.dataset.side, inside: top >= 8 && bottom < caret.top,
        listScrolls: box.clientHeight > 100 && box.clientHeight < box.scrollHeight,
        layerScrolls: layer.scrollHeight > layer.clientHeight + 1, touch: row.offsetHeight >= 44, focus: document.activeElement?.id,
      };
    });
    assert.deepEqual(result, { side: "above", inside: true, listScrolls: true, layerScrolls: false, touch: true, focus: "compose" });
  } },
  { name: "layers stay inside what can be seen, also when the seen part is smaller than the page, as above a keyboard", async run({ screen }) {
    await screen.size(390, 700, true);
    await screen.run(() => {
      orbit.stand("low", (ground, life) => orbit.createElement("button", { id: "low-anchor", onClick: (event: Event) => { orbit.openLayer(ground, life, { kind: "popover", anchor: event.currentTarget as Element, draw: () => orbit.createElement("div", { style: { height: "260px", width: "200px" } }, "x") }); } }, "anchor"), "position:absolute;left:20px;top:300px");
    });
    await screen.run(() => {
      const seen = { offsetLeft: 0, offsetTop: 0, width: 390, height: 360 };
      for (const [name, value] of Object.entries(seen)) Object.defineProperty(window.visualViewport, name, { configurable: true, get: () => value });
      window.visualViewport!.dispatchEvent(new Event("resize"));
    });
    await screen.run(() => document.querySelector<HTMLElement>("#low-anchor")!.click());
    await screen.rest(80);
    const at = await screen.run(() => { const { top, bottom } = document.querySelector(".orbit-layer")!.getBoundingClientRect(); return { top, bottom }; });
    assert.ok(at.top >= 8 && at.bottom <= 352, JSON.stringify(at));
    await screen.key("Escape");
    await screen.run(() => { orbit.taskDialog(orbit.grounds.get("low")!, orbit.lives.get("low")!, "task:keyboard", async () => {}); });
    await screen.rest(80);
    assert.deepEqual(await screen.run(() => { const { left, top, width, height } = document.querySelector(".orbit-dialog")!.getBoundingClientRect(); return [left, top, width, height]; }), [0, 0, 390, 360], "a dialog takes the page above the keyboard");
    assert.equal(await screen.run(() => document.activeElement!.className), "orbit orbit-layer", "and does not call the keyboard by itself");
    await screen.run(() => { for (const name of ["offsetLeft", "offsetTop", "width", "height"]) delete (window.visualViewport as unknown as Record<string, unknown>)[name]; });
    await screen.key("Escape");
  } },
  { name: "Tab stays inside a dialog in both directions, and what lies behind cannot take the focus", async run({ screen }) {
    await screen.run(nest);
    await screen.run(() => { orbit.taskDialog(orbit.grounds.get("nest")!, orbit.lives.get("nest")!, "task:focus", async () => {}); });
    await screen.rest(80);
    assert.equal(await screen.run(() => (document.activeElement as HTMLInputElement).value), "把旧的任务页迁移到新的存储格式", "a dialog begins in its first field");
    const seen = new Set<string>();
    for (let step = 0; step < 12; step += 1) { await screen.key(step < 6 ? "Tab" : "Shift+Tab"); assert.equal(await screen.run(() => document.activeElement!.closest(".orbit-dialog") !== null), true); seen.add(await screen.run(() => document.activeElement!.textContent || document.activeElement!.id) ?? ""); }
    assert.equal(seen.size, 6, "three fields and three buttons");
    for (const _ of [1, 2, 3]) await screen.key("Tab");
    assert.equal(await screen.run(() => {
      const had = document.activeElement!;
      document.querySelector<HTMLElement>("#aside-button")!.focus();
      return had.closest(".orbit-dialog") !== null && document.activeElement === had;
    }), true, "the focus goes back to where it was in the dialog");
    await screen.key("Escape");
  } },
  { name: "Tab continues past a scrollable formula inside a dialog in both directions and still wraps at the ends", async run({ screen }) {
    for (const [width, height, touch] of [[1100, 800, false], [360, 760, true]] as const) {
      await screen.size(width, height, touch);
      await screen.run(nest);
      await screen.run(() => {
        orbit.openDialog(orbit.grounds.get("nest")!, orbit.lives.get("nest")!, {
          key: "dialog:scrollable-formula",
          title: ["公式讨论", "Formula thread"],
          start: {},
          draw: () => orbit.createElement("div", { class: "orbit" },
            orbit.createElement("button", { id: "top-btn", type: "button", "data-first": "" }, "Top"),
            orbit.createElement("article", { id: "entry-1", tabIndex: 0 },
              orbit.createElement("div", { id: "formula", style: { overflowX: "auto", width: "160px" } },
                orbit.createElement("div", { style: { width: "480px", whiteSpace: "nowrap" } }, "integral from zero to one x dx = 1/2 plus long terms"))),
            orbit.createElement("article", { id: "entry-2", tabIndex: 0 }, "Later reply"),
            orbit.createElement("div", { id: "composer", contenteditable: "true", role: "textbox" })),
        });
      });
      await screen.rest(80);
      if (touch) {
        const at = await screen.at("#top-btn");
        await screen.touch("touchStart", at);
        await screen.touch("touchEnd");
        await screen.rest(40);
        await screen.run(() => { document.querySelector<HTMLElement>("#top-btn")!.focus(); });
      }
      assert.equal(await screen.run(active), "top-btn", `${width}x${height}: starts on top-btn`);
      const forward: string[] = [];
      for (let step = 0; step < 8; step += 1) {
        await screen.key("Tab");
        forward.push(await screen.run(active) ?? "");
      }
      assert.equal(forward.includes("formula"), true, `${width}x${height}: formula should receive keyboard focus: ${JSON.stringify(forward)}`);
      assert.equal(forward.includes("entry-2"), true, `${width}x${height}: forward Tab must reach entry-2 past formula: ${JSON.stringify(forward)}`);
      assert.equal(forward.includes("composer"), true, `${width}x${height}: forward Tab must reach composer past formula: ${JSON.stringify(forward)}`);
      assert.ok(forward.indexOf("formula") < forward.indexOf("composer"), `${width}x${height}: composer must follow formula: ${JSON.stringify(forward)}`);

      await screen.run(() => { document.querySelector<HTMLElement>("#composer")!.focus(); });
      const backward: string[] = [];
      for (let step = 0; step < 5; step += 1) {
        await screen.key("Shift+Tab");
        backward.push(await screen.run(active) ?? "");
      }
      assert.equal(backward.includes("entry-2"), true, `${width}x${height}: Shift+Tab must reach entry-2: ${JSON.stringify(backward)}`);
      assert.equal(backward.includes("top-btn"), true, `${width}x${height}: Shift+Tab must continue past formula to top-btn: ${JSON.stringify(backward)}`);
      await screen.key("Escape");
      await screen.rest(50);

      await screen.run(() => {
        orbit.openDialog(orbit.grounds.get("nest")!, orbit.lives.get("nest")!, {
          key: "dialog:tail-formula",
          title: ["末尾公式", "Tail formula"],
          start: {},
          draw: () => orbit.createElement("div", { class: "orbit" },
            orbit.createElement("button", { id: "only-btn", type: "button", "data-first": "" }, "Only"),
            orbit.createElement("div", { id: "tail-formula", style: { overflowX: "auto", width: "160px" } },
              orbit.createElement("div", { style: { width: "480px", whiteSpace: "nowrap" } }, "trailing scrollable formula without composer"))),
        });
      });
      await screen.rest(80);
      await screen.run(() => { document.querySelector<HTMLElement>("#tail-formula")!.focus(); });
      await screen.key("Tab");
      assert.equal(await screen.run(() => document.activeElement?.closest(".orbit-dialog") !== null), true, `${width}x${height}: forward Tab from trailing scrollable formula stays inside dialog`);
      await screen.key("Escape");
      await screen.rest(50);
      await screen.run(() => { orbit.clear(); orbit.kept.clear(); });
    }
    await screen.size(1100, 800, false);
  } },
  { name: "the Escape of a Chinese input method never closes a dialog, a plain one does", async run({ screen }) {
    await screen.run(nest);
    await screen.run(() => { orbit.taskDialog(orbit.grounds.get("nest")!, orbit.lives.get("nest")!, "task:composing", async () => {}); });
    await screen.rest(80);
    assert.deepEqual(await composes(screen, ".orbit-dialog input", ".orbit-dialog"), []);
  } },
  { name: "nothing moves for people who asked for no movement", async run({ screen }) {
    await screen.run(() => { orbit.stand("busy", () => orbit.createElement(orbit.UnfoldingAction, { icon: "check", label: ["保存", "Save"], onPress: () => new Promise<void>(() => {}) }), "padding:40px"); });
    const press = async () => { await screen.click(await screen.at(".orbit-unfolding-action")); await screen.rest(250); };
    assert.deepEqual([await moves(screen, press), await screen.run(() => document.querySelector(".orbit-unfolding-action[data-slow]") !== null)], [[], true]);
    assert.equal(await screen.run(() => document.getAnimations().length > 0), true, "without that wish the busy icon does turn");
  } },
  { name: "a view opens its layers in the window it stands in, and nothing of it lands in another", async run({ screen, popout }) {
    const other = await popout();
    const stray = await strays(screen, async () => {
      await screen.run(() => { const view = (window as unknown as { other: Window }).other.document; orbit.stand("there", (ground, life) => orbit.createElement("div", null, orbit.createElement(orbit.UnfoldingAction, { icon: "link", label: ["链接", "Link"], onPress: () => { orbit.taskDialog(ground, life, "task:there", async () => {}); } })), "padding:20px", view); });
      await other.click(await other.at(".orbit-unfolding-action"));
      await other.rest(80);
      assert.equal(await other.run(open, ".orbit-dialog"), true);
      await other.key("Escape");
      await other.rest(50);
      assert.deepEqual([await other.run(open, ".orbit-dialog"), await other.run(() => document.activeElement?.className.includes("orbit-unfolding-action"))], [false, true]);
    });
    assert.deepEqual(stray, []);
  } },
];
