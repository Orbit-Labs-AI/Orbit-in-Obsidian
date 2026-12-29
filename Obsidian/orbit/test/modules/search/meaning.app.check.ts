import assert from "node:assert/strict";
import { join } from "node:path";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, pastFirstPage, walk } from "../../e2e/hand.ts";
import { StandInServer } from "../../kit/model-server.ts";

const shotsDir = process.argv[2] || process.env.ORBIT_GATE_OUT || process.env.ORBIT_APP_PICTURES;
const server = new StandInServer();
const running = await server.serve();

const days = Object.fromEntries(Array.from({ length: 8 }, (_, i) => [
  `Log/Day ${String(i + 1).padStart(2, "0")}.md`,
  `Harbour weather. ${Array.from({ length: (i * 5) % 13 }, (_, n) => `word${n}`).join(" ")}\n`,
]));

const session = await openOrbitApp({
  name: "search-meaning-rank",
  deadlineMs: 120_000,
  seedFiles: {
    "Sea/Whale.md": "# Resting\n\nWhales rest with one half of the brain awake.\n",
    "Sea/鲸鱼.md": "鲸鱼睡觉时只有一半的大脑休息。\n",
    "Harbour/Pier.md": "The budget for the new pier is 4,000 euros.\n",
    "Harbour/望远镜.md": "望远镜可以从办公室借用两周。\n",
    ...days,
  },
});

const hand = new Hand(
  (method, params) => session.host.cdp!.send(method, params),
  shotsDir ? join(shotsDir, "walk-") : undefined,
  15_000,
);
const field = ".orbit-search .orbit-page-title input";

const call = <T>(name: string, input: object, press = false) => hand.run(async (name, input, press) => {
  const { orbit } = (window as any).app.plugins.plugins.orbit.running;
  return (await orbit.me.call(orbit.named(name), input, press ? { press: orbit.press() } : undefined)).out;
}, name, input, press) as Promise<T>;

const agree = (work: "vectors" | "ranking") => hand.run(async work => {
  const { orbit } = (window as any).app.plugins.plugins.orbit.running;
  const st = (await orbit.me.call(orbit.named("model.status"), { work })).out;
  if (!st.terms || st.blocked?.why !== "consent") throw new Error("expected consent block: " + JSON.stringify(st));
  const input = { work, account: st.terms.account, model: st.terms.model, notice: st.terms.notice };
  const dry = await orbit.me.call(orbit.named("model.create-consent"), input, { dry: true });
  await orbit.me.call(orbit.named("model.create-consent"), input, { press: orbit.press(), plan: dry.plan.seal });
  return st.terms;
}, work);

const searchFor = async (words: string) => {
  await hand.until("search field", sel => !!document.querySelector(sel), field);
  await hand.run(sel => {
    const input = document.querySelector<HTMLInputElement>(sel)!;
    input.focus();
    input.select();
  }, field);
  await hand.key("Backspace", "Backspace", 8);
  await hand.type(words);
};

const listTitles = () => hand.run(() =>
  [...document.querySelectorAll<HTMLElement>(".orbit-search .orbit-list-line")]
    .map(el => el.dataset.id ?? el.innerText.split("\n")[0]?.trim() ?? "")
    .filter(Boolean),
);

let serverId = "";
let usualDays: string[] = [];

try {
  await walk(session, hand, "Search by meaning and rank", () => pastFirstPage(hand), [
    ["off by default: nothing leaves, keyword search is whole", async () => {
      await call("search.open", {});
      await searchFor("cetacean nap");
      await hand.until("no matches before choosing model", () => /No matches|没有找到匹配/.test(document.querySelector(".orbit-search")?.textContent ?? ""));
      assert.equal(server.asked.length, 0);
      await searchFor("whales");
      await hand.until("keyword hit Whale", () => [...document.querySelectorAll(".orbit-search mark")].some(el => /Whales/i.test(el.textContent ?? "")));
      assert.equal(server.asked.length, 0);
    }],
    ["own server, consent, and finding by meaning in both languages", async () => {
      const created = await call<{ server: string }>("model.create-server", { address: running.address, keyed: false }, true);
      serverId = created.server;
      const checked = await call<{ models: number; trouble: string | null }>("model.check-server", { server: serverId }, true);
      assert.equal(checked.trouble, null);
      assert.ok(checked.models >= 3);
      await call("model.choose", { work: "vectors", model: `${serverId}/embeddinggemma-2:270m` }, true);
      assert.equal(server.asks("/embeddings").length, 0);
      await agree("vectors");
      await hand.until("vectors ready for all notes", async () => {
        const { orbit } = (window as any).app.plugins.plugins.orbit.running;
        const st = (await orbit.me.call(orbit.named("search.status"), {})).out;
        return !!st.meaning && st.meaning.all >= 12 && st.meaning.ready === st.meaning.all && st.meaning.waits === null;
      });
      await searchFor("cetacean nap");
      await hand.until("both Whale and 鲸鱼 appear by meaning", () => {
        const text = document.querySelector(".orbit-search")?.textContent ?? "";
        return text.includes("Whale") && text.includes("鲸鱼") && text.includes("Whales rest");
      });
      assert.ok(server.asks("/embeddings").length >= 1);
      await hand.picture("meaning-finds");
    }],
    ["ranking model reorders finds after they are shown without adding or hiding any", async () => {
      await call("model.choose", { work: "vectors", model: null }, true);
      await searchFor("harbour weather");
      await hand.until("all 8 Day notes shown", () => {
        const lines = [...document.querySelectorAll<HTMLElement>(".orbit-search .orbit-list-line")];
        return lines.length === 8 && lines.every(el => (el.innerText ?? "").includes("Day "));
      });
      usualDays = await listTitles();
      assert.equal(usualDays.length, 8);
      assert.equal(server.asks("/rerank").length, 0);
      await call("model.choose", { work: "ranking", model: `${serverId}/bge-reranker-v2-m3` }, true);
      await agree("ranking");
      await searchFor("harbour weather");
      for (const end = Date.now() + 10_000; Date.now() < end && server.asks("/rerank").length === 0;) await new Promise(done => setTimeout(done, 50));
      assert.ok(server.asks("/rerank").length >= 1, "rerank request reached the stand-in server");
      await hand.until("reranked order visible", async (before: string[]) => {
        const lines = [...document.querySelectorAll<HTMLElement>(".orbit-search .orbit-list-line")]
          .map(el => el.dataset.id ?? el.innerText.split("\n")[0]?.trim() ?? "")
          .filter(Boolean);
        return lines.length === before.length && lines.every(id => id.includes("Day ")) && JSON.stringify(lines) !== JSON.stringify(before);
      }, usualDays);
      const ranked = await listTitles();
      assert.ok(server.asks("/rerank").length >= 1);
      assert.deepEqual(ranked.toSorted(), usualDays.toSorted());
      assert.notDeepEqual(ranked, usualDays);
      await hand.picture("rank-order");
    }],
    ["clearing choices stops meaning and ranking cleanly", async () => {
      await call("model.choose", { work: "vectors", model: null }, true);
      await call("model.choose", { work: "ranking", model: null }, true);
      await hand.until("meaning cleared", async () => {
        const { orbit } = (window as any).app.plugins.plugins.orbit.running;
        return (await orbit.me.call(orbit.named("search.status"), {})).out.meaning === null;
      });
    }],
  ]);
} finally {
  await running.close();
}
