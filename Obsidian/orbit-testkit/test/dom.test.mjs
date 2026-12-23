import { describe, it } from "node:test";
import assert from "node:assert/strict";
import util from "node:util";

import { createClock } from "../clock.mjs";
import { createDom } from "../dom.mjs";
import loader from "../loader.cjs";

describe("what a person can do", () => {
  it("reaches only what is shown, and the refusal says why", () => {
    const dom = createDom();
    const { body } = dom.document;
    body.innerHTML = "<div hidden><button id=a>a</button></div><div inert><button id=b>b</button></div><button id=c class='x y' style='pointer-events:none'>c</button>";
    assert.throws(() => dom.click("#a"), /A person cannot click <button#a>: it is not shown/);
    assert.throws(() => dom.click("#b"), /A person cannot click <button#b>: it is inert/);
    assert.throws(() => dom.hover("#c"), /A person cannot point at <button#c\.x\.y>: it lets the pointer through/);
    assert.throws(() => dom.click(dom.document.createElement("button")), /it is in no document/);
    assert.throws(() => dom.click("#none"), /There is no element #none/);
  });

  it("the Enter that ends a composition is marked as part of it and submits nothing", () => {
    const dom = createDom();
    dom.document.body.innerHTML = "<form><input id=i></form>";
    const seen = [];
    dom.document.addEventListener("submit", event => { event.preventDefault(); seen.push("submit"); });
    dom.document.addEventListener("keydown", event => seen.push([event.key, event.isComposing, event.keyCode].join(" ")));
    dom.click("#i");
    dom.compose(["n", "ni"], "你", { key: "Enter" });
    assert.equal(dom.document.getElementById("i").value, "你");
    dom.press("Enter");
    assert.deepEqual(seen, ["n false 229", "i true 229", "Enter true 229", "Enter false 13", "submit"]);
  });

  it("chooses what a list offers, and nothing it does not", () => {
    const dom = createDom();
    dom.document.body.innerHTML = "<select id=s><option>One</option><option value=2>Two</option><option disabled>Three</option></select>";
    const list = dom.document.getElementById("s");
    let changes = 0;
    list.addEventListener("change", () => { changes += 1; });
    dom.choose(list, "Two");
    dom.choose(list, "2");
    assert.deepEqual([list.value, changes], ["2", 1]);
    assert.throws(() => dom.choose(list, "Three"), /offers no "Three"; it offers "One", "Two", "Three"/);
    list.disabled = true;
    assert.throws(() => dom.choose(list, "One"), /disabled/);
  });

  it("pastes into the field with the focus, unless the page takes the paste itself", () => {
    const dom = createDom();
    dom.document.body.innerHTML = "<textarea id=t>ab</textarea>";
    const area = dom.document.getElementById("t");
    dom.click(area);
    area.setSelectionRange(1, 1);
    assert.equal(dom.paste("X\nY"), true);
    assert.equal(area.value, "aX\nYb");
    const seen = [];
    area.addEventListener("paste", event => { event.preventDefault(); seen.push(event.clipboardData.getData("text/html"), [...event.clipboardData.types]); });
    assert.equal(dom.paste({ text: "plain", html: "<b>rich</b>" }), false);
    assert.deepEqual([area.value, seen], ["aX\nYb", ["<b>rich</b>", ["text/plain", "text/html"]]]);
  });

  it("who works in another program gets no clipboard, and the field hears that it was left", async () => {
    const dom = createDom();
    dom.document.body.innerHTML = "<input id=i>";
    const seen = [];
    for (const type of ["blur", "focus"]) dom.document.addEventListener(type, event => seen.push(type + " " + event.target.id), true);
    dom.click("#i");
    dom.leaveWindow();
    assert.equal(dom.document.hasFocus(), false);
    assert.equal(dom.document.activeElement.id, "i");
    await assert.rejects(dom.navigator.clipboard.writeText("x"), { name: "NotAllowedError" });
    dom.comeBack();
    await dom.navigator.clipboard.writeText("x");
    assert.deepEqual([dom.clipboard.text, seen], ["x", ["focus i", "blur i", "focus i"]]);
  });

  it("drags only what is draggable, and tells whether it was dropped", () => {
    const dom = createDom();
    dom.document.body.innerHTML = "<div id=a draggable=true>a</div><div id=b>b</div>";
    assert.equal(dom.drag("#a", "#b"), false);
    dom.document.getElementById("b").addEventListener("dragover", event => event.preventDefault());
    assert.equal(dom.drag("#a", "#b"), true);
    assert.throws(() => dom.drag("#b", "#a"), /neither it nor what holds it is draggable/);
  });
});

describe("size, place and style", () => {
  it("blocks stand below each other, and a scroller shows a part of them", async () => {
    const dom = createDom();
    dom.css(".list", { height: "100px", overflow: "auto" });
    dom.css(".row", { height: "28px" });
    const list = dom.document.body.createDiv("list");
    for (let index = 0; index < 20; index += 1) list.createDiv({ cls: "row", text: "Row " + index });
    assert.deepEqual([list.clientHeight, list.scrollHeight, list.children[3].offsetTop], [100, 560, 84]);
    const seen = [];
    const observer = new dom.window.IntersectionObserver(entries => seen.push(...entries.map(entry => entry.target.textContent + " " + entry.isIntersecting)), { root: list });
    observer.observe(list.children[5]);
    await dom.clock.frame(2);
    dom.scroll(list, 100);
    await dom.clock.frame(2);
    assert.deepEqual(seen, ["Row 5 false", "Row 5 true"]);
    assert.equal(list.children[5].getBoundingClientRect().top, 40);
  });

  it("a flexible row shares what is left", () => {
    const dom = createDom({ width: 400 });
    dom.css(".bar", { display: "flex", gap: "10px" });
    dom.css(".fill", { "flex-grow": 1 });
    const bar = dom.document.body.createDiv("bar");
    const [left, fill] = [bar.createDiv({ text: "ab" }), bar.createDiv("fill")];
    assert.deepEqual([left.offsetWidth, fill.offsetWidth, fill.offsetLeft], [16, 374, 26]);
  });

  it("a rule that CSS would drop is an error, with a hint for a forgotten unit", () => {
    const dom = createDom();
    assert.throws(() => dom.css(".a", { height: 28 }), /CSS does not take height: 28; did you mean 28px\?/);
    assert.throws(() => { dom.document.body.style.backgroundcolor = "red"; }, /CSS has no property backgroundcolor/);
  });

  it("media answers follow the window and the theme, and tell who asked", () => {
    const dom = createDom({ width: 900 });
    const [narrow, dark] = ["(max-width: 600px)", "(prefers-color-scheme: dark)"].map(query => dom.window.matchMedia(query));
    const seen = [];
    narrow.addEventListener("change", event => seen.push("narrow " + event.matches));
    dark.addEventListener("change", event => seen.push("dark " + event.matches));
    dom.resize({ width: 500 });
    dom.setMedia({ dark: true });
    dom.setMedia({ dark: true });
    assert.deepEqual([seen, narrow.matches, dark.matches], [["narrow true", "dark true"], true, true]);
  });
});

describe("Obsidian's helpers", () => {
  it("make elements from options as Obsidian does", () => {
    const { document, window } = createDom();
    const box = document.body.createDiv({ cls: ["a", "b"], attr: { "data-x": 1, "aria-label": "l", id: null }, title: "t" }, el => el.createSpan({ text: "in" }));
    box.createEl("button", { text: "first", prepend: true, type: "button" });
    box.createEl("input", { type: "checkbox", value: "v", placeholder: "p" });
    assert.equal(box.outerHTML, "<div class=\"a b\" data-x=\"1\" aria-label=\"l\" title=\"t\"><button>first</button><span>in</span><input type=\"checkbox\" value=\"v\" placeholder=\"p\"></div>");
    let heard = 0;
    window.createEl("a", { href: "#", onclick: () => { heard += 1; } }).click();
    assert.equal(heard, 1);
    assert.equal(window.createFragment(fragment => fragment.createEl("i")).childNodes.length, 1);
  });

  it("setText takes any value, toggleClass needs its second argument, hide() remembers the display", () => {
    const { document } = createDom();
    const box = document.body.createDiv("on");
    box.setText(0);
    assert.equal(box.textContent, "0");
    box.toggleClass("on");
    assert.equal(box.hasClass("on"), false);
    box.style.display = "flex";
    box.hide();
    assert.deepEqual([box.style.display, box.isShown()], ["none", false]);
    box.show();
    assert.deepEqual([box.style.display, box.isShown()], ["flex", true]);
    box.style.position = "fixed";
    assert.equal(box.isShown(), false, "Obsidian's isShown() asks for an offset parent, which a fixed element has not");
  });

  it("on() hears for what is inside, off() ends it", () => {
    const { document } = createDom();
    const list = document.body.createDiv();
    list.innerHTML = "<p class=row><b>1</b></p><p>2</p>";
    const seen = [];
    const heard = (event, row) => seen.push(row.className + " " + event.target.tagName);
    list.on("click", ".row", heard);
    list.querySelector("b").click();
    list.children[1].click();
    list.off("click", ".row", heard);
    list.querySelector("b").click();
    assert.deepEqual(seen, ["row B"]);
  });
});

describe("a second window", () => {
  it("has its own classes and document; an element that moves there keeps its class and hears of it", async () => {
    const dom = createDom();
    const other = dom.openWindow();
    const box = dom.document.body.createDiv();
    const seen = [];
    box.onWindowMigrated(window => seen.push(window === other));
    await dom.clock.frame();
    other.document.body.appendChild(box);
    await dom.clock.frame();
    assert.deepEqual(seen, [true]);
    assert.ok(box.ownerDocument === other.document && box.win === other && box.doc === other.document);
    assert.equal(box instanceof other.HTMLElement, false);
    assert.equal(box.instanceOf(other.HTMLElement), true);
    assert.equal(box.instanceOf(dom.window.SVGElement), false);
  });

  it("is what activeWindow names while it is in front, for a loaded module too", () => {
    const dom = createDom();
    const other = dom.openWindow();
    other.document.body.innerHTML = "<button id=b>b</button>";
    const seen = [];
    for (const window of [dom.window, other]) for (const type of ["focus", "blur"]) window.addEventListener(type, event => { if (event.target === window) seen.push(type + " " + (window === other ? "second" : "first")); });
    dom.click(other.document.getElementById("b"));
    assert.ok(dom.window.activeWindow === other && dom.window.activeDocument === other.document);
    dom.window.activeWindow = dom.window;
    assert.ok(dom.activeWindow === dom.window, "a plain variable, as in Obsidian: no focus moves");
    dom.window.activeWindow = other;
    dom.closeWindow(other);
    assert.ok(dom.window.activeWindow === dom.window && other.closed);
    assert.deepEqual(seen, ["blur first", "focus second", "focus first"]);
    const sandbox = loader.createSandbox({}, { globals: dom.globals() });
    assert.ok(sandbox.globalThis === dom.window);
  });
});

describe("what is left behind", () => {
  it("names the listener, the observer, the element and the class that a part forgot", () => {
    const dom = createDom();
    const before = dom.snapshot();
    dom.window.addEventListener("resize", function onResize() {});
    new dom.window.ResizeObserver(() => {}).observe(dom.document.body);
    dom.document.body.createDiv("menu").addEventListener("click", () => {});
    dom.document.body.addClass("is-dragging");
    assert.deepEqual(dom.leftovers(before), [
      "listener for resize on window: function onResize() {}",
      "ResizeObserver of <body.is-dragging>",
      "<div.menu> in <body>",
      "class=\"is-dragging\" on the page",
    ]);
  });

  it("nothing is left when everything was taken back", () => {
    const dom = createDom();
    const before = dom.snapshot();
    const stop = new AbortController();
    dom.window.addEventListener("resize", () => {}, { signal: stop.signal });
    const box = dom.document.body.createDiv();
    const observer = new dom.window.MutationObserver(() => {});
    observer.observe(box, { childList: true });
    stop.abort();
    observer.disconnect();
    box.detach();
    assert.deepEqual(dom.leftovers(before), []);
  });

  it("an error in a listener fails the action of the person, or the next step of the clock", async () => {
    const dom = createDom();
    const box = dom.document.body.createDiv({ text: "x" });
    box.addEventListener("click", () => { throw new Error("broken"); });
    assert.throws(() => dom.click(box), /broken/);
    box.click();
    assert.throws(() => dom.assertNoErrors(), /broken/);
    await assert.rejects(dom.clock.advance(1), /broken/);
    box.click();
    assert.deepEqual(dom.takeErrors().map(error => error.message), ["broken"]);
    new dom.window.ResizeObserver(() => { throw new Error("too wide"); }).observe(box);
    await assert.rejects(dom.clock.frame(), /too wide/);
    await dom.clock.advance(1);
    dom.assertNoErrors();
  });

  it("a DOM changes nothing of the test's own process, and prints in one line", () => {
    const names = Object.getOwnPropertyNames(globalThis).length;
    const dom = createDom();
    assert.equal(Object.getOwnPropertyNames(globalThis).length, names);
    assert.equal(typeof globalThis.document, "undefined");
    assert.equal([].last, undefined);
    for (const value of [dom, dom.window, dom.document, dom.document.body, dom.document.body.childNodes, dom.document.createTextNode("words")]) assert.ok(!util.inspect(value).includes("\n") && util.inspect(value).length < 120);
  });

  it("two elements are never deeply equal, however alike they are", () => {
    const { document } = createDom();
    assert.notDeepEqual(document.createElement("i"), document.createElement("i"));
  });
});

describe("the product on this DOM", () => {
  it("opens a menu of the interface kit, walks it with the keys, gives the focus back and leaves nothing", async () => {
    const dom = createDom({ clock: createClock() });
    const { document } = dom;
    const host = document.body.createDiv();
    const before = dom.snapshot();
    const obsidian = { setIcon: (element, name) => element.setAttribute("data-icon", name), Platform: { isMacOS: true }, getLanguage: () => "en" };
    const { menuButton } = loader.createSandbox(obsidian, { globals: dom.globals() }).source("orbit-core/ui/controls.js");
    const chosen = [];
    const menu = menuButton(host, { label: "Status", value: "todo", options: [{ id: "todo", label: "To do" }, { id: "doing", label: "Doing" }, { id: "done", label: "Done" }], onChange: value => chosen.push(value) });
    dom.click(menu.el);
    await dom.clock.advance(300);
    assert.equal(document.activeElement.textContent.includes("To do"), true, document.activeElement.outerHTML);
    dom.press("ArrowDown");
    dom.press("Enter");
    await dom.clock.advance(300);
    assert.deepEqual([chosen, document.activeElement === menu.el], [["doing"], true]);
    dom.click(menu.el);
    await dom.clock.advance(300);
    dom.press("Escape");
    await dom.clock.advance(300);
    assert.ok(document.activeElement === menu.el);
    menu.destroy();
    host.empty();
    dom.assertNoErrors();
    assert.deepEqual(dom.leftovers(before).filter(line => !line.startsWith("<style")), []);
  });
});
