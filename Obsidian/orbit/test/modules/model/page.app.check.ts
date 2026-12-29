// The page Agents as a person uses it, in the real Obsidian with the build that people get; only the provider stands on this machine and every key is a sample: node test/modules/model/page.app.check.ts [first|own|trouble|looks-en|looks-zh] [folder for pictures]
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, otherWindow, pastFirstPage, walk } from "../../e2e/hand.ts";
import { hosts, routeToStandIn, sampleKeys, StandInProviders } from "../../kit/accounts.ts";

const [scenario = "first", shots] = process.argv.slice(2), zh = scenario === "own" || scenario === "looks-zh", own = scenario === "own";
const key = sampleKeys.google, second = "AIza-sample-0002-not-a-key", wrong = "AIza-sample-0666-not-a-key";
const providers = new StandInProviders(), server = await providers.serve();
providers.accepted.add(second);
const session = await openOrbitApp({ name: "agents-page-" + scenario, deadlineMs: 170_000, seedFiles: { "Alpha.md": "# Alpha\n" } });
const folder = shots && join(shots, scenario + "-"), hand = new Hand((method, params) => session.host.cdp!.send(method, params), folder);
/** Where the settings are: the first window, or the one of their own. */
let pane = hand;
const t = (chinese: string, english: string) => zh ? chinese : english, wait = (ms: number) => new Promise(done => setTimeout(done, ms));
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
  await says(t("用哪个模型", "Which model answers"));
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
const into = async (selector: string, words: string) => {
  await pane.until("the field " + selector, selector => !!document.querySelector(selector), selector);
  await pane.run(selector => { const all = document.querySelectorAll<HTMLInputElement>(selector), field = all[all.length - 1]!; field.focus(); field.select(); }, selector);
  await pane.type(words);
};
const secret = '.orbit-dialog input[type="password"]', text = '.orbit-dialog input[type="text"]';
const closed = () => pane.until("the dialog has closed", () => !document.querySelector(".orbit-dialog"));
const connect = async (label: string | null, typed: string) => {
  await pane.press("connect", t("连接账号", "Connect an account"));
  await pane.press("the provider", "Google");
  if (label) await into(text, label);
  await into(secret, typed);
};
const act = async (row: string, name: string) => {
  await pane.run((row, name) => {
    const line = [...document.querySelectorAll<HTMLElement>(".orbit-setting-item")].find(one => one.innerText.includes(row))!;
    line.scrollIntoView({ block: "center" });
    const found = [...line.querySelectorAll<HTMLElement>("button")].find(one => one.innerText.trim() === name || one.getAttribute("aria-label") === name || one.textContent?.trim() === name);
    if (!found) throw new Error(row + " has no " + name + ": " + [...line.querySelectorAll("button")].map(one => one.outerHTML.slice(0, 160)).join("\n"));
    found.dataset.hand = "";
  }, row, name);
  const { left, top, width, height } = await pane.run(() => { const one = document.querySelector<HTMLElement>("[data-hand]")!, box = one.getBoundingClientRect(); delete one.dataset.hand; return box.toJSON(); }) as DOMRect;
  await pane.click(left + width / 2, top + height / 2);
};
const chooseModel = async (find: string, byKey = false) => {
  await pane.press("choose", t("选择模型", "Choose a model"));
  await into('.orbit-dialog input[role="combobox"]', find);
  await pane.until("the model is found", find => document.querySelector(".orbit-dialog [role=option]")?.textContent?.includes(find), find);
  if (byKey) await pane.key("Enter", "Enter", 13); else await pane.clickOn(".orbit-dialog [role=option]");
  await pane.press("use", t("用 ", "Use ") + find);
  await closed();
};
const agree = async () => {
  await pane.press("read", t("查看并决定", "Read and decide"));
  await says(t("会发给 Google", "go to Google"));
  await pane.picture("terms");
  await pane.press("agree", t("同意发送", "Agree"));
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
const everyKey = [key, second, wrong];
const nowhere = async () => {
  assert.ok((await kept(["Work"])).length, "the search finds nothing at all, so it proves nothing");
  assert.deepEqual(await kept(everyKey), []);
  const seen = await pane.run(() => document.documentElement.outerHTML + [...document.querySelectorAll("input")].map(one => one.value).join() + JSON.stringify(localStorage) + JSON.stringify((window as any).app.plugins.plugins.orbit?.running.orbit.problems ?? []));
  assert.ok(!everyKey.some(one => seen.includes(one)), "a key stands in the page");
  assert.ok(!JSON.stringify(session.host.consoleErrors).includes("sample-0"), "a key stands in the console");
};

const flow: [string, () => Promise<void>][] = [
  ["from nothing to a page that has nothing left to do", async () => {
    await open();
    await says(t("还没有连接模型账号", "No model account is connected yet"));
    await pane.picture("empty");
    await connect("Work", key);
    await pane.picture("connect");
    await pane.key("Enter", "Enter", 13);
    await closed();
    await says(t("Google，可用", "Google, ready"));
    await chooseModel("Gemini 4 Neon", true);
    await pane.press("pay", t("用“Work”付费", "Pay with “Work”"));
    await agree();
    await says(t("Google，使用中", "Google, in use"));
    await pane.until("nothing is left to do", () => !document.querySelector(".orbit-setting-todo"));
    await pane.picture("done");
  }],
  ["another model and another level, by the words of the sentence", async () => {
    await pane.press("the level", t("中", "Medium"));
    await pane.press("another", t("高", "High"));
    await says(t("思考档位为 高", "thinking level High").replace(" 高", "高"));
  }],
  ["the one in use of two is removed: the other is offered by name and pays only after a press", async () => {
    await connect("Home", second);
    await pane.press("save", t("连接", "Connect"));
    await closed();
    await act("Work", t("移除", "Remove"));
    await says(t("不能撤销", "can't be undone"));
    await pane.picture("remove");
    await pane.press("remove", t("移除“Work”", "Remove “Work”"));
    await closed();
    await says(t("“Work”已经移除", "“Work” was removed"));
    await pane.picture("other");
    await pane.press("the other", t("用“Home”付费", "Pay with “Home”"));
    await agree();
  }],
  ["after a restart all of it is there, and no key stands anywhere that can be read", async () => {
    await nowhere();
    pane = hand;
    await session.relaunch();
    await ready();
    await pastFirstPage(hand);
    await open();
    await says(t("Google，使用中", "Google, in use"));
    await nowhere();
  }],
  ["the last one goes, its key too, and the page asks for an account", async () => {
    await act("Home", t("移除", "Remove"));
    await pane.press("remove", t("移除“Home”", "Remove “Home”"));
    await closed();
    await says(t("没有别的账号了", "no other account at Google"));
    assert.equal(await hand.run(async () => { const { app } = window as any; await app.plugins.plugins.orbit.running.orbit.still(); return app.secretStorage.listSecrets().filter((id: string) => id.startsWith("orbit-") && app.secretStorage.getSecret(id)).length; }), 0);
  }],
];

const trouble: [string, () => Promise<void>][] = [
  ["a wrong key is refused in a sentence, the field is empty, and the right one works in the same dialog", async () => {
    await open();
    await connect("Work", wrong);
    await pane.press("connect", "Connect");
    await says("Google refuses the key of “Work”");
    assert.equal(await pane.run(selector => document.querySelector<HTMLInputElement>(selector)!.value, secret), "");
    await pane.picture("wrong-key");
    await into(secret, key);
    await pane.press("save", "Save and check");
    await closed();
    await says("Google, ready");
  }],
  ["a key of another provider never leaves", async () => {
    const before = providers.asked.length;
    await connect("Other", sampleKeys.anthropic);
    await pane.press("connect", "Connect");
    await says("looks like a key of Anthropic");
    assert.equal(providers.asked.length, before);
    await pane.key("Escape", "Escape", 27);
    await closed();
  }],
  ["a provider that is busy or gives no usable answer is said, and Check again goes on", async () => {
    for (const [mood, words] of [["busy", "takes no more requests just now"], ["portal", "gave no usable answer"]] as const) {
      providers.mood = mood;
      await connect(mood, second);
      await pane.press("connect", "Connect");
      await says(words);
      await pane.picture(mood);
      providers.mood = "answers";
      await pane.press("again", "Check again");
      await closed();
      await says(mood);
    }
  }],
  ["a provider that never answers ends by itself, and the account says so", async () => {
    providers.mood = "silent";
    await connect("Slow", second);
    await pane.press("connect", "Connect");
    for (const end = Date.now() + 26_000; Date.now() < end && !(await pane.run(flat)).includes("gave no usable answer"); await wait(300));
    await says("gave no usable answer");
    providers.mood = "answers";
    await pane.press("again", "Check again");
    await closed();
  }],
  ["without a network the way out is to check again", async () => {
    await hand.run(() => { Object.defineProperty(navigator, "onLine", { value: false, configurable: true }); const { request } = (window as any).require("https"); (window as any).route = request; (window as any).require("https").request = () => { throw new Error("offline"); }; });
    await connect("Away", second);
    await pane.press("connect", "Connect");
    await says("“Away”");
    await pane.picture("offline");
    await hand.run(() => { Object.defineProperty(navigator, "onLine", { value: true, configurable: true }); (window as any).require("https").request = (window as any).route; });
    await pane.press("again", "Check again");
    await closed();
    await nowhere();
  }],
];

/** Light and dark, from a phone's width to a large tablet's: nothing leaves its frame, and there is a picture of each. */
const everywhere = async (name: string, frame: string) => {
  for (const dark of [false, true]) {
    await hand.run(dark => { (window as any).app.changeTheme(dark ? "obsidian" : "moonstone"); }, dark);
    for (const [width, height] of [[360, 720], [390, 844], [700, 800], [820, 1180], [1180, 820]] as const) {
      await session.host.cdp!.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
      await wait(250);
      const leaves = await hand.run(selector => {
        const place = document.querySelector<HTMLElement>(selector);
        if (!place) return ["it is not there"];
        const { left, right } = place.getBoundingClientRect();
        return [...place.querySelectorAll<HTMLElement>(".orbit")].filter(one => { const box = one.getBoundingClientRect(); return box.width > 1 && getComputedStyle(one).visibility !== "hidden" && !one.closest("[data-unseen], [role=listbox]") && (box.left < left - 1 || box.right > right + 1); }).map(one => one.className).slice(0, 5);
      }, frame);
      await hand.picture(`${name}-${dark ? "dark" : "light"}-${width}`);
      assert.deepEqual(leaves, [], `${name} at ${width}`);
    }
  }
  await session.host.cdp!.send("Emulation.clearDeviceMetricsOverride");
};
const page = ".vertical-tab-content", dialog = ".orbit-dialog";
const looks: [string, () => Promise<void>][] = [
  ["the page with nothing, and the dialog for a key", async () => {
    await open();
    await says(t("还没有连接模型账号", "No model account is connected yet"));
    await everywhere("empty", page);
    await connect("Work", key);
    await everywhere("connect", dialog);
    await pane.press("connect", t("连接", "Connect"));
    await closed();
  }],
  ["the models with their reasons, and the terms", async () => {
    await pane.press("choose", t("选择模型", "Choose a model"));
    await into('.orbit-dialog input[role="combobox"]', "Gemini 4 Neon");
    await pane.clickOn(".orbit-dialog [role=option]");
    await everywhere("model", dialog);
    await pane.press("use", t("用 ", "Use ") + "Gemini 4 Neon");
    await closed();
    await pane.press("pay", t("用“Work”付费", "Pay with “Work”"));
    await pane.press("read", t("查看并决定", "Read and decide"));
    await says(t("会发给 Google", "go to Google"));
    await everywhere("terms", dialog);
    await pane.press("agree", t("同意发送", "Agree"));
    await closed();
    await everywhere("done", page);
  }],
];
try { await walk(session, hand, scenario, begin, scenario === "trouble" ? trouble : scenario.startsWith("looks") ? looks : flow, /Failed to load resource/); }
finally { await server.close(); }
