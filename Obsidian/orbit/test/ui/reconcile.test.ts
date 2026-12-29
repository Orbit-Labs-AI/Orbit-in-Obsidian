import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { signal } from "@preact/signals";
import { createElement } from "preact";
import { createDom } from "../../../orbit-testkit/dom.mjs";
import { Refusal } from "../../src/kernel/index.ts";
import { component, h, type Ground } from "../../src/ui/component.ts";
import type { Host } from "../../src/ui/host.ts";
import { openLayer } from "../../src/ui/layers.ts";
import { Life, type Win } from "../../src/ui/life.ts";
import { mount } from "../../src/ui/mount.ts";
import { Button } from "../../src/ui/parts/button/button.ts";
import { DateField } from "../../src/ui/parts/date-field/date-field.ts";
import { openDialog } from "../../src/ui/parts/dialog/matter.ts";
import { styles } from "./kit/serve.ts";
import { presses } from "../../src/ui/shell/press.ts";
import { refusals } from "../../src/ui/shell/refusal.ts";
import { s } from "../../src/ui/schema.ts";
import { fakeClock, fakeKeep } from "./fakes.ts";

function domHost() {
  const dom = createDom({ language: "en" });
  const win = dom.window as unknown as Win;
  const mutable = win as unknown as Record<string, unknown>;
  if (!mutable["customElements"]) {
    const registry = new Map<string, unknown>();
    mutable["customElements"] = { get: (name: string) => registry.get(name), define: (name: string, ctor: unknown) => { registry.set(name, ctor); } };
  }
  const frames = new Map<number, (t: number) => void>();
  let seq = 0;
  mutable["requestAnimationFrame"] = (fn: (t: number) => void) => { const id = ++seq; frames.set(id, fn); return id; };
  mutable["cancelAnimationFrame"] = (id: number) => { frames.delete(id); };
  if (!mutable["matchMedia"]) {
    mutable["matchMedia"] = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  }
  const flushFrames = () => {
    for (let i = 0; i < 10 && frames.size > 0; i += 1) {
      const batch = [...frames.entries()];
      frames.clear();
      for (const [, fn] of batch) fn(0);
    }
  };
  const clock = fakeClock(), keep = fakeKeep(), language = signal<"zh" | "en">("en");
  const keyHandlers = new Set<(event: KeyboardEvent) => boolean>();
  const errors: unknown[] = [];
  const around = { win: signal(win as unknown as Win), clock, report: (error: unknown) => { errors.push(error); } };
  const life = new Life(around);
  const host: Host = {
    get home() { return ground; },
    life,
    language,
    clock,
    keep,
    icon: () => null,
    keys: (_w, _alone, take) => {
      keyHandlers.add(take);
      return () => { keyHandlers.delete(take); };
    },
    front: () => ({ elements: [], presses: "", bars: [] }),
    above: () => false,
    report: error => { errors.push(error); },
  };
  const ground: Ground = { ...around, host, view: life };
  const pressKey = (key: string) => {
    const raw = { key, isComposing: false, keyCode: 0, defaultPrevented: false, shiftKey: false, preventDefault() { raw.defaultPrevented = true; } };
    const event = raw as unknown as KeyboardEvent;
    for (const take of [...keyHandlers]) if (take(event)) return true;
    return false;
  };
  const dispose = () => { life.end(); dom.dispose?.(); };
  return { dom, win, ground, host, life, clock, keep, errors, pressKey, flushFrames, dispose };
}

test("closing a dialog with a pending refused save surfaces one toast offering the unsent text again", { tags: ["ui.late-refusal"] }, async () => {
  const env = domHost();
  try {
    const owner = env.life.child();
    let rejectSave!: (error: Error) => void;
    const dialogSpec = {
      key: "note:late-1",
      title: ["笔记", "Note"] as const,
      start: { body: "old" },
      draw: (form: { fields: { body: { value: string } } }) => {
        if (form.fields.body.value === "old") form.fields.body.value = "unsent words";
        return h(Button, { label: ["占位", "Stub"], onPress: () => {} });
      },
      save: {
        label: ["保存", "Save"] as const,
        run: () => new Promise<void>((_, fail) => { rejectSave = fail; }),
      },
    };
    const layer = openDialog(env.ground, owner, dialogSpec);
    assert.ok(layer?.open);
    const saveBtn = [...env.dom.document.querySelectorAll("button")].find(btn => btn.textContent?.includes("Save")) as HTMLButtonElement | undefined;
    assert.ok(saveBtn, "dialog save button exists");
    saveBtn.click();
    layer.close("closed");
    assert.equal(layer.open, false);

    rejectSave(new Refusal("not-allowed", { zh: "无权保存", en: "Not allowed to save" }));
    await new Promise(resolve => setTimeout(resolve, 0));
    env.flushFrames();

    const toasts = [...env.dom.document.querySelectorAll(".orbit-toast-text")].map(el => el.textContent ?? "");
    assert.ok(toasts.some(t => t.includes("Not allowed to save")), "late refusal toast shown");
    assert.equal(env.keep.read("draft:note:late-1") !== null, true, "unsent draft text preserved");
  } finally {
    env.dispose();
  }

  const env2 = domHost();
  try {
    const tell = refusals(() => null, presses(() => undefined), async () => {});
    const refusal = new Refusal("conflict", { zh: "已被修改", en: "Already changed" });
    tell(refusal, env2.ground);
    tell(refusal, env2.ground);
    env2.flushFrames();
    const conflictToasts = [...env2.dom.document.querySelectorAll(".orbit-toast-text")].filter(el => el.textContent?.includes("Already changed"));
    assert.equal(conflictToasts.length, 1, "refusal reported once");
  } finally {
    env2.dispose();
  }
});

test("overlays close topmost on Escape and clean up when owner or window unloads", { tags: ["ui.owner-overlays"] }, () => {
  const env = domHost();
  try {
    const ownerA = env.life.child(), ownerB = env.life.child();
    const reasons: string[] = [];
    const anchor = env.dom.document.createElement("button");
    env.dom.document.body.appendChild(anchor);
    const first = openLayer(env.ground, ownerA, { kind: "popover", anchor, onClose: r => reasons.push(`first:${r}`), draw: () => "first" })!;
    const second = openLayer(env.ground, ownerA, { kind: "dialog", onClose: r => reasons.push(`second:${r}`), draw: () => "second" })!;
    assert.deepEqual([first.open, second.open], [true, true]);

    assert.equal(env.pressKey("Escape"), true);
    assert.deepEqual([first.open, second.open, reasons], [true, false, ["second:escape"]]);

    ownerA.end();
    assert.deepEqual([first.open, reasons], [false, ["second:escape", "first:owner"]]);

    const third = openLayer(env.ground, ownerB, { kind: "dialog", onClose: r => reasons.push(`third:${r}`), draw: () => "third" })!;
    assert.equal(third.open, true);
    env.win.dispatchEvent(new env.win.Event("pagehide"));
    assert.deepEqual([third.open, reasons.at(-1)], [false, "third:window"]);
  } finally {
    env.dispose();
  }
});

test("render errors isolate locally in an inline error note while surrounding components remain intact", { tags: ["ui.render-guard"] }, async () => {
  const env = domHost();
  const prevDoc = globalThis.document;
  (globalThis as unknown as { document: Document }).document = env.dom.document;
  try {
    let shouldThrow = true;
    const Healthy = component({
      id: "reconcile-healthy",
      name: ["正常块", "Healthy block"],
      purpose: ["保持显示。", "Stay visible."],
      props: { label: s.words() },
      words: {},
      role: "region",
      keys: [],
      states: { ok: ["正常", "OK"] },
    }, ui => () => createElement("span", { class: "reconcile-ok" }, ui.say(ui.props.value.label)));
    const Flaky = component({
      id: "reconcile-flaky",
      name: ["易错块", "Flaky block"],
      purpose: ["测试错误边界。", "Test error boundary."],
      props: { label: s.words() },
      words: {},
      role: "region",
      keys: [],
      states: { ok: ["正常", "OK"] },
    }, ui => () => {
      if (shouldThrow) throw new Error("boom");
      return h(Healthy, { label: ui.props.value.label });
    });

    const place = env.dom.document.createElement("div");
    env.dom.document.body.appendChild(place);
    const mounted = mount(env.host, place, () => [
      h(Flaky, { label: ["恢复后", "Recovered"] }),
      h(Healthy, { label: ["相邻正常", "Sibling intact"] }),
    ]);
    try {
      assert.ok(place.querySelector(".orbit-broken"), "inline error note shown for broken component");
      assert.match(place.textContent ?? "", /Sibling intact/, "surrounding sibling remains rendered");
      assert.equal(env.errors.length > 0, true, "render error reported");

      shouldThrow = false;
      const retryBtn = place.querySelector(".orbit-broken-again") as HTMLButtonElement | null;
      assert.ok(retryBtn, "retry button rendered");
      retryBtn.click();
      await new Promise(resolve => setTimeout(resolve, 0));
      assert.equal(place.querySelector(".orbit-broken"), null, "inline error cleared after retry");
      assert.match(place.textContent ?? "", /Recovered/, "recovered component renders");
    } finally {
      mounted.end();
    }
  } finally {
    (globalThis as unknown as { document: Document }).document = prevDoc;
    env.dispose();
  }
});

test("date picker popover parses natural dates without committing mid-phrase, shows Monday-start calendar and presets, and commits only on explicit choice", { tags: ["ui.date-picker"] }, async () => {
  const env = domHost();
  const prevDoc = globalThis.document;
  (globalThis as unknown as { document: Document }).document = env.dom.document;
  try {
    const value = signal("2026-10-05");
    const commits: string[] = [];
    const place = env.dom.document.createElement("div");
    env.dom.document.body.appendChild(place);
    const mounted = mount(env.host, place, () =>
      h(DateField, {
        label: ["截止日期", "Due date"],
        value,
        today: "2026-10-05",
        onCommit: day => { commits.push(day); },
      }),
    );
    try {
      const trigger = place.querySelector(".orbit-date-field-trigger") as HTMLButtonElement | null;
      assert.ok(trigger, "date field trigger rendered");
      trigger.click();
      env.flushFrames();

      const slip = env.dom.document.querySelector(".orbit-date-field-slip");
      assert.ok(slip, "date popover opened");

      const weekdays = [...slip.querySelectorAll(".orbit-date-field-slip-wd")].map(el => el.textContent?.trim());
      assert.deepEqual(weekdays, ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"]);

      const presets = [...slip.querySelectorAll<HTMLButtonElement>(".orbit-date-field-slip-quick-btn")];
      assert.ok(presets.length >= 3, "quick presets shown");

      const phraseInput = slip.querySelector(".orbit-date-field-slip-phrase") as HTMLInputElement | null;
      assert.ok(phraseInput, "natural-language input rendered");
      for (const [phrase, expectedPreview] of [["10-28", "Oct 28"], ["tomorrow", "Oct 6"], ["next Monday", "Oct 12"], ["in 2 weeks", "Oct 19"]] as const) {
        phraseInput.value = phrase;
        phraseInput.dispatchEvent(new env.win.Event("input", { bubbles: true }));
        await new Promise(resolve => setTimeout(resolve, 0));
        env.flushFrames();
        const previewText: string = slip.querySelector(".orbit-date-field-slip-preview")?.textContent ?? "";
        assert.ok(previewText.includes(expectedPreview), `expected preview for ${phrase} to include ${expectedPreview}, got: ${previewText}`);
        assert.equal(value.value, "2026-10-05", "typing never commits mid-phrase");
        assert.deepEqual(commits, []);
      }

      assert.equal(env.pressKey("Escape"), true);
      await new Promise(resolve => setTimeout(resolve, 0));
      env.flushFrames();
      assert.equal(phraseInput.value, "", "first Escape clears phrase");
      assert.equal(env.pressKey("Escape"), true);
      await new Promise(resolve => setTimeout(resolve, 0));
      env.flushFrames();
      assert.equal(env.dom.document.querySelector(".orbit-date-field-slip"), null, "second Escape closes popover");
      assert.equal(value.value, "2026-10-05", "Escape preserves saved date");
      assert.deepEqual(commits, []);

      trigger.click();
      await new Promise(resolve => setTimeout(resolve, 0));
      env.flushFrames();
      const dayBtn = env.dom.document.querySelector('.orbit-date-field-slip [data-day="2026-10-28"]') as HTMLButtonElement | null;
      assert.ok(dayBtn, "calendar day button rendered");
      dayBtn.click();
      env.flushFrames();
      assert.equal(value.value, "2026-10-28");
      assert.deepEqual(commits, ["2026-10-28"]);
    } finally {
      mounted.end();
    }
  } finally {
    (globalThis as unknown as { document: Document }).document = prevDoc;
    env.dispose();
  }
});

test("unified stylesheet entry bundles all shared UI layers and component stylesheets into styles.css", { tags: ["ui.window-styles"] }, () => {
  const orbit = resolve(import.meta.dirname, "../..");
  const entry = readFileSync(join(orbit, "src/ui/styles.css"), "utf8");
  const bundled = styles();
  assert.ok(entry.includes("@layer orbit.base, orbit.parts, orbit.user;"));
  assert.ok(bundled.length > 5000, "bundled stylesheet is non-empty");
  const partCss = globSync("src/ui/parts/**/*.css", { cwd: orbit }).map(file => file.replaceAll("\\", "/"));
  assert.ok(partCss.length >= 20);
  for (const file of partCss) {
    const rel = "./" + file.slice("src/ui/".length);
    assert.ok(entry.includes(`@import "${rel}";`), `styles.css imports ${rel}`);
  }
  const buildScript = readFileSync(join(orbit, "scripts/build.ts"), "utf8");
  assert.ok(buildScript.includes('styleEntry = "src/ui/styles.css"'));
});
