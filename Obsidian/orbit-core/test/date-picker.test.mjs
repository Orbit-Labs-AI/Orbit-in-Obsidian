import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { createEnvironment, loadOrbitModule } from "./helpers/kit-dom.mjs";

function setup(options = {}, inject = () => ({})) {
  const environment = createEnvironment(options);
  const { win } = environment;
  const globals = { globalThis: win, Date: win.Date, ...inject(win) };
  const build = "0.1.0-dev.12+2026.11.22";
  const picker = loadOrbitModule("ui/date-picker.js", { build, globals, obsidian: { Platform: { isMobile: false } } });
  const overlay = loadOrbitModule("ui/overlay.js", { build, globals });
  return Object.assign(environment, { picker, overlay });
}

function keymapApp() {
  const scopes = [];
  return { scopes, scope: { root: true }, keymap: { pushScope(scope) { scopes.push(scope); }, popScope(scope) { scopes.splice(scopes.indexOf(scope), 1); } } };
}

const panelOf = doc => doc.querySelector(".orbit-ui-date-picker");
const typeInto = (environment, input, text) => { input.value = text; environment.event(input, "input"); };

describe("date picker on the overlay stack", () => {
  it("follows its field without a polling timer, an interval or a document-wide observer", () => {
    const environment = setup();
    const { doc, picker, counters } = environment;
    const field = picker.dateField(environment.element("div"), { label: "Due" });
    field.click();
    assert.ok(panelOf(doc));
    assert.equal(counters.intervals, 0);
    assert.equal(counters.timers, 0);
    assert.equal(counters.mutationObservers, 0);
    field.remove();
    environment.fireResize();
    assert.ok(panelOf(doc) === null);
    assert.equal(environment.listenerCount(doc), 0);
    assert.equal(environment.listenerCount(environment.win), 0);
    assert.equal(counters.observers, 0);
  });

  it("onPick and onClear run only on an explicit choice, never on a keystroke; Enter commits once", () => {
    const environment = setup();
    const { doc, picker, key } = environment;
    const picked = [];
    const anchor = environment.element("button", { text: "Due" });
    picker.openDatePicker(anchor, { value: "", onPick: value => picked.push(value) });
    const input = panelOf(doc).querySelector(".orbit-ui-date-picker-input");
    typeInto(environment, input, "2031-05-");
    typeInto(environment, input, "2031-05-06");
    assert.deepEqual(picked, []);
    key(input, "Enter");
    assert.deepEqual(picked, ["2031-05-06"]);
    assert.ok(panelOf(doc) === null);
  });

  it("an outside press keeps a complete typed date, and only a complete one", () => {
    const environment = setup();
    const { doc, picker, press } = environment;
    const picked = [];
    const anchor = environment.element("button", { text: "Due" });
    picker.openDatePicker(anchor, { onPick: value => picked.push(value) });
    typeInto(environment, panelOf(doc).querySelector(".orbit-ui-date-picker-input"), "5-6");
    press(doc.body);
    assert.deepEqual(picked, []);
    picker.openDatePicker(anchor, { onPick: value => picked.push(value) });
    typeInto(environment, panelOf(doc).querySelector(".orbit-ui-date-picker-input"), "2031-05-06");
    press(doc.body);
    assert.deepEqual(picked, ["2031-05-06"]);
  });

  it("only dates from 2000-01-01 to 2100-12-31 commit", () => {
    const environment = setup();
    const { doc, picker, key } = environment;
    assert.deepEqual(picker.parseDate("1999-12-31"), { error: "range" });
    assert.deepEqual(picker.parseDate("2101-01-01"), { error: "range" });
    assert.equal(picker.parseDate("2100-12-31").value, "2100-12-31");
    const picked = [];
    const anchor = environment.element("button", { text: "Due" });
    picker.openDatePicker(anchor, { onPick: value => picked.push(value) });
    const input = panelOf(doc).querySelector(".orbit-ui-date-picker-input");
    typeInto(environment, input, "1999-12-31");
    key(input, "Enter");
    assert.deepEqual(picked, []);
    assert.ok(panelOf(doc));
  });

  it("at most one date picker is open per document", () => {
    const environment = setup();
    const { doc, picker } = environment;
    const first = picker.dateField(environment.element("div"), { label: "Start" });
    const second = picker.dateField(environment.element("div"), { label: "Due" });
    first.click();
    second.click();
    assert.equal(doc.querySelectorAll(".orbit-ui-date-picker").length, 1);
    assert.equal(first.getAttribute("aria-expanded"), "false");
    assert.equal(second.getAttribute("aria-expanded"), "true");
    second.click();
    assert.ok(panelOf(doc) === null);
  });

  it("a field disabled while its picker is open takes no choice", () => {
    const environment = setup();
    const { doc, picker } = environment;
    const changes = [];
    const field = picker.dateField(environment.element("div"), { label: "Due", onChange: value => changes.push(value) });
    field.click();
    field.disabled = true;
    panelOf(doc).querySelector("button.orbit-ui-pop-row").click();
    assert.deepEqual(changes, []);
    assert.ok(panelOf(doc) === null);
  });

  it("a picker opened for a card stays open and moves along when the control it stands at is drawn again, and closes when the card leaves", () => {
    const environment = setup();
    const { doc, picker, key } = environment;
    const picked = [], card = environment.element("div");
    card.tabIndex = 0;
    const draw = top => {
      card.replaceChildren();
      const control = card.appendChild(doc.createElement("button"));
      control.rect = { left: 40, top, width: 80, height: 28 };
      return control;
    };
    const open = () => picker.openDatePicker(card, { reference: () => card.querySelector("button"), onPick: value => picked.push(value) });
    draw(100);
    open();
    const input = panelOf(doc).querySelector(".orbit-ui-date-picker-input"), before = parseInt(panelOf(doc).style.top, 10);
    typeInto(environment, input, "2031-05-06");
    draw(160);
    environment.fireResize();
    assert.equal(parseInt(panelOf(doc).style.top, 10) - before, 60);
    assert.equal(input.value, "2031-05-06");
    key(input, "Enter");
    assert.deepEqual(picked, ["2031-05-06"]);
    assert.ok(doc.activeElement === card);
    open();
    card.remove();
    environment.fireResize();
    assert.ok(panelOf(doc) === null);
    assert.deepEqual(picked, ["2031-05-06"]);
  });

  it("Escape while a date is being composed leaves the picker open", () => {
    const app = keymapApp();
    const environment = setup({ app });
    const { doc, picker } = environment;
    picker.openDatePicker(environment.element("button", { text: "Due" }), {});
    const input = panelOf(doc).querySelector(".orbit-ui-date-picker-input");
    environment.event(input, "compositionstart");
    const escape = app.scopes.at(-1).handlers.find(entry => entry.key === "Escape");
    assert.equal(escape.handler({ isComposing: false }), true);
    assert.ok(panelOf(doc));
    environment.event(input, "compositionend");
    escape.handler({ isComposing: false });
    assert.ok(panelOf(doc) === null);
  });

  it("opened from inside a popover, it is that popover's child: a press inside the picker keeps the popover open", () => {
    const environment = setup();
    const { doc, picker, overlay, press } = environment;
    let field;
    const parent = overlay.floating(environment.element("button", { text: "Quick vote" }), panel => { field = picker.dateField(panel, { label: "Deadline" }); }, { kind: "dialog" });
    field.click();
    press(panelOf(doc).querySelector(".orbit-ui-date-picker-day"));
    assert.equal(parent.el.isConnected, true);
    assert.ok(panelOf(doc));
  });

  it("closeOverlays(plugin) closes a picker opened for the plugin without committing what was typed", () => {
    const environment = setup();
    const { doc, picker, overlay } = environment;
    const plugin = { id: "orbit-board" };
    const picked = [];
    picker.openDatePicker(environment.element("button", { text: "Due" }), { owner: plugin, onPick: value => picked.push(value) });
    typeInto(environment, panelOf(doc).querySelector(".orbit-ui-date-picker-input"), "2031-05-06");
    assert.equal(overlay.closeOverlays(plugin), 1);
    assert.ok(panelOf(doc) === null);
    assert.deepEqual(picked, []);
  });
});

describe("date picker: work per keystroke and per field", () => {
  it("formats dates through cached formatters, never toLocaleDateString", () => {
    let localized = 0, made = 0;
    const environment = setup({}, win => ({
      Date: class extends win.Date {
        toLocaleDateString(...args) { localized++; return super.toLocaleDateString(...args); }
      },
      Intl: { DateTimeFormat: class extends Intl.DateTimeFormat {
        constructor(...args) { super(...args); made++; }
      } },
    }));
    const { picker } = environment;
    const host = environment.element("div");
    for (let day = 1; day <= 28; day++) picker.dateField(host, { value: `2031-02-${String(day).padStart(2, "0")}`, label: "Due" });
    for (let day = 1; day <= 28; day++) picker.dateField(host, { value: `2031-03-${String(day).padStart(2, "0")}`, label: "Due" });
    assert.equal(localized, 0);
    assert.ok(made <= 2, `made ${made} formatters`);
  });

  it("typing a date in the shown month updates the calendar's days in place", () => {
    const environment = setup();
    const { doc, picker } = environment;
    picker.openDatePicker(environment.element("button", { text: "Due" }), { value: "2031-05-01" });
    const input = panelOf(doc).querySelector(".orbit-ui-date-picker-input");
    const grid = panelOf(doc).querySelector(".orbit-ui-date-picker-grid");
    const days = grid.querySelectorAll(".orbit-ui-date-picker-day");
    let gridInserts = 0;
    environment.onInsert = parent => { if (grid.contains(parent)) gridInserts++; };
    typeInto(environment, input, "2031-05-20");
    typeInto(environment, input, "2031-05-21");
    const same = grid.querySelectorAll(".orbit-ui-date-picker-day");
    assert.equal(gridInserts, 0);
    assert.ok(same.every((day, index) => day === days[index]));
    assert.ok(grid.querySelector("[data-date='2031-05-21']").classList.contains("is-candidate"));
    assert.equal(grid.querySelector("[data-date='2031-05-20']").classList.contains("is-candidate"), false);
    assert.equal(grid.querySelector("[data-date='2031-05-21']").tabIndex, 0);
    typeInto(environment, input, "2031-06-02");
    assert.ok(gridInserts > 0);
    assert.ok(grid.querySelector("[data-date='2031-06-02']").classList.contains("is-candidate"));
  });
});

describe("date picker rules that used to be comments", () => {
  it("formats a date of this year with its weekday, another year's with the year, and yesterday, today and tomorrow as words", () => {
    const { picker } = setup();
    const base = new Date(2031, 4, 6);
    assert.equal(picker.formatDate("2031-05-06", { base }), "Today");
    assert.equal(picker.formatDate("2031-05-07", { base }), "Tomorrow");
    assert.equal(picker.formatDate("2031-05-05", { base }), "Yesterday");
    assert.equal(picker.formatDate("2031-05-09", { base }), "5月9日 周五");
    assert.equal(picker.formatDate("2032-01-05", { base }), "2032年1月5日 周一");
    assert.equal(picker.formatDate("2031-05-07", { base, relative: false }), "5月7日 周三");
  });

  it("the calendar shows six Monday-first weeks with one roving tab stop on the active day", () => {
    const environment = setup();
    const { doc, picker } = environment;
    picker.openDatePicker(environment.element("button", { text: "Due" }), { value: "2031-05-14" });
    const rows = panelOf(doc).querySelectorAll(".orbit-ui-date-picker-grid > .orbit-ui-date-picker-row");
    assert.equal(rows.length, 7);
    assert.ok(rows.slice(1).every(row => row.children.length === 7));
    assert.equal(rows[1].children[0].dataset.date, "2031-04-28");
    const stops = panelOf(doc).querySelectorAll(".orbit-ui-date-picker-day").filter(day => day.tabIndex === 0);
    assert.deepEqual(stops.map(day => day.dataset.date), ["2031-05-14"]);
  });

  it("arrows move by day and week, Home and End to the week's ends, PageUp and PageDown by month, with Shift by year", () => {
    const environment = setup();
    const { doc, picker, key } = environment;
    picker.openDatePicker(environment.element("button", { text: "Due" }), { value: "2031-05-14" });
    const at = () => doc.activeElement.dataset.date;
    panelOf(doc).querySelector("[data-date='2031-05-14']").focus();
    key(doc.activeElement, "ArrowRight"); assert.equal(at(), "2031-05-15");
    key(doc.activeElement, "ArrowDown"); assert.equal(at(), "2031-05-22");
    key(doc.activeElement, "Home"); assert.equal(at(), "2031-05-19");
    key(doc.activeElement, "End"); assert.equal(at(), "2031-05-25");
    key(doc.activeElement, "PageDown"); assert.equal(at(), "2031-06-25");
    key(doc.activeElement, "PageUp", { shiftKey: true }); assert.equal(at(), "2030-06-25");
  });

  it("on a touch device the picker starts on the calendar, so the on-screen keyboard does not cover it", () => {
    const environment = createEnvironment();
    const picker = loadOrbitModule("ui/date-picker.js", { obsidian: { Platform: { isMobile: true } } });
    picker.openDatePicker(environment.element("button", { text: "Due" }), { value: "2031-05-14" });
    assert.equal(environment.doc.activeElement.dataset.date, "2031-05-14");
  });

  it("a date field is named by hidden text rather than aria-label, so no tooltip covers the open picker, and a stored date outside the range still shows", () => {
    const environment = setup();
    const field = environment.picker.dateField(environment.element("div"), { label: "Due", value: "1999-05-01" });
    assert.equal(field.hasAttribute("aria-label"), false);
    const name = environment.doc.getElementById(field.getAttribute("aria-labelledby"));
    assert.match(name.textContent, /^Due: /);
    assert.equal(field.value, "1999-05-01");
    assert.equal(field.dataset.state, "overdue");
  });

  it("today or tomorrow in a field shows the full date on hover", () => {
    const environment = setup();
    const now = new environment.win.Date();
    const pad = number => String(number).padStart(2, "0");
    const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
    const field = environment.picker.dateField(environment.element("div"), { value: today });
    assert.equal(field.querySelector(".orbit-ui-date-field-text").textContent, "Today");
    assert.ok(field.title && field.title !== "Today");
  });
});
