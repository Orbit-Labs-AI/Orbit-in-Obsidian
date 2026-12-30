import { CHAT, type Stage, openSettingsPage, pressLabel, snapBox, closeModals, fitClean, fitRect } from "../kit.ts";
import { answer, asks, notes, paths, gatherSolo } from "../story.ts";
import { setTimeout as wait } from "node:timers/promises";
import { hosts, routeToStandIn, sampleKeys } from "../../kit/accounts.ts";

const CHAT_VIEW = CHAT + " .view-content";
const MEMORY_VIEW = '.workspace-leaf-content[data-type="orbit-memory.page"] .view-content';
const SEARCH_VIEW = '.workspace-leaf-content[data-type="orbit-search.main"] .view-content';

async function naturalHeight(stage: Stage, selector: string, width: number, side: "left" | "right" | "main", start: number): Promise<number> {
  let high = start;
  for (let turn = 0; turn < 8; turn += 1) {
    await fitRect(stage, selector, width, high, side);
    const hidden = await stage.hidden(selector);
    if (!hidden) return (await stage.rect(selector)).height;
    high += hidden;
  }
  return (await stage.rect(selector)).height;
}

export default async function assistant(stage: Stage): Promise<void> {
  const tell = stage.say.bind(stage);
  const at = paths(stage.language);
  const providerServer = await stage.providers.serve();
  try {
    await gatherSolo(stage);
    await stage.hand.run(routeToStandIn, providerServer.port, Object.values(hosts));

    await stage.hand.run(async (key: string, label: string) => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      const press = (name: string, input: object) => orbit.me.call(orbit.named(name), input, { press: orbit.press() });
      const entry = await new Promise<any>(found => {
        orbit.me.items(orbit.part("auth").of.points.find((one: any) => one.id === "auth.key-entry"), (items: any[]) => { if (items[0]) found(items[0]); });
      });
      const { account } = await (await entry.load()).connect({ provider: "anthropic", label, key }, { caller: orbit.me, press: orbit.press() });
      const { models } = (await orbit.me.call(orbit.named("model.list"), { find: "claude" })).out;
      const picked = models.find((one: any) => /sonnet/i.test(one.model)) ?? models[0];
      await press("model.choose", { model: picked.model, ...(picked.levels[0] ? { level: picked.levels[0] } : {}) });
      await press("model.choose-account", { account });
    }, sampleKeys.anthropic, tell("我的密钥", "My key"));
    await stage.size(920, 680);
    await stage.bare();
    await openSettingsPage(stage, ["agents"]);
    await pressLabel(stage, tell("查看并决定", "Read and decide"), ".modal.mod-settings");
    await stage.hand.until("consent sheet ready", () => {
      const dlg = document.querySelector<HTMLElement>(".orbit-dialog");
      return !!dlg && /Agree|同意发送/.test(dlg.innerText) && /anthropic|Anthropic/i.test(dlg.innerText);
    });
    await stage.hand.until("consent agree enabled", () => {
      const btn = [...document.querySelectorAll<HTMLButtonElement>(".orbit-dialog button")].find(b => /Agree|同意发送/.test(b.innerText));
      return !!btn && !btn.disabled && btn.getAttribute("aria-disabled") !== "true";
    });
    const consent = await snapBox(stage, "assistant", "consent", ".orbit-dialog");
    const consentH = consent.height;
    await stage.hand.press("agree", tell("同意发送", "Agree"));
    await stage.hand.until("consent closed", () => !document.querySelector(".orbit-dialog"));
    await closeModals(stage);

    await stage.hand.run(async () => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      const st = (await orbit.me.call(orbit.named("model.status"), {})).out;
      if (st.blocked && st.terms) {
        const t = st.terms;
        const input = { account: t.account, model: t.model, notice: t.notice };
        const dry = await orbit.me.call(orbit.named("model.create-consent"), input, { dry: true });
        await orbit.me.call(orbit.named("model.create-consent"), input, { press: orbit.press(), plan: dry.plan.seal });
      }
    });
    await stage.hand.run(routeToStandIn, providerServer.port, Object.values(hosts));

    const { StandInServer } = await import("../../kit/model-server.ts");
    const runningVec = await new StandInServer().serve();
    try {
      const created = await stage.call<{ server: string }>("model.create-server", { address: runningVec.address, keyed: false });
      const checked = await stage.call<{ models: number; trouble: string | null }>("model.check-server", { server: created.server });
      if (checked.trouble) throw new Error("vector server trouble: " + checked.trouble);
      await stage.call("model.choose", { work: "vectors", model: created.server + "/embeddinggemma-2:270m" });
      await stage.hand.run(async () => {
        const { orbit } = (window as any).app.plugins.plugins.orbit.running;
        const st = (await orbit.me.call(orbit.named("model.status"), { work: "vectors" })).out;
        if (!st.terms) throw new Error("no vector terms");
        if (st.blocked?.why === "consent") {
          const input = { work: "vectors", account: st.terms.account, model: st.terms.model, notice: st.terms.notice };
          const dry = await orbit.me.call(orbit.named("model.create-consent"), input, { dry: true });
          await orbit.me.call(orbit.named("model.create-consent"), input, { press: orbit.press(), plan: dry.plan.seal });
        }
      });
      await stage.write(at.gale, notes(stage.language)[at.gale]!);
      const seaPath = at.home + tell("/现场记录/2026-10-27 海况.md", "/Field log/2026-10-27 Sea state.md");
      const boatPath = at.home + tell("/现场记录/2026-10-28 船期.md", "/Field log/2026-10-28 Boat log.md");
      const seaBase = seaPath.split("/").pop()!.replace(/\.md$/, "");
      const boatBase = boatPath.split("/").pop()!.replace(/\.md$/, "");
      await stage.write(seaPath, tell(
        "整夜大风大雨，浪打上了栈桥，船都没有出港。测波仪最高记到 3.1 米。\n",
        "Wind and rain all night, waves over the jetty, and no boat left port. The wave gauge read up to 3.1 m.\n"));
      await stage.write(boatPath, tell(
        "昨天停航：浪高 3 米，雨里看不清航标。今天下午恢复。\n",
        "No trip yesterday: waves of 3 m, and the buoys were out of sight in the rain. Boats run again this afternoon.\n"));
      await stage.hand.run(async ({ paths: ps, texts }: { paths: string[]; texts: string[] }) => {
        const vault = (window as any).app.vault;
        for (let i = 0; i < ps.length; i += 1) {
          const f = vault.getAbstractFileByPath(ps[i]);
          if (f) await vault.modify(f, texts[i]);
        }
      }, { paths: [at.gale, seaPath, boatPath], texts: [notes(stage.language)[at.gale]!, tell("整夜大风大雨，浪打上了栈桥，船都没有出港。测波仪最高记到 3.1 米。\n", "Wind and rain all night, waves over the jetty, and no boat left port. The wave gauge read up to 3.1 m.\n"), tell("昨天停航：浪高 3 米，雨里看不清航标。今天下午恢复。\n", "No trip yesterday: waves of 3 m, and the buoys were out of sight in the rain. Boats run again this afternoon.\n")] });

      await stage.bare();
      await stage.call("search.open", { words: tell("坏天气", "severe weather"), order: "name" });
      await stage.hand.run(() => {
        const ws = (window as any).app.workspace;
        const leaves: any[] = [];
        ws.iterateAllLeaves((l: any) => { if (l.containerEl.querySelector(".workspace-leaf-content[data-type='orbit-search.main']") || l.getViewData?.()?.type === "orbit-search.main" || l.view.getViewType().includes("search")) leaves.push(l); });
        const leaf = leaves.find(l => l.view.getViewType().includes("search")) ?? leaves[0];
        if (!leaf) throw new Error("no search leaf");
        ws.leftSplit.expand();
        ws.rightSplit.collapse();
        (window as any).app.statusBar.containerEl.style.display = "none";
        ws.iterateRootLeaves((l: any) => { if (l !== leaf) l.detach(); });
        ws.setActiveLeaf(leaf, { focus: true });
        ws.revealLeaf(leaf);
      });
      await fitRect(stage, SEARCH_VIEW, 730, consentH, "left");
      await stage.still();
      const st0 = await stage.call<any>("search.status", {});
      console.log("search before wait " + JSON.stringify({ state: st0.state, notes: st0.notes, meaning: st0.meaning }));
      for (const end = Date.now() + 90_000; Date.now() < end;) {
        const st = await stage.call<any>("search.status", {});
        if (st.meaning?.waits) console.log("search meaning waits " + JSON.stringify(st.meaning.waits));
        if (st.meaning && st.meaning.all >= 8 && st.meaning.ready >= st.meaning.all) break;
        await wait(500);
      }
      console.log("search ready " + JSON.stringify(await stage.call("search.status", {})));
      const q = tell("坏天气", "severe weather");
      const hasHit = async () => {
        return stage.hand.run(({ sel, base }: { sel: string; base: string }) => {
          const el = [...document.querySelectorAll<HTMLElement>(sel)].find(e => e.getClientRects().length);
          const t = el?.innerText ?? "";
          return t.includes(base) && (t.includes("语义") || t.includes("meaning"));
        }, { sel: SEARCH_VIEW, base: seaBase });
      };
      for (const end = Date.now() + 30_000; !await hasHit();) {
        if (Date.now() > end) {
          const txt = await stage.hand.run((sel: string) => document.querySelector<HTMLElement>(sel)?.innerText ?? "", SEARCH_VIEW);
          throw new Error("semantic hit not shown in search pane: " + txt.slice(0, 400));
        }
        await wait(300);
      }
      const foundRes = await stage.call<any>("search.find", { words: q });
      const semHits = (foundRes.found ?? []).filter((f: any) => f.matches === 0);
      console.log("search.find semantic matches=0 count " + semHits.length + " of " + (foundRes.found ?? []).length + " files " + JSON.stringify(semHits.slice(0, 4).map((f: any) => f.file)));
      console.log("search pane shows sea note " + await stage.hand.run(({ sel, b }: { sel: string; b: string }) => (document.querySelector<HTMLElement>(sel)?.innerText ?? "").includes(b), { sel: SEARCH_VIEW, b: seaBase }));
      if (!semHits.length) throw new Error("search.find returned no meaning-only hit (matches === 0)");
      await fitClean(stage, "assistant-search", SEARCH_VIEW, 730, consentH, "left", ".orbit-list-line, [role='row']");
    } finally {
      await runningVec.close();
    }

    await closeModals(stage);
    await stage.bare();
    const srcOf = async (path: string, words: string) => ({ at: (await stage.call<{ file: string }>("document.ensure-key", { path })).file, title: path.split("/").pop()!.replace(/\.md$/, ""), words });
    const sLow = await srcOf(at.report, tell("减少几乎都在低潮线", "Nearly all of the loss is on the low shore"));
    const sErr = await srcOf(at.report, tell("在两遍计数允许的 5% 之内", "within the 5% we allow between two counts"));
    const sProbe = await srcOf(at.probe, tell("读数相差超过 0.2 就换电极", "If it reads more than 0.2 off, the electrode is replaced"));
    const memories: [string, string, string, { at: string; title: string; words: string }][] = [
      ["空斑集中在 B2 低潮线", "Bare patches on B2 low shore", "b2", sLow],
      ["样方数两遍，5% 内可信", "Counts within 5% agree", "method", sErr],
      ["探头用 35.0 海水校准", "Calibrate probe at 35.0", "probe", sProbe],
      ["退潮后一小时上礁", "Reef visit after low tide", "field", sLow],
      ["两遍相差超 5% 换人复测", "Recount past 5% difference", "method", sErr],
      ["偏差超 0.2 就换电极", "Replace electrode past 0.2", "probe", sProbe],
      ["荔枝螺不是减少的主因", "Whelks not the main cause", "b2", sLow],
      ["报告 11 月 27 日前交保护区", "Report due 27 November", "report", sLow],
      ["大潮最低潮高 0.3 米", "Spring low tide 0.3 m", "field", sLow],
    ];
    for (const [zhT, enT, subj, src] of memories) {
      const subjWords = subj === "method" ? tell("方法", "Methods") : subj === "probe" ? tell("设备", "Equipment") : tell("秋季调查", "Autumn survey");
      await stage.call("memory.create", { text: tell(zhT, enT), about: [subjWords], sources: [src] });
    }
    await stage.call("memory.open", {});
    await stage.bare();
    await stage.hand.until("memories listed", (sel: string) => {
      const el = document.querySelector<HTMLElement>(sel);
      return !!el && el.getClientRects().length > 0 && el.innerText.includes("35.0");
    }, MEMORY_VIEW);
    const memNeed = await naturalHeight(stage, MEMORY_VIEW, 410, "main", 380);
    console.log("assistant memory natural height " + memNeed);

    await stage.hand.run(() => {
      const ws = (window as any).app.workspace;
      for (const l of ws.getLeavesOfType("orbit-alphaino.chat")) l.detach();
    });
    await stage.size(1300, 800);
    await stage.openNote(at.report, "source");
    await stage.bare();
    const last = await stage.ask(asks(stage.language), at.report, 730, [at.gale, at.second]);
    last.say(answer(stage.language));
    last.end();
    await stage.hand.until("the answer", (chat: string, words: string) => [...document.querySelectorAll<HTMLElement>(chat)].some(el => el.getClientRects().length && el.innerText.includes(words)), CHAT, tell("还不能写成定论", "Not proven yet"));
    await stage.still();
    await stage.still();
    const chatNeed = await naturalHeight(stage, CHAT_VIEW, 730, "right", 520);
    const H2 = Math.min(1300 - consentH - 70, Math.max(memNeed, chatNeed, 480));
    console.log("assistant chat natural " + chatNeed + ", H2 " + H2 + ", total " + (consentH + 20 + H2 + 40));
    if (consentH + 20 + H2 + 40 > 1300) throw new Error("assistant plate would exceed 1300 px");
    await fitClean(stage, "assistant-chat", CHAT_VIEW, 730, H2, "right", "");

    await closeModals(stage);
    await stage.call("memory.open", {});
    await stage.bare();
    await stage.hand.until("memories listed", (sel: string) => {
      const el = document.querySelector<HTMLElement>(sel);
      return !!el && el.getClientRects().length > 0 && el.innerText.includes("35.0");
    }, MEMORY_VIEW);
    await fitClean(stage, "assistant-memory", MEMORY_VIEW, 410, H2, "main", "");
  } finally {
    await providerServer.close().catch(() => {});
  }
}
