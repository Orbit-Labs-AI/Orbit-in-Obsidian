import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, pastFirstPage } from "../../e2e/hand.ts";

type Language = "zh" | "en";
/** One page of the program, and how one gets there. */
export type Place = { readonly id: string; readonly owner: string; readonly of: "page" | "dialog" | "settings"; readonly open: (at: Stand) => Promise<unknown>; readonly there: string };

export const day = (n: number) => { const at = new Date(); at.setDate(at.getDate() + n); return `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, "0")}-${String(at.getDate()).padStart(2, "0")}`; };

/** The real Obsidian with a guide to birds in the making: two projects, tasks that wait for each other, a talk and some decisions. */
export class Stand {
  readonly app: Awaited<ReturnType<typeof openOrbitApp>>;
  readonly hand: Hand;
  readonly keys = new Map<string, string>();
  protected readonly say: (zh: string, en: string) => string;
  protected constructor(app: Stand["app"], hand: Hand, language: Language) { this.app = app; this.hand = hand; this.say = (zh, en) => language === "zh" ? zh : en; }

  static async open(language: Language, shots?: string, deadlineMs = 280_000) {
    const app = await openOrbitApp({ name: "centre-" + language, deadlineMs, seedFiles: { "Guide.md": "# Guide\n" } });
    return new this(app, new Hand((method, params) => app.host.cdp!.send(method, params), shots, 15_000), language);
  }
  ready() { return this.hand.until("the kernel runs", () => { const { app } = window as any; return app?.plugins?.plugins?.orbit?.running && app.commands.commands["orbit:config.open"]; }); }
  call(name: string, input: object = {}, expect: string | null = null): Promise<any> {
    return this.hand.run(async (name, input, expect) => { const { orbit } = (window as any).app.plugins.plugins.orbit.running; return (await orbit.me.call(orbit.named(name), input, { press: orbit.press(), ...expect && { expect } })).out; }, name, input, expect);
  }
  async start(language: Language) {
    await this.app.launch({ enableOrbit: true });
    await this.ready();
    if (language === "zh") { await this.hand.run(() => localStorage.setItem("language", "zh")); await this.app.relaunch({ enableOrbit: true }); await this.ready(); }
    await pastFirstPage(this.hand);
    await this.fill();
  }
  async fill() {
    const { say } = this;
    const { project: guide } = await this.call("project.create", { name: say("春季观鸟手册", "Spring bird guide") }), { project: water } = await this.call("project.create", { name: say("河口水质记录", "Estuary water log") });
    const task = async (id: string, zh: string, en: string, more: object = {}) => { const { tasks: [key] } = await this.call("task.create", { title: say(zh, en), ...more }); this.keys.set(id, key); return key as string; };
    const book = await task("book", "春季观鸟手册付印", "Spring bird guide goes to print", { project: guide, due: day(24), priority: "high" });
    const plates = await task("plates", "整理第三篇：鸻鹬类冬季羽衣辨识", "Sort chapter three: waders in winter plumage", {
      project: guide, parent: book, due: day(3), priority: "high", status: "in-progress",
      description: say("把 36 张实拍图按换羽阶段排好，每张注明日期、地点和潮位。\n\n- 勺嘴鹬与红颈滨鹬放在同一页对照\n- 比例尺统一为 2 厘米", "Put the 36 photographs in the order of the moult, each with its date, place and tide.\n\n- Spoon-billed sandpiper and red-necked stint on one page\n- One scale of 2 cm for all"),
    });
    const scale = await task("scale", "核对 36 张照片的比例尺", "Check the scale on 36 photographs", { project: guide, parent: plates });
    await task("captions", "写勺嘴鹬的图注", "Write the captions for the spoon-billed sandpiper", { project: guide, parent: plates });
    await task("dates", "补上三张照片的拍摄日期", "Add the dates of three photographs", { project: guide, parent: plates });
    await task("print", "向印刷厂要纸样", "Ask the printer for paper samples", { project: guide, due: day(0) });
    await task("chart", "重画潮位图", "Draw the tide chart again", { project: guide, due: day(-1) });
    await task("index", "编物种索引", "Make the index of species", { project: guide, due: day(12), prerequisites: [plates] });
    await task("salt", "复核十二月盐度测定表", "Check the salinity table of December", { project: water, due: day(5) });
    await task("filter", "清洗滤膜支架", "Clean the filter holder", { project: water });
    await task("blank", "按原始数据重算空白校正", "Work out the blank again from the raw data", { project: water, status: "backlog" });
    await this.call("task.finish", { tasks: [scale] }, (await this.call("task.get", { task: scale })).revision);
    const decide = async (id: string, zh: string, en: string, more: object) => { const { decisions: [key] } = await this.call("decision.create", { question: say(zh, en), ...more }); this.keys.set(id, key); return key as string; };
    const paper = await decide("paper", "封面和彩插用哪种纸？", "Which paper for the cover and the plates?", {
      closes: day(4), background: say("印刷厂 1 月 6 日要定下来。", "The printer needs to know by 6 January."), waiting: [this.keys.get("print")],
      options: [{ words: say("轻型纸", "Lightweight paper"), for: [say("带去野外不重", "Light to carry")], against: [say("图会透到背面", "Pictures show through")] }, { words: say("哑粉纸", "Matte coated paper"), for: [say("日光下不反光", "No glare in daylight")], against: [say("每本贵 6 元", "6 yuan more for each copy")] }],
    });
    await decide("size", "手册做多大？", "How large is the guide to be?", { options: [{ words: say("能放进口袋", "Fits a pocket") }, { words: say("和笔记本一样大", "As large as a notebook") }] });
    await decide("names", "鸟名用哪一份名录？", "Which list of bird names do we follow?", { options: [{ words: say("郑光美第四版", "Zheng, 4th edition") }, { words: say("IOC 名录", "The IOC list") }] });
    return paper;
  }
  size(form: "wide" | "phone") { return form === "phone" ? this.fit("phone", 390, 844) : this.fit("desk", 1100, 800); }
  /** A window of the desk, a tablet or a phone of this size. */
  async fit(device: "desk" | "tablet" | "phone", width: number, height: number, dark = false) {
    const { cdp } = this.app.host, touch = device !== "desk", is = await this.hand.run(() => { const { body } = document; return body.classList.contains("is-phone") ? "phone" : body.classList.contains("is-tablet") ? "tablet" : "desk"; });
    await cdp!.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: touch });
    await cdp!.send("Emulation.setTouchEmulationEnabled", { enabled: touch, maxTouchPoints: touch ? 5 : 1 });
    if (is === device) return this.light(dark);
    const before = await this.hand.run(() => performance.timeOrigin);
    await this.hand.run(on => { setTimeout(() => (window as any).app.emulateMobile(on), 0); }, touch);
    await this.app.host.waitFor((origin: number) => { const { app } = window as any; return performance.timeOrigin !== origin && app?.workspace?.layoutReady && app.plugins?.plugins?.orbit?.running && app.commands?.commands["orbit:config.open"]; }, [before], { label: "Orbit after a change of the device", interval: 100, timeout: 20_000 });
    await this.hand.run(async () => { await (window as any).app.plugins.plugins.orbit.running.orbit.still(); });
    await this.light(dark);
  }
  /** In the light theme, without the messages of the start and with the pointer out of the way, so that everything is at rest. */
  async light(dark = false) {
    await this.hand.run(theme => { (window as any).app.changeTheme(theme); for (const one of document.querySelectorAll<HTMLElement>(".notice")) one.remove(); }, dark ? "obsidian" : "moonstone");
    await this.app.host.cdp!.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 2, y: 2 });
  }
  async clear() {
    await this.hand.run(async () => { const { app } = window as any; app.setting.close(); app.workspace.leftSplit.collapse(); app.workspace.rightSplit.collapse(); });
    for (let turn = 0; turn < 5 && await this.hand.run(() => !!document.querySelector(".orbit-dialog")); turn += 1) { await this.hand.key("Escape", "Escape", 27); await new Promise(done => setTimeout(done, 200)); }
  }
  async go({ open, there }: Place) {
    await this.clear();
    await open(this);
    await this.hand.until("it stands", there => { const one = [...document.querySelectorAll<HTMLElement>(there)].filter(one => one.getClientRects().length).at(-1); return Boolean(one) && !document.querySelector(".orbit-loading-state"); }, there);
    await this.rest();
  }
  /** Until three looks in a row find every part where it was. */
  async rest() {
    const look = () => this.hand.run(() => [...document.querySelectorAll(".orbit-view *, .orbit-dialog *, .modal-container *")].reduce((sum, one) => { const { left, top, width, height } = one.getBoundingClientRect(); return (sum * 31 + left * 7 + top * 5 + width * 3 + height) % 1e9; }, 7));
    for (let last = await look(), still = 0, turn = 0; still < 3 && turn < 60; turn += 1) {
      await new Promise(done => setTimeout(done, 50));
      const now = await look();
      still = now === last ? still + 1 : 0;
      last = now;
    }
  }
}

const command = (id: string) => (at: Stand) => at.hand.run(id => { if (!(window as any).app.commands.executeCommandById("orbit:" + id)) throw new Error("no command " + id); }, id);
const page = (id: string, owner: string, open: Place["open"]): Place => ({ id, owner, of: "page", open, there: ".workspace-leaf.mod-active .orbit-view .orbit-page" });
const settings = (id: string, owner = "ui"): Place => ({ id: "settings/" + id, owner, of: "settings", open: async at => { await at.hand.run(() => { (window as any).app.vault.setConfig("settingsPopoutWindow", false); }); await at.call("config.open", { page: id }); }, there: ".modal-container .vertical-tab-content .setting-item" });
export const item = (id: string, owner: string): Place => ({ id: "dialog/" + id, owner, of: "dialog", open: at => at.call("detail.open", { item: at.keys.get(id)! }), there: ".orbit-dialog" });

export const places: readonly Place[] = [
  item("plates", "work"), item("filter", "work"), item("paper", "work"),
  { id: "dialog/new-task", owner: "work", of: "dialog", open: command("task.new"), there: ".orbit-dialog" },
  page("board/list", "work", at => at.call("board.open", { view: { layout: "list" } })), page("board/today", "work", at => at.call("board.open", {})),
  page("board/columns", "work", at => at.call("board.open", { view: { layout: "columns" } })), page("board/table", "work", at => at.call("board.open", { view: { layout: "table" } })),
  { ...page("board/causes", "work", command("graph.open")), there: ".workspace-leaf.mod-active .orbit-view .orbit-dependency-graph" },
  page("decisions", "work", command("decision.open")),
  page("identity", "talk", command("identity.open")),
  ...["general", "sync", "writing", "notify", "files", "agents", "maintenance"].map(id => settings(id)),
];
