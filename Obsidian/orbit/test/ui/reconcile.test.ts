import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { signal } from "@preact/signals";
import { createElement } from "preact";
import { Refusal } from "../../src/kernel/index.ts";
import { component, h, type Ground } from "../../src/ui/component.ts";
import type { Host } from "../../src/ui/host.ts";
import { openLayer } from "../../src/ui/layers.ts";
import { Life, type Win } from "../../src/ui/life.ts";
import { mount } from "../../src/ui/mount.ts";
import { Button } from "../../src/ui/parts/button/button.ts";
import { long } from "../../src/ui/long.ts";
import { DateField } from "../../src/ui/parts/date-field/date-field.ts";
import { formatRepeat, parseRepeat } from "../../src/ui/parts/date-field/calendar.ts";
import { openDialog } from "../../src/ui/parts/dialog/matter.ts";
import { LoadingState } from "../../src/ui/parts/loading-state/loading-state.ts";
import { PickerList, type PickerOption } from "../../src/ui/parts/picker/picker.ts";
import { toast } from "../../src/ui/parts/toast/toast.ts";
import { styles } from "./kit/serve.ts";
import { presses } from "../../src/ui/shell/press.ts";
import { refusals } from "../../src/ui/shell/refusal.ts";
import { s } from "../../src/ui/schema.ts";
import { domHost } from "./dom-host.ts";
import { fakeClock, fakeKeep } from "./fakes.ts";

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
    const tell = refusals(() => null, presses(() => undefined));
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

test("Escape closes a dialog below a hint that stands on a focused control, and takes the hint with it", { tags: ["ui.owner-overlays"] }, () => {
  const env = domHost();
  try {
    const order: string[] = [];
    const dialog = openLayer(env.ground, env.life, { kind: "dialog", draw: () => "dialog text", onClose: reason => order.push(`dialog:${reason}`) })!;
    const control = env.dom.document.createElement("button");
    dialog.element.append(control);
    control.focus();
    const hint = openLayer(env.ground, env.life, { kind: "hint", anchor: control, draw: () => "hint text", onClose: reason => order.push(`hint:${reason}`) })!;
    assert.deepEqual([dialog.open, hint.open], [true, true]);
    assert.equal(env.pressKey("Escape"), true);
    assert.deepEqual([dialog.open, hint.open], [false, false]);
    assert.deepEqual(order, ["hint:owner", "dialog:escape"]);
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
      for (const [phrase, expectedPreview] of [["10-28", "Wed 28 Oct"], ["tomorrow", "Tue 6 Oct"], ["next Monday", "Mon 12 Oct"], ["in 2 weeks", "Mon 19 Oct"]] as const) {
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

test("long list virtualization slices large key lists with spacer heights and keeps focused items mounted", { tags: ["ui.chunked-lists"] }, () => {
  const env = domHost();
  try {
    const keys = signal(Array.from({ length: 400 }, (_, i) => `row-${i}`));
    const guess = signal(32);
    const list = long({ life: env.life, ground: env.ground }, keys, { guess });
    assert.equal(list.index("row-250"), 250);
    assert.equal(list.top(10), 320);
    const drawn = list.drawn(300);
    assert.ok(drawn.some(entry => entry.index === 300), "focused off-screen row stays mounted");
    assert.ok(list.span.value.to < 400, "does not mount all 400 rows at once");
    assert.ok(list.span.value.below > 0, "below spacer accounts for unmounted tail rows");
  } finally {
    env.dispose();
  }
});

test("picker list caps large option lists at 150 rows with type-to-filter and repeat schedules parse and format", { tags: ["ui.field-pickers"] }, async () => {
  const env = domHost();
  const prevDoc = globalThis.document;
  (globalThis as unknown as { document: Document }).document = env.dom.document;
  try {
    const options: PickerOption[] = Array.from({ length: 200 }, (_, i) => ({
      id: `item-${i}`,
      label: [`条目 ${i}`, `Item ${i}`],
      ...(i < 150 && { refused: ["只读", "Read only"] as const }),
    }));
    const query = signal("");
    const selected: string[] = [];
    const place = env.dom.document.createElement("div");
    env.dom.document.body.appendChild(place);
    const mounted = mount(env.host, place, () =>
      h(PickerList, {
        spec: {
          label: ["选择", "Pick"],
          options,
          kind: "notes",
          workspace: "personal",
          wakeableOnly: false,
          multiple: true,
          selectedIds: () => selected,
          query,
          showSearch: true,
          inline: true,
          onSelect: opt => { selected.push(opt.id); },
          onClose: () => {},
        },
      }),
    );
    try {
      env.flushFrames();
      const rows = place.querySelectorAll('[role="option"]');
      assert.ok(rows.length > 0 && rows.length <= 150, `virtualized within 150-row cap, got ${rows.length}`);
      assert.ok(place.textContent?.includes("Showing 150 of 200"), "shows 150 of 200 cap notice");
      assert.equal(rows[0]?.getAttribute("data-opt"), "item-150", "a page of refusals does not hide possible choices");
      query.value = "Item 199";
      await new Promise(resolve => setTimeout(resolve, 0));
      env.flushFrames();
      const narrowed = place.querySelectorAll('[role="option"]');
      assert.equal(narrowed.length, 1);
      assert.ok(narrowed[0]!.textContent?.includes("Item 199"));
      (narrowed[0] as HTMLElement).click();
      assert.deepEqual(selected, ["item-199"]);
    } finally {
      mounted.end();
    }
    assert.deepEqual(parseRepeat("every 2 weeks"), { kind: "every", n: 2, unit: "weeks" });
    assert.equal(formatRepeat("every 2 weeks", "en"), "Every 2 weeks");
    assert.equal(formatRepeat("weekdays", "zh"), "每个工作日");
  } finally {
    (globalThis as unknown as { document: Document }).document = prevDoc;
    env.dispose();
  }
});

test("loading state paints skeleton on open, reports slow progress, and transitions to FailedState with Retry on timeout", { tags: ["ui.initial-view"] }, async () => {
  const env = domHost();
  try {
    let retries = 0;
    const place = env.dom.document.createElement("div");
    env.dom.document.body.appendChild(place);
    const mounted = mount(env.host, place, () =>
      h(LoadingState, {
        kind: "skeleton",
        delay: 100,
        slowAfter: 500,
        deadline: 1000,
        onRetry: () => { retries += 1; },
      }),
    );
    try {
      env.flushFrames();
      assert.equal(place.querySelector(".orbit-loading-state")?.getAttribute("data-stage"), "grace");
      const tick = async () => { await new Promise(resolve => setTimeout(resolve, 0)); env.flushFrames(); };
      env.clock.pass(150);
      await tick();
      assert.equal(place.querySelector(".orbit-loading-state")?.getAttribute("data-stage"), "active");
      assert.ok(place.querySelector(".orbit-loading-state-skeleton"), "renders skeleton");
      env.clock.pass(400);
      await tick();
      assert.equal(place.querySelector(".orbit-loading-state")?.getAttribute("data-stage"), "slow");
      env.clock.pass(500);
      await tick();
      assert.equal(place.querySelector(".orbit-loading-state")?.getAttribute("data-stage"), "timed-out");
      const retryBtn = place.querySelector(".orbit-failed-state button") as HTMLButtonElement | null;
      assert.ok(retryBtn, "timeout renders FailedState with Retry button");
      retryBtn.click();
      await tick();
      assert.equal(retries, 1);
      assert.equal(place.querySelector(".orbit-loading-state")?.getAttribute("data-stage"), "grace");
    } finally {
      mounted.end();
    }
  } finally {
    env.dispose();
  }
});

test("a notice follows a silently moved root and a later migration hook fires effects only once, without a permanent constructor", { tags: ["ui.move-window"] }, () => {
  const first = domHost(), second = domHost();
  const proto = first.win.HTMLElement.prototype;
  const old = Object.getOwnPropertyDescriptor(proto, "onWindowMigrated");
  const before = first.win.customElements.get("orbit-root");
  const listeners = new Set<(win: Window) => void>();
  Object.defineProperty(proto, "onWindowMigrated", { configurable: true, value: (run: (win: Window) => void) => {
    listeners.add(run);
    return () => { listeners.delete(run); };
  } });
  try {
    let ground!: Ground;
    const Probe = component({
      id: "move-native", name: ["探针", "Probe"], purpose: ["探针", "Probe"],
      props: {}, words: {}, role: "group", keys: [], states: { rest: ["平时", "At rest"] },
    }, ui => {
      ground = ui.ground;
      return () => null;
    });
    const row = first.dom.document.body.createDiv();
    const mounted = mount(first.host, row, () => h(Probe, {}));
    try {
      assert.ok(first.win.customElements.get("orbit-root") === before);
      assert.equal(listeners.size, 1);
      const visits: boolean[] = [];
      mounted.life.effect(() => { visits.push(ground.win.value === second.win); });
      second.dom.document.body.appendChild(row);
      toast(ground, { text: ["已移动", "Moved"] });
      assert.equal(second.dom.document.querySelector(".orbit-toast-text")?.textContent, "Moved");
      assert.ok(!first.dom.document.querySelector(".orbit-toast-text"));
      assert.ok(ground.win.peek() === second.win);
      for (const notify of listeners) notify(second.win);
      assert.deepEqual(visits, [false, true]);
      first.dom.document.body.appendChild(row);
      for (const notify of listeners) notify(first.win);
      assert.deepEqual(visits, [false, true, false]);
    } finally { mounted.end(); }
    assert.equal(listeners.size, 0);
  } finally {
    if (old) Object.defineProperty(proto, "onWindowMigrated", old);
    else Reflect.deleteProperty(proto, "onWindowMigrated");
    second.dispose();
    first.dispose();
  }
});

test("a moved root keeps its component state and the last window for late frames and cleanup after close", { tags: ["ui.move-window"] }, () => {
  const env = domHost(), other = domHost();
  try {
    let setupRuns = 0;
    let ground!: Ground;
    const Probe = component({
      id: "move-probe",
      name: ["探针", "Probe"],
      purpose: ["探针", "Probe"],
      props: {},
      words: {},
      role: "group",
      keys: [],
      states: { rest: ["平时", "At rest"] },
    }, ui => {
      ground = ui.ground;
      setupRuns += 1;
      return () => createElement("span", { class: "orbit" }, `runs:${setupRuns}`);
    });
    const place = env.dom.document.createElement("div");
    env.dom.document.body.appendChild(place);
    const mounted = mount(env.host, place, () => h(Probe, {}));
    const late: boolean[] = [];
    try {
      env.flushFrames();
      assert.equal(setupRuns, 1);
      other.dom.document.body.appendChild(place);
      assert.ok(ground.win.value === other.win);
      env.flushFrames();
      assert.equal(setupRuns, 1, "adoption keeps component instance alive");
      assert.equal(mounted.element.textContent, "runs:1");

      mounted.life.frame(() => { late.push(ground.win.peek() === other.win); });
      mounted.life.own(() => { late.push(ground.win.value === other.win); });
      other.win.dispatchEvent(new other.win.Event("pagehide"));
      Object.defineProperty(other.dom.document, "defaultView", { configurable: true, value: null });
      other.flushFrames();
    } finally {
      mounted.end();
    }
    assert.deepEqual(env.errors.map(String), []);
    assert.deepEqual(late, [true, true]);
  } finally {
    Reflect.deleteProperty(other.dom.document, "defaultView");
    other.dispose();
    env.dispose();
  }
});

test("unsaid refusals name what failed and offer one-press retry or reload instead of generic check-input or reopen prose", { tags: ["ui.late-refusal"] }, async () => {
  const env = domHost();
  const clear = () => {
    for (const btn of [...env.dom.document.querySelectorAll<HTMLButtonElement>(".orbit-toast-card button:last-child")]) btn.click();
    env.flushFrames();
  };
  try {
    let retries = 0, reloads = 0;
    const tell = refusals(
      () => null,
      presses(() => undefined),
      { reload: () => { reloads += 1; } },
    );

    tell(new Refusal("invalid", "title: text of at most 80 characters", { path: "title", wants: "text of at most 80 characters" }), env.ground);
    env.flushFrames();
    const invalidText = [...env.dom.document.querySelectorAll(".orbit-toast-text")].map(el => el.textContent ?? "").join(" ");
    assert.match(invalidText, /title/);
    assert.doesNotMatch(invalidText, /Check the input|reopen Orbit/i);
    clear();

    tell(new Refusal("not-allowed", "only the author changes this entry"), env.ground);
    env.flushFrames();
    const deniedText = [...env.dom.document.querySelectorAll(".orbit-toast-text")].map(el => el.textContent ?? "").join(" ");
    assert.match(deniedText, /permission/i);
    assert.doesNotMatch(deniedText, /Check the input|reopen Orbit/i);
    clear();

    tell(new Refusal("failed", "broken on purpose"), env.ground, {
      what: ["出错的操作", "A broken act"] as const,
      again: () => { retries += 1; },
    });
    env.flushFrames();
    const failedTexts = [...env.dom.document.querySelectorAll(".orbit-toast-text")].map(el => el.textContent ?? "");
    assert.ok(failedTexts.some(t => t.includes("A broken act") && !/reopen Orbit/i.test(t)), "expected named failed act toast, got: " + failedTexts.join(" | "));
    const tryAgainBtn = [...env.dom.document.querySelectorAll(".orbit-toast-card button")].find(b => b.textContent?.trim() === "Try again") as HTMLButtonElement | undefined;
    assert.ok(tryAgainBtn, "one-press Try again button shown");
    tryAgainBtn.click();
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.equal(retries, 1);
    clear();

    tell(new Error("unexpected boom"), env.ground);
    env.flushFrames();
    const unexpectedTexts = [...env.dom.document.querySelectorAll(".orbit-toast-text")].map(el => el.textContent ?? "");
    assert.ok(unexpectedTexts.every(t => !/reopen Orbit|Check the input/i.test(t)), "must not show generic reopen/check prose: " + unexpectedTexts.join(" | "));
    const reloadBtn = [...env.dom.document.querySelectorAll(".orbit-toast-card button")].find(b => b.textContent?.trim() === "Reload Orbit") as HTMLButtonElement | undefined;
    assert.ok(reloadBtn, "one-press Reload Orbit button shown");
    reloadBtn.click();
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.equal(reloads, 1);
  } finally {
    env.dispose();
  }

  const envZh = domHost();
  (envZh.host.language as { value: "zh" | "en" }).value = "zh";
  try {
    let zhReloads = 0;
    const tellZh = refusals(
      () => null,
      presses(() => undefined),
      { reload: () => { zhReloads += 1; } },
    );
    tellZh(new Error("unexpected zh boom"), envZh.ground);
    envZh.flushFrames();
    const zhTexts = [...envZh.dom.document.querySelectorAll(".orbit-toast-text")].map(el => el.textContent ?? "");
    assert.ok(zhTexts.every(t => !t.includes("重新打开 Orbit") && !t.includes("请检查输入")), "must not show generic Chinese prose: " + zhTexts.join(" | "));
    const zhReloadBtn = [...envZh.dom.document.querySelectorAll(".orbit-toast-card button")].find(b => b.textContent?.trim() === "重新加载 Orbit") as HTMLButtonElement | undefined;
    assert.ok(zhReloadBtn, "one-press Chinese Reload Orbit button shown");
    zhReloadBtn.click();
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.equal(zhReloads, 1);
  } finally {
    envZh.dispose();
  }
});
