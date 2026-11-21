import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { createControlsEnvironment, loadControls, FakeEvent, ORBIT_CORE_ROOT } from "./helpers/controls-dom.mjs";

const MINUTE_MS = 60000;
const NOW_MS = Date.UTC(2026, 10, 22, 4, 0, 0);
const CONTROLS_CSS = fs.readFileSync(path.join(ORBIT_CORE_ROOT, "styles/controls.css"), "utf8");

function setup(options = {}) {
  const env = createControlsEnvironment(options);
  const iconCalls = [];
  const { controls, i18n } = loadControls(env, { iconCalls, ...options });
  const host = env.element("div");
  return { env, controls, i18n, host, iconCalls };
}

function clockAt(start = NOW_MS) {
  const clock = { at: start, now: () => clock.at };
  return clock;
}

function click(env, target, init = {}) { return env.event(target, "click", init); }

function liveRegistry(doc) { return doc[Symbol.for("orbit.liveTime.v1")]; }

describe("controls: the kit layer", () => {
  it("a control asks for the controls layer once per document, which comes with the other first layers: tokens, base, loading, overlay and controls", () => {
    const { env, controls, host } = setup();
    controls.chip(host, { text: "A" });
    controls.count(host, 2);
    controls.kind(host, { icon: "circle" });
    controls.banner(host, { text: "B" });
    assert.deepEqual(env.styleLayers(), ["tokens", "base", "loading", "overlay", "controls"]);
  });

  it("a second document gets a controls layer of its own", () => {
    const first = setup();
    const second = createControlsEnvironment();
    first.controls.chip(first.host, { text: "A" });
    first.controls.chip(second.element("div"), { text: "B" });
    assert.deepEqual(first.env.styleLayers(), ["tokens", "base", "loading", "overlay", "controls"]);
    assert.deepEqual(second.styleLayers(), ["tokens", "base", "loading", "overlay", "controls"]);
  });
});

describe("controls: chip", () => {
  it("a chip shows its text as text and takes a known tone, else gray", () => {
    const { controls, host } = setup();
    const unsafe = controls.chip(host, { text: "<img src=x onerror=alert(1)>", tone: "red" });
    assert.equal(unsafe.textContent, "<img src=x onerror=alert(1)>");
    assert.equal(unsafe.querySelectorAll("img").length, 0);
    assert.equal(unsafe.dataset.tone, "red");
    assert.equal(controls.chip(host, { text: "x", tone: "chartreuse" }).dataset.tone, "gray");
    assert.equal(controls.chip(host, { text: "x" }).dataset.tone, "gray");
  });

  it("a chip with a hex colour carries it as an r, g, b tone; an invalid hex falls back to the tone", () => {
    const { controls, host } = setup();
    const label = controls.chip(host, { text: "bug", hex: "#d73a4a" });
    assert.equal(label.dataset.tone, "hex");
    assert.equal(label.style.getPropertyValue("--orbit-ui-tone"), "215, 58, 74");
    assert.equal(controls.chip(host, { text: "ok", hex: "0e8a16" }).style.getPropertyValue("--orbit-ui-tone"), "14, 138, 22");
    assert.equal(controls.chip(host, { text: "short", hex: "#FfF" }).style.getPropertyValue("--orbit-ui-tone"), "255, 255, 255");
    const invalid = controls.chip(host, { text: "x", hex: "url(evil)", tone: "blue" });
    assert.equal(invalid.dataset.tone, "blue");
    assert.equal(invalid.style.getPropertyValue("--orbit-ui-tone"), "");
  });

  it("a chip has small, outline, icon and title options", () => {
    const { env, controls, host } = setup();
    const node = controls.chip(host, { text: "Draft", size: "s", outline: true, icon: "git-pull-request", title: "Draft pull request" });
    assert.ok(node.classList.contains("mod-small"));
    assert.ok(node.classList.contains("mod-outline"));
    assert.equal(env.byClass("orbit-ui-chip-icon", node)[0].getAttribute("aria-hidden"), "true");
    assert.equal(env.byClass("orbit-ui-chip-icon", node)[0].children[0].getAttribute("data-icon"), "git-pull-request");
    assert.equal(node.title, "Draft pull request");
    assert.equal(env.byClass("orbit-ui-chip-label", node)[0].textContent, "Draft");
  });
});

describe("controls: count, dot and key hints", () => {
  it("a count is empty for nothing, keeps zero, and marks accent", () => {
    const { controls, host } = setup();
    assert.equal(controls.count(host, undefined).textContent, "");
    assert.equal(controls.count(host, null).textContent, "");
    assert.equal(controls.count(host, false).textContent, "");
    assert.equal(controls.count(host, 0).textContent, "0");
    const accent = controls.count(host, 12, { accent: true });
    assert.ok(accent.classList.contains("orbit-ui-count") && accent.classList.contains("mod-accent"));
  });

  it("a dot is hidden from assistive technology unless it has a name", () => {
    const { controls, host } = setup();
    const quiet = controls.dot(host);
    assert.equal(quiet.getAttribute("aria-hidden"), "true");
    assert.equal(quiet.dataset.tone, "accent");
    const named = controls.dot(host, { tone: "green", label: "Unread" });
    assert.equal(named.getAttribute("role"), "img");
    assert.equal(named.getAttribute("aria-label"), "Unread");
    assert.equal(named.hasAttribute("aria-hidden"), false);
    assert.equal(controls.dot(host, { tone: "mauve" }).dataset.tone, "accent");
  });

  it("a key hint reads as the platform writes it", () => {
    const mac = setup({ platform: { isMacOS: true } });
    assert.equal(mac.controls.kbd(mac.host, ["Mod", "Enter"]).textContent, "⌘↵");
    assert.equal(mac.controls.kbd(mac.host, ["Shift", "k"]).textContent, "⇧K");
    assert.equal(mac.controls.kbd(mac.host, "Esc").textContent, "Esc");
    const other = setup({ platform: { isMacOS: false } });
    assert.equal(other.controls.kbd(other.host, ["Mod", "Enter"]).textContent, "Ctrl+Enter");
    assert.equal(other.controls.keyText(["Alt", "ArrowUp"]), "Alt+↑");
    assert.equal(other.controls.kbd(other.host, ["Mod", "Enter"]).tagName, "KBD");
  });
});

describe("controls: kind", () => {
  it("a kind with a name is an image with that name; without one it is hidden", () => {
    const { controls, host } = setup();
    const named = controls.kind(host, { icon: "git-pull-request", label: "Open pull request", tone: "green" });
    assert.equal(named.el.getAttribute("role"), "img");
    assert.equal(named.el.getAttribute("aria-label"), "Open pull request");
    assert.equal(named.el.dataset.tone, "green");
    const plain = controls.kind(host, { icon: "circle" });
    assert.equal(plain.el.getAttribute("aria-hidden"), "true");
    assert.equal(plain.el.hasAttribute("role"), false);
    named.set({ label: "" });
    assert.equal(named.el.getAttribute("aria-hidden"), "true");
    assert.equal(named.el.hasAttribute("aria-label"), false);
  });

  it("kind.set swaps the icon only when it changes, in place, and keeps only known tones", () => {
    const { controls, host, iconCalls } = setup();
    const mark = controls.kind(host, { icon: "git-pull-request", label: "Open", tone: "green" });
    const before = iconCalls.length;
    mark.set({ tone: "purple", label: "Merged" });
    assert.equal(iconCalls.length, before);
    mark.set({ icon: "git-merge" });
    assert.equal(iconCalls.length, before + 1);
    assert.equal(mark.el.children.length, 1);
    assert.equal(mark.el.children[0].getAttribute("data-icon"), "git-merge");
    assert.equal(host.children.filter(node => node.classList.contains("orbit-ui-kind")).length, 1);
    mark.set({ tone: "neon" });
    assert.equal(mark.el.dataset.tone, "gray");
  });

  it("a kind can hold an element the caller drew", () => {
    const { env, controls, host } = setup();
    const drawn = env.doc.createElement("span");
    drawn.className = "orbit-ui-status";
    const mark = controls.kind(host, { icon: drawn, label: "Done" });
    assert.equal(mark.el.children[0], drawn);
  });
});

describe("controls: live time", () => {
  it("live times share one minute timer per document and update on its tick", () => {
    const { env, controls, host } = setup();
    const clock = clockAt();
    const a = env.element("span", { parent: host });
    const b = env.element("span", { parent: host });
    controls.liveTime(a, NOW_MS - 5 * MINUTE_MS, { now: clock.now });
    controls.liveTime(b, NOW_MS - 30 * MINUTE_MS, { now: clock.now, format: time => `edited ${time}` });
    assert.equal(a.textContent, "5 分钟前");
    assert.equal(b.textContent, "edited 30 分钟前");
    assert.equal(env.intervalStarts, 1);
    assert.equal(env.liveIntervals(), 1);
    clock.at += controls.LIVE_TIME_INTERVAL_MS;
    env.tick(controls.LIVE_TIME_INTERVAL_MS);
    assert.equal(a.textContent, "6 分钟前");
    assert.equal(b.textContent, "edited 31 分钟前");
    assert.equal(controls.LIVE_TIME_INTERVAL_MS, 60000);
  });

  it("a time that leaves the document leaves the registry, and the timer stops with the last one", () => {
    const { env, controls, host } = setup();
    const a = env.element("span", { parent: host });
    const b = env.element("span", { parent: host });
    controls.liveTime(a, NOW_MS, { now: () => NOW_MS });
    controls.liveTime(b, NOW_MS, { now: () => NOW_MS });
    a.remove();
    env.tick(controls.LIVE_TIME_INTERVAL_MS);
    assert.equal(liveRegistry(env.doc).entries.size, 1);
    assert.equal(env.liveIntervals(), 1);
    b.remove();
    env.tick(controls.LIVE_TIME_INTERVAL_MS);
    assert.equal(liveRegistry(env.doc).entries.size, 0);
    assert.equal(liveRegistry(env.doc).timer, 0);
    assert.equal(env.liveIntervals(), 0);
    assert.equal(env.counters.timers, 0);
    assert.equal(env.counters.intervals, 0);
  });

  it("stopping the last live time clears the timer at once", () => {
    const { env, controls, host } = setup();
    const first = controls.liveTime(env.element("span", { parent: host }), NOW_MS, { now: () => NOW_MS });
    const second = controls.liveTime(env.element("span", { parent: host }), NOW_MS, { now: () => NOW_MS });
    first.stop();
    assert.equal(env.liveIntervals(), 1);
    second.stop();
    assert.equal(env.liveIntervals(), 0);
    assert.equal(env.counters.timers, 0);
    second.stop();
    assert.equal(env.counters.intervals, 0);
  });

  it("two bundles share one registry and one timer per document", () => {
    const { env, controls, host } = setup();
    const other = loadControls(env).controls;
    controls.liveTime(env.element("span", { parent: host }), NOW_MS, { now: () => NOW_MS });
    other.liveTime(env.element("span", { parent: host }), NOW_MS, { now: () => NOW_MS });
    const registry = liveRegistry(env.doc);
    assert.ok(registry.entries instanceof Map);
    assert.equal(registry.entries.size, 2);
    assert.equal(env.intervalStarts, 1);
    assert.equal(controls.LIVE_TIME_REGISTRY_KEY, Symbol.for("orbit.liveTime.v1"));
  });

  it("each document keeps its own timer", () => {
    const first = setup();
    const second = createControlsEnvironment();
    first.controls.liveTime(first.env.element("span", { parent: first.host }), NOW_MS, { now: () => NOW_MS });
    first.controls.liveTime(second.element("span"), NOW_MS, { now: () => NOW_MS });
    assert.equal(first.env.liveIntervals(), 1);
    assert.equal(second.liveIntervals(), 1);
  });

  it("a live time whose format throws leaves the registry alone", () => {
    const { env, controls, host } = setup();
    const clock = clockAt();
    let calls = 0;
    const broken = env.element("span", { parent: host });
    const fine = env.element("span", { parent: host });
    controls.liveTime(broken, NOW_MS, { now: clock.now, format: time => { calls++; if (calls > 1) throw new Error("bad"); return time; } });
    controls.liveTime(fine, NOW_MS - 10 * MINUTE_MS, { now: clock.now });
    clock.at += MINUTE_MS;
    env.tick(MINUTE_MS);
    assert.equal(liveRegistry(env.doc).entries.has(broken), false);
    assert.equal(liveRegistry(env.doc).entries.has(fine), true);
    assert.equal(fine.textContent, "11 分钟前");
  });

  it("a live time that left registers again when it is set", () => {
    const { env, controls, host } = setup();
    const node = env.element("span", { parent: host });
    const handle = controls.liveTime(node, NOW_MS, { now: () => NOW_MS });
    handle.stop();
    assert.equal(env.liveIntervals(), 0);
    handle.set(NOW_MS - 2 * MINUTE_MS);
    assert.equal(node.textContent, "2 分钟前");
    assert.equal(liveRegistry(env.doc).entries.size, 1);
    assert.equal(env.liveIntervals(), 1);
  });

  it("a time element carries its machine-readable time", () => {
    const { env, controls, host } = setup();
    const node = env.element("time", { parent: host });
    controls.liveTime(node, NOW_MS - MINUTE_MS, { now: () => NOW_MS });
    assert.equal(node.getAttribute("datetime"), new Date(NOW_MS - MINUTE_MS).toISOString());
  });
});

describe("controls: freshness", () => {
  it("freshness shows the relative update time for fresh and stale and keeps it live", () => {
    const { env, controls, host } = setup();
    const clock = clockAt();
    const indicator = controls.freshness(host, { state: "fresh", at: NOW_MS - 5 * MINUTE_MS, now: clock.now });
    const label = env.byClass("orbit-ui-btn-label", indicator.el)[0];
    assert.equal(label.textContent, "更新于 5 分钟前");
    assert.equal(indicator.el.dataset.state, "fresh");
    assert.equal(indicator.el.dataset.action, "refresh");
    clock.at += MINUTE_MS;
    env.tick(MINUTE_MS);
    assert.equal(label.textContent, "更新于 6 分钟前");
    indicator.set({ state: "stale" });
    assert.equal(indicator.el.dataset.state, "stale");
    assert.equal(label.textContent, "更新于 6 分钟前");
  });

  it("freshness names loading, offline, limited, error and waiting, and only loading is busy", () => {
    const { env, controls, host } = setup();
    const indicator = controls.freshness(host, { state: "loading" });
    const label = env.byClass("orbit-ui-btn-label", indicator.el)[0];
    const seen = {};
    for (const state of ["loading", "offline", "limited", "error", "waiting"]) {
      indicator.set({ state });
      seen[state] = { text: label.textContent, busy: indicator.el.getAttribute("aria-busy") };
    }
    assert.deepEqual(seen, {
      loading: { text: "正在更新…", busy: "true" },
      offline: { text: "离线", busy: null },
      limited: { text: "已达请求上限", busy: null },
      error: { text: "更新失败", busy: null },
      waiting: { text: "等待中…", busy: null },
    });
    indicator.set({ state: "limited", text: "Limit resets at 14:20" });
    assert.equal(label.textContent, "Limit resets at 14:20");
    indicator.set({ state: "sideways" });
    assert.equal(indicator.el.dataset.state, "fresh");
  });

  it("a refresh click calls onRefresh, except while loading", () => {
    const { env, controls, host } = setup();
    let refreshes = 0;
    const indicator = controls.freshness(host, { state: "fresh", onRefresh: () => { refreshes++; } });
    click(env, indicator.el);
    indicator.set({ state: "loading" });
    click(env, indicator.el);
    click(env, indicator.el);
    indicator.set({ state: "error" });
    click(env, indicator.el);
    assert.equal(refreshes, 2);
  });

  it("leaving the timed states and destroy() stop the live time", () => {
    const { env, controls, host } = setup();
    const indicator = controls.freshness(host, { state: "fresh", at: NOW_MS, now: () => NOW_MS });
    assert.equal(env.liveIntervals(), 1);
    indicator.set({ state: "error" });
    assert.equal(env.liveIntervals(), 0);
    indicator.set({ state: "fresh", at: NOW_MS });
    assert.equal(env.liveIntervals(), 1);
    indicator.destroy();
    assert.equal(env.liveIntervals(), 0);
    assert.equal(env.counters.timers, 0);
  });

  it("freshness without a time falls back to its label", () => {
    const { env, controls, host } = setup();
    const indicator = controls.freshness(host, { state: "fresh" });
    assert.equal(env.byClass("orbit-ui-btn-label", indicator.el)[0].textContent, "刷新");
    assert.equal(env.liveIntervals(), 0);
  });
});

describe("controls: new items", () => {
  it("the new-items button hides at zero, counts in words, and keeps its click to itself", () => {
    const { env, controls, host } = setup();
    let opened = 0, bubbled = 0;
    host.addEventListener("click", () => { bubbled++; });
    const pill = controls.newItemsPill(host, { count: 0, onClick: () => { opened++; } });
    assert.equal(pill.el.hidden, true);
    pill.set(3);
    assert.equal(pill.el.hidden, false);
    assert.equal(pill.el.textContent, "新增 3 条");
    assert.equal(pill.el.dataset.action, "new-items");
    assert.equal(pill.el.type, "button");
    click(env, pill.el);
    assert.equal(opened, 1);
    assert.equal(bubbled, 0);
    pill.set(-4);
    assert.equal(pill.el.hidden, true);
  });

  it("the new-items button can say what is new in the caller's words", () => {
    const { controls, host } = setup();
    const pill = controls.newItemsPill(host, { count: 2, text: n => `${n} updated`, icon: null });
    assert.equal(pill.el.textContent, "2 updated");
  });
});

describe("controls: person chip", () => {
  it("a person chip draws the caller's avatar, the name and the note", () => {
    const { env, controls, host } = setup();
    const calls = [];
    const node = controls.personChip(host, "alice", { label: "Alice", note: "Owner", avatar: (holder, id) => { calls.push(id); env.element("span", { parent: holder, className: "avatar" }); } });
    assert.deepEqual(calls, ["alice"]);
    assert.equal(node.dataset.id, "alice");
    assert.equal(env.byClass("orbit-ui-person-chip-name", node)[0].textContent, "Alice");
    assert.equal(env.byClass("orbit-ui-person-chip-note", node)[0].textContent, "Owner");
    assert.equal(env.byClass("orbit-ui-person-chip-avatar", node)[0].getAttribute("aria-hidden"), "true");
    const bare = controls.personChip(host, "bob");
    assert.equal(env.byClass("orbit-ui-person-chip-avatar", bare).length, 0);
    assert.equal(bare.textContent, "bob");
  });

  it("a removable person chip names its remove button and keeps the click to itself", () => {
    const { env, controls, host } = setup();
    const removed = [];
    let bubbled = 0;
    host.addEventListener("click", () => { bubbled++; });
    const node = controls.personChip(host, "alice", { label: "Alice", onRemove: (_, id) => removed.push(id) });
    const remove = env.byClass("orbit-ui-person-chip-remove", node)[0];
    assert.equal(remove.getAttribute("aria-label"), "移除 Alice");
    assert.equal(remove.dataset.action, "remove");
    assert.ok(node.classList.contains("mod-removable"));
    click(env, remove);
    assert.deepEqual(removed, ["alice"]);
    assert.equal(bubbled, 0);
  });

  it("a person chip that opens is a button that never contains its remove button", () => {
    const { env, controls, host } = setup();
    const opened = [];
    const node = controls.personChip(host, "carol", { onClick: (_, id) => opened.push(id), onRemove: () => {} });
    const open = env.byClass("orbit-ui-person-chip-open", node)[0];
    const remove = env.byClass("orbit-ui-person-chip-remove", node)[0];
    assert.equal(open.tagName, "BUTTON");
    assert.equal(open.contains(remove), false);
    assert.equal(open.classList.contains("mod-icon"), false);
    assert.equal(open.dataset.action, "open");
    click(env, open);
    assert.deepEqual(opened, ["carol"]);
  });
});

describe("controls: inline mark", () => {
  it("a named mark is an image, a mark that acts is a named button, and its click stays its own", () => {
    const { env, controls, host } = setup();
    const still = controls.inlineMark(host, { icon: "list-tree", text: "2/5", label: "2 of 5 done", tone: "muted" });
    assert.equal(still.tagName, "SPAN");
    assert.equal(still.getAttribute("role"), "img");
    assert.equal(still.getAttribute("aria-label"), "2 of 5 done");
    assert.equal(still.dataset.tone, "muted");
    let bubbled = 0, acted = null;
    host.addEventListener("click", () => { bubbled++; });
    const acting = controls.inlineMark(host, { icon: "corner-left-up", label: "Open parent", action: "open-parent", onClick: (_, node) => { acted = node; } });
    assert.equal(acting.tagName, "BUTTON");
    assert.equal(acting.type, "button");
    assert.equal(acting.hasAttribute("role"), false);
    assert.equal(acting.dataset.action, "open-parent");
    click(env, acting);
    assert.equal(acted, acting);
    assert.equal(bubbled, 0);
  });

  it("a mark takes only a known tone", () => {
    const { controls, host } = setup();
    assert.equal(controls.inlineMark(host, { text: "x", tone: "error" }).dataset.tone, "error");
    assert.equal(controls.inlineMark(host, { text: "x", tone: "loud" }).dataset.tone, undefined);
  });
});

describe("controls: action bar", () => {
  it("an action bar is a group of named small icon buttons with action hooks whose clicks stay their own", () => {
    const { env, controls, host } = setup();
    const replies = [];
    let bubbled = 0;
    host.addEventListener("click", () => { bubbled++; });
    const bar = controls.actionBar(host, { label: "Comment actions", actions: [
      { icon: "reply", label: "Reply", action: "reply", onClick: (_, button) => replies.push(button) },
      { icon: "pencil", label: "Edit", action: "edit", disabled: true },
    ] });
    assert.equal(bar.el.getAttribute("role"), "group");
    assert.equal(bar.el.getAttribute("aria-label"), "Comment actions");
    assert.equal(bar.el.dataset.reveal, "hover");
    const reply = bar.buttons.get("reply");
    assert.equal(reply.getAttribute("aria-label"), "Reply");
    assert.ok(reply.classList.contains("orbit-ui-icon-btn") && reply.classList.contains("mod-small"));
    assert.equal(bar.buttons.get("edit").disabled, true);
    click(env, reply);
    assert.deepEqual(replies, [reply]);
    assert.equal(bubbled, 0);
    const more = bar.add({ icon: "more-horizontal", label: "More actions", action: "more" });
    assert.equal(bar.buttons.get("more"), more);
  });

  it("a floating action bar positions against its host, and a bar can always show", () => {
    const { controls, host, env } = setup();
    const row = env.element("div", { parent: host });
    const bar = controls.actionBar(row, { float: true });
    assert.ok(bar.el.classList.contains("mod-float"));
    assert.ok(row.classList.contains("orbit-ui-action-host"));
    assert.equal(bar.el.hasAttribute("aria-label"), false);
    assert.equal(controls.actionBar(host, { reveal: "always" }).el.dataset.reveal, "always");
  });
});

describe("controls: choice cards", () => {
  const OPTIONS = [
    { id: "team", title: "Team can edit", help: "Everyone in the team" },
    { id: "participants", title: "Participants only" },
    { id: "owner", title: "Only the owner", disabled: true },
    { id: "admins", title: "Admins" },
  ];

  it("single choice cards are a radio group with one tab stop on the chosen card", () => {
    const { controls, host } = setup();
    const group = controls.choiceCards(host, { options: OPTIONS, value: "participants", label: "Permissions", field: "permission" });
    assert.equal(group.el.getAttribute("role"), "radiogroup");
    assert.equal(group.el.getAttribute("aria-label"), "Permissions");
    assert.equal(group.el.dataset.field, "permission");
    const cards = group.el.children;
    assert.deepEqual(cards.map(card => card.getAttribute("role")), ["radio", "radio", "radio", "radio"]);
    assert.deepEqual(cards.map(card => card.getAttribute("aria-checked")), ["false", "true", "false", "false"]);
    assert.deepEqual(cards.map(card => card.tabIndex), [-1, 0, -1, -1]);
    assert.equal(group.get(), "participants");
  });

  it("arrow keys move and choose in a radio group, skip disabled cards, and only move when focus does not choose", () => {
    const { env, controls, host } = setup();
    const changes = [];
    const group = controls.choiceCards(host, { options: OPTIONS, value: "team", onChange: value => changes.push(value) });
    const [team, , , admins] = group.el.children;
    team.focus();
    env.key(team, "ArrowDown");
    assert.equal(env.doc.activeElement.dataset.id, "participants");
    env.key(env.doc.activeElement, "ArrowDown");
    assert.equal(env.doc.activeElement, admins);
    assert.deepEqual(changes, ["participants", "admins"]);
    env.key(admins, "Home");
    assert.equal(env.doc.activeElement, team);
    const still = controls.choiceCards(host, { options: OPTIONS, value: "team", followFocus: false, onChange: value => changes.push(value) });
    const first = still.el.children[0];
    first.focus();
    env.key(first, "End");
    assert.equal(env.doc.activeElement.dataset.id, "admins");
    assert.equal(still.get(), "team");
    click(env, env.doc.activeElement);
    assert.equal(still.get(), "admins");
    assert.deepEqual(changes, ["participants", "admins", "team", "admins"]);
  });

  it("multiple choice cards toggle each card and report every chosen id", () => {
    const { env, controls, host } = setup();
    const changes = [];
    const group = controls.choiceCards(host, { options: OPTIONS, multiple: true, value: ["team"], onChange: value => changes.push(value) });
    assert.equal(group.el.getAttribute("role"), "group");
    assert.ok(group.el.classList.contains("mod-multiple"));
    const cards = group.el.children;
    assert.deepEqual(cards.map(card => card.getAttribute("role")), ["checkbox", "checkbox", "checkbox", "checkbox"]);
    assert.deepEqual(cards.map(card => card.tabIndex), [0, 0, -1, 0]);
    click(env, cards[1]);
    click(env, cards[0]);
    click(env, cards[2]);
    assert.deepEqual(changes, [["team", "participants"], ["participants"]]);
  });

  it("set() and setDisabled() never call onChange, and a disabled group refuses clicks", () => {
    const { env, controls, host } = setup();
    let changes = 0;
    const group = controls.choiceCards(host, { options: OPTIONS, value: "team", onChange: () => { changes++; } });
    group.set("admins");
    assert.equal(group.get(), "admins");
    group.set("nothing");
    assert.equal(group.get(), undefined);
    group.setDisabled(true);
    click(env, group.el.children[0]);
    assert.ok(group.el.children.every(card => card.disabled));
    group.setDisabled(false);
    assert.equal(group.el.children[2].disabled, true);
    assert.equal(changes, 0);
  });

  it("a card is named by its title and described by its help, with ids unique across bundles", () => {
    const { env, controls, host } = setup();
    const other = loadControls(env).controls;
    const a = controls.choiceCards(host, { options: OPTIONS.slice(0, 1) }).el.children[0];
    const b = other.choiceCards(host, { options: OPTIONS.slice(0, 1) }).el.children[0];
    const titleOf = card => env.doc.getElementById(card.getAttribute("aria-labelledby"));
    assert.equal(titleOf(a).textContent, "Team can edit");
    assert.equal(env.doc.getElementById(a.getAttribute("aria-describedby")).textContent, "Everyone in the team");
    assert.notEqual(a.getAttribute("aria-labelledby"), b.getAttribute("aria-labelledby"));
  });

  it("cardOf gives the caller the card, its title and its extra slot", () => {
    const { env, controls, host } = setup();
    const group = controls.choiceCards(host, { options: [{ id: 7, render: title => env.element("strong", { parent: title, text: "Seven" }) }] });
    const entry = group.cardOf("7");
    assert.equal(entry.title.textContent, "Seven");
    env.element("span", { parent: entry.extra, text: "3 votes" });
    assert.equal(entry.card.textContent, "Seven3 votes");
    assert.equal(group.cardOf("missing"), null);
  });
});

describe("controls: banner", () => {
  it("a banner shows its tone's icon, its lines and a fix, and hides what is empty", () => {
    const { env, controls, host } = setup();
    const notice = controls.banner(host, { tone: "warning", text: ["Sync is paused.", "Your edits stay on this device."], fix: "Open Orbit Sync to resume." });
    assert.equal(notice.el.dataset.tone, "warning");
    assert.equal(env.byClass("orbit-ui-banner-icon", notice.el)[0].children[0].getAttribute("data-icon"), "triangle-alert");
    assert.deepEqual(env.byClass("orbit-ui-banner-line", notice.el).map(node => node.textContent), ["Sync is paused.", "Your edits stay on this device."]);
    assert.equal(env.byClass("orbit-ui-banner-fix", notice.el)[0].hidden, false);
    assert.equal(env.byClass("orbit-ui-banner-actions", notice.el)[0].hidden, true);
    assert.equal(notice.el.hasAttribute("role"), false);
    const plain = controls.banner(host, { text: "Saved." });
    assert.equal(plain.el.dataset.tone, "info");
    assert.equal(env.byClass("orbit-ui-banner-fix", plain.el)[0].hidden, true);
    assert.equal(controls.banner(host, { tone: "shouty" }).el.dataset.tone, "info");
  });

  it("banner actions are small kit buttons with hooks, and Dismiss calls onClose", () => {
    const { env, controls, host } = setup();
    const done = [];
    const notice = controls.banner(host, { tone: "error", text: "Could not save.", onClose: () => done.push("closed"), actions: [
      { label: "Try again", action: "retry", variant: "primary", onClick: () => done.push("retry") },
    ] });
    const retry = env.byClass("orbit-ui-btn", notice.el).find(node => node.dataset.action === "retry");
    assert.ok(retry.classList.contains("mod-small") && retry.classList.contains("mod-primary"));
    click(env, retry);
    const close = env.byClass("orbit-ui-banner-close", notice.el)[0];
    assert.equal(close.getAttribute("aria-label"), "关闭提示");
    assert.equal(close.dataset.action, "dismiss");
    click(env, close);
    assert.deepEqual(done, ["retry", "closed"]);
  });

  it("a banner is a live region only when asked, and an alert only for errors", () => {
    const { controls, host } = setup();
    const notice = controls.banner(host, { tone: "info", text: "Updated", live: true });
    assert.equal(notice.el.getAttribute("role"), "status");
    notice.set({ tone: "error" });
    assert.equal(notice.el.getAttribute("role"), "alert");
  });

  it("banner.set changes the text, the fix and the tone in place and draws a new icon only for a new tone", () => {
    const { env, controls, host, iconCalls } = setup();
    const notice = controls.banner(host, { tone: "info", text: "One" });
    const icons = iconCalls.length;
    notice.set({ text: "Two" });
    assert.equal(iconCalls.length, icons);
    notice.set({ tone: "success", fix: "Nothing to do." });
    assert.equal(iconCalls.length, icons + 1);
    assert.equal(env.byClass("orbit-ui-banner-text", notice.el)[0].textContent, "Two");
    assert.equal(env.byClass("orbit-ui-banner-fix", notice.el)[0].textContent, "Nothing to do.");
    notice.remove();
    assert.equal(notice.el.isConnected, false);
  });
});

describe("controls: error state", () => {
  it("an error state shows its title, detail and a Retry that calls back", () => {
    const { env, controls, host } = setup();
    let retried = 0;
    const state = controls.errorState(host, { title: "Couldn't load the list", detail: "The server did not answer.", retry: () => { retried++; } });
    assert.equal(env.byClass("orbit-ui-error-state-title", state.el)[0].textContent, "Couldn't load the list");
    assert.equal(env.byClass("orbit-ui-error-state-text", state.el)[0].textContent, "The server did not answer.");
    const retry = env.byClass("orbit-ui-btn", state.el).find(node => node.dataset.action === "retry");
    assert.equal(retry.textContent, "重试");
    click(env, retry);
    assert.equal(retried, 1);
    state.set({ detail: "" });
    assert.equal(env.byClass("orbit-ui-error-state-text", state.el)[0].hidden, true);
  });

  it("an error state announces itself only when asked, and shows details only when it has them", () => {
    const { env, controls, host } = setup();
    const quiet = controls.errorState(host, { title: "x" });
    assert.equal(quiet.el.hasAttribute("role"), false);
    assert.equal(env.byClass("orbit-ui-error-state-details", quiet.el)[0].hidden, true);
    assert.equal(env.byClass("orbit-ui-btn", quiet.el).length, 0);
    const loud = controls.errorState(host, { title: "x", announce: true, details: "HTTP 502 at /repos" });
    assert.equal(loud.el.getAttribute("role"), "alert");
    const details = env.byClass("orbit-ui-error-state-details", loud.el)[0];
    assert.equal(details.hidden, false);
    assert.equal(env.byClass("orbit-ui-error-state-summary", details)[0].textContent, "详情");
    assert.equal(env.byClass("orbit-ui-error-state-trace", details)[0].textContent, "HTTP 502 at /repos");
  });
});

const STATUSES = [
  { id: "todo", label: "To do", tone: "gray" },
  { id: "doing", label: "In progress", tone: "yellow" },
  { id: "blocked", label: "Blocked", tone: "red", disabled: true },
  { id: "review", label: "In review", tone: "purple" },
  { id: "done", label: "Done", tone: "green" },
];
const PROJECTS = ["Orbit", "Orbit Tools", "Orbit Zhiyin", "Orbit Durable", "TeamHub", "Brand", "Labs Page", "Notes", "Archive", "Garden"].map((name, index) => ({ id: `p${index}`, label: name, hint: `repo-${index}` }));

function panelOf(env) { return env.byClass("orbit-ui-overlay")[0] || null; }
function optionsOf(env) { return env.byClass("orbit-ui-menu-option", panelOf(env)); }

describe("controls: menu button", () => {
  it("a menu button names its field without a tooltip and shows the chosen option", () => {
    const { env, controls, host } = setup();
    const menu = controls.menuButton(host, { label: "Status", value: "doing", options: STATUSES, field: "status" });
    const trigger = menu.el;
    assert.equal(trigger.getAttribute("aria-haspopup"), "listbox");
    assert.equal(trigger.getAttribute("aria-expanded"), "false");
    assert.equal(trigger.hasAttribute("aria-label"), false);
    assert.equal(trigger.dataset.field, "status");
    assert.equal(trigger.dataset.value, "doing");
    assert.equal(env.byClass("orbit-ui-sr", trigger)[0].textContent, "Status：");
    assert.equal(env.byClass("orbit-ui-btn-label", trigger)[0].textContent, "In progress");
    assert.equal(env.byClass("orbit-ui-menu-button-icon", trigger)[0].dataset.tone, "yellow");
    assert.equal(trigger.textContent, "Status：In progress");
    const shown = controls.menuButton(host, { label: "Sort", showLabel: true, value: "done", options: STATUSES });
    assert.equal(env.byClass("orbit-ui-btn-label", shown.el)[0].textContent, "Sort：Done");
    assert.equal(env.byClass("orbit-ui-sr", shown.el).length, 0);
  });

  it("a short menu opens as a listbox of options with the chosen one selected and focused", () => {
    const { env, controls, host } = setup();
    const menu = controls.menuButton(host, { label: "Status", value: "review", options: STATUSES });
    click(env, menu.el);
    const panel = panelOf(env);
    assert.equal(panel.getAttribute("role"), "listbox");
    assert.equal(panel.getAttribute("aria-label"), "Status");
    assert.equal(menu.el.getAttribute("aria-expanded"), "true");
    const options = optionsOf(env);
    assert.deepEqual(options.map(option => option.getAttribute("role")), ["option", "option", "option", "option", "option"]);
    assert.deepEqual(options.map(option => option.getAttribute("aria-selected")), ["false", "false", "false", "true", "false"]);
    assert.equal(options[2].getAttribute("aria-disabled"), "true");
    assert.equal(env.doc.activeElement, options[3]);
    assert.equal(env.byClass("orbit-ui-menu-search").length, 0);
  });

  it("arrows, Home and End move through enabled options; Enter chooses once and gives focus back", () => {
    const { env, controls, host } = setup();
    const changes = [];
    const menu = controls.menuButton(host, { label: "Status", value: "todo", options: STATUSES, onChange: id => changes.push(id) });
    click(env, menu.el);
    env.key(env.doc.activeElement, "ArrowDown");
    assert.equal(env.doc.activeElement.dataset.id, "doing");
    env.key(env.doc.activeElement, "ArrowDown");
    assert.equal(env.doc.activeElement.dataset.id, "review");
    env.key(env.doc.activeElement, "End");
    assert.equal(env.doc.activeElement.dataset.id, "done");
    env.key(env.doc.activeElement, "ArrowDown");
    assert.equal(env.doc.activeElement.dataset.id, "done");
    env.key(env.doc.activeElement, "Home");
    env.key(env.doc.activeElement, "ArrowDown");
    env.key(env.doc.activeElement, "Enter");
    assert.deepEqual(changes, ["doing"]);
    assert.equal(panelOf(env), null);
    assert.equal(env.doc.activeElement, menu.el);
    assert.equal(menu.el.dataset.value, "doing");
    assert.equal(menu.value, "doing");
    assert.equal(menu.el.getAttribute("aria-expanded"), "false");
  });

  it("Escape closes the menu without a choice and gives focus back", () => {
    const { env, controls, host } = setup();
    let changes = 0;
    const menu = controls.menuButton(host, { label: "Status", value: "todo", options: STATUSES, onChange: () => { changes++; } });
    click(env, menu.el);
    env.key(env.doc.activeElement, "ArrowDown");
    env.key(env.doc.activeElement, "Escape");
    assert.equal(panelOf(env), null);
    assert.equal(env.doc.activeElement, menu.el);
    assert.equal(changes, 0);
    assert.equal(menu.el.getAttribute("aria-expanded"), "false");
    click(env, menu.el);
    assert.ok(panelOf(env));
  });

  it("choosing the current value or a disabled option calls nothing", () => {
    const { env, controls, host } = setup();
    let changes = 0;
    const menu = controls.menuButton(host, { label: "Status", value: "todo", options: STATUSES, onChange: () => { changes++; } });
    click(env, menu.el);
    click(env, optionsOf(env)[2]);
    assert.ok(panelOf(env));
    click(env, optionsOf(env)[0]);
    assert.equal(panelOf(env), null);
    assert.equal(changes, 0);
  });

  it("a click on an option chooses it, and pointer hover marks an option without moving focus", () => {
    const { env, controls, host } = setup();
    const changes = [];
    const menu = controls.menuButton(host, { label: "Status", value: "todo", options: STATUSES, onChange: id => changes.push(id) });
    click(env, menu.el);
    const options = optionsOf(env);
    const focused = env.doc.activeElement;
    env.event(env.byClass("orbit-ui-menu-option-label", options[4])[0], "pointermove");
    assert.ok(options[4].classList.contains("is-active"));
    assert.equal(env.doc.activeElement, focused);
    click(env, env.byClass("orbit-ui-menu-option-label", options[4])[0]);
    assert.deepEqual(changes, ["done"]);
  });

  it("a long menu searches from nine options on, filters as you type but not mid-composition, and says when nothing matches", () => {
    const { env, controls, host } = setup();
    assert.equal(controls.MENU_SEARCH_MIN_OPTIONS, 9);
    const changes = [];
    const menu = controls.menuButton(host, { label: "Project", value: "p1", options: PROJECTS, onChange: id => changes.push(id) });
    click(env, menu.el);
    const panel = panelOf(env);
    assert.equal(panel.getAttribute("role"), "dialog");
    const input = env.byClass("orbit-ui-menu-search", panel)[0];
    const list = env.byClass("orbit-ui-menu-list", panel)[0];
    assert.equal(env.doc.activeElement, input);
    assert.equal(input.getAttribute("role"), "combobox");
    assert.equal(input.getAttribute("aria-controls"), list.id);
    assert.equal(list.getAttribute("role"), "listbox");
    assert.equal(input.getAttribute("aria-activedescendant"), optionsOf(env)[1].id);
    env.event(input, "compositionstart");
    input.value = "zhi";
    env.event(input, "input");
    assert.equal(optionsOf(env).filter(option => !option.hidden).length, PROJECTS.length);
    env.event(input, "compositionend");
    assert.deepEqual(optionsOf(env).filter(option => !option.hidden).map(option => option.dataset.id), ["p2"]);
    assert.equal(input.getAttribute("aria-activedescendant"), optionsOf(env)[2].id);
    input.value = "repo-9";
    env.event(input, "input");
    assert.deepEqual(optionsOf(env).filter(option => !option.hidden).map(option => option.dataset.id), ["p9"]);
    input.value = "nothing like this";
    env.event(input, "input");
    assert.equal(env.byClass("orbit-ui-menu-empty", panel)[0].hidden, false);
    assert.equal(env.byClass("orbit-ui-menu-empty", panel)[0].textContent, "没有匹配项");
    assert.equal(input.hasAttribute("aria-activedescendant"), false);
    env.key(input, "Enter");
    assert.deepEqual(changes, []);
    input.value = "durable";
    env.event(input, "input");
    env.key(input, "Enter", { isComposing: true });
    assert.deepEqual(changes, []);
    env.key(input, "Enter");
    assert.deepEqual(changes, ["p3"]);
    assert.equal(panelOf(env), null);
    const short = controls.menuButton(host, { options: PROJECTS.slice(0, 3), search: true });
    click(env, short.el);
    assert.equal(env.byClass("orbit-ui-menu-search", panelOf(env)).length, 1);
  });

  it("type-ahead jumps to the next option that starts with the typed letters", () => {
    const { env, controls, host } = setup();
    const menu = controls.menuButton(host, { label: "Project", value: "p0", options: PROJECTS, search: false });
    click(env, menu.el);
    env.key(env.doc.activeElement, "o", { timeStamp: 1000 });
    assert.equal(env.doc.activeElement.dataset.id, "p1");
    env.key(env.doc.activeElement, "o", { timeStamp: 1100 + controls.MENU_TYPEAHEAD_RESET_MS });
    assert.equal(env.doc.activeElement.dataset.id, "p2");
    env.key(env.doc.activeElement, "t", { timeStamp: 5000 });
    assert.equal(env.doc.activeElement.dataset.id, "p4");
    env.key(env.doc.activeElement, "o", { timeStamp: 5000 + controls.MENU_TYPEAHEAD_RESET_MS * 2 });
    env.key(env.doc.activeElement, "r", { timeStamp: 5000 + controls.MENU_TYPEAHEAD_RESET_MS * 2 + 50 });
    env.key(env.doc.activeElement, "b", { timeStamp: 5000 + controls.MENU_TYPEAHEAD_RESET_MS * 2 + 100 });
    env.key(env.doc.activeElement, "i", { timeStamp: 5000 + controls.MENU_TYPEAHEAD_RESET_MS * 2 + 150 });
    env.key(env.doc.activeElement, "t", { timeStamp: 5000 + controls.MENU_TYPEAHEAD_RESET_MS * 2 + 200 });
    env.key(env.doc.activeElement, " ", { timeStamp: 5000 + controls.MENU_TYPEAHEAD_RESET_MS * 2 + 250 });
    env.key(env.doc.activeElement, "z", { timeStamp: 5000 + controls.MENU_TYPEAHEAD_RESET_MS * 2 + 300 });
    assert.equal(env.doc.activeElement.dataset.id, "p2");
  });

  it("ArrowDown on the button opens the menu, ArrowUp opens it at the last option, and a second click closes it", () => {
    const { env, controls, host } = setup();
    const menu = controls.menuButton(host, { label: "Status", value: "todo", options: STATUSES });
    menu.el.focus();
    env.key(menu.el, "ArrowDown");
    assert.equal(env.doc.activeElement.dataset.id, "todo");
    click(env, menu.el);
    assert.equal(panelOf(env), null);
    env.key(menu.el, "ArrowUp");
    assert.equal(env.doc.activeElement.dataset.id, "done");
    menu.close();
    assert.equal(panelOf(env), null);
  });

  it("Tab closes the menu and leaves focus on its button", () => {
    const { env, controls, host } = setup();
    const menu = controls.menuButton(host, { label: "Status", value: "todo", options: STATUSES });
    click(env, menu.el);
    const event = env.key(env.doc.activeElement, "Tab");
    assert.equal(event.defaultPrevented, true);
    assert.equal(panelOf(env), null);
    assert.equal(env.doc.activeElement, menu.el);
  });

  it("set and setOptions update the button and an open menu, keep focus in it, and never call onChange", () => {
    const { env, controls, host } = setup();
    let changes = 0;
    const menu = controls.menuButton(host, { label: "Status", value: "todo", options: STATUSES, onChange: () => { changes++; } });
    click(env, menu.el);
    menu.set("done");
    assert.equal(menu.el.dataset.value, "done");
    assert.deepEqual(optionsOf(env).map(option => option.getAttribute("aria-selected")), ["false", "false", "false", "false", "true"]);
    menu.setOptions([{ id: "new", label: "New" }, { id: "done", label: "Finished" }]);
    assert.equal(optionsOf(env).length, 2);
    assert.equal(env.byClass("orbit-ui-btn-label", menu.el)[0].textContent, "Finished");
    assert.equal(env.doc.activeElement.dataset.id, "done");
    menu.set("gone");
    assert.equal(menu.el.classList.contains("is-placeholder"), true);
    assert.equal(env.byClass("orbit-ui-btn-label", menu.el)[0].textContent, "选择…");
    assert.equal(changes, 0);
  });

  it("a closed or destroyed menu leaves no listener, observer or timer behind", () => {
    const { env, controls, host } = setup();
    const before = { doc: env.listenerCount(env.doc), win: env.listenerCount(env.win), observers: env.counters.observers, timers: env.counters.timers, frames: env.counters.frames };
    const menu = controls.menuButton(host, { label: "Project", value: "p1", options: PROJECTS });
    click(env, menu.el);
    assert.ok(env.listenerCount(env.doc) > before.doc);
    assert.ok(env.counters.observers > before.observers);
    env.key(env.doc.activeElement, "Escape");
    const after = () => ({ doc: env.listenerCount(env.doc), win: env.listenerCount(env.win), observers: env.counters.observers, timers: env.counters.timers, frames: env.counters.frames });
    assert.deepEqual(after(), before);
    click(env, menu.el);
    menu.destroy();
    assert.equal(panelOf(env), null);
    assert.deepEqual(after(), before);
    click(env, menu.el);
    env.press(env.doc.body);
    assert.equal(panelOf(env), null);
    assert.deepEqual(after(), before);
  });

  it("a quiet menu button can hang its padding, shows a placeholder while nothing is chosen, and a disabled one never opens", () => {
    const { env, controls, host } = setup();
    const menu = controls.menuButton(host, { label: "Assignee", options: STATUSES, quiet: true, flush: true, placeholder: "Nobody" });
    assert.ok(menu.el.classList.contains("mod-quiet") && menu.el.classList.contains("mod-flush"));
    assert.ok(menu.el.classList.contains("is-placeholder"));
    assert.equal(env.byClass("orbit-ui-btn-label", menu.el)[0].textContent, "Nobody");
    assert.equal(menu.el.dataset.value, "");
    menu.setDisabled(true);
    click(env, menu.el);
    assert.equal(panelOf(env), null);
  });
});

describe("controls: hooks, names and words", () => {
  it("every control the helpers build has a stable hook and an accessible name", () => {
    const { env, controls, host } = setup();
    controls.menuButton(host, { label: "Project", field: "project", value: "p1", options: PROJECTS });
    controls.banner(host, { text: "x", onClose: () => {}, actions: [{ label: "Retry", action: "retry" }] });
    controls.errorState(host, { title: "x", retry: () => {}, details: "trace" });
    controls.freshness(host, { state: "fresh" });
    controls.newItemsPill(host, { count: 2 });
    controls.personChip(host, "a", { label: "A", onClick: () => {}, onRemove: () => {} });
    controls.inlineMark(host, { text: "1", label: "One", action: "one", onClick: () => {} });
    controls.actionBar(host, { actions: [{ icon: "reply", label: "Reply", action: "reply" }] });
    controls.choiceCards(host, { field: "mode", label: "Mode", options: [{ id: "a", title: "A" }] });
    env.event(env.byClass("orbit-ui-menu-button", host)[0], "click");
    const interactive = env.all().filter(node => ["BUTTON", "INPUT", "SUMMARY"].includes(node.tagName) || ["option", "radio", "checkbox"].includes(node.getAttribute("role")));
    const nameOf = node => (node.getAttribute("aria-label") || (node.getAttribute("aria-labelledby") ? env.doc.getElementById(node.getAttribute("aria-labelledby"))?.textContent : "") || node.textContent || "").trim();
    const hookOf = node => ["data-action", "data-field", "data-id"].some(name => node.hasAttribute(name));
    assert.ok(interactive.length >= 15);
    assert.deepEqual(interactive.filter(node => !nameOf(node)).map(node => node.className), []);
    assert.deepEqual(interactive.filter(node => !hookOf(node)).map(node => node.className), []);
  });

  it("the controls speak of rows, entries and states, never of people, teams or GitHub", () => {
    const words = /github|pull request|\bteam|member|\blogin\b|\bissue/i;
    for (const file of ["ui/controls.js", "locales/shared/controls.js"]) assert.equal(words.test(fs.readFileSync(path.join(ORBIT_CORE_ROOT, file), "utf8")), false, file);
  });
});

describe("controls: strings", () => {
  it("every word the controls show has a Chinese entry in the controls catalog", async () => {
    const { extractTranslationKeys } = await import(pathToFileURL(path.join(ORBIT_CORE_ROOT, "build/bundler.mjs")).href);
    const keys = extractTranslationKeys(fs.readFileSync(path.join(ORBIT_CORE_ROOT, "ui/controls.js"), "utf8"));
    const catalog = (await import(pathToFileURL(path.join(ORBIT_CORE_ROOT, "locales/shared/controls.js")).href)).default;
    assert.ok(keys.length >= 15);
    assert.deepEqual(keys.filter(key => !Object.hasOwn(catalog, key)), []);
  });

  it("the controls catalog agrees with the collab and personal catalogs on every key they share", async () => {
    const catalog = (await import(pathToFileURL(path.join(ORBIT_CORE_ROOT, "locales/shared/controls.js")).href)).default;
    const conflicts = [];
    const root = path.join(ORBIT_CORE_ROOT, "locales");
    let shared = 0;
    for (const folder of ["collab", "personal"]) {
      for (const file of fs.readdirSync(path.join(root, folder))) {
        const other = (await import(pathToFileURL(path.join(root, folder, file)).href)).default;
        shared += Object.keys(catalog).filter(key => Object.hasOwn(other, key)).length;
        for (const [key, text] of Object.entries(catalog)) if (Object.hasOwn(other, key) && other[key] !== text) conflicts.push(`${folder}/${file}: ${key}`);
      }
    }
    assert.ok(shared >= 10);
    assert.deepEqual(conflicts, []);
  });
});

function stripCssComments(text) { return text.replace(/\/\*[\s\S]*?\*\//g, ""); }

function splitTopLevel(text, separator) {
  const parts = [];
  let depth = 0, start = 0, quote = "";
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (quote) { if (char === quote) quote = ""; continue; }
    if (char === "\"" || char === "'") quote = char;
    else if (char === "(" || char === "[") depth++;
    else if (char === ")" || char === "]") depth--;
    else if (char === separator && depth === 0) { parts.push(text.slice(start, index)); start = index + 1; }
  }
  parts.push(text.slice(start));
  return parts.map(part => part.trim()).filter(Boolean);
}

function parseCss(source) {
  const text = stripCssComments(source);
  const rules = [];
  let index = 0;
  const skipBlock = () => { let depth = 1; while (index < text.length && depth) { if (text[index] === "{") depth++; else if (text[index] === "}") depth--; index++; } };
  const readUntil = stops => {
    const start = index;
    let depth = 0;
    while (index < text.length && !(depth === 0 && stops.includes(text[index]))) {
      if (text[index] === "(") depth++;
      else if (text[index] === ")") depth--;
      index++;
    }
    return text.slice(start, index);
  };
  const block = context => {
    while (index < text.length) {
      while (/\s/.test(text[index] || "")) index++;
      if (index >= text.length) return;
      if (text[index] === "}") { index++; return; }
      const prelude = readUntil(["{", ";", "}"]).trim();
      if (text[index] === ";") { index++; continue; }
      if (text[index] === "}") continue;
      index++;
      if (/^@keyframes/.test(prelude)) { rules.push({ keyframes: prelude.split(/\s+/)[1] }); skipBlock(); continue; }
      if (prelude.startsWith("@")) { block([...context, prelude]); continue; }
      const body = readUntil(["}"]);
      index++;
      const declarations = splitTopLevel(body, ";").map(part => {
        const colon = part.indexOf(":");
        return { property: part.slice(0, colon).trim(), value: part.slice(colon + 1).trim() };
      });
      rules.push({ selectors: splitTopLevel(prelude, ","), declarations, context });
    }
  };
  block([]);
  return rules;
}

function specificity(selector) {
  let ids = 0, classes = 0, types = 0, index = 0;
  const add = ([a, b, c]) => { ids += a; classes += b; types += c; };
  const identEnd = from => { let end = from; while (end < selector.length && /[\w-]/.test(selector[end])) end++; return end; };
  const groupEnd = from => { let depth = 0; for (let end = from; end < selector.length; end++) { if (selector[end] === "(") depth++; else if (selector[end] === ")" && --depth === 0) return end; } return selector.length; };
  while (index < selector.length) {
    const char = selector[index];
    if (char === "#") { ids++; index = identEnd(index + 1); }
    else if (char === ".") { classes++; index = identEnd(index + 1); }
    else if (char === "[") { classes++; index = selector.indexOf("]", index) + 1; }
    else if (char === ":" && selector[index + 1] === ":") { types++; index = identEnd(index + 2); if (selector[index] === "(") index = groupEnd(index) + 1; }
    else if (char === ":") {
      const end = identEnd(index + 1), name = selector.slice(index + 1, end);
      if (selector[end] === "(") {
        const close = groupEnd(end), inner = selector.slice(end + 1, close);
        if (["is", "not", "has"].includes(name)) add(splitTopLevel(inner, ",").map(specificity).reduce((best, next) => (compareSpecificity(next, best) > 0 ? next : best), [0, 0, 0]));
        else if (name !== "where") classes++;
        index = close + 1;
      } else { classes++; index = end; }
    } else if (/[a-zA-Z]/.test(char)) { types++; index = identEnd(index); }
    else index++;
  }
  return [ids, classes, types];
}

function compareSpecificity(a, b) { for (let index = 0; index < 3; index++) if (a[index] !== b[index]) return a[index] - b[index]; return 0; }

function subjectOf(selector) {
  let depth = 0, cut = 0;
  for (let index = 0; index < selector.length; index++) {
    const char = selector[index];
    if (char === "(" || char === "[") depth++;
    else if (char === ")" || char === "]") depth--;
    else if (depth === 0 && (char === " " || char === ">" || char === "+" || char === "~")) cut = index + 1;
  }
  return selector.slice(cut).trim();
}

function compoundsOf(subject) {
  const match = /^(.*?):is\((.*)\)(.*)$/.exec(subject);
  if (!match || match[1].includes("(")) return [subject];
  return splitTopLevel(match[2], ",").flatMap(inner => compoundsOf(`${match[1]}${inner}${match[3]}`));
}

function describeCompound(compound) {
  const bare = compound.replace(/:(not|has|where)\((?:[^()]|\([^()]*\))*\)/g, "");
  const negations = [...compound.matchAll(/:not\(((?:[^()]|\([^()]*\))*)\)/g)].map(match => match[1]);
  return {
    tag: (/^[a-zA-Z][\w-]*/.exec(bare) || [""])[0].toLowerCase(),
    classes: [...bare.matchAll(/\.([\w-]+)/g)].map(match => match[1]),
    attributes: [...bare.matchAll(/\[([\w-]+)(?:="([^"]*)")?\]/g)].map(match => ({ name: match[1], value: match[2] ?? null })),
    states: [...bare.replace(/::[\w-]+/g, "").matchAll(/:([\w-]+)/g)].map(match => match[1]),
    pseudoElement: (/::[\w-]+/.exec(bare) || [""])[0],
    negated: negations.flatMap(group => [...group.matchAll(/\[([\w-]+)(?:="([^"]*)")?\]/g)].map(match => ({ name: match[1], value: match[2] ?? null }))),
    negatedStates: negations.flatMap(group => [...group.matchAll(/:([\w-]+)/g)].map(match => match[1])),
  };
}

function contradicts(a, b) {
  for (const left of a.attributes) {
    for (const right of b.attributes) if (left.name === right.name && left.value !== null && right.value !== null && left.value !== right.value) return true;
    for (const negated of b.negated) if (negated.name === left.name && (negated.value === null || negated.value === left.value)) return true;
  }
  for (const right of b.attributes) for (const negated of a.negated) if (negated.name === right.name && (negated.value === null || negated.value === right.value)) return true;
  if (a.states.some(state => b.negatedStates.includes(state)) || b.states.some(state => a.negatedStates.includes(state))) return true;
  return Boolean(a.tag && b.tag && a.tag !== b.tag) || a.pseudoElement !== b.pseudoElement;
}

const BUILT_ELEMENTS = [
  { key: "orbit-ui-menu-button", classes: ["orbit-ui-btn", "orbit-ui-menu-button", "mod-quiet", "mod-small", "mod-large", "mod-flush", "is-placeholder"], attributes: ["type", "aria-haspopup", "aria-expanded", "aria-controls", "data-field", "data-value"] },
  { key: "orbit-ui-freshness", classes: ["orbit-ui-icon-btn", "orbit-ui-freshness", "mod-expand", "mod-small", "is-open"], attributes: ["type", "data-action", "data-state", "aria-busy"] },
  { key: "orbit-ui-person-chip-open", classes: ["orbit-ui-btn", "orbit-ui-person-chip-open", "mod-quiet"], attributes: ["type"] },
];

function canMeet(mine, theirs) {
  if (!mine.classes.some(name => theirs.classes.includes(name)) || contradicts(mine, theirs)) return false;
  const built = BUILT_ELEMENTS.find(item => mine.classes.includes(item.key));
  return !built || (theirs.classes.every(name => built.classes.includes(name)) && theirs.attributes.every(({ name }) => built.attributes.includes(name)));
}

const ALLOWED_TRANSITION_PROPERTIES = new Set(["transform", "opacity", "color", "background-color", "border-color", "box-shadow", "outline-color", "fill", "stroke"]);
const ALLOWED_KEYFRAMES = new Set(["orbit-ui-spin", "orbit-ui-progress", "orbit-ui-pulse"]);
const TOKEN_DURATIONS = new Set(["var(--orbit-ui-feedback)", "var(--orbit-ui-fast)"]);

describe("controls: the controls layer's own rules", () => {
  const rules = parseCss(CONTROLS_CSS).filter(rule => rule.selectors);

  it("the controls layer animates only allowed properties, with token durations and allow-listed keyframes", () => {
    const problems = [];
    for (const rule of rules) {
      for (const { property, value } of rule.declarations) {
        if (property === "transition" && value !== "none") {
          for (const item of splitTopLevel(value, ",")) {
            const [name, duration] = item.split(/\s+/);
            if (!ALLOWED_TRANSITION_PROPERTIES.has(name)) problems.push(`${rule.selectors[0]}: transition of ${name}`);
            if (!TOKEN_DURATIONS.has(duration)) problems.push(`${rule.selectors[0]}: duration ${duration}`);
          }
        }
        if (property === "animation" && value !== "none" && !ALLOWED_KEYFRAMES.has(value.split(/\s+/)[0])) problems.push(`${rule.selectors[0]}: animation ${value}`);
        if (property === "transition-property" || property === "animation-name") problems.push(`${rule.selectors[0]}: ${property}`);
      }
    }
    assert.deepEqual(parseCss(CONTROLS_CSS).filter(rule => rule.keyframes), []);
    assert.deepEqual(problems, []);
  });

  it("the controls layer turns every transition off under reduced motion", () => {
    const reduced = new Set(rules.filter(rule => rule.context.some(at => /prefers-reduced-motion:\s*reduce/.test(at)) && rule.declarations.some(item => item.property === "transition" && item.value === "none")).flatMap(rule => rule.selectors));
    const moving = rules.filter(rule => !rule.context.length && rule.declarations.some(item => item.property === "transition" && item.value !== "none")).flatMap(rule => rule.selectors);
    assert.deepEqual(moving.filter(selector => !reduced.has(selector)), []);
    const spinning = rules.filter(rule => !rule.context.length && rule.declarations.some(item => item.property === "animation")).flatMap(rule => rule.selectors);
    const slowed = new Set(rules.filter(rule => rule.context.some(at => /prefers-reduced-motion/.test(at)) && rule.declarations.some(item => item.property === "animation-duration")).flatMap(rule => rule.selectors));
    assert.deepEqual(spinning.filter(selector => !slowed.has(selector)), []);
  });

  it("every focus-visible rule of the controls layer draws the kit's focus ring and never only removes the outline", () => {
    const problems = [];
    for (const rule of rules) {
      const values = Object.fromEntries(rule.declarations.map(item => [item.property, item.value]));
      const draws = /--orbit-ui-focus-(color|ring|ring-inset)/.test(`${values.outline || ""} ${values["box-shadow"] || ""} ${values["border-color"] || ""}`);
      for (const selector of rule.selectors) {
        if (/:focus-visible/.test(subjectOf(selector)) && !draws) problems.push(selector);
        if (values.outline === "none" && !draws) problems.push(`${selector}: outline none without a ring`);
      }
    }
    assert.ok(rules.filter(rule => rule.selectors.some(selector => selector.includes(":focus-visible"))).length >= 6);
    assert.deepEqual(problems, []);
  });

  it("every display rule of the controls layer yields to the hidden attribute", () => {
    const hiddenRule = rules.find(rule => rule.selectors.length === 1 && rule.selectors[0].endsWith(")[hidden]") && rule.declarations.some(item => item.property === "display" && item.value === "none"));
    assert.ok(hiddenRule);
    const hidden = specificity(hiddenRule.selectors[0]);
    const hiddenClasses = new Set(compoundsOf(subjectOf(hiddenRule.selectors[0]).replace(/\[hidden\]$/, "")).flatMap(compound => describeCompound(compound).classes));
    const problems = [];
    for (const rule of rules) {
      if (rule === hiddenRule || rule.context.length) continue;
      const display = rule.declarations.find(item => item.property === "display");
      if (!display || display.value === "none") continue;
      for (const selector of rule.selectors) {
        const subject = describeCompound(subjectOf(selector));
        if (subject.pseudoElement) continue;
        const own = subject.classes.filter(name => !["orbit-ui-btn", "orbit-ui-icon-btn", "mod-quiet", "mod-small", "mod-expand", "mod-float", "mod-removable", "mod-action", "mod-multiple", "is-selected"].includes(name));
        if (!own.some(name => hiddenClasses.has(name))) problems.push(`${selector}: not in the hidden rule`);
        if (compareSpecificity(specificity(selector), hidden) >= 0) problems.push(`${selector}: outranks the hidden rule`);
      }
    }
    assert.deepEqual(problems, []);
  });

  it("the controls layer never ties with a rule of the base, overlay or people layer", () => {
    const others = ["panel.css", "modals.css", "cards.css", "markdown.css", "overlay.css", "collab-people.css"]
      .filter(name => fs.existsSync(path.join(ORBIT_CORE_ROOT, "styles", name)))
      .flatMap(name => parseCss(fs.readFileSync(path.join(ORBIT_CORE_ROOT, "styles", name), "utf8")).filter(rule => rule.selectors).map(rule => ({ ...rule, layer: name })));
    const ties = [];
    for (const mine of rules) {
      const properties = new Set(mine.declarations.map(item => item.property));
      for (const selector of mine.selectors) {
        const weight = specificity(selector);
        const subjects = compoundsOf(subjectOf(selector)).map(describeCompound);
        for (const theirs of others) {
          const differs = theirs.declarations.some(item => properties.has(item.property) && mine.declarations.find(own => own.property === item.property).value !== item.value);
          if (!differs) continue;
          for (const other of theirs.selectors) {
            if (compareSpecificity(weight, specificity(other)) !== 0) continue;
            const targets = compoundsOf(subjectOf(other)).map(describeCompound);
            const meet = subjects.some(left => targets.some(right => canMeet(left, right)));
            if (meet) ties.push(`${selector}  ~  ${theirs.layer}: ${other}`);
          }
        }
      }
    }
    assert.deepEqual(ties, []);
  });

  it("the controls layer out-specifies the base rules of the chip, the dot and the banner it restyles", () => {
    const base = parseCss(fs.readFileSync(path.join(ORBIT_CORE_ROOT, "styles/panel.css"), "utf8")).filter(rule => rule.selectors && !rule.context.length);
    const problems = [];
    for (const theirs of base) {
      for (const other of theirs.selectors) {
        const target = describeCompound(subjectOf(other));
        if (!["orbit-ui-chip", "orbit-ui-dot", "orbit-ui-banner"].some(name => target.classes.includes(name)) || target.pseudoElement || subjectOf(other) !== other) continue;
        for (const { property } of theirs.declarations) {
          const overriding = rules.filter(rule => !rule.context.length && rule.declarations.some(item => item.property === property)).flatMap(rule => rule.selectors)
            .filter(selector => compoundsOf(subjectOf(selector)).map(describeCompound).some(mine => target.classes.every(name => mine.classes.includes(name)) && !contradicts(mine, target)));
          if (overriding.length && !overriding.some(selector => compareSpecificity(specificity(selector), specificity(other)) > 0)) problems.push(`${other} { ${property} }`);
        }
      }
    }
    assert.deepEqual(problems, []);
  });

  it("the controls files hold no comment, no template placeholder and no remote URL", async () => {
    const { commentViolations } = await import(pathToFileURL(path.join(ORBIT_CORE_ROOT, "build/comments.mjs")).href);
    const files = ["ui/controls.js", "styles/controls.css", "locales/shared/controls.js", "test/controls.test.mjs", "test/helpers/controls-dom.mjs"];
    const found = files.flatMap(file => commentViolations(`Obsidian/orbit-core/${file}`, fs.readFileSync(path.join(ORBIT_CORE_ROOT, file), "utf8")).map(item => `${file}:${item.line}`));
    assert.deepEqual(found, []);
    assert.equal(CONTROLS_CSS.includes("${"), false);
    assert.equal(/url\(\s*["']?https?:/i.test(CONTROLS_CSS), false);
  });
});

const PALETTE = {
  light: { red: [233, 49, 71], orange: [236, 117, 0], yellow: [224, 172, 0], green: [8, 185, 78], cyan: [0, 191, 188], blue: [8, 109, 221], purple: [120, 82, 238], pink: [213, 57, 132] },
  dark: { red: [251, 70, 76], orange: [233, 151, 63], yellow: [224, 222, 113], green: [68, 207, 110], cyan: [83, 223, 221], blue: [2, 122, 255], purple: [168, 130, 255], pink: [250, 153, 205] },
};
const ACCENT = [138, 92, 245];
const SURFACES = { light: [[255, 255, 255], [246, 246, 246]], dark: [[28, 28, 28], [40, 40, 40], [30, 30, 30], [38, 38, 38]] };
const LABEL_COLOURS = ["d73a4a", "0075ca", "cfd3d7", "a2eeef", "7057ff", "008672", "e4e669", "d876e3", "ffffff", "000000", "fbca04", "0e8a16", "b60205", "5319e7",
  "c2e0c6", "bfdadc", "fef2c0", "f9d0c4", "1d76db", "c5def5", "e99695", "006b75", "bfd4f2", "d4c5f9", "ededed", "84b6eb", "fad8c7", "ff0000", "00ff00", "0000ff", "ffff00",
  "00ffff", "ff00ff", "808080"];
const AA_TEXT_CONTRAST = 4.5;

const toLinear = channel => { const value = channel / 255; return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4; };
const fromLinear = value => 255 * (value <= 0.0031308 ? 12.92 * value : 1.055 * value ** (1 / 2.4) - 0.055);
function oklchOf(rgb) {
  const [r, g, b] = rgb.map(toLinear);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return [L, Math.hypot(A, B), Math.atan2(B, A)];
}
function linearOf([L, C, H]) {
  const A = C * Math.cos(H), B = C * Math.sin(H);
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3, m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3, s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
}
const inGamut = linear => linear.every(value => value >= -1e-6 && value <= 1 + 1e-6);
const clipped = linear => linear.map(value => fromLinear(Math.min(1, Math.max(0, value))));
function chromaReduced([L, C, H]) {
  let low = 0, high = C;
  if (inGamut(linearOf([L, C, H]))) low = C;
  else for (let step = 0; step < 40; step++) { const mid = (low + high) / 2; if (inGamut(linearOf([L, mid, H]))) low = mid; else high = mid; }
  return clipped(linearOf([L, low, H]));
}
const luminance = rgb => { const [r, g, b] = rgb.map(value => toLinear(Math.min(255, Math.max(0, value)))); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const contrast = (a, b) => { const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x); return (high + 0.05) / (low + 0.05); };
const over = (tone, alpha, surface) => tone.map((value, index) => value * alpha + surface[index] * (1 - alpha));

function inkRule(theme, selectorPart) {
  const rule = parseCss(CONTROLS_CSS).filter(item => item.selectors && item.context.some(at => at.startsWith("@supports")))
    .find(item => item.selectors.some(selector => selector === `${theme === "dark" ? "body.theme-dark" : "body"} ${selectorPart}`));
  const value = rule?.declarations.find(item => item.property.endsWith("-ink"))?.value || "";
  const clamp = /(min|max)\(l,\s*([\d.]+)\)/.exec(value);
  return clamp ? { kind: clamp[1], limit: Number(clamp[2]) } : null;
}

describe("controls: readable chip ink (x-ui-system B-07)", () => {
  const tintOf = (pattern) => Number((pattern.exec(CONTROLS_CSS) || [])[1]);

  it("chip ink reaches 4.5:1 against its tint for every palette tone and label colour, in light and dark, however the colour is fitted to sRGB", () => {
    const toneTint = tintOf(/body \.orbit-ui-chip \{[^}]*background: rgba\(var\(--orbit-ui-tone\), ([\d.]+)\)/);
    const accentTint = tintOf(/body \.orbit-ui-chip\[data-tone="accent"\] \{[^}]*hsla\(var\(--interactive-accent-hsl\), ([\d.]+)\)/);
    assert.ok(toneTint > 0 && accentTint > 0);
    const worst = { light: Infinity, dark: Infinity };
    for (const theme of ["light", "dark"]) {
      const toneInk = inkRule(theme, ".orbit-ui-chip");
      const accentInk = inkRule(theme, '.orbit-ui-chip[data-tone="accent"]');
      assert.deepEqual([toneInk?.kind, accentInk?.kind], theme === "light" ? ["min", "min"] : ["max", "max"]);
      const samples = [
        ...Object.values(PALETTE[theme]).map(tone => [tone, toneInk, toneTint]),
        ...LABEL_COLOURS.map(hex => [[0, 2, 4].map(start => parseInt(hex.slice(start, start + 2), 16)), toneInk, toneTint]),
        [ACCENT, accentInk, accentTint],
      ];
      for (const [tone, ink, alpha] of samples) {
        const [L, C, H] = oklchOf(tone);
        const target = [ink.kind === "min" ? Math.min(L, ink.limit) : Math.max(L, ink.limit), C, H];
        for (const fitted of [clipped(linearOf(target)), chromaReduced(target)]) {
          for (const surface of SURFACES[theme]) worst[theme] = Math.min(worst[theme], contrast(fitted, over(tone, alpha, surface)));
        }
      }
    }
    assert.ok(worst.light >= AA_TEXT_CONTRAST, `light ${worst.light.toFixed(2)}`);
    assert.ok(worst.dark >= AA_TEXT_CONTRAST, `dark ${worst.dark.toFixed(2)}`);
  });

  it("the new-items ink follows the same accent rule as the accent chip", () => {
    for (const theme of ["light", "dark"]) assert.deepEqual(inkRule(theme, "button.orbit-ui-new-items"), inkRule(theme, '.orbit-ui-chip[data-tone="accent"]'));
  });
});
