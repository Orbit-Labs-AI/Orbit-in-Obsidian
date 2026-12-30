import { appCheckArgs } from "../../kit/app-parts.ts";
import assert from "node:assert/strict";
import { join } from "node:path";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, shows, walk } from "../../e2e/hand.ts";

const { shots } = appCheckArgs();
const session = await openOrbitApp({ name: "task-repeat", deadlineMs: 55_000, seedFiles: { "Index.md": "# Weekly checklist\n" } });
const send = (method: string, params?: Record<string, unknown>) => session.host.cdp!.send(method, params);
const hand = new Hand(send, shots && join(shots, "repeat-"), 4_000);
const ready = () => hand.until("the kernel runs", () => (window as any).app.plugins.plugins.orbit?.running && (window as any).app.commands.commands["orbit:task.new"]);
const call = (name: string, input: unknown) => hand.run(async (id: string, value: unknown) => {
  const { orbit } = (window as any).app.plugins.plugins.orbit.running;
  return (await orbit.me.call(orbit.named(id), value)).out;
}, name, input);
const press = (words: string) => hand.reach(words, text => [...document.querySelectorAll<HTMLElement>("button, [role=button]")].find(el => el.innerText.trim() === text && el.getClientRects().length), words);
const frame = async () => hand.run(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
async function pictures() {
  for (const width of [1100, 360]) {
    await send("Emulation.setDeviceMetricsOverride", { width, height: width === 360 ? 800 : 860, deviceScaleFactor: 1, mobile: false });
    for (const lang of ["en", "zh"]) for (const dark of [false, true]) {
      await hand.run((language, night) => {
        const plugin = (window as any).app.plugins.plugins.orbit;
        plugin.shell.host.language.value = language;
        document.body.classList.toggle("theme-dark", night);
        document.body.classList.toggle("theme-light", !night);
      }, lang, dark);
      await hand.until("localized holiday warning", shows, lang === "en" ? "Holiday dates are unavailable" : "节假日安排尚未公布");
      await frame();
      const tag = [width, lang, dark ? "dark" : "light"].join("-");
      await hand.picture(tag);
      const inView = await hand.run(() => {
        const targets = [...document.querySelectorAll<HTMLElement>(".orbit-popover button, .orbit-popover p")].filter(node => /Fri, Jan 28|1月28日 周五|^Apply$|^应用$/.test(node.innerText));
        return targets.filter(node => {
          const r = node.getBoundingClientRect();
          return node.contains(document.elementFromPoint(r.left + 5, r.top + r.height / 2));
        }).length;
      });
      assert.equal(inView, 2, tag + " shows both the preview and Apply without scrolling");
      const cut = await hand.run(() => {
        const layer = document.querySelector<HTMLElement>(".orbit-popover")?.closest<HTMLElement>(".orbit-layer")!;
        const bottom = layer.getBoundingClientRect().bottom;
        return [...layer.querySelectorAll<HTMLElement>("button, .orbit-checkbox, input")].flatMap(node => {
          const box = node.getBoundingClientRect();
          return box.width && box.bottom > bottom + 1 ? [node.innerText || node.tagName] : [];
        });
      });
      assert.deepEqual(cut, [], tag + " fits the entire schedule");
      const overflow = await hand.run(() => [...document.querySelectorAll<HTMLElement>(".orbit-popover .orbit-segmented-option, .orbit-popover .orbit-button, .orbit-popover input, .orbit-popover .orbit-sentence-pattern")].flatMap(el => {
        const box = el.getBoundingClientRect();
        return box.width && (box.left < -1 || box.right > innerWidth + 1) ? [el.innerText] : [];
      }));
      assert.deepEqual(overflow, [], tag);
      console.log(tag, "fits");
    }
  }
}

await walk(session, hand, "Task repeat", ready, [
  ["change a workday rule in the dialog and check the preview in both languages and themes", async () => {
    await send("Emulation.setDeviceMetricsOverride", { width: 1100, height: 860, deviceScaleFactor: 1, mobile: false });
    await hand.run(() => { (window as any).app.plugins.plugins.orbit.shell.host.language.value = "en"; });
    const { tasks: [item] } = await call("task.create", {
      title: "Review field notes", description: "- [x] Check the dates\n- [ ] File the notes", due: "2028-01-07",
      repeat: { from: "due", rule: { frequency: "daily", onNonWorking: "skip" } },
    });
    await call("detail.open", { item });
    await hand.reach("the current rule", () => [...document.querySelectorAll<HTMLElement>(".orbit-dialog .orbit-editable-word")].find(el => el.innerText.includes("Every working day")));
    await hand.until("all three weekdays", () => ["Mon, Jan 10", "Tue, Jan 11", "Wed, Jan 12"].every(day => document.body.innerText.includes(day)));
    await hand.run(() => new Promise<void>(done => setTimeout(done, 210)));
    await hand.picture("presets");
    await press("Custom");
    await press("Weeks");
    await hand.until("weekly dates", shows, "Fri, Jan 28");
    await pictures();
    await press("日期和结束");
    await hand.until("the last choice is available", shows, "按次数");
    await frame();
    await hand.picture("timing");
    await press("应用");
    await hand.until("the rule was saved", async key => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      return (await orbit.me.call(orbit.named("task.get"), { task: key })).out.fields.repeat.rule.frequency === "weekly";
    }, item);
    await hand.until("the schedule warning remains on the task", () => document.querySelector<HTMLElement>(".orbit-dialog")?.innerText.includes("节假日安排"));
    await frame();
    await hand.picture("saved");
    await press("完成");
    await hand.until("one successor", async () => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      const { tasks } = (await orbit.me.call(orbit.named("task.list"), { filters: { repeat: [true] } })).out;
      return tasks.length === 1 && tasks[0].status === "todo" && tasks[0].due === "2028-01-14";
    });
  }],
  ["the list, table and cards show a named repeat sign, and Repeats filters the same task", async () => {
    if (await hand.run(() => !!document.querySelector(".orbit-dialog"))) await hand.key("Escape", "Escape", 27);
    await hand.until("task dialog closes", () => !document.querySelector(".orbit-dialog"));
    await send("Emulation.setDeviceMetricsOverride", { width: 1100, height: 840, deviceScaleFactor: 1, mobile: false });
    await hand.run(() => { (window as any).app.plugins.plugins.orbit.shell.host.language.value = "en"; });
    await call("task.create", { title: "One-off" });
    await call("board.open", { view: { layout: "list" } });
    const mark = (part: string) => [...document.querySelectorAll(part + " .orbit-chip [data-unseen]")].some(el => el.textContent?.includes("Every week on Fri"));
    await hand.until("the repeat sign in the list", mark, ".orbit-list");
    await hand.pageTool("board.filter");
    await hand.until("the filter popover opens", () => Boolean(document.querySelector(".orbit-popover")));
    await hand.reach("the repeat filter", () => [...document.querySelectorAll<HTMLElement>(".orbit-popover button")].find(el => el.innerText.includes("Repeats")));
    await hand.key("Escape", "Escape", 27);
    await hand.until("the filter popover closes", () => !document.querySelector(".orbit-popover"));
    await hand.until("only the repeating task remains", () => {
      const rows = document.querySelector<HTMLElement>(".orbit-list")?.innerText ?? "";
      return rows.includes("Review field notes") && !rows.includes("One-off");
    });
    await hand.picture("list");
    await press("Table");
    await hand.until("the repeat sign in the table", mark, ".orbit-table-view");
    await hand.picture("table");
    await press("Columns");
    await hand.until("the repeat sign on the card", mark, ".orbit-columns");
    await hand.picture("columns");
  }],
]);
