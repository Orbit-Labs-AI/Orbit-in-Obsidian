import assert from "node:assert/strict";
import { boardMain } from "../../../src/contracts/board.ts";
import { sideView } from "../../../src/contracts/detail.ts";
import { viewType } from "../../../src/ui/host.ts";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, walk } from "../../e2e/hand.ts";

const session = await openOrbitApp({ name: "stands", deadlineMs: 160_000 });
const hand = new Hand((method, params) => session.host.cdp!.send(method, params));
const ready = () => hand.until("Orbit offers its views", () => (window as any).app.plugins.plugins.orbit?.running);
const command = (id: string) => hand.run(id => (window as any).app.commands.executeCommandById(id), id);
const settle = () => hand.run(async () => {
  await (window as any).app.plugins.plugins.orbit.running.orbit.still();
  await new Promise<void>(done => requestAnimationFrame(() => requestAnimationFrame(() => done())));
});
const views = () => hand.run(() => {
  const { orbit } = (window as any).app.plugins.plugins.orbit.running;
  const known = orbit.parts().flatMap(({ id }: any) => orbit.part(id).of.gives ?? []).find((one: any) => one.kind === "view");
  const ids: string[] = [];
  const stop = orbit.me.items(known.to, (items: { id: string }[]) => ids.push(...items.map(one => one.id)));
  stop();
  return ids;
});

const open = async (type: string) => {
  await hand.run(async type => {
    const { workspace } = (window as any).app, leaf = workspace.getLeaf("tab");
    await leaf.setViewState({ type, state: {}, active: true });
    workspace.setActiveLeaf(leaf, { focus: true });
  }, type);
  await shows(type);
};
const shows = async (type: string) => {
  await hand.until(type + " is drawn", type => {
    const { activeLeaf: leaf } = (window as any).app.workspace;
    if (leaf?.view.getViewType() !== type || !leaf.view.contentEl) return false;
    const page = leaf.view.contentEl.querySelector(".orbit-view-page") ?? leaf.view.contentEl;
    return page.querySelector(".orbit-root") && page.innerText.trim() && !page.querySelector("[aria-busy=true]");
  }, type);
  await settle();
};

const snapshot = (type: string) => hand.run(async type => {
  const { workspace } = (window as any).app, leaf = workspace.activeLeaf;
  if (leaf.view.getViewType() !== type) throw new Error("Expected " + type + ", saw " + leaf.view.getViewType());
  const page: HTMLElement = leaf.view.contentEl.querySelector(".orbit-view-page") ?? leaf.view.contentEl;
  const fields = Array.from(page.querySelectorAll<HTMLInputElement>(".orbit-page-top input, .orbit-page-top select"), el => el.type === "checkbox" ? el.checked : el.value);
  const chosen = Array.from(page.querySelectorAll<HTMLElement>(".orbit-page-top :is([role=radio],[role=tab],[aria-pressed])"), el => el.getAttribute("aria-checked") ?? el.getAttribute("aria-selected") ?? el.getAttribute("aria-pressed"));
  const drawn = () => Array.from(page.querySelectorAll<HTMLElement>("[role=row][data-id], [role=listitem][data-id]"), el => el.dataset.id);
  // A list draws only what is in sight, and the windows differ in height: what it holds is read by scrolling through it once.
  const held = Array.from(page.querySelectorAll<HTMLElement>("[role=treegrid][aria-rowcount]"), el => Number(el.getAttribute("aria-rowcount")) - 1).reduce((all, count) => all + count, 0);
  const rows = new Set(drawn()), scroller = page.querySelector<HTMLElement>(".orbit-page-body");
  if (scroller && page.querySelectorAll("[role=treegrid] [role=row][aria-rowindex][data-id]").length < held) {
    const was = scroller.scrollTop;
    for (let top = 0; top < scroller.scrollHeight; top += scroller.clientHeight / 2 || 1e9) {
      scroller.scrollTop = top;
      await new Promise(done => setTimeout(done, 80));
      for (const id of drawn()) rows.add(id);
    }
    scroller.scrollTop = was;
  }
  return { fields, chosen, held, rows: [...rows] };
}, type);
type Picture = Awaited<ReturnType<typeof snapshot>>;
const same = async (type: string, expected: Picture, step: string) => {
  console.log(type + ": checking " + step);
  await shows(type);
  const got = await snapshot(type);
  for (const key of ["fields", "chosen", "held", "rows"] as const) assert.deepEqual(got[key], expected[key], type + ": " + key + " changed after " + step + ": " + JSON.stringify({ expected: expected[key], got: got[key] }));
};

const tryControls = async (type: string) => {
  const search = await hand.run(() => {
    const el: HTMLElement = (window as any).app.workspace.activeLeaf.view.contentEl;
    const field = el.querySelector<HTMLInputElement>(".orbit-page-find input");
    if (!field) return false;
    if (!field.getClientRects().length) el.querySelector<HTMLElement>(".orbit-page-seek button")?.click();
    field.focus();
    field.select();
    return true;
  });
  if (search) {
    await hand.type("Map");
    await settle();
    assert.ok((await snapshot(type)).fields.includes("Map"), type + ": search did not take the words");
  }
  const groups = ".orbit-page-top [role=radiogroup], .orbit-page-top [role=tablist]";
  const count = await hand.run(groups => (window as any).app.workspace.activeLeaf.view.contentEl.querySelectorAll(groups).length as number, groups);
  for (let i = 0; i < count; i++) {
    const before = await snapshot(type);
    const chosen = await hand.run((groups, i) => {
      const el: HTMLElement = (window as any).app.workspace.activeLeaf.view.contentEl;
      const next = el.querySelectorAll(groups)[i]?.querySelector<HTMLElement>(":is([role=radio],[role=tab]):not(:disabled,[aria-disabled=true],[aria-checked=true],[aria-selected=true])");
      next?.click();
      return Boolean(next);
    }, groups, i);
    await settle();
    if (chosen) assert.notDeepEqual((await snapshot(type)).chosen, before.chosen, type + ": group " + i + " did not select another option");
  }
};

const roundTrip = async (type: string, expected: Picture) => {
  const home = await hand.run(() => {
    const { workspace } = (window as any).app, leaf = workspace.activeLeaf, parent = leaf.parent;
    const sibling = parent.children.find((child: any) => child !== leaf) ?? workspace.getLeaf("tab");
    const home = sibling.id;
    workspace.moveLeafToPopout(leaf);
    return home as string;
  });
  await hand.until(type + " is in a separate window", type => {
    const { workspace } = (window as any).app;
    const leaf = workspace.getLeavesOfType(type).find((one: any) => one.view.contentEl.ownerDocument !== document);
    if (leaf) workspace.setActiveLeaf(leaf, { focus: true });
    return !!leaf && leaf.view.contentEl.ownerDocument.readyState === "complete";
  }, type);
  await same(type, expected, "moving out");
  await hand.run(async home => {
    const { workspace } = (window as any).app, leaf = workspace.activeLeaf;
    const main = workspace.getLeafById(home).parent;
    main.insertChild(main.children.length, leaf);
    await workspace.revealLeaf(leaf);
    workspace.setActiveLeaf(leaf, { focus: true });
  }, home);
  await hand.until(type + " returns to the main window", () => (window as any).app.workspace.activeLeaf.view.contentEl.ownerDocument === document);
  await same(type, expected, "moving back");
};

const copyAndReopen = async (type: string, expected: Picture) => {
  await hand.run(async () => {
    const { workspace } = (window as any).app;
    const copy = await workspace.duplicateLeaf(workspace.activeLeaf, "tab");
    workspace.setActiveLeaf(copy, { focus: true });
  });
  await same(type, expected, "duplicating the tab");
  await hand.run(() => (window as any).app.workspace.activeLeaf.detach());
  assert.ok(await command("workspace:undo-close-pane"), type + ": Undo close not available");
  await same(type, expected, "Undo close");
  await hand.run(() => (window as any).app.workspace.activeLeaf.detach());
};

const unfinished = "The route through";
const reason = ".orbit-dialog .orbit-composer :is([contenteditable=true], textarea)";
const draft = (selector: string, words: string) => {
  const field = document.querySelector<HTMLElement>(selector);
  return (field instanceof HTMLTextAreaElement ? field.value : field?.innerText.trim()) === words;
};
const decision = async (item: string) => {
  await hand.run(async item => {
    const { orbit } = (window as any).app.plugins.plugins.orbit.running;
    await orbit.me.call(orbit.named("detail.open"), { item });
  }, item);
  await hand.reach("choose an option without deciding", () => document.querySelector(".orbit-dialog [role=radio]"));
  await hand.until("the reason can be written", selector => document.querySelector(selector), reason);
};
const close = async () => {
  await hand.reach("close without adding the option", () => document.querySelector(".orbit-dialog-controls > button:last-child"));
  await hand.until("draft stays without the dialog", () => !document.querySelector(".orbit-dialog"));
};

await walk(session, hand, "the controls of each tab", ready, [["what each view keeps through a move, copy, Undo close, language change and restart", async () => {
  const item = await hand.run(async () => {
    const { orbit } = (window as any).app.plugins.plugins.orbit.running;
    const agent = orbit.as({ person: orbit.me.me, agent: { id: "alphaino" } }, "agent");
    const { tasks: [task] } = (await agent.call(orbit.named("task.create"), { title: "Map the coast" })).out;
    await agent.call(orbit.named("task.submit"), { tasks: [task], report: "Route ready" });
    await orbit.me.call(orbit.named("task.create"), { title: "Map the hills" });
    return (await orbit.me.call(orbit.named("decision.create"), { question: "Map the route?", options: [{ words: "Coast" }, { words: "Hills" }] })).out.decisions[0] as string;
  });
  const offered = await views(), kept = new Map<string, Picture>();
  assert.ok(offered.length);
  await decision(item);
  await hand.clickOn(reason);
  await hand.type(unfinished);
  await hand.until("the unfinished sentence is visible", draft, reason, unfinished);
  await settle();
  await close();
  for (const id of offered) {
    const type = viewType(id);
    console.log("checking " + type);
    await open(type);
    await tryControls(type);
    await shows(type);
    const expected = await snapshot(type);
    console.log(type, JSON.stringify(expected));
    await hand.picture(type);
    await roundTrip(type, expected);
    const layout = await hand.run(() => (window as any).app.workspace.activeLeaf.getViewState().state);
    assert.ok(!JSON.stringify(layout).includes("Map"), type + ": search words escaped into the workspace");
    if (type === viewType(boardMain.id) && expected.fields.includes("Map")) {
      await hand.run(() => {
        const page: HTMLElement = (window as any).app.workspace.activeLeaf.view.contentEl;
        const clear = page.querySelector<HTMLButtonElement>(".orbit-page-find button");
        if (!clear) throw new Error("The Board search has no clear button");
        clear.click();
      });
      await settle();
      assert.ok(!(await snapshot(type)).fields.includes("Map"), "the Board search is only for this visit");
    }
    kept.set(type, await snapshot(type));
  }
  const activate = (type: string) => hand.run(async type => {
    const { workspace } = (window as any).app, leaf = workspace.getLeavesOfType(type).at(-1);
    await workspace.revealLeaf(leaf);
    workspace.setActiveLeaf(leaf, { focus: true });
  }, type);
  for (const [type, expected] of kept) { await activate(type); await copyAndReopen(type, expected); }
  await hand.run(() => {
    const { language } = (window as any).app.plugins.plugins.orbit.shell.host;
    language.value = language.value === "zh" ? "en" : "zh";
  });
  for (const [type, expected] of kept) { await activate(type); await same(type, expected, "switching language"); }
  await hand.run(async () => { const { workspace } = (window as any).app; workspace.requestSaveLayout.run?.(); await workspace.saveLayout?.(); });
  await session.relaunch({ enableOrbit: true });
  await ready();
  for (const [type, expected] of kept) { await activate(type); await same(type, expected, "restarting"); }
  // An item opens in Details while somebody can see that view, and its window may lie free or covered: without it the decision has one place, the dialog.
  await hand.run(type => { for (const leaf of (window as any).app.workspace.getLeavesOfType(type)) leaf.detach(); }, viewType(sideView.id));
  await decision(item);
  await hand.until("the unfinished sentence comes back in the decision", draft, reason, unfinished);
  await hand.picture("decision-draft");
  await close();
}]]);
