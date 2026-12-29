// The page Agents as a person uses it, in the real Obsidian with the build that people get; only the provider stands on this machine and every key is a sample: node test/modules/model/page.app.check.ts [first|own|trouble|looks-en|looks-zh|phone] [folder for pictures]
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { asks } from "../../../src/contracts/mention.ts";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, otherWindow, pastFirstPage, walk } from "../../e2e/hand.ts";
import { hosts, routeToStandIn, routeWebToStandIn, sampleKeys, StandInProviders } from "../../kit/accounts.ts";

const [scenario = "first", shots] = process.argv.slice(2), zh = scenario === "own" || scenario === "looks-zh", own = scenario === "own";
const key = sampleKeys.google, second = "AIza-sample-0002-not-a-key", wrong = "AIza-sample-0666-not-a-key";
const providers = new StandInProviders(), server = await providers.serve();
providers.accepted.add(second);
const session = await openOrbitApp({ name: "agents-page-" + scenario, deadlineMs: 170_000, seedFiles: { "Alpha.md": "# Alpha\n" } });
const folder = shots && join(shots, scenario + "-"), hand = new Hand((method, params) => session.host.cdp!.send(method, params), folder);
/** Where the settings are: the first window, or the one of their own. */
let pane = hand;
const t = (chinese: string, english: string) => zh ? chinese : english, wait = (ms: number) => new Promise(done => setTimeout(done, ms));
/** What stands below the edge of its page or dialog comes into sight first, as a wheel would bring it. */
const press = async (label: string, words: string) => {
  const find = (words: string, look: boolean) => {
    const found = [...document.querySelectorAll<HTMLElement>("button, [role=button], [role=menuitem], [role=menuitemcheckbox]")].filter(one => one.getClientRects().length && (one.innerText.trim() === words || one.getAttribute("aria-label") === words)).at(-1);
    if (found && !look) found.scrollIntoView({ block: "center" });
    return !!found;
  };
  await pane.until(label + ": no " + words, find, words, true);
  await pane.run(find, words, false);
  if (scenario !== "phone") return pane.press(label, words);
  await wait(300);
  const at = await pane.run(words => { const box = [...document.querySelectorAll<HTMLElement>("button, [role=button], [role=menuitem], [role=menuitemcheckbox]")].filter(one => one.getClientRects().length && (one.innerText.trim() === words || one.getAttribute("aria-label") === words)).at(-1)!.getClientRects()[0]!; return { x: box.left + box.width / 2, y: box.top + box.height / 2, height: box.height }; }, words);
  for (const [type, touchPoints] of [["touchStart", [{ x: at.x, y: at.y }]], ["touchEnd", []]] as const) await session.host.cdp!.send("Input.dispatchTouchEvent", { type, touchPoints });
};
const flat = () => document.body.innerText.replace(/\s+/g, " ");
const says = async (words: string) => {
  let seen = "";
  for (const end = Date.now() + 9_000; Date.now() < end; await wait(60)) if ((seen = await pane.run(flat)).includes(words)) return;
  await pane.picture("missing").catch(() => {});
  assert.fail(`"${words}" is not on the page: ${seen.slice(-1_200)}`);
};
const open = async (dark = false) => {
  await hand.run((own, dark) => { const { app } = window as any; app.vault.setConfig("settingsPopoutWindow", own); app.changeTheme(dark ? "obsidian" : "moonstone"); }, own, dark);
  const go = () => hand.run(async () => { const { orbit } = (window as any).app.plugins.plugins.orbit.running; await orbit.me.call(orbit.named("config.open"), { page: "agents" }); });
  if (own) pane = await otherWindow(session, go, folder); else await go();
  await says(t("管理模型账号", "Manage model accounts"));
  await pane.until("the settings page has settled", () => !document.querySelector(".setting-page.is-sliding") && (document.querySelector<HTMLElement>(".orbit-setting-row, .orbit-setting-state, .orbit-setting-item")?.getBoundingClientRect().width ?? 0) > 0);
};
const ready = async () => {
  await hand.until("the kernel runs", () => !!(window as any).app?.plugins?.plugins?.orbit?.running);
  await hand.run(await hand.run(() => (window as any).app.isMobile) ? routeWebToStandIn : routeToStandIn, server.port, Object.values(hosts));
};
const begin = async () => {
  await ready();
  if (!zh) return;
  await hand.run(() => { localStorage.setItem("language", "zh"); });
  await session.relaunch();
  await ready();
};
const into = async (selector: string, words: string, replace: string | null = null) => {
  await pane.until("the field " + selector, (selector, replace) => {
    const all = document.querySelectorAll<HTMLInputElement>(selector), field = all[all.length - 1];
    return !!field && (replace === null || field.value === replace);
  }, selector, replace);
  await pane.run(selector => { const all = document.querySelectorAll<HTMLInputElement>(selector), field = all[all.length - 1]!; field.focus(); field.select(); }, selector);
  await pane.type(words);
};
const secret = '.orbit-dialog input[type="password"]', text = '.orbit-dialog input[type="text"]';
const closed = () => pane.until("the dialog has closed", () => !document.querySelector(".orbit-dialog"));
const discardKey = async (picture?: string) => {
  await pane.key("Escape", "Escape", 27);
  await says(t("关闭并放弃未保存的密钥？", "Close without saving the key?"));
  if (picture) await pane.picture(picture);
  await press("discard", t("放弃并关闭", "Discard and close"));
  await closed();
};
/** A dialog that follows another stands in its place, so its title says which one it is. */
const titled = (words: string) => pane.until("the dialog " + words, words => !!document.querySelector<HTMLElement>(".orbit-dialog-title")?.innerText.includes(words), words);
const connect = async (typed: string) => {
  const controls = [t("连接账号", "Connect an account"), t("连接", "Connect")];
  const there = (labels: string[]) => labels.some(words => [...document.querySelectorAll<HTMLElement>("button, [role=button]")].some(one => one.getClientRects().length && (one.innerText.trim() === words || one.getAttribute("aria-label") === words)));
  await pane.until("the connect control", there, controls);
  const which = await pane.run(labels => labels.find(words => [...document.querySelectorAll<HTMLElement>("button, [role=button]")].some(one => one.getClientRects().length && (one.innerText.trim() === words || one.getAttribute("aria-label") === words)))!, controls);
  await press("connect", which);
  await pane.until("the provider choice", () => [...document.querySelectorAll<HTMLElement>('.orbit-dialog [role="radio"]')].some(one => {
    const { left, top, width, height } = one.getBoundingClientRect();
    return one.innerText.trim() === "Google" && one.contains(document.elementFromPoint(left + width / 2, top + height / 2));
  }));
  await press("the provider", "Google");
  await pane.until("Google chosen", () => document.querySelector<HTMLElement>('.orbit-dialog [role="radio"][aria-checked="true"]')?.innerText.trim() === "Google");
  await into(secret, typed);
};
/** On a computer the actions stand side by side, on a phone behind More. */
const act = async (row: string, name: string) => {
  await pane.until("the row " + row + " has settled", row => {
    if (document.querySelector(".setting-page.is-sliding")) return false;
    const line = [...document.querySelectorAll<HTMLElement>(".orbit-setting-item")].find(one => one.querySelector<HTMLElement>(".orbit-setting-item-name")?.innerText.trim() === row);
    return !!line && line.getBoundingClientRect().width > 0;
  }, row);
  const isBehind = await pane.run((row, name, more) => {
    const line = [...document.querySelectorAll<HTMLElement>(".orbit-setting-item")].find(one => one.querySelector<HTMLElement>(".orbit-setting-item-name")!.innerText.trim() === row);
    if (!line) throw new Error("There is no " + row + ": " + [...document.querySelectorAll<HTMLElement>(".orbit-setting-item")].map(one => one.innerText).join("\n"));
    line.scrollIntoView({ block: "center" });
    const named = (words: string) => [...line.querySelectorAll<HTMLElement>("button")].find(one => one.getAttribute("aria-label") === words || one.textContent?.trim() === words), found = named(name) ?? named(more);
    if (!found) throw new Error(row + " offers neither " + name + " nor " + more);
    found.dataset.hand = "";
    return !named(name);
  }, row, name, t("更多", "More"));
  const where = () => pane.run(() => document.querySelector("[data-hand]")!.getBoundingClientRect().toJSON()) as Promise<DOMRect>;
  let box = await where();
  for (let still = 0; still < 2;) { await wait(60); const next = await where(); still = next.width > 0 && next.height > 0 && next.left === box.left && next.top === box.top && next.width === box.width ? still + 1 : 0; box = next; }
  const { left, top, width, height } = box;
  await pane.run(() => { delete document.querySelector<HTMLElement>("[data-hand]")!.dataset.hand; });
  await pane.click(left + width / 2, top + height / 2);
  if (isBehind) await press(name, name);
};
const chooseModel = async (find: string, byKey = false) => {
  await titled(t("选择模型", "Choose a model"));
  await pane.until("a model of the account is marked", () => !!document.querySelector(".orbit-dialog [role=option][aria-selected=true]"));
  await into('.orbit-dialog input[role="combobox"]', find);
  await pane.until("the model is found", find => document.querySelector(".orbit-dialog [role=option]")?.textContent?.includes(find), find);
  if (byKey) await pane.key("Enter", "Enter", 13); else await pane.clickOn(".orbit-dialog [role=option]");
  const before = providers.asked.length;
  await press("use", t("用 ", "Use ") + find);
  await titled(t("内容发给谁", "Who receives what you ask"));
  assert.equal(providers.asked.length, before, "nothing leaves the device before he agrees");
};
const agree = async () => {
  await titled(t("内容发给谁", "Who receives what you ask"));
  await says(t("会发给 Google", "go to Google"));
  await pane.picture("terms");
  await press("agree", t("同意发送", "Agree"));
  await closed();
};
const kept = async (words: readonly string[]) => {
  const found: string[] = [];
  for (const entry of await readdir(session.root, { withFileTypes: true, recursive: true })) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath, entry.name), bytes = await readFile(path).catch(() => Buffer.alloc(0));
    if (words.some(word => bytes.includes(word) || bytes.includes(Buffer.from(word, "utf16le")))) found.push(path.slice(session.root.length));
  }
  return found;
};
const readAndAgree = async () => { await press("read", t("查看并决定", "Read and decide")); await agree(); };
const everyKey = [key, second, wrong];
const nowhere = async (label: string) => {
  assert.ok((await kept([label])).length, "the search finds nothing at all, so it proves nothing");
  assert.deepEqual(await kept(everyKey), []);
  const seen = await pane.run(() => document.documentElement.outerHTML + [...document.querySelectorAll("input")].map(one => one.value).join()) + await hand.run(() => JSON.stringify(localStorage) + JSON.stringify((window as any).app.plugins.plugins.orbit.running.orbit.problems.map(({ error }: any) => String(error?.stack))));
  assert.ok(!everyKey.some(one => seen.includes(one)), "a key stands in the page");
  assert.ok(!JSON.stringify(session.host.consoleErrors).includes("sample-0"), "a key stands in the console");
};

const flow: [string, () => Promise<void>][] = [
  ["from nothing to a page that has nothing left to do", async () => {
    await open();
    await says(t("尚未连接模型账号", "No model account connected yet"));
    await pane.picture("empty");
    await connect(key);
    await pane.picture("connect");
    if (scenario === "phone") await press("save the key", "Connect");
    else await pane.key("Enter", "Enter", 13);
    await chooseModel("Gemini 4 Neon", scenario !== "phone");
    await agree();
    await pane.until("nothing is left to do", () => !!document.querySelector('.orbit-setting-state[data-tone="good"]'));
    await pane.picture("done");
    if (scenario === "phone") {
      const room = await pane.run(() => {
        const item = [...document.querySelectorAll<HTMLElement>(".orbit-setting-item")].find(row => row.innerText.includes("Google"))!;
        const status = item.querySelector<HTMLElement>(".orbit-setting-item-beside")!, box = status.getBoundingClientRect();
        const bounds = item.getBoundingClientRect();
        const buttons = [...item.querySelectorAll("button")].map(button => {
          const touch = button.getBoundingClientRect();
          const parts: { left: number; right: number; top: number; bottom: number }[] = [];
          const icon = button.querySelector<HTMLElement>(".orbit-icon svg, .orbit-icon");
          if (icon && getComputedStyle(icon).visibility !== "hidden") {
            const sign = icon.getBoundingClientRect();
            if (sign.width > 0 && sign.height > 0) parts.push(sign);
          }
          const words = button.querySelector(".orbit-unfolding-action-words:not([data-unseen])");
          if (words && getComputedStyle(words).visibility === "visible" && words.getClientRects().length) {
            const range = document.createRange();
            range.selectNodeContents(words);
            const text = range.getBoundingClientRect();
            if (text.width > 0 && text.height > 0) parts.push(text);
          }
          const seen = parts.length ? {
            left: Math.min(...parts.map(one => one.left)), right: Math.max(...parts.map(one => one.right)),
            top: Math.min(...parts.map(one => one.top)), bottom: Math.max(...parts.map(one => one.bottom)),
          } : touch;
          const area = {
            left: Math.min(touch.left, seen.left), right: Math.max(touch.right, seen.right),
            top: Math.min(touch.top, seen.top), bottom: Math.max(touch.bottom, seen.bottom),
          };
          return { touch, seen, area };
        }).filter(({ touch }) => touch.right > touch.left && touch.bottom > touch.top);
        const controls = buttons.map(({ area }) => area);
        const overlap = controls.some((a, index) => [box, ...controls.slice(index + 1)].some(b => Math.min(a.bottom, b.bottom) > Math.max(a.top, b.top) && Math.min(a.right, b.right) > Math.max(a.left, b.left)));
        const outside = buttons.some(({ seen }) => seen.right > bounds.right + 1 || seen.left < bounds.left - 1);
        const offScreen = buttons.some(({ touch }) => touch.right > window.innerWidth + 1 || touch.left < -1);
        return { lines: Math.round(box.height / parseFloat(getComputedStyle(status).lineHeight)), overlap, outside, offScreen };
      });
      assert.deepEqual(room, { lines: 1, overlap: false, outside: false, offScreen: false });
      await act("Google", "More");
      await pane.until("all account actions in one menu", () => document.querySelectorAll(".orbit-menu-line").length === 4);
      const labels = await pane.run(() => [...document.querySelectorAll<HTMLElement>(".orbit-menu-line")].map(line => line.innerText.trim()));
      assert.deepEqual(labels, ["Check again", "Enter another key", "Rename", "Remove"]);
      await pane.key("Escape", "Escape", 27);
    }
  }],
  ["another level, by the control beside its explanation", async () => {
    const hasRadio = await pane.run(words => [...document.querySelectorAll<HTMLElement>('.orbit-setting-row [role="radio"]')].some(one => one.innerText.trim() === words), t("高", "High"));
    if (hasRadio) await press("another level", t("高", "High"));
    else {
      await press("the level", t("中", "Medium"));
      await pane.reach("another level", words => [...document.querySelectorAll<HTMLElement>('[role="menuitem"], [role="menuitemcheckbox"]')].find(one => one.innerText.trim() === words), t("高", "High"));
    }
    await pane.until("it is chosen", words => [...document.querySelectorAll<HTMLElement>(".orbit-setting-row")].some(one => one.innerText.includes(words) && (one.innerText.includes("Thinking level") || one.innerText.includes("思考档位"))), t("高", "High"));
  }],
  ["the one in use of two is removed: the other is offered by name and pays only after a press", async () => {
    await connect(second);
    await press("save", t("连接", "Connect"));
    await closed();
    await act("Google 2", t("重命名", "Rename"));
    await into(text, "Home", "Google 2");
    await press("save", t("保存", "Save"));
    await closed();
    await act("Google", t("移除", "Remove"));
    await says(t("无法撤销", "cannot be undone"));
    await pane.picture("remove");
    await press("remove", t("移除“Google”", "Remove “Google”"));
    await closed();
    await says(t("“Google”已经移除", "“Google” was removed"));
    await pane.picture("other");
    await press("the other", t("用“Home”付费", "Pay with “Home”"));
    await readAndAgree();
  }],
  ["after a restart all of it is there, and no key stands anywhere that can be read", async () => {
    await nowhere("Home");
    pane = hand;
    await session.relaunch();
    await ready();
    await pastFirstPage(hand);
    await open();
      await says(t("Google，使用中", "Google, in use"));
    await nowhere("Home");
  }],
  ["the last one goes, its key too, and the page asks for an account", async () => {
    await act("Home", t("移除", "Remove"));
    await press("remove", t("移除“Home”", "Remove “Home”"));
    await closed();
    await says(t("没有别的账号了", "no other account at Google"));
    assert.equal(await hand.run(async () => { const { app } = window as any; await app.plugins.plugins.orbit.running.orbit.still(); return app.secretStorage.listSecrets().filter((id: string) => id.startsWith("orbit-") && app.secretStorage.getSecret(id)).length; }), 0);
  }],
];

const trouble: [string, () => Promise<void>][] = [
  ["a wrong key is refused in a sentence, the field is empty, and the right one works in the same dialog", async () => {
    await open();
    await connect(wrong);
    await press("connect", "Connect");
    await says("Google refuses the key of “Google”");
    assert.equal(await pane.run(selector => document.querySelector<HTMLInputElement>(selector)!.value, secret), "");
    await pane.picture("wrong-key");
    await into(secret, key);
    await press("save", "Save and check");
    await chooseModel("Gemini 4 Neon");
    await agree();
  }],
  ["a pasted key shows whose it is, so that nobody has to say it", async () => {
    await press("connect", "Connect");
    await into(secret, second);
    await pane.until("the provider is chosen", () => document.querySelector<HTMLElement>(".orbit-dialog [role=radio][aria-checked=true]")?.innerText.trim() === "Google");
    await discardKey("discard-key");
  }],
  ["a key of another provider never leaves", async () => {
    const before = providers.asked.length;
    await connect(sampleKeys.anthropic);
    await press("connect", "Connect");
    await says("looks like a key of Anthropic");
    assert.equal(providers.asked.length, before);
    await discardKey();
  }],
  ["a provider that is busy or gives no usable answer is said, and Check again goes on", async () => {
    for (const [mood, words, name] of [["busy", "is temporarily rate-limiting requests", "Google 2"], ["portal", "returned no usable response", "Google 3"]] as const) {
      providers.mood = mood;
      await connect(second);
      await press("connect", "Connect");
      await says(words);
      await pane.picture(mood);
      providers.mood = "answers";
      await press("again", "Check again");
      await closed();
      await says(name + " Google, ready");
    }
  }],
  ["a provider that never answers ends by itself, also when the dialog was closed, and the account says so", async () => {
    providers.mood = "silent";
    await connect(second);
    await press("connect", "Connect");
    await wait(500);
    await pane.key("Escape", "Escape", 27);
    await closed();
    for (const end = Date.now() + 26_000; Date.now() < end && !(await pane.run(flat)).includes("couldn’t verify whether “Google 4” works"); await wait(300));
    await says("couldn’t verify whether “Google 4” works");
    providers.mood = "answers";
    await act("Google 4", "Check again");
    await says("Google 4 Google, ready");
  }],
  ["without a network the way out is to check again", async () => {
    await hand.run(() => { Object.defineProperty(navigator, "onLine", { value: false, configurable: true }); const { request } = (window as any).require("https"); (window as any).route = request; (window as any).require("https").request = () => { throw new Error("offline"); }; });
    await connect(second);
    await press("connect", "Connect");
    await says("“Google 5”");
    await pane.picture("offline");
    await hand.run(() => { Object.defineProperty(navigator, "onLine", { value: true, configurable: true }); (window as any).require("https").request = (window as any).route; });
    await press("again", "Check again");
    await closed();
    await nowhere("Google 5");
  }],
];

const page = ".vertical-tab-content", dialog = ".orbit-dialog";
/** Light and dark, from a phone's width to a large tablet's: nothing leaves its frame, and there is a picture of each. */
const everywhere = async (name: string, frame: string) => {
  const beside = frame === page ? 340 : 0;
  for (const dark of [false, true]) {
    await hand.run(dark => { (window as any).app.changeTheme(dark ? "obsidian" : "moonstone"); }, dark);
    for (const [width, height] of [[360, 720], [390, 844], [700, 800], [820, 1180], [1180, 820]] as const) {
      await session.host.cdp!.send("Emulation.setDeviceMetricsOverride", { width: width + beside, height, deviceScaleFactor: 1, mobile: false });
      await wait(250);
      const leaves = await hand.run(selector => {
        const place = document.querySelector<HTMLElement>(selector);
        if (!place) return ["it is not there"];
        const { left, right } = place.getBoundingClientRect();
        return [...place.querySelectorAll<HTMLElement>(".orbit")].filter(one => { const box = one.getBoundingClientRect(), style = getComputedStyle(one); return box.width > 1 && style.visibility !== "hidden" && !one.closest("[data-unseen], [role=listbox], .orbit-dialog-edge") && !(one.matches(".orbit-unfolding-action:not([data-named]) > .orbit-unfolding-action-words") && style.position === "absolute") && (box.left < left - 1 || box.right > right + 1 || one.matches("p") && one.scrollWidth > one.clientWidth + 1); }).map(one => one.className).slice(0, 5);
      }, frame);
      await hand.picture(`${name}-${dark ? "dark" : "light"}-${width}`);
      assert.deepEqual(leaves, [], `${name} at ${width}`);
    }
  }
  await session.host.cdp!.send("Emulation.clearDeviceMetricsOverride");
};
const looks: [string, () => Promise<void>][] = [
  ["the page with nothing, and the dialog for a key", async () => {
    await open();
    await says(t("尚未连接模型账号", "No model account connected yet"));
    await everywhere("empty", page);
    await connect(key);
    await everywhere("connect", dialog);
    await press("connect", t("连接", "Connect"));
    await titled(t("选择模型", "Choose a model"));
  }],
  ["the models with their reasons, and the terms", async () => {
    await everywhere("models", dialog);
    await into('.orbit-dialog input[role="combobox"]', "Gemini 4 Neon");
    await pane.clickOn(".orbit-dialog [role=option]");
    await everywhere("model", dialog);
    await press("use", t("用 ", "Use ") + "Gemini 4 Neon");
    await titled(t("内容发给谁", "Who receives what you ask"));
    await says(t("会发给 Google", "go to Google"));
    await everywhere("terms", dialog);
    await press("agree", t("同意发送", "Agree"));
    await closed();
    await everywhere("done", page);
  }],
  ["what the month has cost, by model and account, and a question that was turned away for want of credit", async () => {
    const ask = async (key: string, used: { read: number; written: number } | null) => {
      const words = "@{AlphainO} How much is left?";
      const { asker, item } = await hand.run(async words => {
        const { orbit } = (window as any).app.plugins.plugins.orbit.running;
        const { out: { tasks } } = await orbit.me.call(orbit.named("task.create"), { title: "Check the bill" });
        const { out: { comment } } = await orbit.me.call(orbit.named("comment.create"), { on: { item: tasks[0] }, text: words });
        return { asker: orbit.me.me, item: comment };
      }, words);
      const [question] = asks({ key, asker, words, names: [], to: [{ agent: { person: asker, agent: "alphaino" }, wish: null }],
        about: [{ on: { to: "item", item }, seen: null, words: null, why: "here" }], answer: "reply" });
      if (!used) providers.refuse(402);
      await hand.run(async request => {
        const { orbit } = (window as any).app.plugins.plugins.orbit.running, send = orbit.named("agent.create-request");
        const { plan } = await orbit.me.call(send, request, { dry: true });
        await orbit.me.call(send, request, { plan: plan.seal, press: orbit.press() });
      }, { ask: question!, until: new Date(Date.now() + 60_000).toISOString() });
      if (used) {
        const sent = await Promise.race([providers.next(), wait(9_000).then(() => assert.fail("the request never arrived"))]);
        sent.say("Two items.");
        sent.end(used);
      }
      await hand.until("the request ended", id => {
        const { orbit } = (window as any).app.plugins.plugins.orbit.running;
        const rows = orbit.part("agent").of.collections.find((one: { id: string }) => one.id === "agent.requests");
        return ["answered", "failed"].includes(orbit.me.get(rows, id)?.state);
      }, question!.request);
    };
    await ask("one", { read: 48_200, written: 2_310 });
    await ask("two", { read: 1_200, written: 900 });
    await says(t("约 0.20 美元", "about $0.20"));
    await press("the month", t("约 0.20 美元", "about $0.20"));
    await says(t("2 次请求", "requests: 2"));
    await everywhere("month", dialog);
    await pane.key("Escape", "Escape", 27);
    await closed();
    await ask("three", null);
    await says(t("额度或余额可能已用完", "may be used up"));
    await everywhere("used-up", page);
  }],
];
const phone: [string, () => Promise<void>][] = [
  ["the installed plugin uses the web and Obsidian’s keychain in phone form", async () => {
    await session.host.cdp!.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await session.host.cdp!.send("Emulation.setTouchEmulationEnabled", { enabled: true });
    await session.host.cdp!.send("Emulation.setFocusEmulationEnabled", { enabled: true });
    await hand.run(() => { setTimeout(() => (window as any).app.emulateMobile(true), 0); });
    await wait(2_500);
    await hand.until("the phone stands", () => (window as any).app?.isMobile && (window as any).app.workspace.layoutReady);
    await ready();
    if (await hand.run(() => [...document.querySelectorAll<HTMLElement>(".notice button")].some(one => one.innerText.trim() === "Keep as copy"))) {
      await hand.press("the isolated vault is a copy", "Keep as copy");
      await hand.until("the provider can be reached", () => !document.querySelector(".notice button"));
    }
    await pastFirstPage(hand);
    assert.deepEqual(await hand.run(() => {
      const { services } = (window as any).app.plugins.plugins.orbit;
      return [services.surroundings.service.form, !!services.secrets, !!services.processes];
    }), ["phone", true, false]);
  }],
  flow[0]!,
  ["the actions of an account stand behind one sign, and another name for the one that pays is read once more", async () => {
    await act("Google", t("重命名", "Rename"));
    await into(text, "Work", "Google");
    await press("save", t("保存", "Save"));
    await closed();
    await readAndAgree();
    await says(t("Google，使用中", "Google, in use"));
    await pane.picture("accounts");
  }],
  ["the device budget and the length of an answer both apply on the phone", async () => {
    assert.deepEqual(await hand.run(async () => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      for (const [scope, set] of [["device", { "model.month-limit": 7 }], ["person", { "model.longest-answer": 8000 }]]) {
        await orbit.me.call(orbit.named("config.update"), { for: scope, set }, { press: orbit.press() });
      }
      const { terms, blocked } = (await orbit.me.call(orbit.named("model.status"), {})).out;
      return [blocked, terms?.month.limit, terms?.answer, terms?.accountLabel];
    }), [null, 7, 8000, "Work"]);
    await pane.until("the budget", () => [...document.querySelectorAll<HTMLElement>(".orbit-setting-row")].some(one => (one.innerText.includes("Monthly cost limit") || one.innerText.includes("Most per month")) && one.querySelector("input")?.value === "7"));
    await nowhere("Work");
    await press("the length", t("按需要", "As needed"));
    await press("briefly", "Short");
    await pane.until("the length", () => [...document.querySelectorAll<HTMLElement>(".orbit-setting-row")].some(one => (one.innerText.includes("Answer length") || one.innerText.includes("Length of answers")) && one.innerText.includes("Short")));
    await hand.picture("changed");
  }],
];
try { await walk(session, hand, scenario, begin, scenario === "trouble" ? trouble : scenario === "phone" ? phone : scenario.startsWith("looks") ? looks : flow, /Failed to load resource/); }
finally { await server.close(); }
