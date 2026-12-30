// Every dialog and sheet of the app in both languages, both looks, two sizes of text, at 1100 x 800 and on a phone with the keyboard open: node test/ui/centre/dialogs.app.check.ts [wide-zh|wide-en|phone-zh|phone-en] [folder for pictures]
import assert from "node:assert/strict";
import { globSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import * as ts from "typescript/ast";
import { API } from "typescript/sync";
import { appCheckArgs } from "../../kit/app-parts.ts";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, pastFirstPage } from "../../e2e/hand.ts";
import { ensureVisualProbe } from "../../e2e/touch.ts";
import { Full } from "./full.ts";
import { day } from "./stand.ts";

export const appParts = ["wide-zh", "wide-en", "phone-zh", "phone-en"] as const;
const { part, shots } = appCheckArgs(appParts);
const [form, language] = part.split("-") as ["wide" | "phone", "zh" | "en"];
const orbitRoot = fileURLToPath(new URL("../../../", import.meta.url));

const TITLE_120 = "Prepare the spring radar report for the tower move with the signed survey from Alexandra Konstantinopoulou-Weatherington";
const DEEP_PATH = "Fieldwork/2026/Spring/Tower/Relocation/Reports/潮汐观测记录与候鸟迁徙核对表.md";
const REVIEW_PATH = "Map.md";
const PERSON = "Alexandra Konstantinopoulou-Weatherington";
const FIELD = "input:not([type=hidden]):not([type=checkbox]):not([type=radio]), textarea, [contenteditable=true], .cm-content";
const KEYBOARD_PX = 336;

type Dress = { readonly theme: "light" | "dark"; readonly px: 16 | 20 };
const DRESSES: readonly Dress[] = [
  { theme: "light", px: 16 },
  { theme: "light", px: 20 },
  { theme: "dark", px: 16 },
  { theme: "dark", px: 20 },
];
const dressName = (d: Dress) => `${d.theme}-${d.px}`;

class Dialogs extends Full {
  longTask = "";
  thread = "";
  person = "";
  static override async open(language: "zh" | "en", shots?: string) {
    const app = await openOrbitApp({ name: "dialogs-" + language, deadlineMs: 300_000, seedFiles: { "Guide.md": "# Guide\n", [REVIEW_PATH]: "- [ ] Check labels\n" } });
    return new Dialogs(app, new Hand((method, params) => app.host.cdp!.send(method, params), shots, 15_000), language);
  }
  override async fill() {
    const paper = await super.fill();
    assert.equal(TITLE_120.length, 120, "the long task title has 120 characters");
    await this.call("identity.update", { called: PERSON });
    const { tasks: [title120] } = await this.call("task.create", { title: TITLE_120, due: day(6), priority: "high" });
    this.longTask = title120;
    await this.call("task.create", { title: "核对潮汐观测记录与候鸟迁徙路线并整理六层目录下的全部附件与签收单", due: day(4) });
    await this.hand.run(async (path: string) => {
      const { app } = window as any;
      const parts = path.split("/");
      for (let index = 1; index < parts.length; index += 1) {
        const folder = parts.slice(0, index).join("/");
        if (!app.vault.getAbstractFileByPath(folder)) await app.vault.createFolder(folder);
      }
      if (!app.vault.getAbstractFileByPath(path)) await app.vault.create(path, "# 潮汐观测记录与候鸟迁徙核对表\n\n把观测塔上的旧雷达拆下来，登记编号后运到新址。\n");
    }, DEEP_PATH);
    await this.call("document.ensure-key", { path: DEEP_PATH });
    const { thread } = await this.call("comment.create", { on: { item: this.longTask }, text: "The crane company says Thursday has the least wind." });
    this.thread = thread;
    const identity = await this.call("identity.get", {});
    this.person = identity.person;
    return paper;
  }
  async openNote(path = DEEP_PATH) {
    await this.hand.run(async (path: string) => {
      const { app } = window as any;
      const file = app.vault.getAbstractFileByPath(path);
      if (!file) throw new Error("missing note " + path);
      const leaf = app.workspace.getLeaf(false);
      await leaf.openFile(file);
      await leaf.setViewState({ ...leaf.getViewState(), state: { ...leaf.getViewState().state, mode: "source" } });
      app.workspace.setActiveLeaf(leaf, { focus: true });
      await new Promise(done => setTimeout(done, 250));
    }, path);
    await this.hand.until("the note is active", (path: string) => (window as any).app.workspace.getActiveFile()?.path === path, path);
    const spot = await this.hand.run(() => {
      const el = document.querySelector<HTMLElement>(".workspace-leaf.mod-active .cm-content");
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: r.left + 40, y: r.top + 16 };
    });
    if (spot) await this.hand.click(spot.x, spot.y);
    await pause(150);
  }
}

const at = await Dialogs.open(language, shots && join(shots, part + "-"));
const failures: { id: string; owner: string; dress: string; issue: string }[] = [];
const pictures: { name: string; label: string }[] = [];
const slug = (text: string) => text.replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 70);
const pause = (ms: number) => new Promise(done => setTimeout(done, ms));

const command = (id: string) => (host: Dialogs) => host.hand.run((name: string) => {
  const { app } = window as any;
  if (!app.commands.commands["orbit:" + name]) throw new Error("no command orbit:" + name);
  if (!app.commands.executeCommandById("orbit:" + name)) throw new Error("command refused: orbit:" + name);
}, id);

type Entry = {
  readonly id: string;
  readonly owner: string;
  readonly covers: readonly string[];
  readonly surface?: string;
  readonly kind?: "dialog" | "confirm" | "settings";
  readonly open: (host: Dialogs) => Promise<unknown>;
};

const CATALOG: readonly Entry[] = [
  {
    id: "sheet/settings", owner: "ui", covers: [], surface: ".modal-container .vertical-tab-content", kind: "settings",
    open: host => host.call("config.open", {}),
  },
  {
    id: "dialog/flow-rule", owner: "work", covers: ["contract:flow.rule-dialog"],
    open: async host => {
      await host.call("config.open", { page: "agents" });
      await host.hand.reach("New message rule", label => [...document.querySelectorAll<HTMLElement>("button")].find(button => button.innerText.trim() === label),
        language === "zh" ? "新建消息规则" : "New message rule");
    },
  },
  {
    id: "dialog/task", owner: "work", covers: ["openDialog:src/modules/detail/screen.ts#show"],
    open: host => host.call("detail.open", { item: host.longTask }),
  },
  {
    id: "dialog/decision", owner: "work", covers: ["openDialog:src/modules/detail/screen.ts#show"],
    open: host => host.call("detail.open", { item: host.keys.get("paper")! }),
  },
  {
    id: "dialog/new-task", owner: "work", covers: ["openDialog:src/modules/detail/screen.ts#show"],
    open: command("task.new"),
  },
  {
    id: "dialog/make-note-task", owner: "work", covers: ["contract:task.make-note-dialog"],
    open: async host => { await host.openNote(); await command("task.make-note")(host); },
  },
  {
    id: "dialog/review-task-line", owner: "work", covers: ["contract:task.review-line-dialog"],
    open: async host => {
      const { file } = await host.call("document.ensure-key", { path: REVIEW_PATH });
      const { rows } = await host.call("task.checkboxes", { file });
      await host.call("task.promote-checkbox", { file, at: rows[0].at, priority: "high" });
      await host.openNote(REVIEW_PATH);
      await host.hand.run(() => {
        const { editor } = (window as any).app.workspace.activeEditor;
        editor.setLine(0, editor.getLine(0).replace("Check labels", "Check the map legend"));
        editor.setCursor({ line: 0, ch: 6 });
      });
      await command("task.review-line")(host);
    },
  },
  {
    id: "dialog/comment", owner: "talk", covers: ["contract:comment.window"],
    open: host => host.call("comment.open", { thread: host.thread }),
  },
  {
    id: "dialog/document-new", owner: "content", covers: ["contract:document.new"],
    open: command("document.create"),
  },
  {
    id: "dialog/delete", owner: "core", covers: ["contract:lifecycle.delete-dialog"],
    open: host => host.call("lifecycle.open", { action: "delete", path: DEEP_PATH }),
  },
  {
    id: "dialog/archive", owner: "core", covers: ["contract:lifecycle.archive-dialog"],
    open: host => host.call("lifecycle.open", { action: "archive", path: DEEP_PATH }),
  },
  {
    id: "dialog/export", owner: "content", covers: ["openDialog:src/modules/export/dialog.ts#layer"],
    open: host => host.call("export.open", { path: DEEP_PATH, format: "pdf" }),
  },
  {
    id: "dialog/drafts", owner: "content", covers: ["openDialog:src/modules/editor/drafts-dialog.ts#layer"],
    open: command("editor.open-drafts"),
  },
  {
    id: "dialog/compose", owner: "content", covers: ["contract:compose.window"],
    open: async host => { await host.openNote(); await host.call("compose.open", { as: "move", path: DEEP_PATH }); },
  },
  {
    id: "dialog/template", owner: "content", covers: ["contract:template.use"],
    open: host => host.call("template.open", { as: "note" }),
  },
  {
    id: "dialog/tidy", owner: "content", covers: ["contract:property.tidy-window"],
    open: host => host.call("property.open", { history: true }),
  },
  {
    id: "dialog/layout-offers", owner: "ui", covers: ["contract:layout.offers"],
    open: host => host.call("layout.open-offers", {}),
  },
  {
    id: "dialog/identity-card", owner: "talk", covers: ["contract:identity.card"],
    open: host => host.call("identity.open-card", { person: host.person }),
  },
  {
    id: "dialog/calendar-export", owner: "work", covers: ["contract:calendar.export-dialog"],
    open: command("calendar.export"),
  },
  {
    id: "dialog/cite", owner: "content", covers: ["contract:cite.cite"],
    open: host => host.call("cite.open-cite", { path: DEEP_PATH }),
  },
  {
    id: "dialog/move-to", owner: "ui", covers: ["contract:split.move-to"],
    open: host => host.call("split.open-folder-picker", { path: DEEP_PATH }),
  },
  {
    id: "dialog/section-history", owner: "ui", covers: ["contract:split.history-dialog"],
    open: host => host.call("split.open-history", {}),
  },
  {
    id: "dialog/message-new", owner: "talk", covers: ["contract:message.new"],
    open: command("message.create"),
  },
  {
    id: "dialog/embed-picker", owner: "content", covers: ["contract:embed.picker"],
    open: async host => { await host.openNote(); await host.call("embed.open-picker", { path: DEEP_PATH }); },
  },
  {
    id: "dialog/confirm", owner: "ui", covers: ["ui:confirm"], surface: ".orbit-confirm", kind: "confirm",
    open: async host => {
      await command("identity.open")(host);
      await host.hand.until("the identity page stands", () => Boolean(document.querySelector(".orbit-view .orbit-page")));
      await host.hand.reach("the advanced fold", () => document.querySelector<HTMLElement>('.orbit-view [data-fold="advanced"]'));
      await pause(160);
      await host.hand.press("Start anew", language === "zh" ? "重新开始…" : "Start anew…");
      await host.hand.until("the confirm stands", () => Boolean(document.querySelector(".orbit-confirm")));
    },
  },
];

const NOT_OPENED: Readonly<Record<string, string>> = {
  "contract:access.window": "team workspace only; a solo vault cannot become a team in this build",
  "contract:flow.template-dialog": "opened from the flow template controls when saving or viewing a template",
  "contract:guard.begin-team-dialog": "team workspace only; a solo vault cannot become a team in this build",
  "contract:guard.found-team-dialog": "team workspace only; a solo vault cannot become a team in this build",
  "contract:guard.hand-over-dialog": "team workspace only; a solo vault cannot become a team in this build",
  "contract:guard.paths-dialog": "team workspace only; a solo vault cannot become a team in this build",
  "contract:guard.signers-dialog": "team workspace only, with Git; a solo vault cannot become a team in this build",
  "contract:mention.convert-dialog": "team workspace only; a solo vault cannot become a team in this build",
  "contract:review.ask": "team workspace only; a solo vault cannot become a team in this build",
  "contract:auth.connect": "needs an account that signs in to a model provider; opened from the Agents settings page",
  "contract:auth.new-key": "needs an existing model account; opened from the Agents settings page",
  "contract:auth.rename": "needs an existing model account; opened from the Agents settings page",
  "contract:auth.remove": "needs an existing model account; opened from the Agents settings page",
  "contract:model.local-search": "needs a local model folder; opened from the Agents settings page",
  "contract:model.month": "needs a model account and its usage; opened from the Agents settings page",
  "contract:model.pick": "needs a model account; opened from the Agents settings page",
  "contract:model.terms": "needs a model provider before its terms can be shown; opened from the Agents settings page",
  "contract:forge.connect": "needs a GitHub sign-in; opened from the GitHub settings page",
  "contract:agent.swarm": "opened from the Agents settings page's program controls",
  "contract:card.look": "opened from the Link cards row in settings",
  "contract:cite.reference": "opened by pressing a citation in a note or choosing a reference in the reference view",
  "contract:flow.automation-dialog": "opened from the Add and Edit controls of the Automations settings page",
  "contract:genui.edit": "opened from the Edit menu of a rendered interactive block",
  "contract:graph.canvas": "opened from the board's Export canvas menu item",
  "contract:lifecycle.finds": "opened from the Maintenance page only when findings are waiting",
  "contract:lifecycle.history": "opened from the Maintenance page's archived and deleted records control",
  "contract:lifecycle.restore-dialog": "needs an archived note to restore",
  "contract:mention.ask-box": "opened from the @ agent menu or its notice",
  "contract:split.pane-manager": "opened from the Files pane settings controls",
  "contract:store.diagnostics": "opened from the Maintenance page's store health row",
  "contract:sync.conflicts-dialog": "needs a sync conflict record in the vault",
  "contract:system.device-report": "opened from the Maintenance page's log row",
  "contract:system.problems": "opened from the health page's problems control",
  "contract:system.version": "shown on start after an update, or from the Maintenance page",
  "contract:task.passages-dialog": "needs selected text in the open note",
  "contract:telemetry.messages": "needs usage data already sent from this device",
  "contract:tool.connect": "opened from the Connect a program flow of the Agents settings page",
  "contract:tool.plan": "needs a pending agent plan waiting for approval",
  "contract:transfer.move": "old-plugin take-over flow; no old plugin records exist in this vault",
  "openDialog:src/main.ts#openPrompt": "shown only when local drafts are missing after a crash or restore",
  "openDialog:src/modules/config/start.ts#firstStart": "the first page stands once on a fresh startup only when Orbit finds startup settings to introduce; a fresh isolated profile of this build shows the look coach instead",
  "openDialog:src/modules/alphaino/page/rename.ts#renaming": "opened from the Rename control of the AlphainO page",
  "openDialog:src/modules/board/view/chosen.ts#runBatch": "opened after choosing several board rows and a batch action",
  "openDialog:src/modules/board/view/views.ts#naming": "opened from the board view's Save view and Rename view controls",
  "openDialog:src/modules/decision/quick.ts#layer": "opened from the editor menu or slash trigger on a list in a note",
  "openDialog:src/modules/diagram/full-view.ts#layer": "opened from the full-size button of a rendered diagram",
  "openDialog:src/modules/forge/item/merge.ts#openMergeDialog": "needs a connected GitHub repository and a pull request",
  "openDialog:src/modules/forge/publish/window.ts#openPublishWindow": "needs a connected GitHub repository",
  "openDialog:src/modules/forge/view.ts#openNewIssueDialog": "needs a connected GitHub repository",
  "openDialog:src/modules/logs/page/report-dialog.ts#layer": "opened from the Logs page's report control",
  "openDialog:src/modules/memory/page/actions.ts#merge": "opened from the Memory page's row actions after selecting two entries",
  "openDialog:src/modules/memory/page/actions.ts#rename": "opened from the Memory page's subject actions",
  "openDialog:src/modules/memory/page/actions.ts#replace": "opened from the Memory page's row actions",
  "openDialog:src/modules/memory/page/index.ts#subjectsMenu": "opened from the Memory page's subject menu",
  "openDialog:src/modules/memory/ways/remember.ts#show": "opened from the Remember offer after an agent asks to keep something",
  "openDialog:src/modules/review/panes.ts#show": "opened from the review pane list control",
  "openDialog:src/modules/transfer/dialog.ts#layer": "old-plugin take-over wizard; no old plugin records exist in this vault",
};

function discoveredSources(root: string): Set<string> {
  const api = new API();
  const found = new Set<string>();
  const excluded = new Set(["src/ui/parts/dialog/matter.ts", "src/ui/shell/shell.ts"]);
  try {
    const files = globSync("src/**/*.ts", { cwd: root }).map(file => file.replaceAll("\\", "/")).sort();
    for (const file of files) {
      const text = readFileSync(join(root, file), "utf8");
      if (file.startsWith("src/contracts/") && /(^|[^\w.])dialog\s*\(/.test(text)) {
        const lease = api.createSourceFile(file, text);
        try {
          const visit = (node: ts.Node) => {
            if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "dialog") {
              const arg = node.arguments[0];
              if (arg && ts.isObjectLiteralExpression(arg)) for (const prop of arg.properties) {
                if (ts.isPropertyAssignment(prop) && ts.isIdentifier(prop.name) && prop.name.text === "id" && ts.isStringLiteral(prop.initializer)) {
                  found.add("contract:" + prop.initializer.text);
                }
              }
            }
            node.forEachChild(visit);
          };
          visit(lease.sourceFile);
        } finally { lease.dispose(); }
      }
      if (!excluded.has(file) && text.includes("openDialog(")) {
        const lease = api.createSourceFile(file, text);
        try {
          const visit = (node: ts.Node, owner: string) => {
            let next = owner;
            if (ts.isFunctionDeclaration(node) && node.name && ts.isIdentifier(node.name)) next = node.name.text;
            else if (ts.isMethodDeclaration(node) && node.name && ts.isIdentifier(node.name)) next = node.name.text;
            else if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) next = node.name.text;
            else if (ts.isPropertyAssignment(node) && ts.isIdentifier(node.name)) next = node.name.text;
            if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "openDialog") {
              found.add(`openDialog:${file}#${owner || "?"}`);
            }
            node.forEachChild(child => visit(child, next));
          };
          visit(lease.sourceFile, "");
        } finally { lease.dispose(); }
      }
    }
    found.add("ui:confirm");
  } finally { api.close(); }
  return found;
}

async function clearAll(host: Dialogs) {
  await setKeyboard(host, 0);
  await host.hand.run(() => {
    const { app } = window as any;
    app.setting?.close?.();
    app.workspace?.leftSplit?.collapse?.();
    app.workspace?.rightSplit?.collapse?.();
    for (const one of document.querySelectorAll<HTMLElement>(".notice, .orbit-toast, .orbit-toast-card")) one.remove();
    document.body.style.removeProperty("--font-text-size");
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  });
  for (let turn = 0; turn < 6; turn += 1) {
    const open = await host.hand.run(() => Boolean([...document.querySelectorAll<HTMLElement>(".orbit-dialog, .orbit-confirm, .orbit-setting-sheet, .modal-container .modal")].find(el => el.getClientRects().length)));
    if (!open) break;
    await host.hand.key("Escape", "Escape", 27);
    await pause(120);
  }
  await host.hand.run(() => { (window as any).app.setting?.close?.(); });
}

async function setKeyboard(host: Dialogs, height: number) {
  await host.hand.run((px: number) => {
    const tell = (when: string) => window.dispatchEvent(Object.assign(new Event("keyboard" + when + (px ? "Show" : "Hide")), { keyboardHeight: px }));
    tell("Will");
    for (const el of [document.documentElement, document.body]) {
      if (px) el.style.setProperty("--keyboard-height", px + "px");
      else el.style.removeProperty("--keyboard-height");
    }
    tell("Did");
  }, height);
}

async function resetLook(host: Dialogs) {
  await host.hand.run(() => {
    const { app } = window as any;
    app.changeTheme("moonstone");
    document.body.style.removeProperty("--font-text-size");
    for (const one of document.querySelectorAll<HTMLElement>(".notice, .orbit-toast, .orbit-toast-card")) one.remove();
  });
  await host.app.host.cdp!.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 2, y: 2 });
}

async function applyDress(host: Dialogs, dress: Dress) {
  await host.hand.run((dark: boolean, px: number) => {
    (window as any).app.changeTheme(dark ? "obsidian" : "moonstone");
    document.body.style.setProperty("--font-text-size", px + "px");
  }, dress.theme === "dark", dress.px);
  await pause(70);
}

const hasField = (host: Dialogs, selector: string) => host.hand.run((selector: string) => {
  const visible = (el: Element) => { const r = el.getBoundingClientRect(); return r.width > 1 && r.height > 1; };
  const surface = [...document.querySelectorAll<HTMLElement>(selector)].filter(visible).at(-1);
  return Boolean(surface && [...surface.querySelectorAll<HTMLElement>("input:not([type=hidden]):not([type=checkbox]):not([type=radio]), textarea, [contenteditable=true], .cm-content")].some(visible));
}, selector);

const focusField = (host: Dialogs, selector: string) => host.hand.run((selector: string) => {
  const fieldSel = "input:not([type=hidden]):not([type=checkbox]):not([type=radio]), textarea, [contenteditable=true], .cm-content";
  const visible = (el: Element) => { const r = el.getBoundingClientRect(); return r.width > 1 && r.height > 1; };
  const surface = [...document.querySelectorAll<HTMLElement>(selector)].filter(visible).at(-1);
  if (!surface) return false;
  const active = document.activeElement as HTMLElement | null;
  if (active && surface.contains(active) && active.matches(fieldSel)) return true;
  const field = [...surface.querySelectorAll<HTMLElement>(fieldSel)].filter(visible)[0];
  field?.focus();
  return Boolean(field);
}, selector);

async function measure(host: Dialogs, id: string, selector: string, kind: string, keyboard: number, first: boolean) {
  return host.hand.run(({ id, selector, kind, touch, keyboard, first }) => {
    const vis = (window as any).__orbitVisual;
    const visible = (el: Element) => { const r = el.getBoundingClientRect(); return r.width > 1 && r.height > 1 && getComputedStyle(el).visibility !== "hidden"; };
    const surface = [...document.querySelectorAll<HTMLElement>(selector)].filter(visible).at(-1);
    if (!surface) return { missing: true, issues: [] as string[] };
    const issues: string[] = vis.orbitFailureIssues(surface, id);
    const vw = innerWidth, vh = innerHeight, floor = vh - keyboard;
    const n = (value: number) => Math.round(value);
    const describe = (el: Element) => { const r = el.getBoundingClientRect(); return `[${n(r.left)},${n(r.top)},${n(r.right)},${n(r.bottom)}]`; };
    const rect = surface.getBoundingClientRect();
    if (kind !== "settings" && (rect.left < -1 || rect.right > vw + 1 || rect.top < -1 || rect.bottom > vh + 1)) issues.push(`surface leaves the window: ${describe(surface)} in ${vw}x${vh}`);
    if (keyboard > 0 && rect.bottom > floor + 1) issues.push(`surface goes below the keyboard: bottom ${n(rect.bottom)} > ${floor}`);
    if (document.documentElement.scrollWidth > vw + 1) issues.push(`page scrolls sideways: ${document.documentElement.scrollWidth} > ${vw}`);
    const surfaceOverflow = getComputedStyle(surface).overflowX;
    if (/(auto|scroll)/.test(surfaceOverflow) && surface.scrollWidth > surface.clientWidth + 1) issues.push(`surface scrolls sideways: ${surface.scrollWidth} > ${surface.clientWidth}`);
    const bodyEl = surface.querySelector<HTMLElement>(".orbit-dialog-body:not([inert])");
    if (bodyEl && bodyEl.scrollWidth > bodyEl.clientWidth + 1) issues.push(`dialog body scrolls sideways: ${bodyEl.scrollWidth} > ${bodyEl.clientWidth}`);
    const found = vis.inspect(surface, vis.orbitInspectOptions({ mode: touch ? "touch" : "desktop", maxFindings: 40, maxPerCode: 8, maxElements: 6000 }));
    for (const f of found) issues.push(`${f.code}: ${f.message}`);
    if (kind !== "settings") {
      const title = surface.querySelector<HTMLElement>(".orbit-dialog-controls > .orbit-button") ?? surface.querySelector<HTMLElement>(".orbit-dialog-title, .orbit-confirm-title");
      if (!title) issues.push("no title in the dialog");
      else {
        const t = title.getBoundingClientRect();
        if (!t.width || !t.height) issues.push("the title has no room");
        else if (t.top < Math.max(0, rect.top) - 1 || t.bottom > Math.min(floor, rect.bottom) + 1 || t.left < rect.left - 1 || t.right > rect.right + 1) issues.push(`title is out of reach: ${describe(title)} in ${describe(surface)} floor ${floor}`);
      }
      const foot = surface.querySelector<HTMLElement>(kind === "confirm" ? ".orbit-confirm-foot" : ".orbit-dialog-foot");
      if (foot) {
        const f = foot.getBoundingClientRect();
        if (f.bottom > floor + 1 || f.top < 0 || f.left < rect.left - 1 || f.right > rect.right + 1) issues.push(`the foot is out of reach: ${describe(foot)} in ${describe(surface)} floor ${floor}`);
        for (const button of [...foot.querySelectorAll<HTMLElement>("button, [role=button]")].filter(visible)) {
          const r = button.getBoundingClientRect();
          const label = (button.getAttribute("aria-label") || button.innerText || "").trim().slice(0, 30);
          if (r.bottom > floor + 1 || r.top < 0) issues.push(`foot button "${label}" is out of reach: ${describe(button)} floor ${floor}`);
          if (r.left < rect.left - 1 || r.right > rect.right + 1) issues.push(`foot button "${label}" sticks out of the dialog: ${describe(button)} in ${describe(surface)}`);
        }
      }
      if (first) {
        const danger = [...surface.querySelectorAll<HTMLElement>('[data-tone="danger"], .mod-warning, .mod-destructive')].filter(visible);
        const active = document.activeElement as HTMLElement | null;
        if (active && danger.some(el => el === active || el.contains(active))) issues.push(`a delete button has the focus at opening: "${(active.innerText || active.getAttribute("aria-label") || "").trim().slice(0, 30)}"`);
      }
    }
    if (keyboard > 0) {
      const fieldSel = "input:not([type=hidden]):not([type=checkbox]):not([type=radio]), textarea, [contenteditable=true], .cm-content";
      const fields = [...surface.querySelectorAll<HTMLElement>(fieldSel)].filter(visible);
      const active = document.activeElement as HTMLElement | null;
      const target = active && surface.contains(active) && active.matches(fieldSel) ? active : fields[0];
      if (!target) issues.push("no field to write in, yet the keyboard stands open");
      else {
        const r = target.getBoundingClientRect();
        if (r.bottom > floor + 1) issues.push(`the field goes below the keyboard: bottom ${n(r.bottom)} > ${floor}`);
        if (r.top < 0) issues.push(`the field is above the window: top ${n(r.top)}`);
        if (r.left < -1 || r.right > vw + 1) issues.push(`the field sticks out of the window: ${describe(target)} in ${vw}`);
      }
    }
    return { missing: false, issues };
  }, { id, selector, kind, touch: form === "phone", keyboard, first });
}

async function readWhileWriting(selector: string, thread: boolean) {
  const issues: string[] = [];
  const read = (part: "title" | "reply" | "end") => at.hand.run((selector: string, part: string) => {
    const dialog = [...document.querySelectorAll<HTMLElement>(selector)].filter(el => el.getClientRects().length).at(-1)!;
    const page = dialog.querySelector<HTMLElement>(".orbit-dialog-inside")!;
    const title = part === "title";
    if (part === "end" && (page.scrollTop < 1 || page.scrollTop + page.clientHeight < page.scrollHeight - 1)) return false;
    const words = title ? dialog.querySelector(".orbit-dialog-title :is(.orbit-dialog-words, .cm-content, input, textarea)") ?? dialog.querySelector(".orbit-dialog-title")
      : [...dialog.querySelectorAll(".orbit-thread-entry-body")].at(-1);
    if (!words) return false;
    const range = document.createRange();
    range.selectNodeContents(words);
    const lines = [...range.getClientRects()].filter(r => r.width > 1 && r.height > 1);
    const hit = (line: DOMRect) => words.contains(document.elementFromPoint(line.right - Math.min(3, line.width / 2), line.top + line.height / 2));
    if (!hit(lines.at(-1) ?? words.getBoundingClientRect())) return false;
    return title || words.getBoundingClientRect().height > 3 * parseFloat(getComputedStyle(words).lineHeight) + 1 || lines.every(hit);
  }, selector, part);
  if (thread) {
    if (!await read("reply")) issues.push("the last comment is covered when Reply opens");
    const swipe = (type: string, y?: number) => at.app.host.cdp!.send("Input.dispatchTouchEvent", { type, touchPoints: y === undefined ? [] : [{ x: 160, y, id: 1 }] });
    await swipe("touchStart", 260);
    for (let i = 1; i <= 9; i++) { await swipe("touchMove", 260 - i * 17); await pause(24); }
    await swipe("touchEnd");
    await pause(390);
    await at.rest();
    if (!await read("end")) issues.push("a swipe did not reach the end and reveal the last comment");
    await at.hand.picture("comment-swipe");
  }
  await at.hand.run((selector: string) => {
    const dialog = [...document.querySelectorAll<HTMLElement>(selector)].filter(el => el.getClientRects().length).at(-1)!;
    dialog.querySelector<HTMLButtonElement>(".orbit-dialog-controls > .orbit-button")?.click();
  }, selector);
  await at.rest();
  if (!await read("title")) issues.push("the last word of the title cannot be read above the keyboard");
  if (thread) await at.hand.picture("comment-title");
  return issues;
}

async function sweep(entry: Entry, surface: string, kind: "dialog" | "confirm" | "settings", open: () => Promise<unknown> | null) {
  const opened = open();
  if (opened) await opened;
  if (opened !== null) {
    await at.hand.until(entry.id + " opens", (sel: string) => {
      const one = [...document.querySelectorAll<HTMLElement>(sel)].filter(el => el.getClientRects().length).at(-1);
      return one !== undefined && !one.querySelector(".orbit-loading-state");
    }, surface).catch(async error => {
      if (entry.id === "dialog/export") await at.hand.until(entry.id + " opens", (sel: string) => Boolean([...document.querySelectorAll<HTMLElement>(sel)].filter(el => el.getClientRects().length).at(-1)), surface);
      else throw error;
    });
  }
  await pause(80);
  if (kind === "settings") await at.hand.until("sheet/settings at rest", (sel: string) => {
    const one = [...document.querySelectorAll<HTMLElement>(sel)].filter(el => el.getClientRects().length).at(-1);
    if (!one) return false;
    const r = one.getBoundingClientRect(), now = [r.left, r.top, r.width, r.height].map(Math.round).join(","), w = window as unknown as { __orbitSettle?: string };
    const still = w.__orbitSettle === now;
    w.__orbitSettle = now;
    return still;
  }, surface);
  const field = form === "phone" && kind !== "settings" && await hasField(at, surface);
  if (form === "phone") {
    if (field) { await setKeyboard(at, KEYBOARD_PX); await focusField(at, surface); await pause(110); }
    else await setKeyboard(at, 0);
  }
  let broken = false;
  for (const [index, dress] of DRESSES.entries()) {
    if (broken) break;
    await applyDress(at, dress);
    if (form === "phone" && field) await focusField(at, surface);
    await pause(60);
    let result: { missing: boolean; issues: string[] };
    try {
      result = await measure(at, entry.id, surface, kind, form === "phone" && field ? KEYBOARD_PX : 0, index === 0);
    } catch (error) {
      failures.push({ id: entry.id, owner: entry.owner, dress: dressName(dress), issue: "measure failed: " + String(error).slice(0, 200) });
      broken = true;
      break;
    }
    if (result.missing) {
      failures.push({ id: entry.id, owner: entry.owner, dress: dressName(dress), issue: "surface went away before it could be measured" });
      broken = true;
      break;
    }
    if (result.issues.length) {
      for (const issue of result.issues.slice(0, 5)) failures.push({ id: entry.id, owner: entry.owner, dress: dressName(dress), issue });
      const name = "red-" + slug(entry.id) + "-" + dressName(dress);
      await at.hand.picture(name).catch(() => {});
      pictures.push({ name, label: `${entry.id} ${dressName(dress)} RED` });
    } else if (index === 0 || index === DRESSES.length - 1) {
      const name = slug(entry.id) + "-" + dressName(dress);
      await at.hand.picture(name);
      pictures.push({ name, label: `${entry.id} ${dressName(dress)}` });
    }
    if (field && kind === "dialog" && index === DRESSES.length - 1) {
      for (const issue of await readWhileWriting(surface, entry.id === "dialog/comment")) failures.push({ id: entry.id, owner: entry.owner, dress: dressName(dress), issue });
    }
  }
}

async function writeSheet() {
  if (!shots) return;
  const lines = [
    "<!doctype html>",
    `<meta charset="utf-8"><title>${part} dialogs</title>`,
    "<style>body{margin:16px;font:14px/1.4 system-ui,sans-serif;background:#111;color:#eee}figure{margin:0 0 18px}img{max-width:100%;border:1px solid #444}figcaption{margin-bottom:4px}</style>",
    `<h1>${part}: ${pictures.length} pictures</h1>`,
    ...pictures.map(pic => `<figure><figcaption>${pic.label}</figcaption><img src="${part}-${pic.name}.png" alt="${pic.label}"></figure>`),
  ];
  writeFileSync(join(shots, part + "-sheet.html"), lines.join("\n"));
}

const began = Date.now();
let failed = false;
try {
  await at.app.launch({ enableOrbit: true });
  await at.ready();
  if (language === "zh") {
    await at.hand.run(() => localStorage.setItem("language", "zh"));
    await at.app.relaunch({ enableOrbit: true });
    await at.ready();
  }
  await pastFirstPage(at.hand);
  await at.size(form);
  await ensureVisualProbe(at.hand, at.app);
  await at.fill();
  const discovered = discoveredSources(orbitRoot);
  const covered = new Set(CATALOG.flatMap(entry => entry.covers));
  for (const [key, reason] of Object.entries(NOT_OPENED)) {
    if (covered.has(key)) failures.push({ id: key, owner: "list", dress: "-", issue: `listed both as opened and as not opened (${reason})` });
    if (!discovered.has(key)) failures.push({ id: key, owner: "list", dress: "-", issue: "stale entry in the skip list" });
  }
  for (const key of covered) if (!discovered.has(key)) failures.push({ id: key, owner: "list", dress: "-", issue: "catalog names a dialog source that no longer exists" });
  for (const key of discovered) if (!covered.has(key) && !(key in NOT_OPENED)) failures.push({ id: key, owner: "list", dress: "-", issue: "dialog source is neither opened nor on the skip list with a reason" });
  for (const entry of CATALOG) {
    try {
      await clearAll(at);
      await resetLook(at);
      const surface = entry.surface ?? ".orbit-dialog";
      await sweep(entry, surface, entry.kind ?? "dialog", () => entry.open(at));
    } catch (error) {
      failures.push({ id: entry.id, owner: entry.owner, dress: "-", issue: "could not open: " + String(error).slice(0, 240) });
      await at.hand.picture("red-" + slug(entry.id) + "-open").catch(() => {});
      pictures.push({ name: "red-" + slug(entry.id) + "-open", label: `${entry.id} could not open` });
    } finally {
      await clearAll(at).catch(() => {});
    }
  }
  console.log(`dialogs ${part}: ${CATALOG.length} dialogs, ${CATALOG.length * DRESSES.length} looks, ${failures.length} red, ${pictures.length} pictures, ${Date.now() - began} ms`);
  for (const failure of failures.slice(0, 60)) console.log(`RED\t${failure.owner}\t${failure.id}\t${failure.dress}\t${failure.issue}`);
  if (failures.length > 60) console.log(`... ${failures.length - 60} more`);
  failed = failures.length > 0;
} catch (error) {
  console.error("dialogs check stopped: " + (error instanceof Error ? error.stack ?? error.message : String(error)).slice(0, 1200));
  failed = true;
} finally {
  await writeSheet().catch(error => console.error("sheet failed: " + String(error)));
  await at.app.close().catch(() => {});
  process.exit(failed ? 1 : 0);
}
