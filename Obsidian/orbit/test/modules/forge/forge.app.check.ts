import { appCheckArgs } from "../../kit/app-parts.ts";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { routeToStandIn } from "../../kit/accounts.ts";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, pastFirstPage } from "../../e2e/hand.ts";
import { FakeGitHub, comment, issue, repo } from "./fake-github.ts";

const fake = new FakeGitHub();
fake.items = Array.from({ length: 16 }, (_, i) => {
  const pull = i % 3 !== 1;
  const title = ["Restore the reading position after the editor reopens", "在窄窗口中也能看清完整的议题标题", "Keep keyboard focus when a task moves", "Improve the guide for offline work", "Add a link to the next chapter"][i % 5]!;
  const item = issue(i + 1, pull);
  item.title = i === 0 ? title + " ![alt](https://example.org/title.png)" : title;
  item.user.login = ["sam", "kai", "jo"][i % 3]!;
  item.updated_at = new Date(Date.now() - (i + 1) * 960000).toISOString();
  item.body = "Keep the cursor on the last paragraph.\n\n![Example](https://example.org/sample.png)\n<script>throw 1</script>";
  if (i % 4 === 2) {
    item.state = "closed";
    if (item.pull_request) item.pull_request.merged_at = item.updated_at;
  }
  return item;
});
fake.comments = [{ ...comment(1), body: "Could we cover the keyboard shortcut as well?" }];
const server = createServer(async (req, res) => {
  try {
    let body = "";
    for await (const chunk of req) body += chunk;
    const { authorization = "" } = req.headers;
    const reply = await fake.controller.service.open({
      url: "https://api.github.com" + req.url, method: req.method ?? "GET", headers: { authorization },
      why: "fixture", most: 1_000_000, ...(body && { body }),
    }, new AbortController().signal);
    res.writeHead(reply.status, { ...reply.headers, "content-type": "application/json" });
    for await (const chunk of reply.out) res.write(chunk);
    res.end();
  } catch { res.writeHead(500).end(); }
});
const session = await openOrbitApp({ name: "forge-read", deadlineMs: 46_000, seedFiles: { "Guide.md": "# Guide\n" } });
const send = (method: string, params?: Record<string, unknown>) => session.host.cdp!.send(method, params);
const { shots } = appCheckArgs(), hand = new Hand(send, shots ? join(shots, "forge-") : undefined);
async function capture(place: string) {
  for (const width of [1440, 760, 360]) {
    await send("Emulation.setDeviceMetricsOverride", { width, height: width < 500 ? 800 : 960, deviceScaleFactor: 1, mobile: false });
    for (const language of ["en", "zh"]) for (const theme of ["light", "dark"]) {
      await hand.run((language, theme) => {
        const { app } = window as any;
        app.plugins.plugins.orbit.shell.host.language.value = language;
        document.body.classList.toggle("theme-dark", theme === "dark");
        document.body.classList.toggle("theme-light", theme === "light");
      }, language, theme);
      await new Promise(resolve => setTimeout(resolve, 210));
      const name = [place, width, language, theme].join("-");
      await hand.picture(name);
      const layout = await hand.run(() => {
        const row = document.querySelector<HTMLElement>(".orbit-list-line[data-kind=row]"), title = row?.querySelector<HTMLElement>(".orbit-list-words");
        return { width: title?.getBoundingClientRect().width, row: row?.innerText.slice(0, 75), images: document.querySelectorAll("img[src*='example.org']").length };
      });
      assert.equal(layout.images, 0);
      if (place === "list") {
        assert.ok(layout.row?.includes("Restore the reading position"));
        assert.ok((layout.width ?? 0) > 100, "the title stays visible at " + name);
      }
      console.log(name, layout.width);
    }
  }
}
let opened = false;
try {
  await session.launch({ enableOrbit: true });
  opened = true;
  await pastFirstPage(hand);
  await new Promise<void>((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
  await hand.until("the kernel runs", () => (window as any).app?.plugins?.plugins?.orbit?.running && (window as any).app.commands.commands["orbit:forge.open"]);
  await hand.run(routeToStandIn, (server.address() as AddressInfo).port, ["api.github.com"]);
  const account = await hand.run(async repo => {
    const { app } = window as any, { orbit } = app.plugins.plugins.orbit.running;
    app.workspace.leftSplit.collapse();
    app.workspace.rightSplit.collapse();
    await orbit.me.call(orbit.named("project.create"), { name: "Reading room", repositories: [repo] });
    const point = orbit.part("forge").of.points.find((one: any) => one.id === "forge.token");
    const item = await new Promise<any>(done => { const stop = orbit.me.items(point, (all: any[]) => { done(all[0]); setTimeout(() => stop()); }); });
    const result = await (await item.load()).change("synthetic-first-entry", orbit.me, orbit.press());
    app.commands.executeCommandById("orbit:forge.open");
    return result;
  }, repo);
  assert.equal(account.login, "alice");
  await hand.until("issue titles", () => document.querySelector(".orbit-list-line[data-kind=row]"));
  await capture("list");
  await hand.run(() => document.querySelector<HTMLButtonElement>(".orbit-page-title button")!.click());
  await hand.until("the title offers this repository and project", repo =>
    [...document.querySelectorAll<HTMLElement>('[data-line^="forge."]')].some(one =>
      (one.dataset["line"] ?? "").endsWith("." + repo) && one.textContent!.includes(repo) && one.textContent!.includes("Reading room")), repo);
  await hand.key("Escape", "Escape", 27);
  await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 960, deviceScaleFactor: 1, mobile: false });
  await hand.until("search field and state filters stand in the page", () => document.querySelector(".orbit-page-find input") && ["与我相关", "未关闭", "已关闭", "已合并"].every(word => [...document.querySelectorAll<HTMLElement>(".orbit-page-counts .orbit-filter-chip")].some(one => one.textContent!.includes(word))));
  await hand.run(() => document.querySelector<HTMLButtonElement>(".orbit-page-more button")!.click());
  await hand.until("repository and account actions", () => ["forge.add", "forge.disconnect"].every(id => document.querySelector(`[data-line="${id}"]`)));
  await hand.key("Escape", "Escape", 27);
  await hand.until("More closed", () => !document.querySelector(".orbit-menu"));
  const rowcount = () => hand.run(() => Number(document.querySelector(".orbit-list")?.getAttribute("aria-rowcount") ?? 0));
  const allRows = await rowcount();
  await hand.run(() => [...document.querySelectorAll<HTMLElement>(".orbit-page-counts .orbit-filter-chip")].find(one => one.textContent!.includes("已合并"))!.click());
  await hand.until("filtered list", (all: number) => {
    const chip = [...document.querySelectorAll<HTMLElement>(".orbit-page-counts .orbit-filter-chip")].find(one => one.textContent!.includes("已合并"));
    const rows = Number(document.querySelector(".orbit-list")?.getAttribute("aria-rowcount") ?? 0);
    return Boolean(chip?.hasAttribute("data-on")) && rows > 1 && rows < all && !document.querySelector(".orbit-menu");
  }, allRows);
  await hand.run(() => document.querySelector<HTMLElement>(".orbit-page-counts .orbit-filter-chip[data-on]")!.click());
  await hand.until("clearing restores the issues", (all: number) => !document.querySelector(".orbit-page-counts [data-on]") && Number(document.querySelector(".orbit-list")?.getAttribute("aria-rowcount") ?? 0) > all, allRows);
  await hand.run(() => document.querySelector<HTMLElement>(".orbit-list-line[data-kind=row]")!.focus());
  await hand.key("Enter", "Enter", 13);
  await hand.until("conversation", () => document.body.innerText.includes("Could we cover the keyboard shortcut"));
  assert.ok(await hand.run(() => !!document.querySelector('a[href="https://example.org/sample.png"]')));
  assert.ok(await hand.run(() => {
    const detail = document.querySelector(".orbit-dialog");
    return !!detail?.querySelector("time") && !detail.querySelector('.orbit-alert-bar:not([data-tone="ink"]), .orbit-alert-bar[role="alert"]');
  }));
  await hand.press("open item actions", "全部操作");
  await hand.until("the verified item offers its GitHub actions", () =>
    ["刷新", "在浏览器中打开", "复制链接"].every(word => document.body.innerText.includes(word)));
  await hand.key("Escape", "Escape", 27);
  const facts = await hand.run(async repository => {
    const { orbit } = (window as any).app.plugins.plugins.orbit.running;
    const { out } = await orbit.me.call(orbit.named("forge.read"), { repository, number: 1, mode: "copy" });
    return out.items[0]?.facts;
  }, repo);
  assert.equal(facts?.pull?.decision, "approved");
  assert.equal(facts?.pull?.base, "main");
  assert.equal(facts?.mine, true);
  await capture("item");
  await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 960, deviceScaleFactor: 1, mobile: false });
  await hand.press("show related tasks", "关联任务");
  await hand.press("turn a GitHub item into a task", "新建任务");
  await hand.until("the task points back to the numbered item", async () => {
    const { orbit } = (window as any).app.plugins.plugins.orbit.running;
    const { out } = await orbit.me.call(orbit.named("task.list"), { in: "all" });
    return out.tasks.some((row: any) => row.title === "orbit/tools#1");
  });
  await hand.key("Escape", "Escape", 27);
  await send("Emulation.setDeviceMetricsOverride", { width: 1100, height: 840, deviceScaleFactor: 1, mobile: false });
  await hand.run(async () => {
    const { app } = window as any;
    const { orbit } = app.plugins.plugins.orbit.running;
    await orbit.me.call(orbit.named("config.open"), { page: "github" });
  });
  await hand.until("GitHub settings show the account without the key", () => {
    const text = document.body.innerText;
    return text.includes("@alice") && text.includes("github.com") && text.includes("断开连接") && !text.includes("synthetic-first-entry");
  });
  await hand.until("the settings page has finished sliding into view", () =>
    document.getAnimations().every(animation => animation.playState !== "running" || animation.effect?.getTiming().iterations === Infinity));
  await hand.picture("settings");
  assert.ok(fake.requests.every(req => req.user === "alice"));
  assert.equal(session.host.consoleErrors.length, 0);
} catch (error) {
  if (!opened) throw error;
  await hand.picture("failure");
  console.log("network paths", fake.requests.map(request => request.path));
  console.log("console errors", session.host.consoleErrors.map(error => String(error).replaceAll("synthetic-first-entry", "[hidden]").slice(0, 220)));
  throw error;
} finally {
  server.closeAllConnections();
  server.close();
  fake.controller.dispose();
  const cleanup = await session.close();
  assert.ok(cleanup.allPidsGone && cleanup.dirGone);
}
