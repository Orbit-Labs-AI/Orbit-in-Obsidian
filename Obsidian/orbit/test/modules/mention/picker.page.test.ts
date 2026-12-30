import assert from "node:assert/strict";
import { after, before, test, type TestContext } from "node:test";
import { openChrome } from "../../ui/kit/chrome.ts";
import { serve } from "../../ui/kit/serve.ts";

let files: Awaited<ReturnType<typeof serve>>, chrome: Awaited<ReturnType<typeof openChrome>>;
before(async () => { files = await serve(); chrome = await openChrome(); });
after(async () => { files?.close(); await chrome?.close(); });

async function open(t: TestContext, which: keyof typeof import("./picker.page.ts")) {
  const screen = await chrome.page(`${files.url}/test/ui/gallery/index.html?bare`);
  t.after(() => screen.close());
  await screen.size(which === "keyboard" ? 390 : 360, 844, which === "keyboard");
  await screen.run(async (which: keyof typeof import("./picker.page.ts")) => {
    if (document.readyState !== "complete") await new Promise(resolve => window.addEventListener("load", resolve, { once: true }));
    const path = "/test/modules/mention/picker.page.ts";
    const page: typeof import("./picker.page.ts") = await import(path);
    Object.assign(window, { checkTerms: page[which]() });
  }, which);
  await screen.rest();
  return screen;
}

test("typing @ leaves the last recipient reachable by touch above the phone keyboard", { tags: ["mention.choose"] }, async t => {
  const screen = await open(t, "keyboard");
  await screen.type("@");
  const bottom = () => screen.run(() => document.querySelector(".suggestion-container")!.getBoundingClientRect().bottom);
  await screen.rest();
  assert.ok(await bottom() <= 844 - 336);
  await screen.run(() => {
    const toolbar = document.body.appendChild(document.createElement("div"));
    toolbar.className = "mobile-toolbar";
    toolbar.style.cssText = "position: fixed; height: 44px; bottom: 336px";
  });
  await screen.rest();
  assert.ok(await bottom() <= 844 - 336 - 44);
  await screen.send("Emulation.setPageScaleFactor", { pageScaleFactor: 2 });
  await screen.rest();
  const visible = await screen.run(() => visualViewport!.height + visualViewport!.offsetTop);
  assert.ok(visible < 844 - 336 && await bottom() <= visible - 44);
  await screen.send("Emulation.setPageScaleFactor", { pageScaleFactor: 1 });
  await screen.rest();
  assert.equal(await screen.run(() => getComputedStyle(document.querySelector(".orbit-picker-mention > .suggestion-content")!).minInlineSize), "0px");
  const at = await screen.at(".suggestion-item:last-child");
  assert.ok(at.y < 844 - 336 - 44);
  await screen.touch("touchStart", at);
  await screen.touch("touchEnd");
  await screen.rest();
  assert.deepEqual(await screen.run(() => {
    const input = document.querySelector("input")!;
    return [input.dataset.recipient, input.value];
  }), ["helper11", "@Helper11 "]);
  assert.deepEqual(await screen.run(() => ["--orbit-picker-bottom", "--orbit-picker-height"].map(key => document.body.style.getPropertyValue(key))), ["", ""]);
});

test("at 360px long names, absences and notes each occupy just one of two lines", { tags: ["mention.choose"] }, async t => {
  const screen = await open(t, "people");
  const rows = await screen.run(() => [...document.querySelectorAll<HTMLElement>(".orbit-picker-list-body")].map(body => {
    const title = body.firstElementChild as HTMLElement;
    const detail = title.nextElementSibling as HTMLElement | null;
    return {
      height: body.offsetHeight, title: title.title, clipped: title.scrollWidth > title.clientWidth, right: title.getBoundingClientRect().right, name: title.innerText, mark: !!title.querySelector(".orbit-person-mark"),
      detail: detail?.innerText, detailTitle: detail?.title, ellipsis: getComputedStyle(title).textOverflow,
      detailClipped: !!detail && detail.scrollWidth > detail.clientWidth, detailEllipsis: detail ? getComputedStyle(detail).textOverflow : "",
      lines: [...body.children].map(el => Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight))),
    };
  }));
  assert.deepEqual(rows.map(r => r.lines), [[1, 1], [1, 1], [1, 1], [1, 1]]);
  assert.equal(new Set(rows.map(r => r.height)).size, 1);
  assert.ok(rows.every(r => r.mark && r.ellipsis === "ellipsis"));
  assert.ok(rows[1]!.detailClipped && rows[1]!.detailEllipsis === "ellipsis");
  assert.ok(rows[2]!.detailClipped && rows[2]!.detailEllipsis === "ellipsis");
  assert.deepEqual([rows[1]!.detailTitle, rows[2]!.detailTitle].map(t => t!.trim()), [rows[1]!.detail, rows[2]!.detail]);
  assert.ok(rows[0]!.clipped && rows[0]!.right <= 360);
  assert.equal(rows[0]!.title, "Long".repeat(10));
  assert.equal(rows[0]!.name, rows[0]!.title);
  assert.equal(rows[0]!.detail, "Ada’s agent · ready");
  assert.match(rows[1]!.detail!, /^Away/);
  assert.match(rows[2]!.detail!, /^Note/);
  assert.equal(rows[3]!.detail, "Not available");
  assert.ok(await screen.run(() => {
    const note = document.querySelector<HTMLElement>('[data-opt="refused"] .orbit-picker-list-note')!;
    const before = getComputedStyle(note).color;
    note.style.color = "var(--orbit-crit)";
    return before === getComputedStyle(note).color;
  }));
});

test("Enter in a composer, even held down, cannot also send the reviewed message", { tags: ["mention.question"] }, async t => {
  const screen = await open(t, "review");
  const enter = { key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r" };
  const state = () => screen.run(() => [document.body.dataset.approved, document.querySelector(".orbit-confirm-says")?.textContent]);
  await screen.send("Input.dispatchKeyEvent", { ...enter, type: "keyDown" });
  await screen.rest();
  assert.deepEqual(await state(), ["no", "Please check the figures."]);
  await screen.send("Input.dispatchKeyEvent", { ...enter, type: "keyDown", autoRepeat: true });
  await screen.send("Input.dispatchKeyEvent", { ...enter, type: "keyUp" });
  await screen.rest();
  assert.deepEqual(await state(), ["no", "Please check the figures."]);
  await screen.key("Enter");
  await screen.rest();
  assert.equal((await state())[0], "yes");
});

test("More belongs to one composer and one agent; Send never accepts a changed destination unseen", { tags: ["mention.recipients", "mention.wish"] }, async t => {
  const screen = await open(t, "composers");
  const facts = () => screen.run(() => [...document.querySelectorAll("p")].map(p => p.innerText));
  const initial = Array(4).fill("on your Sample account · The words go to first.example.");
  assert.deepEqual(await facts(), initial);
  assert.deepEqual(await screen.run(() => [...document.querySelectorAll(".orbit-action-row")].map(row =>
    [!!row.querySelector(".orbit-person-mark"), ...[...row.querySelectorAll<HTMLElement>(".orbit-editable-word")].map(word => word.innerText)])),
    Array(4).fill([true, "Small", "Model default"]));
  await screen.click(await screen.at(".one .orbit-unfolding-action"));
  await screen.rest();
  assert.deepEqual(await screen.run(() => [...document.querySelectorAll<HTMLElement>(".orbit-action-row .orbit-button")].map(b => b.innerText)), ["Don’t ask it, keep only the name"]);
  assert.deepEqual(await facts(), initial);
  assert.deepEqual(await screen.run(() => [...document.querySelectorAll(".orbit-unfolding-action")].map(b => b.getAttribute("aria-pressed"))),
    ["true", "false", "false", "false"]);
  assert.deepEqual(await screen.run(() => (window as unknown as { checkTerms(): boolean[] }).checkTerms()), [true, false]);
  await screen.rest();
  assert.deepEqual((await facts()).map(s => s.includes("next.example")), [true, false, true, false]);
  await screen.click(await screen.at(".one .orbit-button"));
  assert.equal(await screen.run(() => document.querySelector<HTMLElement>(".one")!.dataset.change), "Helper0:false");
});
