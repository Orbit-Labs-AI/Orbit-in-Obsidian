import { inspect } from "../../kit/visual/inspect.ts";
import { orbitInspectOptions } from "../../kit/visual/orbit.ts";
import themes from "../host/themes.json" with { type: "json" };

const pause = ms => new Promise(done => setTimeout(done, ms));
async function until(condition, label, ms = 5000) {
  const end = performance.now() + ms;
  while (performance.now() < end) {
    if (condition()) return;
    await pause(25);
  }
  throw new Error(label + ": " + document.body.innerText.slice(0, 160));
}

async function prepare(page) {
  const applyTouch = rules => {
    for (const rule of rules) {
      if (rule instanceof CSSMediaRule) {
        if (rule.conditionText === "(hover: none)") rule.media.mediaText = "all";
        if (rule.conditionText === "(hover: hover)") rule.media.mediaText = "not all";
      }
      if (rule.cssRules) applyTouch(rule.cssRules);
    }
  };
  for (const sheet of document.styleSheets) applyTouch(sheet.cssRules);
  const global = { parts: "orbit", config: "orbit", board: "board", views: "board", detail: "detail", decision: "votes", graph: "graphPage", identity: "identity", export: "bench" }[page];
  if (global) await until(() => window[global], global, 15000);
  if (page === "parts") {
    orbit.stand("view", (ground, life) => orbit.createElement(orbit.UnfoldingAction, {
      icon: "pencil", label: ["编辑", "Edit"], words: "shown",
      onPress: () => orbit.taskDialog(ground, life, "task:T-1", async () => {}),
    }));
    document.querySelector("#view button").click();
  }
  if (page === "detail") {
    const [task] = await detail.make({ title: "First", description: "Words", subtasks: [{ title: "Part" }] });
    await detail.open(task);
  }
  if (page === "decision") {
    const { PAPER } = await import("../../modules/decision/page/paper.ts");
    const key = await votes.make(PAPER);
    await votes.open(key);
  }
  if (page === "config") {
    const harness = await import("../../modules/config/harness.ts");
    const raw = await (await fetch("/scripts/settings/register.jsonl")).text();
    const { modules } = harness.buildSettingsFromRows(raw.trim().split("\n").map(line => JSON.parse(line)));
    const parts = harness.createSampleParts();
    const standin = harness.createBrowserStandin({
      workspace: { kind: "team", name: "Coastal birds", role: "maintainer" },
      form: "phone", modules, parts,
    });
    const groups = harness.buildTabGroups({ host: orbit.host, stay: standin.stay, modules, parts });
    const box = document.createElement("div");
    box.style.cssText = "max-width:680px;margin:0 auto;padding:16px";
    document.body.append(box);
    harness.renderTabPageInto(box, groups[0].rows.find(item => item.id === "notify"));
    const toggle = '[data-row-id="notify.mentions"] .orbit-checkbox input';
    await until(() => document.querySelector(toggle), "mention setting");
    document.querySelector(toggle).click();
    await until(() => standin.values()["notify.mentions"] === false, "mention setting toggled");
  }
  await until(() => document.querySelector("button, input, textarea, [role=button], select"), page);
  await document.fonts.ready;
  await pause(300);
  return global;
}

let ready;
export async function check(row, page) {
  document.body.classList.remove("theme-light", "theme-dark", "mod-macos", "is-tablet", "is-phone");
  document.body.classList.add("theme-" + row.theme, "is-mobile", "mod-ios", row.width < 500 ? "is-phone" : "is-tablet");
  for (const [name, value] of Object.entries(themes["orbit-" + row.theme])) document.body.style.setProperty(name, value);
  const global = await (ready ??= prepare(page));
  await until(() => innerWidth === row.width, "resize");
  await pause(100);
  const rawErrors = (window[global]?.errors ?? []).map(String);
  const errors = page === "identity" ? rawErrors.filter(message => !message.startsWith("no icon ")) : rawErrors;
  const diagnostics = window.appleErrors.splice(0);
  errors.push(...diagnostics.filter(message => !message.startsWith("ResizeObserver loop completed with undelivered notifications.")));
  if (page === "document") {
    const input = document.querySelector(".orbit-dialog input[type=text]");
    input.focus();
    input.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    input.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Escape", isComposing: true, keyCode: 229 }));
    input.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: "计划" }));
    if (!input.isConnected) errors.push("The input method's Escape closed the dialog");
    const field = document.querySelector(".orbit-dialog input[type=text]");
    field.focus();
    field.setSelectionRange(0, field.value.length);
    const title = "计划" + row.width + (row.theme === "light" ? "甲" : "乙");
    if (!document.execCommand("insertText", false, title)) {
      field.value = title;
      field.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: title }));
    }
    await until(() => document.body.innerText.includes(title + ".md"), "file preview");
  }
  const root = document.querySelector(".orbit-dialog") ?? document.body;
  const controls = [...root.querySelectorAll("button, input, textarea, [role=button], select")].filter(el => el.getClientRects().length);
  const knownHit = hit => {
    const t = hit.target?.selector ?? "", r = hit.related?.selector ?? "";
    if (hit.code === "target-too-small" && (t.includes("div.orbit-list-cell>span.orbit-editable-word") || t.includes("span.orbit-list-fact>span.orbit-editable-word"))) return "ui-131";
    if (hit.code === "control-overlap" && ((t.includes("orbit-path-step") && r.includes("span.orbit-editable-word")) || (r.includes("orbit-path-step") && t.includes("span.orbit-editable-word")) || (t.includes("span.orbit-list-fact>span.orbit-editable-word") && r.includes("div.orbit-list-cell>span.orbit-editable-word")) || (r.includes("span.orbit-list-fact>span.orbit-editable-word") && t.includes("div.orbit-list-cell>span.orbit-editable-word")))) return "ui-131";
    if (hit.code === "control-overlap" && ((t.includes("orbit-stem-sign>button.orbit-unfolding-action") && r.includes("orbit-list-under>button.orbit-unfolding-action")) || (r.includes("orbit-stem-sign>button.orbit-unfolding-action") && t.includes("orbit-list-under>button.orbit-unfolding-action")))) return "ui-142";
    return null;
  };
  const findings = inspect(root, orbitInspectOptions({ mode: "touch", maxFindings: 50, maxPerCode: 15 }));
  const known = [];
  for (const item of findings) {
    if (item.severity !== "error") continue;
    const tag = knownHit(item);
    if (tag) known.push(tag + ": " + item.message);
    else errors.push(item.message);
  }
  if (document.documentElement.scrollWidth > innerWidth + 1) errors.push("Horizontal page overflow");
  return {
    width: innerWidth, height: innerHeight, theme: document.body.classList.contains("theme-dark") ? "dark" : "light",
    controls: controls.length, errors, known, findings, diagnostics, title: root.innerText.slice(0, 100), font: getComputedStyle(root).fontFamily,
    support: { has: CSS.supports("selector(:has(*))"), container: CSS.supports("container-type", "inline-size"),
      backdrop: CSS.supports("backdrop-filter", "blur(1px)"), overscroll: CSS.supports("overscroll-behavior", "contain"),
      dialog: typeof HTMLDialogElement === "function", dateFormat: new Intl.DateTimeFormat("zh-CN", { month: "short", day: "numeric" }).format(new Date(Date.UTC(2027, 0, 5))),
      clipboard: !!navigator.clipboard, touch: navigator.maxTouchPoints, visibility: document.visibilityState, nativeHover: window.appleHover, simulatedCSSHover: "none" },
  };
}
