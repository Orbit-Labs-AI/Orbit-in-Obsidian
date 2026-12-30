// AlphainO answers through a sign-in in Pi, in the real Obsidian with the build that people get; only the Pi program is a stand-in: node test/modules/alphaino/own-pi.app.check.ts [en|zh] [folder for pictures]
import assert from "node:assert/strict";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, pastFirstPage, shows, walk } from "../../e2e/hand.ts";
import { hosts, routeToStandIn, StandInProviders } from "../../kit/accounts.ts";
import { appCheckArgs } from "../../kit/app-parts.ts";
import { VIEW } from "../comment/side-walk.ts";

export const appParts = ["en", "zh"] as const;
const { part: scenario, shots } = appCheckArgs(appParts), zh = scenario === "zh";
const t = (chinese: string, english: string) => zh ? chinese : english;
const providers = new StandInProviders(), server = await providers.serve();
const dir = mkdtempSync(join(tmpdir(), "orbit-own-pi-")), program = join(dir, "pi.mjs");
copyFileSync(join(import.meta.dirname, "../agent/fixtures/pi.mjs"), program);
const ANSWER = "Nine boats pay; the other three lie still.", WORDS = "How many boats pay?", AGAIN = "And in winter?", MORE = "Count them again.";
writeFileSync(join(dir, "answer"), ANSWER);
const act = (state: string) => writeFileSync(join(dir, "act"), state);
const seen = (): readonly { checked?: readonly string[]; pid?: number; cwd?: string; input?: string; args?: readonly string[]; tool?: string; answered?: string; command?: string }[] =>
  existsSync(join(dir, "seen")) ? readFileSync(join(dir, "seen"), "utf8").trim().split("\n").filter(Boolean).map(line => JSON.parse(line)) : [];
const isAlive = (pid: number): boolean => { try { process.kill(pid, 0); return true; } catch { return false; } };
const wait = (ms: number) => new Promise(done => setTimeout(done, ms));
const until = async (what: string, is: () => boolean) => { for (const end = Date.now() + 9_000; !is(); await wait(30)) assert.ok(Date.now() < end, what); };

const session = await openOrbitApp({ name: "own-pi-" + scenario, deadlineMs: 170_000, seedFiles: { "Notes/Harbour.md": "# Harbour fees\n\nTwelve boats lie in the harbour, and nine of them pay.\n" } });
const hand = new Hand((method, params) => session.host.cdp!.send(method, params), shots && join(shots, "subscription-"));
const SURFACE = `:is(${VIEW}, .orbit-margin-card[data-open], .orbit-dialog)`;
const COMMENT_BOX = SURFACE + " .orbit-composer .cm-content";
const composerVisible = (surface: string) => {
  const box = document.querySelector<HTMLElement>(surface + " .orbit-composer .cm-content");
  return !!box && box.getClientRects().length > 0;
};
const call = (name: string, input: object, press = false): Promise<any> => hand.run(async (name: string, input: object, press: boolean) => {
  const { orbit } = (window as any).app.plugins.plugins.orbit.running, op = orbit.named(name);
  try { return (await orbit.me.call(op, input, press ? { press: orbit.press() } : {})).out ?? null; }
  catch (error: any) { return { refused: error.code, says: error.says?.en ?? String(error) }; }
}, name, input, press);
const done = (out: any): any => { assert.ok(!out?.refused, JSON.stringify(out)); return out; };
const piAbout = async () => done(await call("agent.list-programs", {})).programs.find((one: { kind: string }) => one.kind === "pi");
const states = (): Promise<string[]> => hand.run(() => {
  const { orbit } = (window as any).app.plugins.plugins.orbit.running, of = orbit.part("agent").of.collections.find((one: any) => one.id === "agent.requests");
  return [...orbit.me.all(of)].sort((a: any, b: any) => a.$.made.n - b.$.made.n).map(({ state, why }: any) => why ? `${state}: ${why}` : state);
});
const lastState = async (wanted: string) => {
  let is: string[] = [];
  for (const end = Date.now() + 10_000; Date.now() < end; await wait(50)) if ((is = await states()).at(-1)?.startsWith(wanted)) return;
  assert.fail(`the last request is not "${wanted}": ${is.join(", ")}`);
};
const ready = async () => {
  await hand.until("the kernel runs", () => !!(window as any).app?.plugins?.plugins?.orbit?.running);
  await hand.run(routeToStandIn, server.port, Object.values(hosts));
};
const begin = async () => {
  await ready();
  if (!zh) return;
  await hand.run(() => { localStorage.setItem("language", "zh"); });
  await session.relaunch();
  await ready();
};
const says = (words: string) => hand.until(words, shows, words);
const openAgents = async () => {
  await hand.run(async () => {
    const { orbit } = (window as any).app.plugins.plugins.orbit.running;
    await orbit.me.call(orbit.named("config.open"), { page: "agents" });
  });
  await hand.until("the settings page has settled", () => !document.querySelector(".setting-page.is-sliding") && (document.querySelector<HTMLElement>(".orbit-setting-row, .orbit-setting-state, .orbit-setting-item")?.getBoundingClientRect().width ?? 0) > 0);
};
const openAdvanced = async () => {
  await hand.reach("open Advanced settings", () => [...document.querySelectorAll<HTMLButtonElement>(".vertical-tab-content-container button.orbit-setting-fold")].find(el => /^(Advanced settings|高级设置)/.test(el.innerText.trim())) ?? null);
  await hand.until("Advanced settings is open", () => [...document.querySelectorAll<HTMLButtonElement>(".vertical-tab-content-container button.orbit-setting-fold")].some(el => /^(Advanced settings|高级设置)/.test(el.innerText.trim()) && el.getAttribute("aria-expanded") === "true"));
};
const desktop = async (width: number, height: number) => {
  await session.host.cdp!.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
  await wait(400);
};
const resetDesktop = async () => {
  await session.host.cdp!.send("Emulation.clearDeviceMetricsOverride");
  await wait(300);
};
const picture = (name: string, width: number) => hand.picture(`${name}${zh ? "-zh" : ""}-${width}`);
const shot = async (name: string) => {
  if (!shots) return;
  await hand.run(() => { (window as any).app.changeTheme("moonstone"); });
  for (const [width, height] of [[1100, 800], [390, 844]] as const) {
    await desktop(width, height);
    await picture(name, width);
  }
  await resetDesktop();
};
const clickAt = async (where: () => Promise<{ x: number; y: number; over: string }>, label: string) => {
  let at = await where();
  for (let still = 0; still < 3;) { await wait(80); const next = await where(); still = next.x === at.x && next.y === at.y ? still + 1 : 0; at = next; }
  assert.equal(at.over, "", label + " is covered by " + at.over);
  await hand.click(at.x, at.y);
};
const pressWord = async (label: string, words: string) => {
  await hand.until(label, (words: string) => {
    const found = [...document.querySelectorAll<HTMLElement>("button, [role=button]")].filter(one => one.getClientRects().length && (one.innerText.trim() === words || one.getAttribute("aria-label") === words)).at(-1);
    if (found) found.scrollIntoView({ block: "center" });
    return !!found;
  }, words);
  await clickAt(() => hand.run((words: string) => {
    const found = [...document.querySelectorAll<HTMLElement>("button, [role=button]")].filter(one => one.getClientRects().length && (one.innerText.trim() === words || one.getAttribute("aria-label") === words)).at(-1)!;
    const box = found.getBoundingClientRect(), x = box.left + box.width / 2, y = box.top + box.height / 2, over = document.elementFromPoint(x, y);
    return { x, y, over: over && !found.contains(over) && !over.contains(found) ? (over as HTMLElement).className || over.tagName : "" };
  }, words), label + ' "' + words + '"');
};
const pressRow = async (rowName: string) => {
  await hand.until("the row " + rowName, (rowName: string) => {
    const row = [...document.querySelectorAll<HTMLElement>(".orbit-setting-row")].find(one => one.querySelector<HTMLElement>(".orbit-setting-row-name")?.innerText.trim() === rowName);
    if (row) row.scrollIntoView({ block: "center" });
    return !!row && !!row.querySelector("button");
  }, rowName);
  await clickAt(() => hand.run((rowName: string) => {
    const row = [...document.querySelectorAll<HTMLElement>(".orbit-setting-row")].find(one => one.querySelector<HTMLElement>(".orbit-setting-row-name")?.innerText.trim() === rowName)!;
    const button = row.querySelector<HTMLElement>("button")!, box = button.getBoundingClientRect(), x = box.left + box.width / 2, y = box.top + box.height / 2, over = document.elementFromPoint(x, y);
    return { x, y, over: over && !button.contains(over) && !over.contains(button) ? (over as HTMLElement).className || over.tagName : "" };
  }, rowName), "the control of " + rowName);
};
const openNote = async () => {
  await hand.run(async () => {
    const { app } = window as any;
    await app.workspace.openLinkText("Notes/Harbour.md", "", false);
    await new Promise(done => setTimeout(done, 300));
  });
};
const openComments = async () => {
  await openNote();
  await hand.run(() => { (window as any).app.commands.executeCommandById("orbit:comment.open-new"); });
  await hand.until("the comment box", composerVisible, SURFACE);
};
const askInComment = async (words: string) => {
  await hand.until("the box has the caret", (selector: string) => {
    const box = document.querySelector<HTMLElement>(selector)!;
    box.scrollIntoView({ block: "nearest" });
    return document.activeElement === box || (box.focus(), false);
  }, COMMENT_BOX);
  for (const one of "@al") await hand.type(one);
  await hand.until("the list", () => [...document.querySelectorAll<HTMLElement>(".suggestion-container .suggestion-item")][0]?.innerText.includes("AlphainO"));
  await hand.key("Enter", "Enter", 13);
  for (const one of words) await hand.type(one);
  await hand.press("send", t("评论", "Comment"));
};
const command = (id: string) => hand.run((id: string) => { (window as any).app.commands.executeCommandById("orbit:" + id); }, id);
const CHAT = '.workspace-leaf-content[data-type="orbit-alphaino.chat"]';
const CHAT_BOX = CHAT + " .orbit-composer .cm-content";
const chatView = () => hand.run((chat: string, selector: string) => {
  const reply = [...document.querySelectorAll<HTMLElement>(chat + " [data-entry] .orbit-thread-entry-body")].at(-1)!;
  const box = document.querySelector<HTMLElement>(selector)!;
  const left = document.querySelector<HTMLElement>(".mod-left-split")!;
  const files = left.querySelector<HTMLElement>('[data-type="file-explorer"] .nav-folder-title-content');
  const toggle = document.querySelector<HTMLElement>('.sidebar-toggle-button.mod-left[role="button"][aria-label] .clickable-icon')!;
  function visible(element: HTMLElement, rect = element.getBoundingClientRect()) {
    if (!element.checkVisibility({ opacityProperty: true, visibilityProperty: true }) || !rect.width || !rect.height ||
        rect.left < 0 || rect.top < 0 || rect.right > innerWidth || rect.bottom > innerHeight) return false;
    for (let parent: HTMLElement | null = element; parent; parent = parent.parentElement) {
      const style = getComputedStyle(parent), bounds = parent.getBoundingClientRect();
      const x = bounds.left + parent.clientLeft, y = bounds.top + parent.clientTop;
      if (style.overflowX !== "visible" && (rect.left < x || rect.right > x + parent.clientWidth) ||
          style.overflowY !== "visible" && (rect.top < y || rect.bottom > y + parent.clientHeight)) return false;
    }
    return [rect.left + 3, rect.left + rect.width / 2, rect.right - 3].every(x =>
      [rect.top + 3, rect.top + rect.height / 2, rect.bottom - 3].every(y => element.contains(document.elementFromPoint(x, y))));
  }
  function readable(text: HTMLElement) {
    const range = document.createRange();
    range.selectNodeContents(text);
    const lines = [...range.getClientRects()];
    return lines.length > 0 && lines.every(line => line.height >= 12 && visible(text, line));
  }
  const area = box.getBoundingClientRect(), target = toggle.getBoundingClientRect();
  const icon = toggle.querySelector("svg"), draft = box.querySelector(".cm-placeholder") ? "" : box.innerText.trim();
  return {
    width: innerWidth, height: innerHeight, files: !!files && visible(files), left: left.getBoundingClientRect().width,
    toggle: {
      x: target.left + target.width / 2, y: target.top + target.height / 2,
      shown: !!icon?.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && visible(toggle),
    },
    entry: reply.closest<HTMLElement>("[data-entry]")!.dataset.entry,
    reply: reply.innerText.trim(), readable: readable(reply.querySelector("p")!),
    area: { x: area.x, y: area.y, width: area.width, height: area.height },
    editable: box.isContentEditable && area.width >= 10 * parseFloat(getComputedStyle(box).fontSize) && area.height >= 18 &&
      visible(box) && (!draft || readable(box.querySelector<HTMLElement>(".cm-line")!)),
    focused: document.activeElement === box, draft,
  };
}, CHAT, CHAT_BOX);

const checkChat = async () => {
  type View = Awaited<ReturnType<typeof chatView>>;
  const draft = t("船", "Boat"), more = t("费？", "s?");
  const view = async (width: number, files: boolean, text: string) => {
    const now = await chatView();
    assert.equal(now.width, width);
    assert.equal(now.height, width === 390 ? 844 : 800);
    assert.equal(now.files, files, "Files visibility");
    assert.equal(now.reply, ANSWER);
    assert.equal(now.draft, text);
    assert.ok(now.readable, "every line of the final answer is visible at " + width);
    assert.ok(now.editable, "the composer and its text are usable at " + width + ": " + JSON.stringify(now.area));
    return now;
  };
  const write = async ({ area }: View, text: string) => {
    await hand.click(area.x + area.width / 2, area.y + area.height / 2);
    assert.ok((await chatView()).focused, "a press in the composer puts the caret there");
    await hand.type(text);
  };
  const toggleFiles = async ({ toggle }: View, width: number) => {
    assert.ok(toggle.shown, "the left sidebar icon is visible and takes a press");
    await hand.click(toggle.x, toggle.y);
    await hand.until("the left sidebar settles", (width: number) =>
      document.querySelector(".mod-left-split")?.getBoundingClientRect().width === width, width);
  };
  try {
    await desktop(1100, 800);
    const wide = await view(1100, true, "");
    await write(wide, draft);
    await picture("chat", 1100);
    await desktop(390, 844);
    const before = await chatView();
    assert.ok(before.files && before.width === 390 && before.height === 844, "start narrow with Files open");
    await picture("chat-files", 390);
    await toggleFiles(before, 0);
    const narrow = await view(390, false, draft);
    assert.equal(narrow.entry, wide.entry);
    await write(narrow, more);
    const editing = await view(390, false, draft + more);
    assert.ok(editing.focused, "typing continues the draft in the same composer");
    await picture("chat", 390);
    for (const _ of draft + more) await hand.key("Backspace", "Backspace", 8);
    assert.ok((await view(390, false, "")).focused, "Backspace clears the focused composer");
    await desktop(1100, 800);
    await toggleFiles(await chatView(), wide.left);
    assert.equal((await view(1100, true, "")).entry, wide.entry);
    await picture("chat-restored", 1100);
    if (shots) console.log("    390 px, before and after Toggle left sidebar:", [before, editing].map(({ area, readable, editable, focused }) =>
      JSON.stringify({ area, readable, editable, focused })).join(" "));
  } finally {
    await resetDesktop();
  }
};
const chatOpen = () => hand.until("the field of the chat", (selector: string) => { const box = document.querySelector<HTMLElement>(selector); return !!box && box.getClientRects().length > 0; }, CHAT_BOX);
const askInChat = async (words: string) => {
  await openNote();
  await command("alphaino.open");
  await chatOpen();
  await hand.until("the chat has the caret", (selector: string) => {
    const box = document.querySelector<HTMLElement>(selector)!;
    box.scrollIntoView({ block: "nearest" });
    box.focus();
    return document.activeElement === box;
  }, CHAT_BOX);
  for (const one of words) await hand.type(one);
  await hand.until("the question is typed", (selector: string, words: string) => (document.querySelector<HTMLElement>(selector)?.innerText ?? "").includes(words), CHAT_BOX, words);
  await hand.key("Enter", "Enter", 13);
  await hand.until("the question is sent", shows, words);
};
const growTo = async (surface: string, first: string, whole: string) => {
  await hand.until("the answer begins: " + first, (surface: string, first: string) => (document.querySelector<HTMLElement>(surface)?.innerText ?? "").includes(first), surface, first);
  const early = await hand.run((surface: string) => document.querySelector<HTMLElement>(surface)?.innerText ?? "", surface);
  assert.ok(!early.includes(whole), "the whole answer stood there at once instead of growing");
  await hand.until("the answer stands: " + whole, (surface: string, whole: string) => (document.querySelector<HTMLElement>(surface)?.innerText ?? "").includes(whole), surface, whole);
};

const steps: [string, () => Promise<void>][] = [
  ["the page Agents offers Pi beside an API account, and Pi is checked and connected with its own notice", async () => {
    done(await call("config.update", { for: "device", set: { "agent.program-paths": [program] } }));
    await openAgents();
    await says(t("尚未连接模型账号", "No model account connected yet"));
    await says(t("使用 Pi 订阅", "Use a Pi subscription"));
    await shot("empty");
    assert.equal((await piAbout()).status, "unchecked");
    done(await call("agent.scan-programs", { pi: { slot: 1, add: "openai-codex" } }, true));
    assert.equal((await piAbout()).status, "ready");
    await openAdvanced();
    await says("ChatGPT (Codex)");
    const folder = await hand.run(() => document.body.innerText.match(/~\/\.orbit-pi-[a-z0-9]{20}/)?.[0]);
    assert.ok(folder, "the page names the folder to set up in a terminal");
    mkdirSync(join(session.home, folder!.slice(2)));
    done(await call("agent.scan-programs", { kinds: ["pi"] }, true));
    const checked = await piAbout();
    assert.equal(checked.status, "ready");
    assert.equal(checked.connected, false);
    assert.equal(checked.models.length, 2);
    assert.ok(checked.notice.says.en.includes("AlphainO answers you with this sign-in too"), checked.notice.says.en);
    assert.ok(checked.notice.says.zh.includes("AlphainO 也用这个登录回答你"), checked.notice.says.zh);
    const checks = seen().filter(one => one.checked);
    const auth = checks.find(one => one.checked!.includes("auth"))!, list = checks.find(one => one.checked!.includes("--list-models"))!;
    assert.deepEqual(auth.checked, ["--agent-dir", auth.checked![1], "auth", "check", "--provider", "openai-codex", "--json", "--no-refresh"]);
    assert.match(auth.checked![1]!, /^~\/\.orbit-pi-[a-z0-9]{20}$/);
    assert.ok(!auth.checked![1]!.includes("/.pi"), "the owner's Pi folder is never read");
    assert.ok(list.checked!.includes("--list-models"));
    done(await call("agent.connect-program", { kind: "pi", notice: checked.notice.id }, true));
    assert.equal((await piAbout()).connected, true);
    await says("Pi");
    await says("ChatGPT (Codex)");
  }],
  ["the models of the sign-in stand first, included in the plan, and one is chosen for AlphainO", async () => {
    const { models } = done(await call("model.list", {}));
    assert.equal(models[0].model, "pi-1/openai-codex/gpt-6.2");
    assert.equal(models[0].name, "gpt-6.2");
    assert.equal(models[0].inPlan, true);
    assert.equal(models[0].provider, "pi-1");
    assert.equal(models[0].providerName, "ChatGPT (Codex)");
    assert.deepEqual(models[0].levels, ["off", "minimal", "low", "medium", "high", "xhigh", "max"]);
    const mini = models.find((one: any) => one.model === "pi-1/openai-codex/gpt-6.2-mini");
    assert.deepEqual([mini.name, mini.inPlan, mini.levels, mini.seesPictures], ["gpt-6.2-mini", true, ["off"], false]);
    await openAgents();
    await says(t("尚未选择模型", "No model chosen yet"));
    await pressWord("the choose button", t("选择模型", "Choose a model"));
    await hand.until("the dialog with the models", () => !!document.querySelector(".orbit-dialog [role=option]"));
    await hand.until("the group of the sign-in", () => {
      const box = document.querySelector<HTMLElement>(".orbit-dialog");
      return !!box && box.innerText.includes("ChatGPT (Codex) · " + (box.innerText.includes("Pi 订阅") ? "Pi 订阅" : "Pi subscription")) && !box.innerText.includes("ChatGPT (Codex) 1");
    });
    await says(t("包含在订阅中", "Included in your plan"));
    await hand.until("the sign-in's first model stands on top", () => {
      const first = document.querySelector(".orbit-dialog [role=option]")?.textContent ?? "";
      return first.includes("gpt-6.2") && !first.includes("(openai-codex)");
    });
    await shot("models");
    await pressWord("the use button", t("用 ", "Use ") + "gpt-6.2");
    await hand.until("the dialog has closed", () => !document.querySelector(".orbit-dialog"));
    await says(t("Agent 可以回答提问", "Your agents can answer"));
    const now = done(await call("model.status", {}));
    assert.equal(now.choice.model, "pi-1/openai-codex/gpt-6.2");
    assert.equal(now.choice.name, "gpt-6.2");
    assert.equal(now.choice.level, "medium");
    assert.equal(now.signIn.label, "ChatGPT (Codex)");
    assert.deepEqual(now.signIn.receives, { zh: "OpenAI，经由 Pi", en: "OpenAI, via Pi" });
    assert.equal(now.blocked, null);
    assert.equal(now.terms, null);
    await says("gpt-6.2");
    await says(t("订阅", "Subscription"));
    await says("ChatGPT (Codex)");
    await says(t("OpenAI，经由 Pi", "OpenAI, via Pi"));
    await shot("agents");
  }],
  ["the terms say who receives it in three normal-weight paragraphs with no extra Close button", async () => {
    await pressRow(t("内容发送给", "Who receives what you ask"));
    await hand.until("the terms dialog", () => !!document.querySelector<HTMLElement>(".orbit-dialog")?.innerText.includes("AlphainO"));
    const termsCheck = await hand.run(() => {
      const dialog = document.querySelector<HTMLElement>(".orbit-dialog")!;
      const body = dialog.querySelector<HTMLElement>(".orbit-dialog-body") ?? dialog;
      return {
        text: dialog.innerText,
        intros: body.querySelectorAll(".orbit-setting-intro").length,
        leads: body.querySelectorAll("[data-lead]").length,
        bodyButtons: body.querySelectorAll("button").length,
      };
    });
    assert.equal(termsCheck.intros, 3, "three short paragraphs");
    assert.equal(termsCheck.leads, 0, "normal weight, no bold lead");
    assert.equal(termsCheck.bodyButtons, 0, "no extra Close button beside ×");
    assert.ok(termsCheck.text.includes(t("OpenAI，经由 Pi", "OpenAI, via Pi")), termsCheck.text.slice(0, 600));
    assert.ok(termsCheck.text.includes(t("由你在 Pi 中登录的 ChatGPT (Codex) 订阅承担，不计入每月费用上限。", "covered by the ChatGPT (Codex) subscription you have signed in to in Pi, outside the monthly limit.")), termsCheck.text.slice(0, 600));
    await shot("terms");
    await pressWord("the dialog × close button", t("关闭", "Close"));
    await hand.until("the terms dialog has closed", () => !document.querySelector(".orbit-dialog"));
  }],
  ["a question in a comment is answered through Pi, growing, and stands there", async () => {
    act("answers");
    await openComments();
    await askInComment(WORDS);
    await growTo(SURFACE, "Nine boats", ANSWER);
    await lastState("answered");
    assert.ok(seen().findLast(one => one.input !== undefined)!.input!.includes(WORDS));
    const last = seen().findLast(one => one.pid)!;
    assert.ok(seen().some(one => one.tool === "orbit_read" && one.answered?.includes("tasks")), JSON.stringify(seen().findLast(one => one.tool)));
    await until("the program ends after its answer", () => !isAlive(last.pid!) && !existsSync(last.cwd!));
    assert.ok(!JSON.stringify(seen().find(one => one.pid)!.args).includes("/.pi"));
    assert.deepEqual(providers.asked, []);
  }],
  ["a question in the chat is answered through Pi as well", async () => {
    act("answers");
    await askInChat(AGAIN);
    await hand.until("the chat shows the question", shows, AGAIN);
    await growTo(CHAT, "Nine boats", ANSWER);
    await lastState("answered");
    await says(t("OpenAI，经由 Pi", "OpenAI, via Pi"));
    await checkChat();
    assert.ok(seen().findLast(one => one.input !== undefined)!.input!.includes(AGAIN));
    const last = seen().findLast(one => one.pid)!;
    await until("the program ends after the chat answer", () => !isAlive(last.pid!) && !existsSync(last.cwd!));
    assert.deepEqual(providers.asked, []);
  }],
  ["Stop ends the process in the middle", async () => {
    const before = seen().length;
    act("hangs");
    await askInChat(MORE);
    let pid = 0, cwd = "";
    for (const end = Date.now() + 10_000; !(pid && isAlive(pid)); await wait(50)) {
      const fresh = seen().slice(before).findLast(one => one.pid);
      if (fresh) { pid = fresh.pid!; cwd = fresh.cwd!; }
      assert.ok(Date.now() < end, "a new stand-in Pi starts");
    }
    await hand.until("the stop button", (words: string) => [...document.querySelectorAll<HTMLElement>("button")].some(one => one.innerText.trim() === words), t("停止", "Stop"));
    await hand.until("the question of the stopping chat", shows, MORE);
    for (let tries = 0; tries < 5; tries += 1) {
      await pressWord("the stop button", t("停止", "Stop"));
      await wait(600);
      if ((await states()).at(-1) !== "working") break;
    }
    await lastState("stopped");
    await until("the program goes after Stop", () => !isAlive(pid) && !existsSync(cwd));
    const lastEntry = await hand.run(() => [...document.querySelectorAll<HTMLElement>("[data-entry]")].at(-1)?.innerText ?? "");
    assert.ok(lastEntry.includes("Nine boats") && !lastEntry.includes("lie still"), "the stopped answer keeps its words and no more: " + lastEntry.slice(0, 300));
    assert.deepEqual(providers.asked, []);
  }],
  ["after a restart the chosen model of the sign-in is still there", async () => {
    act("answers");
    await session.relaunch();
    await ready();
    await pastFirstPage(hand);
    const now = done(await call("model.status", {}));
    assert.equal(now.choice.model, "pi-1/openai-codex/gpt-6.2");
    assert.equal(now.signIn.label, "ChatGPT (Codex)");
    assert.equal(now.blocked, null);
    await openAgents();
    await says(t("Agent 可以回答提问", "Your agents can answer"));
    await says("gpt-6.2");
    await says("ChatGPT (Codex)");
    await says(t("OpenAI，经由 Pi", "OpenAI, via Pi"));
    const page = await hand.run(() => document.body.innerText);
    assert.ok(!page.includes(".orbit-pi-") && !page.includes("auth.json"), "no private folder or credential file stands on the page");
    assert.deepEqual(providers.asked, []);
  }],
  ["when Pi is signed out, the Agents page says so and guides back to Pi settings", async () => {
    act("signed-out");
    done(await call("agent.scan-programs", { kinds: ["pi"] }, true));
    const now = done(await call("model.status", {}));
    assert.equal(now.blocked?.why, "program-signed-out");
    await openAgents();
    await says(t("Pi 订阅未登录", "Pi subscription is signed out"));
    await shot("signed-out");
    assert.deepEqual(providers.asked, []);
  }],
];
try { await walk(session, hand, "own-pi-" + scenario, begin, steps, /Failed to load resource/); }
finally { rmSync(dir, { recursive: true, force: true }); await server.close().catch(() => undefined); }
