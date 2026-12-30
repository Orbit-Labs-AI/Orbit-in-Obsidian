import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  applyTeamLayout,
  deleteTeamLayout,
  deviceState,
  dismissTeamLayout,
  dialogOffers,
  startupConfig,
  teamTemplate,
  layoutHost,
  layoutModule,
  listDeviceTabs,
  listTeamLayouts,
  openDeviceTabs,
  openStartupViews,
  publishTeamLayout,
  resetSidebarDefaults,
  restorePreviousSidebars,
  saveTabHandoff,
  setStartupViews,
  tabHandoff,
  type LayoutHost,
  type SidebarSnapshot,
  type StartupEntry,
} from "../../../src/contracts/layout.ts";
import { guardModule, pathPrivacy, transferGuard, type Guard } from "../../../src/contracts/guard.ts";
import { contract, dialogs, give, implement, offer, Orbit, type Draw, Refusal, settingsParts, statusItems, undo, updateSettings, view, ways, type Line, type Module } from "../../../src/kernel/index.ts";
import { screens, state as signal, type Screens } from "../../../src/ui/index.ts";
import guardImpl from "../../../src/modules/guard/index.ts";
import { undoLayout } from "../../../src/modules/layout/feedback.ts";
import layoutImpl from "../../../src/modules/layout/index.ts";
import {
  closedCoreTabs,
  keptAfterActive,
  keptAfterLayout,
  planDefaultRightTab,
  refusesSideLeaf,
} from "../../../src/modules/layout/workspace.ts";
import { carrier, Hub } from "../../kit/world/carriers.ts";
import { Device, World } from "../../kit/world/world.ts";
import { pressedId, pressesOf } from "../../kit/lines.ts";
import { domHost } from "../../ui/dom-host.ts";

function fakeScreens(getOrbit: () => Orbit): Screens {
  return {
    host: { home: { host: { life: { ended: true } } }, language: signal<"en" | "zh">("en"), report: () => {}, life: { ended: false } as never } as never,
    stay: signal => { const orbit = getOrbit(); return orbit.stay(orbit.me, signal); },
    again() {},
    pressed: () => undefined,
    here: {} as never,
    note: { value: null, peek: () => null } as never,
    notes: {} as never,
    open: async () => {},
    lines: () => [],
  };
}

function noticeScreens(getOrbit: () => Orbit) {
  const env = domHost();
  const screens: Screens = {
    host: { home: env.ground, language: env.host.language, report: env.host.report, life: env.life } as never,
    stay: signal => { const orbit = getOrbit(); return orbit.stay(orbit.me, signal); },
    again() {},
    pressed: () => undefined,
    here: env.ground,
    note: { value: null, peek: () => null } as never,
    notes: {} as never,
    open: async () => {},
    lines: () => [],
  };
  const shown = () => {
    env.flushFrames();
    return [...env.dom.document.querySelectorAll<HTMLElement>(".orbit-toast-card")].map(card => ({
      text: card.querySelector<HTMLElement>(".orbit-toast-text")?.textContent ?? "",
      actions: [...card.querySelectorAll<HTMLElement>(".orbit-toast-actions button")].map(button => button.textContent?.trim() ?? ""),
    }));
  };
  return { env, screens, shown };
}

const sampleSnapshot = (label: string, extraTab?: string): SidebarSnapshot => ({
  schema: 2,
  form: "computer",
  left: { id: "left-split", type: "split", width: 260, children: [{ id: "left-tabs", type: "tabs", children: [{ id: "fe", type: "leaf", state: { type: "file-explorer", title: label } }] }] },
  right: {
    id: "right-split",
    type: "split",
    width: 300,
    children: [{
      id: "right-tabs",
      type: "tabs",
      children: [
        { id: "r1", type: "leaf", state: { type: extraTab ?? "search" } },
      ],
    }],
  },
  ribbonHidden: { "orbit-board:Orbit Board": false },
});

function createFakeWorkspaceHost(options: {
  desktop?: boolean;
  hasStoredWorkspace?: boolean;
  openPaths?: string[];
  activePath?: string | null;
  existingFiles?: readonly string[];
  rightTabs?: string[];
  registeredViews?: readonly string[];
} = {}) {
  let layout: Record<string, unknown> = {
    left: { id: "left-split", type: "split", width: 315, collapsed: true, children: [{ id: "l1", type: "tabs", dimension: 55, children: [{ id: "fe", type: "leaf", state: { type: "file-explorer" } }] }] },
    right: {
      id: "right-split",
      type: "split",
      width: 420,
      collapsed: false,
      children: [{
        id: "r-tabs",
        type: "tabs",
        children: [
          { id: "kept-outline", type: "leaf", state: { type: "outline" } },
          { id: "inbox", type: "leaf", state: { type: "orbit-inbox.main" } },
        ],
      }],
    },
    "left-ribbon": { hiddenItems: { "graph": true } },
  };
  let dragging = false;
  let unsavedDraft = false;
  let editorsSaved = 0;
  let openPaths = [...(options.openPaths ?? ["Notes/a.md", "Notes/b.md"])];
  let activePath = options.activePath ?? openPaths[0] ?? null;
  const existing = new Set(options.existingFiles ?? ["Notes/a.md", "Notes/b.md", "Notes/c.md"]);
  const startupOpened: StartupEntry[] = [];
  const seededRight: string[] = [];
  let closedLeaves = 0;
  let rightTabs = [...(options.rightTabs ?? ["backlink", "orbit-inbox.main"])];
  let watchHandlers: Parameters<NonNullable<LayoutHost["watchWorkspace"]>>[0] | null = null;
  let lastOpenMode: "append" | "replace" | null = null;
  const openCalls: { readonly paths: readonly string[]; readonly active: string | null; readonly mode: "append" | "replace" }[] = [];

  const host: LayoutHost = {
    desktop: options.desktop ?? true,
    deviceName: "Desk Mac",
    statusBarCapacity: () => 4,
    renderStatusBar() {},
    clearStatusBar() {},
    hasStoredWorkspace: async () => options.hasStoredWorkspace ?? true,
    isDragging: () => dragging,
    hasUnsavedDraft: () => unsavedDraft,
    saveEditors: async () => { editorsSaved += 1; },
    getWorkspaceLayout: () => JSON.parse(JSON.stringify(layout)) as Record<string, unknown>,
    changeWorkspaceLayout: async next => { layout = JSON.parse(JSON.stringify(next)) as Record<string, unknown>; },
    hasNote: path => existing.has(path),
    getOpenMarkdownTabs: () => ({ paths: [...openPaths], active: activePath }),
    openMarkdownTabs: async (paths, active, mode) => {
      lastOpenMode = mode;
      openCalls.push({ paths: [...paths], active, mode });
      let opened = 0;
      let skippedMissing = 0;
      if (mode === "replace") openPaths = [];
      for (const p of paths) {
        if (!existing.has(p)) { skippedMissing += 1; continue; }
        openPaths.push(p);
        opened += 1;
      }
      if (active && existing.has(active)) activePath = active;
      return { opened, skippedMissing };
    },
    openStartupEntry: async entry => {
      startupOpened.push(entry);
      return true;
    },
    registeredViews: () => options.registeredViews ?? [],
    viewName: type => type === "graph" ? "Graph view" : null,
    rightSidebarTypes: () => [...rightTabs],
    otherLeafTypes: () => [],
    closeRightLeaves: indices => {
      const before = rightTabs.length;
      rightTabs = rightTabs.filter((_, index) => !indices.includes(index));
      closedLeaves += before - rightTabs.length;
      return before - rightTabs.length;
    },
    seedRightLeaf: async type => {
      seededRight.push(type);
      rightTabs.push(type);
      return true;
    },
    watchWorkspace: h => { watchHandlers = h; return () => { watchHandlers = null; }; },
  };

  return {
    host,
    getLayout: () => layout,
    getEditorsSaved: () => editorsSaved,
    getStartupOpened: () => startupOpened,
    getSeededRight: () => seededRight,
    getClosedLeaves: () => closedLeaves,
    getRightTabs: () => rightTabs,
    getOpenPaths: () => openPaths,
    getLastOpenMode: () => lastOpenMode,
    getOpenCalls: () => openCalls,
    setDragging: (v: boolean) => { dragging = v; },
    setUnsavedDraft: (v: boolean) => { unsavedDraft = v; },
    setOpenPaths: (p: string[], a: string | null) => { openPaths = p; activePath = a; },
    triggerLayoutChange: () => watchHandlers?.onLayoutChange(),
    triggerIdleBlur: () => watchHandlers?.onIdleBlur(),
    triggerActiveLeaf: (type: string, inRight: boolean) => watchHandlers?.onActiveLeafChange(type, inRight),
  };
}

async function bootDevice(
  world: World,
  fake: ReturnType<typeof createFakeWorkspaceHost>,
  options: {
    workspace?: { kind: "solo" | "team"; name: string };
    role?: "member" | "maintainer";
    device?: Device;
    panels?: readonly Module[];
    privateFolders?: readonly string[];
    notices?: boolean;
    person?: string;
  } = {},
) {
  const extraPrivate = options.privateFolders;
  const guardMod: readonly Module[] = extraPrivate ? [{
    of: contract({
      id: "guard",
      name: { zh: "保护", en: "Guard" },
      what: { zh: "保护", en: "Guard" },
      gives: [give(transferGuard, { id: "guard.check", feature: "guard.private-folder", data: null })],
    }),
    load: async () => ({
      default: implement(
        contract({
          id: "guard",
          name: { zh: "保护", en: "Guard" },
          what: { zh: "保护", en: "Guard" },
          gives: [give(transferGuard, { id: "guard.check", feature: "guard.private-folder", data: null })],
        }),
        () => ({
          gives: {
            "guard.check": {
              generation: 1,
              limit: 0,
              excluded: () => false,
              beforeWrite: async () => {},
              privacy: (path, ignored = false) => pathPrivacy(path, { folder: "", additional: extraPrivate, ignored }),
              ignoresChanged() {},
              delivered() {},
              going: async () => new Map(),
              coming: async () => new Map(),
            } satisfies Guard,
          },
        }),
      ),
    }),
  }] : [{ of: guardModule, load: async () => ({ default: guardImpl }) }];
  const modules: readonly Module[] = [...guardMod, { of: layoutModule, load: async () => ({ default: layoutImpl }) }, ...options.panels ?? []];
  const dev = options.device ?? new Device(world, modules, options.person ?? "me", { carrier: { ...carrier(() => false), kind: "obsidian-sync" } });
  let orbit!: Orbit;
  const notices = options.notices ? noticeScreens(() => orbit) : undefined;
  const base = dev.setup();
  orbit = await world.finish(Orbit.open(dev.host(), modules, {
    ...base,
    ...(options.workspace ? { workspace: options.workspace } : {}),
    environment: { device: fake.host.desktop ? "computer" : "phone", ...(options.role === "maintainer" ? { role: "maintainer" as const } : {}) },
    services: [...(base.services ?? []), offer(layoutHost, fake.host), offer(screens, notices?.screens ?? fakeScreens(() => orbit))],
  }));
  await world.finish(orbit.part("guard").start());
  await world.finish(orbit.part("layout").start());
  await world.finish(orbit.still());
  return { dev, orbit, notices };
}

async function windowSettings(world: World, fake: ReturnType<typeof createFakeWorkspaceHost>, options: Parameters<typeof bootDevice>[2]) {
  const { orbit, dev, notices } = await bootDevice(world, fake, { ...options, notices: true });
  const { env } = notices!, doc = env.win.document;
  Object.assign(env.host, { notes: () => ["Notes/a.md", "Private/Salary.md"].map(path => ({ path, changed: 1 })) });
  const draws = new Map<string, Draw>();
  let lines: readonly Line[] = [], dialog: AbortController | undefined;
  orbit.me.items(dialogs, items => { for (const item of items) if (item.code) draws.set(item.id, item.code); });
  orbit.me.items(settingsParts, items => items.find(item => item.id === "layout.window")?.code?.(orbit.me, rows => { lines = rows; }));
  const settle = async () => { await world.run(); env.flushFrames(); assert.deepEqual(env.errors.map(String), []); };
  await settle();
  const names = () => lines.flatMap(line => line.kind === "row" ? [line.name.en] : []);
  const open = async (name: string) => {
    const line = lines.find(line => line.kind === "row" && line.name.en === name);
    assert.ok(line, `Missing Window action: ${name}; found ${names().join(", ")}`);
    const [press] = pressesOf(line);
    assert.ok(press);
    const draw = draws.get("opens" in press ? press.opens.id : dialogOffers.id);
    assert.ok(draw);
    const life = dialog = new AbortController(), el = doc.createElement("div");
    doc.body.appendChild(el);
    const close = () => { life.abort(); el.remove(); };
    await draw({ el, host: env.host, signal: life.signal, input: press.input, title() {}, close, pressed: () => orbit.press() }, orbit.stay(orbit.me, life.signal));
    await settle();
    return el;
  };
  const click = async (label: string, index = 0) => {
    const buttons = [...doc.querySelectorAll<HTMLElement>('button, [role="option"], [role="menuitem"], [role="menuitemradio"]')];
    const button = buttons.filter(b => b.textContent?.trim() === label || b.getAttribute("aria-label") === label || b.getAttribute("data-opt") === label)[index];
    assert.ok(button, `Missing ${label}; found ${buttons.map(b => b.textContent?.trim()).join(", ")}`);
    button.click();
    await settle();
  };
  const close = async () => { dialog?.abort(); await world.finish(orbit.close()); env.dispose(); };
  return { orbit, dev, open, names, click, close, notices: notices!.shown };
}

describe("Window controls", { tags: ["layout.team-sidebars", "layout.startup-views", "layout.sidebar-defaults"] }, () => {
  const workspace = { kind: "team", name: "Crew" } as const;
  it("offers only the reviewed sidebar structure, even on the first offer; a member chooses whether to apply it", async () => {
    const world = new World(), fake = createFakeWorkspaceHost();
    const author = await windowSettings(world, fake, { workspace, role: "maintainer" });
    const raw = {
      ...sampleSnapshot("Private title", "search"), main: { file: "Private page.md" },
      "left-ribbon": { hiddenItems: { "Private command": true } },
    };
    raw.right = { type: "split", children: [{ type: "tabs", children: [{ type: "leaf", state: {
      type: "search", title: "Private query", state: { query: "Private query", nested: { file: "Private note.md", extra: "Private data" } },
    } }] }] };
    await fake.host.changeWorkspaceLayout!(raw);
    await world.finish(author.orbit.me.call(setStartupViews, { scope: "person", entries: [{ kind: "note", target: "Private start.md", place: "tab" }] }));
    const preview = await author.open("Offer sidebars to the team");
    assert.match(preview.textContent!, /search/i);
    assert.doesNotMatch(preview.textContent!, /Private/);
    await author.click("Cancel");
    assert.equal([...author.orbit.me.all(teamTemplate)].length, 0);
    await author.open("Offer sidebars to the team");
    await fake.host.changeWorkspaceLayout!(sampleSnapshot("Later", "bookmarks"));
    await author.click("Offer to team");
    const [offer] = [...author.orbit.me.all(teamTemplate)];
    assert.ok(offer?.sidebars);
    assert.match(JSON.stringify(offer.sidebars), /search/);
    assert.doesNotMatch(JSON.stringify(offer), /Private|bookmarks/);
    assert.deepEqual(offer.startupViews, []);
    const hub = new Hub(world);
    await world.finish(hub.meet(author.dev, "sync"));
    await author.close();
    const reader = createFakeWorkspaceHost(), before = JSON.stringify(reader.getLayout());
    const member = await windowSettings(world, reader, { workspace, role: "member", person: "reader" });
    await world.finish(hub.meet(member.dev, "sync"));
    await world.finish(member.orbit.store.look());
    assert.ok(!member.names().includes("Offer sidebars to the team"));
    assert.ok(!member.names().includes("Team startup recommendation"));
    const offered = await member.open(dialogOffers.name.en);
    assert.match(offered.textContent!, /search/i);
    assert.equal(JSON.stringify(reader.getLayout()), before);
    await member.click("Apply this layout");
    assert.match(JSON.stringify(reader.getLayout()), /search/);
    await member.close();
  });

  it("edits ordered views and notes on this device without copying them to the team list, and opens them at startup", async () => {
    const world = new World(), fake = createFakeWorkspaceHost({ registeredViews: ["graph"] });
    const desk = await windowSettings(world, fake, { workspace, role: "maintainer", privateFolders: ["Private"] });
    await desk.open("My startup views and notes");
    await desk.click("Add view");
    await desk.click("Graph view");
    await desk.click("Add notes");
    await desk.click("Notes/a.md");
    await desk.click("Done");
    await desk.click("New tab", 1);
    await desk.click("Left sidebar");
    await desk.click("More actions", 1);
    await desk.click("Move up");
    await desk.click("Save");
    const expected = [{ kind: "note", target: "Notes/a.md", place: "left" }, { kind: "view", target: "graph", place: "tab" }];
    assert.deepEqual([...desk.orbit.me.all(deviceState)][0]?.ownStartup, expected);
    const edit = await desk.open("My startup views and notes");
    assert.match(edit.textContent!, /Left sidebar.*Graph view/);
    await desk.click("More actions");
    await desk.click("Remove");
    assert.doesNotMatch(edit.textContent!, /Left sidebar/);
    await desk.click("Cancel");
    const team = await desk.open("Team startup recommendation");
    assert.doesNotMatch(team.textContent!, /Graph view|Notes\/a/);
    await desk.click("Add notes");
    await desk.click("Notes/a.md");
    await desk.click("Private/Salary.md");
    await desk.click("Done");
    await desk.click("Save for team");
    assert.match(team.textContent!, /Salary/);
    assert.match(team.textContent!, /not shared/i);
    assert.deepEqual(desk.orbit.me.get(startupConfig, "team")?.entries.map(e => e.target), ["Notes/a.md"]);
    await desk.close();
    const again = createFakeWorkspaceHost();
    const reopened = await bootDevice(world, again, { workspace, role: "member", device: desk.dev, privateFolders: ["Private"] });
    assert.deepEqual(again.getStartupOpened(), expected);
    await world.finish(reopened.orbit.close());
  });

  it("keeps solo personal and resets default right tabs only on confirmation, with Undo", async () => {
    const world = new World(), fake = createFakeWorkspaceHost({ rightTabs: ["backlink"] });
    const desk = await windowSettings(world, fake, {});
    assert.doesNotMatch(desk.names().join(" "), /team/i);
    assert.ok(desk.names().includes("My startup views and notes"));
    fake.setUnsavedDraft(true);
    await assert.rejects(() => world.finish(desk.orbit.me.call(resetSidebarDefaults, {})), { reason: "unsaved-draft" });
    fake.setUnsavedDraft(false);
    await desk.open("Default right sidebar tabs");
    assert.equal(fake.getClosedLeaves(), 0);
    await desk.click("Reset tabs");
    assert.equal(fake.getEditorsSaved(), 1);
    assert.equal(fake.getClosedLeaves(), 1);
    assert.ok(desk.notices().some(card => card.actions.includes("Undo")));
    await desk.click("Undo");
    assert.equal(fake.getEditorsSaved(), 2);
    await desk.close();
  });
});

describe("sidebar defaults", { tags: ["layout.sidebar-defaults"] }, () => {
  const panel = (module: string, id: string, type?: string): Module => {
    const name = { zh: "面板", en: "Panel" };
    const declaration = view({ id, name, icon: "inbox", feature: `${module}.open`, place: "side", ...(type ? { type } : {}) });
    const of = contract({ id: module, name, what: name, gives: [declaration] });
    return { of, load: async () => ({ default: implement(of, () => ({ gives: { [id]: () => {} } })) }) };
  };
  const panels = [panel("inbox", "inbox.main", "orbit-notify-inbox"), panel("comment", "comment.side", "orbit-comments-sidebar")];
  const registeredViews = ["orbit-inbox.main", "orbit-notify-inbox", "orbit-comment.side", "orbit-comments-sidebar"];

  it("reset recognises old and current panel names, never seeds a disabled panel, and includes new declarations", async () => {
    const world = new World(113), fake = createFakeWorkspaceHost({
      rightTabs: ["orbit-inbox.main", "orbit-notify-inbox", "orbit-comments-sidebar"],
      registeredViews: [...registeredViews, "orbit-sample.side", "orbit-disabled.side"],
    });
    const { orbit } = await bootDevice(world, fake, { panels: [...panels, panel("sample", "sample.side")] });
    await world.finish(orbit.me.call(resetSidebarDefaults, {}));
    assert.deepEqual(fake.getRightTabs(), ["orbit-inbox.main", "orbit-comments-sidebar", "orbit-sample.side"]);
    assert.deepEqual(fake.getSeededRight(), ["orbit-sample.side"]);
    await world.finish(orbit.close());
  });

  it("seeds enabled Orbit tabs once on a blank vault, deduplicates leaves, and respects reopened core tabs", async () => {
    assert.deepEqual(closedCoreTabs([]), ["backlink", "outgoing-link", "outline", "footnotes", "tag"]);
    assert.equal(refusesSideLeaf("backlink", "right", { reveal: false, active: false }, []), true);
    assert.equal(refusesSideLeaf("backlink", "right", { reveal: false, active: false }, ["backlink"]), false);
    assert.deepEqual(keptAfterActive([], "outline", true), ["outline"]);
    assert.deepEqual(keptAfterLayout(["outline", "tag"], ["outline"]), ["outline"]);
    const inbox = ["orbit-inbox.main", "orbit-notify-inbox"];
    assert.deepEqual(planDefaultRightTab(inbox, [], inbox), { closeIndices: [1], seed: "mark" });
    assert.equal(planDefaultRightTab(inbox, [], [], ["orbit-notify-inbox"]).seed, "mark");
    assert.equal(planDefaultRightTab(inbox, ["orbit-notify-inbox"], []).seed, "done");

    const world = new World(21);
    const fake = createFakeWorkspaceHost({ hasStoredWorkspace: false, rightTabs: ["backlink", "orbit-inbox.main", "orbit-inbox.main"], registeredViews });
    const { orbit } = await bootDevice(world, fake, { panels });

    assert.equal(fake.getClosedLeaves(), 2, "closed unkept core tab and duplicate inbox leaf");
    assert.deepEqual(fake.getSeededRight(), ["orbit-comment.side"]);
    assert.deepEqual(fake.getRightTabs(), ["orbit-inbox.main", "orbit-comment.side"]);

    const reset = (await world.finish(orbit.me.call(resetSidebarDefaults, {}, { press: orbit.press() }))).out;
    assert.equal(reset.addedOrbitTabs, 0, "does not duplicate already present Orbit tabs");
    await world.finish(orbit.close());
  });
});

describe("startup views (ui-57)", { tags: ["layout.startup-views"] }, () => {
  it("opens a person's own startup list at every start, while team list auto-opens only without a stored workspace", async () => {
    const world = new World(22);
    const modules: readonly Module[] = [{ of: layoutModule, load: async () => ({ default: layoutImpl }) }];
    const dev = new Device(world, modules);

    const fake1 = createFakeWorkspaceHost({ hasStoredWorkspace: true });
    const first = await bootDevice(world, fake1, { device: dev, workspace: { kind: "team", name: "Crew" }, role: "maintainer" });
    await world.finish(first.orbit.me.call(setStartupViews, {
      scope: "person",
      entries: [{ kind: "note", target: "Notes/a.md", place: "tab" }],
    }, { press: first.orbit.press() }));
    await world.finish(first.orbit.me.call(setStartupViews, {
      scope: "team",
      entries: [{ kind: "view", target: "board.view", place: "right" }],
    }, { press: first.orbit.press() }));
    await assert.rejects(
      () => world.finish(first.orbit.me.call(setStartupViews, {
        scope: "person",
        entries: [{ kind: "note", target: "../escape.md", place: "tab" }],
      }, { press: first.orbit.press() })),
      (e: unknown) => e instanceof Refusal && e.reason === "invalid-entry",
    );
    await world.finish(first.orbit.close());

    const fake2 = createFakeWorkspaceHost({ hasStoredWorkspace: true });
    const second = await bootDevice(world, fake2, { device: dev, workspace: { kind: "team", name: "Crew" }, role: "member" });
    assert.deepEqual(fake2.getStartupOpened().map(e => e.target), ["Notes/a.md"]);
    const settings: Line[] = [];
    second.orbit.me.items(settingsParts, items => items.find(item => item.id === "layout.window")?.code?.(second.orbit.me, rows => settings.push(...rows)));
    await world.finish(second.orbit.still());
    assert.ok(settings.flatMap(pressesOf).some(act => "by" in act && act.by === openStartupViews && (act.input as { scope: string }).scope === "team"), "a stored workspace can open the team’s list from Settings");
    const onDemandTeam = (await world.finish(second.orbit.me.call(openStartupViews, { scope: "team" }))).out;
    assert.deepEqual(onDemandTeam.opened, ["board.view"]);
    await assert.rejects(
      () => world.finish(second.orbit.me.call(setStartupViews, { scope: "team", entries: [{ kind: "note", target: "Notes/a.md", place: "tab" }] }, { press: second.orbit.press() })),
      (e: unknown) => e instanceof Refusal && e.reason === "maintainer-only",
    );
    await world.finish(second.orbit.close());

    const freshDevice = new Device(world, modules), hub = new Hub(world);
    await world.finish(hub.meet(dev, "sync"));
    await world.finish(hub.meet(freshDevice, "sync"));
    const fresh = createFakeWorkspaceHost({ hasStoredWorkspace: false });
    const firstVisit = await bootDevice(world, fresh, { device: freshDevice, workspace: { kind: "team", name: "Crew" } });
    assert.deepEqual(fresh.getStartupOpened().map(entry => entry.target), ["board.view"]);
    await world.finish(firstVisit.orbit.close());

    const fakeBlank = createFakeWorkspaceHost({ hasStoredWorkspace: false });
    const blankDev = new Device(world, modules);
    const blank = await bootDevice(world, fakeBlank, { device: blankDev, workspace: { kind: "team", name: "Crew" }, role: "maintainer" });
    await world.finish(blank.orbit.me.call(setStartupViews, {
      scope: "team",
      entries: [{ kind: "view", target: "board.view", place: "tab" }],
    }, { press: blank.orbit.press() }));
    await world.finish(blank.orbit.close());

    const blankRestart = createFakeWorkspaceHost({ hasStoredWorkspace: false });
    const blank2 = await bootDevice(world, blankRestart, { device: blankDev, workspace: { kind: "team", name: "Crew" } });
    assert.deepEqual(blankRestart.getStartupOpened().map(e => e.target), []);
    await world.finish(blank2.orbit.close());
  });
});

describe("startup notices", { tags: ["layout.startup-views"] }, () => {
  it("a first start says nothing about the start pages, alone or in a team", async () => {
    const world = new World(31);
    const solo = createFakeWorkspaceHost({ hasStoredWorkspace: true });
    const alone = await bootDevice(world, solo, { notices: true });
    assert.deepEqual(alone.notices!.shown(), [], "no startup notice on a first start alone");
    await world.finish(alone.orbit.close());
    alone.notices!.env.dispose();

    const team = createFakeWorkspaceHost({ hasStoredWorkspace: false });
    const crew = await bootDevice(world, team, { notices: true, workspace: { kind: "team", name: "Crew" } });
    assert.deepEqual(crew.notices!.shown(), [], "no startup notice on a first start in a team");
    await world.finish(crew.orbit.close());
    crew.notices!.env.dispose();
  });

  it("a person who adds or removes the last start page gets the notice with Undo, alone and in a team", async () => {
    const world = new World(32);
    const entry = { kind: "note", target: "Notes/a.md", place: "tab" } as const;
    const solo = createFakeWorkspaceHost({ hasStoredWorkspace: true });
    const alone = await bootDevice(world, solo, { notices: true });
    await world.finish(alone.orbit.still());
    assert.deepEqual(alone.notices!.shown(), []);
    await world.finish(alone.orbit.me.call(setStartupViews, { scope: "person", entries: [entry] }, { press: alone.orbit.press() }));
    await world.finish(alone.orbit.still());
    assert.ok(alone.notices!.shown().some(card => card.text.includes("Changed what opens at startup") && card.actions.includes("Undo")),
      "first page added alone: " + JSON.stringify(alone.notices!.shown()));
    await world.finish(alone.orbit.close());
    alone.notices!.env.dispose();

    const team = createFakeWorkspaceHost({ hasStoredWorkspace: true });
    const crew = await bootDevice(world, team, { notices: true, workspace: { kind: "team", name: "Crew" } });
    await world.finish(crew.orbit.still());
    assert.deepEqual(crew.notices!.shown(), []);
    await world.finish(crew.orbit.me.call(setStartupViews, { scope: "person", entries: [entry] }, { press: crew.orbit.press() }));
    await world.finish(crew.orbit.still());
    assert.ok(crew.notices!.shown().some(card => card.text.includes("Changed what opens at startup") && card.actions.includes("Undo")),
      "first page added in a team: " + JSON.stringify(crew.notices!.shown()));
    await world.finish(crew.orbit.me.call(setStartupViews, { scope: "person", entries: [] }, { press: crew.orbit.press() }));
    await world.finish(crew.orbit.still());
    assert.ok(crew.notices!.shown().some(card => card.text.includes("Changed what opens at startup") && card.actions.includes("Undo")),
      "last page removed in a team: " + JSON.stringify(crew.notices!.shown()));
    await world.finish(crew.orbit.close());
    crew.notices!.env.dispose();
  });
});

describe("team sidebars (non-destructive offers, concurrent publishes, exact Undo)", { tags: ["layout.team-sidebars"] }, () => {
  it("a team layout is in Settings and the palette, never a waiting item in the status bar", async () => {
    const world = new World(), fake = createFakeWorkspaceHost({ hasStoredWorkspace: true });
    const { orbit } = await bootDevice(world, fake, { workspace: { kind: "team", name: "Crew" } });
    const commands: string[] = [], status: string[] = [], settings: Line[] = [];
    orbit.me.items(ways, items => commands.push(...items.filter(item => item.data.kind === "command").map(item => item.data.invokes.id)));
    orbit.me.items(statusItems, items => status.push(...items.map(item => item.id)));
    orbit.me.items(settingsParts, items => items.find(item => item.id === "layout.window")?.code?.(orbit.me, lines => settings.push(...lines)));
    await world.finish(orbit.still());
    assert.ok(commands.includes("layout.open-offers"));
    assert.ok(settings.flatMap(pressesOf).map(pressedId).includes("layout.open-offers"));
    assert.ok(!status.includes("layout.offers-status"));
  });

  it("Undo restores just the affected panes and never discards tabs opened afterwards", () => {
    const before = { main: ["a"], right: ["inbox"], active: "a" }, after = { ...before, main: ["b"], active: "b" };
    assert.deepEqual(undoLayout(before, after, { ...after, right: ["inbox", "files"] }), { ...before, right: ["inbox", "files"] });
    assert.equal(undoLayout(before, after, { ...after, main: ["b", "c"] }), null);
  });

  it("an agent changes the window and the startup list without approval; each shared edit has its own Undo", async () => {
    const world = new World(), fake = createFakeWorkspaceHost({ hasStoredWorkspace: true });
    const { orbit } = await bootDevice(world, fake, { workspace: { kind: "team", name: "Crew" }, role: "maintainer" });
    const agent = orbit.as({ person: orbit.person, agent: { id: "alphaino", name: "AlphainO" } } as never, "tool");
    const start = await world.finish(agent.call(setStartupViews, { scope: "team", entries: [{ kind: "view", target: "graph", place: "tab" }] }));
    assert.equal(start.out.count, 1);
    await world.finish(orbit.me.call(undo, { act: start.act! }));
    assert.deepEqual((await world.finish(orbit.me.call(openStartupViews, { scope: "team" }))).out.opened, []);
    const layout = await world.finish(agent.call(publishTeamLayout, { sidebars: sampleSnapshot("New") }));
    const offers = async () => (await world.finish(orbit.me.call(listTeamLayouts, {}))).out.offers;
    const previous = JSON.stringify(fake.getLayout());
    const firstOffer = (await offers())[0]!;
    const removed = await world.finish(agent.call(deleteTeamLayout, { id: layout.out.id, expectedDigest: layout.out.digest }, { expect: [firstOffer.revision] }));
    assert.equal((await offers()).length, 0);
    await world.finish(orbit.me.call(undo, { act: removed.act! }));
    assert.equal((await offers())[0]!.id, layout.out.id);
    await world.finish(agent.call(applyTeamLayout, {}));
    assert.notEqual(JSON.stringify(fake.getLayout()), previous);
    await world.finish(agent.call(restorePreviousSidebars, {}));
    assert.equal(JSON.stringify(fake.getLayout()), previous);
    await world.finish(agent.call(resetSidebarDefaults, {}));
    const next = await world.finish(agent.call(publishTeamLayout, { sidebars: sampleSnapshot("Another") }));
    assert.equal((await offers())[0]!.id, next.out.id);
    await world.finish(orbit.me.call(undo, { act: next.act! }));
    assert.equal((await offers()).length, 0);
  });

  it("shows concurrent publishes side by side, checks expected digest on delete, guards apply, and Undo restores exact prior layout", async () => {
    const world = new World(23);
    const fake = createFakeWorkspaceHost({ hasStoredWorkspace: true });
    const { orbit } = await bootDevice(world, fake, { workspace: { kind: "team", name: "Crew" }, role: "maintainer" });
    const originalLayout = JSON.stringify(fake.getLayout());

    const offerA = (await world.finish(orbit.me.call(publishTeamLayout, {
      sidebars: sampleSnapshot("Offer A", "search"),
      startupViews: [{ kind: "view", target: "board.view", place: "tab" }],
      note: "Writing setup",
    }, { press: orbit.press() }))).out;

    await world.finish(world.pause(1));
    const offerB = (await world.finish(orbit.me.call(publishTeamLayout, {
      sidebars: sampleSnapshot("Offer B", "bookmarks"),
      note: "Review setup",
    }, { press: orbit.press() }))).out;

    assert.equal(JSON.stringify(fake.getLayout()), originalLayout);

    const listed = (await world.finish(orbit.me.call(listTeamLayouts, {}))).out;
    assert.equal(listed.offers.length, 2);
    assert.deepEqual(listed.offers.map(o => o.id).sort(), [offerA.id, offerB.id].sort());


    const newest = (await world.finish(orbit.me.call(applyTeamLayout, {}))).out;
    assert.equal(newest.templateId, offerB.id);
    await world.finish(orbit.me.call(restorePreviousSidebars, {}));
    const offerBInfo = listed.offers.find(o => o.id === offerB.id)!;
    await assert.rejects(
      () => world.finish(orbit.me.call(deleteTeamLayout, { id: offerB.id, expectedDigest: offerB.digest }, { press: orbit.press() })),
      (e: unknown) => e instanceof Refusal && e.reason === "unseen",
    );
    await assert.rejects(
      () => world.finish(orbit.me.call(deleteTeamLayout, { id: offerB.id, expectedDigest: "wrong-digest" }, { press: orbit.press(), expect: [offerBInfo.revision] })),
      (e: unknown) => e instanceof Refusal && e.reason === "changed-since-seen",
    );
    await world.finish(orbit.me.call(deleteTeamLayout, { id: offerB.id, expectedDigest: offerB.digest }, { press: orbit.press(), expect: [offerBInfo.revision] }));
    assert.equal((await world.finish(orbit.me.call(listTeamLayouts, {}))).out.offers.length, 1);

    fake.setDragging(true);
    await assert.rejects(
      () => world.finish(orbit.me.call(applyTeamLayout, { templateId: offerA.id }, { press: orbit.press() })),
      (e: unknown) => e instanceof Refusal && e.reason === "drag-in-progress",
    );
    fake.setDragging(false);

    fake.setUnsavedDraft(true);
    await assert.rejects(
      () => world.finish(orbit.me.call(applyTeamLayout, { templateId: offerA.id }, { press: orbit.press() })),
      (e: unknown) => e instanceof Refusal && e.reason === "unsaved-draft",
    );
    fake.setUnsavedDraft(false);

    const applied = (await world.finish(orbit.me.call(applyTeamLayout, { templateId: offerA.id, openTeamStartup: true }, { press: orbit.press() }))).out;
    assert.equal(applied.applied, true);
    assert.equal(applied.backupSaved, true);
    assert.equal(applied.startupOpened, 1);
    assert.equal(fake.getEditorsSaved(), 3);
    assert.equal((fake.getLayout().left as { width: number }).width, 315, "keeps own left width");
    assert.equal((fake.getLayout().left as { collapsed: boolean }).collapsed, true, "keeps own collapsed state");
    assert.equal((fake.getLayout().right as { width: number }).width, 420, "keeps own right width");

    const undone = (await world.finish(orbit.me.call(restorePreviousSidebars, {}, { press: orbit.press() }))).out;
    assert.equal(undone.restored, true);
    assert.equal(JSON.stringify(fake.getLayout()), originalLayout, "Undo brings back exactly what stood there");

    const offerC = (await world.finish(orbit.me.call(publishTeamLayout, {
      sidebars: sampleSnapshot("Offer C"),
      note: "Compact",
    }, { press: orbit.press() }))).out;
    await world.finish(orbit.me.call(dismissTeamLayout, { templateId: offerC.id }));
    assert.equal((await world.finish(orbit.me.call(listTeamLayouts, {}))).out.offers.length, 0);
    assert.equal(JSON.stringify(fake.getLayout()), originalLayout);

    await world.finish(orbit.close());
  });
});

describe("in a team, what one person has open or opens stays on the device", { tags: ["layout.account-tabs", "layout.startup-views", "layout.team-sidebars"] }, () => {
  const modules: readonly Module[] = [{ of: layoutModule, load: async () => ({ default: layoutImpl }) }];
  const team = { kind: "team", name: "Crew" } as const;
  const naming = (dev: Device, words: readonly string[]) => dev.disk.names().filter(name => words.some(word => dev.disk.peek(name)!.includes(word)));

  it("names no note in the shared files: not at a start, after a pause, on leaving or with the start list", async () => {
    const world = new World(25), dev = new Device(world, modules), notes = ["Open now", "Secret pay", "Start with me"];
    const entry = { kind: "note", target: "Notes/Start with me.md", place: "tab" } as const;
    for (const start of [1, 2]) {
      const fake = createFakeWorkspaceHost({ openPaths: ["Notes/Open now.md", "Private/Secret pay.md"], activePath: "Notes/Open now.md" });
      const { orbit } = await bootDevice(world, fake, { device: dev, workspace: team, role: "maintainer" });
      assert.deepEqual(fake.getStartupOpened(), start === 1 ? [] : [entry], "the start list of a person opens at the next start");
      fake.triggerLayoutChange();
      fake.triggerIdleBlur();
      await world.finish(orbit.still());
      await world.finish(orbit.me.call(setStartupViews, { scope: "person", entries: [entry] }, { press: orbit.press(), key: `list-${start}` }));
      await world.finish(orbit.leaving());
      await world.finish(orbit.close());
      for (const word of notes) assert.deepEqual(naming(dev, [word]), [], `"${word}" after start ${start}`);
    }
  });

  it("refuses to hand the open tabs on, whoever calls the operation", async () => {
    const world = new World(27), dev = new Device(world, modules);
    const { orbit } = await bootDevice(world, createFakeWorkspaceHost(), { device: dev, workspace: team, role: "maintainer" });
    await assert.rejects(
      () => world.finish(orbit.me.call(saveTabHandoff, { deviceName: "Desk Mac", form: "computer", paths: ["Notes/Open now.md"], active: null }, { press: orbit.press(), key: "tabs" })),
      (e: unknown) => e instanceof Refusal && e.code === "off",
    );
    await world.finish(orbit.close());
    assert.deepEqual(naming(dev, ["Open now"]), []);
  });

  it("keeps out of the team's lists what the team may not see, and says which entry it was without naming it in the log", async () => {
    const world = new World(26), dev = new Device(world, modules), fake = createFakeWorkspaceHost();
    const { orbit } = await bootDevice(world, fake, { device: dev, workspace: team, role: "maintainer" });
    const board = { kind: "view", target: "board.view", place: "tab", state: { file: "Notes/Secret pay.md", mode: "columns" } } as const;
    const pay = { kind: "note", target: "Private/Secret pay.md", place: "tab" } as const;
    const set = (await world.finish(orbit.me.call(setStartupViews, { scope: "team", entries: [pay, board] }, { press: orbit.press(), key: "team-list" }))).out;
    assert.deepEqual(set, { count: 1, leftOut: [1] });
    await assert.rejects(
      () => world.finish(orbit.me.call(setStartupViews, { scope: "team", entries: [pay] }, { press: orbit.press() })),
      (e: unknown) => e instanceof Refusal && e.reason === "not-shared"
        && !e.says.en.includes("Secret pay") && !e.says.zh.includes("Secret pay") && !e.message.includes("Secret pay"),
      "an empty list never takes the place of the one that stands and never repeats the private path",
    );
    const sharedNote = { kind: "note", target: "Notes/Team welcome.md", place: "tab" } as const;
    await world.finish(orbit.me.call(updateSettings, { for: "team", set: { "guard.private-folder": "" } }));
    const withShared = (await world.finish(orbit.me.call(setStartupViews, { scope: "team", entries: [sharedNote, pay] }, { press: orbit.press(), key: "team-list-shared" }))).out;
    assert.deepEqual(withShared, { count: 1, leftOut: [2] });
    const resetBack = (await world.finish(orbit.me.call(setStartupViews, { scope: "team", entries: [board] }, { press: orbit.press(), key: "team-list-board" }))).out;
    assert.deepEqual(resetBack, { count: 1, leftOut: [] });
    assert.deepEqual((await world.finish(orbit.me.call(openStartupViews, { scope: "team" }))).out.opened, ["board.view"]);

    const sidebars = sampleSnapshot("Files");
    const about = { id: "about", type: "leaf", state: { type: "backlink", title: "Backlinks for Secret pay", state: { file: "Private/Secret pay.md" } } };
    const history = { id: "history", type: "leaf", state: { type: "orbit-history.view", title: "History — Secret pay", state: { input: { path: "Notes/Secret pay.md" }, look: "keep-me" } } };
    const published = (await world.finish(orbit.me.call(publishTeamLayout, {
      sidebars: { ...sidebars, right: { id: "right-split", type: "split", children: [{ id: "tabs", type: "tabs", children: [about, history] }] } },
      startupViews: [board, pay],
    }, { press: orbit.press(), key: "offer" }))).out;
    assert.deepEqual(published.leftOut, [2]);
    const offers = (await world.finish(orbit.me.call(listTeamLayouts, {}))).out.offers;
    assert.deepEqual(offers.map(one => [one.id, one.startupCount]), [[published.id, 1]]);
    await world.finish(orbit.close());
    assert.deepEqual(naming(dev, ["Secret pay"]), []);
  });
});

describe("after the start is over", { tags: ["layout.account-tabs", "layout.sidebar-defaults"] }, () => {
  it("still remembers what the person opens, and hands the open tabs on after a pause", async () => {
    const world = new World(28), fake = createFakeWorkspaceHost();
    const { orbit } = await bootDevice(world, fake, { workspace: { kind: "solo", name: "Mine" } });
    const own = () => { const life = new AbortController(), [row] = [...orbit.stay(orbit.me, life.signal).all(deviceState)]; life.abort(); return row; };
    fake.setOpenPaths(["Notes/c.md"], "Notes/c.md");
    fake.triggerLayoutChange();
    fake.triggerActiveLeaf("outline", true);
    fake.triggerIdleBlur();
    await world.finish(orbit.still());
    assert.deepEqual([own()?.openTabs, own()?.keptCoreTabs], [["Notes/c.md"], ["outline"]]);
    const life = new AbortController();
    assert.deepEqual([...orbit.stay(orbit.me, life.signal).all(tabHandoff)].map(one => one.paths), [["Notes/c.md"]]);
    life.abort();
    await world.finish(orbit.close());
  });
});

describe("cross-device tab handoff", { tags: ["layout.account-tabs"] }, () => {
  it("only the same person's other device sees private handoffs; a later team sees no note in the shared log", async () => {
    const world = new World(112), hub = new Hub(world), fake = createFakeWorkspaceHost({ openPaths: ["Notes/First.md"] });
    const a = await bootDevice(world, fake), b = await bootDevice(world, createFakeWorkspaceHost({ existingFiles: ["Notes/First.md", "Notes/Second.md"] }));
    for (const path of ["Notes/First.md", "Notes/Second.md"]) {
      fake.setOpenPaths([path], path);
      fake.triggerLayoutChange();
      fake.triggerIdleBlur();
      await world.finish(a.orbit.still());
      const logs = (prefix: string) => a.dev.disk.names().filter(name => name.startsWith(prefix)).map(name => a.dev.disk.peek(name)).join("\n");
      assert.doesNotMatch(logs("log/"), /Notes\/|layout\.save-tab-handoff/);
      assert.ok(logs("private/log/").includes(path));
      await world.finish(hub.meet(a.dev, "sync"));
      await world.finish(hub.meet(b.dev, "sync"));
      await world.finish(b.orbit.store.look());
      const { snapshots } = (await world.finish(b.orbit.me.call(listDeviceTabs, {}))).out;
      assert.deepEqual(snapshots.map(one => one.paths), [[path]]);
    }
    const [key] = [...b.orbit.me.all(tabHandoff)].map(row => row.key);
    await world.finish(a.orbit.close());
    await world.finish(b.orbit.close());
    const workspace = { kind: "team" as const, name: "Crew" };
    const owner = await bootDevice(world, fake, { device: a.dev, workspace });
    await world.finish(owner.orbit.close());
    await world.finish(hub.meet(a.dev, "sync"));
    const other = new Device(world, [], "colleague");
    await world.finish(hub.meet(other, "sync"));
    const { orbit } = await bootDevice(world, createFakeWorkspaceHost(), { device: other, workspace });
    assert.equal([...orbit.me.all(tabHandoff)].length, 0);
    assert.deepEqual((await world.finish(orbit.me.call(listDeviceTabs, {}))).out.snapshots, []);
    assert.equal(orbit.me.may(openDeviceTabs, { snapshotKey: key! }).yes, false);
    await world.finish(orbit.close());
  });

  it("a shared row at the same key is never reused for a private handoff", async () => {
    const world = new World(121), fake = createFakeWorkspaceHost({ openPaths: ["Notes/New.md"] });
    const { orbit, dev } = await bootDevice(world, fake);
    const key = `${orbit.person}--${orbit.store.device}`;
    await world.finish(orbit.store.commit({ by: { person: orbit.person }, via: "sync", op: saveTabHandoff.id, do: [{
      in: tabHandoff.id, id: key, made: true, seen: [], set: { key, person: orbit.person, device: orbit.store.device, deviceName: "Desk", form: "computer", paths: ["Old.md"] },
    }] }));
    await world.finish(orbit.leaving());
    const row = orbit.me.get(tabHandoff, key);
    assert.deepEqual([row?.paths, row?.$.private], [["Notes/New.md"], true]);
    assert.ok(!dev.disk.names("log/").some(name => dev.disk.peek(name)?.includes("Notes/New.md")));
    await world.finish(orbit.close());
  });

  it("Git alone keeps tabs local and offers none, even after switching from Sync", async () => {
    const world = new World(117), route = { ...carrier(() => false), kind: "obsidian-sync" as "obsidian-sync" | "git" };
    const dev = new Device(world, [], "me", { carrier: route }), fake = createFakeWorkspaceHost({ openPaths: ["Notes/Here.md"], existingFiles: ["Notes/Here.md", "Notes/There.md"] });
    const { orbit } = await bootDevice(world, fake, { device: dev });
    const other = await bootDevice(world, createFakeWorkspaceHost({ openPaths: ["Notes/There.md"] }));
    const hub = new Hub(world);
    await world.finish(other.orbit.leaving());
    await world.finish(hub.meet(other.dev, "sync"));
    await world.finish(hub.meet(dev, "sync"));
    await world.finish(orbit.store.look());
    const initial = (await world.finish(orbit.me.call(listDeviceTabs, {}))).out.snapshots;
    assert.equal(initial.length, 1);
    route.kind = "git";
    const settings: Line[] = [];
    orbit.me.items(settingsParts, items => items.find(item => item.id === "layout.window")?.code?.(orbit.me, lines => settings.push(...lines)));
    assert.ok(settings.some(line => line.kind === "row" && line.note?.en === "Open tabs stay on this device."));
    fake.triggerLayoutChange();
    await world.finish(orbit.leaving());
    await world.finish(orbit.still());
    assert.deepEqual((await world.finish(orbit.me.call(listDeviceTabs, {}))).out.snapshots, []);
    await assert.rejects(
      () => world.finish(orbit.me.call(openDeviceTabs, { snapshotKey: initial[0]!.snapshotKey }, { press: orbit.press() })),
      (e: unknown) => e instanceof Refusal && e.reason === "missing-snapshot",
    );
    assert.ok([...orbit.me.all(deviceState)].some(row => row.openTabs.includes("Notes/Here.md")));
    assert.ok(!dev.disk.names().some(name => name.startsWith("log/") && dev.disk.peek(name)?.includes("Notes/Here.md")));
    assert.ok(dev.disk.names().some(name => name.startsWith("private/log/") && dev.disk.peek(name)?.includes("Notes/Here.md")));
    await world.finish(other.orbit.close());
    await world.finish(orbit.close());
  });

  it("writes compact non-private tabs only on leave/idle and offers append or guarded replace", async () => {
    const world = new World(24);
    const fakeA = createFakeWorkspaceHost({
      openPaths: ["Notes/a.md", "Private/secret.md", "Notes/missing.md"],
      activePath: "Notes/a.md",
    });
    const fakeB = createFakeWorkspaceHost({
      openPaths: ["Notes/b.md"],
      existingFiles: ["Notes/a.md", "Notes/b.md"],
    });

    const hub = new Hub(world);
    const a = await bootDevice(world, fakeA, { workspace: { kind: "solo", name: "Mine" } });
    const b = await bootDevice(world, fakeB, { workspace: { kind: "solo", name: "Mine" } });
    const syncBoth = async () => {
      await world.finish(hub.meet(a.dev, "sync"));
      await world.finish(hub.meet(b.dev, "sync"));
      await world.finish(b.orbit.store.look());
      await world.finish(b.orbit.still());
    };

    fakeA.triggerLayoutChange();
    await world.finish(a.orbit.still());
    await syncBoth();
    assert.equal((await world.finish(b.orbit.me.call(listDeviceTabs, {}))).out.snapshots.length, 0);

    await world.finish(a.orbit.leaving());
    await world.finish(a.orbit.still());
    await syncBoth();

    const offers = (await world.finish(b.orbit.me.call(listDeviceTabs, {}))).out.snapshots;
    assert.equal(offers.length, 1);
    assert.deepEqual(offers[0]!.paths, ["Notes/a.md"]);
    assert.equal(offers[0]!.paths.includes("Private/secret.md"), false);
    assert.ok(JSON.stringify(offers[0]).length <= 2048);

    const agent = b.orbit.as({ person: b.orbit.person, agent: { id: "alphaino", name: "AlphainO" } } as never, "tool");
    const appended = (await world.finish(agent.call(openDeviceTabs, { snapshotKey: offers[0]!.snapshotKey }))).out;
    assert.equal(fakeB.getLastOpenMode(), "append");
    assert.deepEqual(appended, { opened: 1, skippedMissing: 1 });
    assert.deepEqual(fakeB.getOpenPaths(), ["Notes/b.md", "Notes/a.md"]);

    fakeB.setDragging(true);
    await assert.rejects(
      () => world.finish(b.orbit.me.call(openDeviceTabs, { snapshotKey: offers[0]!.snapshotKey, mode: "replace" }, { press: b.orbit.press() })),
      (e: unknown) => e instanceof Refusal && e.reason === "drag-in-progress",
    );
    fakeB.setDragging(false);
    const replaced = (await world.finish(b.orbit.me.call(openDeviceTabs, { snapshotKey: offers[0]!.snapshotKey, mode: "replace" }, { press: b.orbit.press() }))).out;
    assert.equal(fakeB.getLastOpenMode(), "replace");
    assert.equal(fakeB.getEditorsSaved(), 1);
    assert.deepEqual(replaced, { opened: 1, skippedMissing: 1 });

    await world.finish(a.orbit.close());
    await world.finish(b.orbit.close());
  });

  it("direct agent saveTabHandoff strips private paths and private active tab before persisting", async () => {
    const world = new World(124);
    const { orbit, dev } = await bootDevice(world, createFakeWorkspaceHost(), { workspace: { kind: "solo", name: "Mine" } });
    const agent = orbit.as({ person: orbit.person, agent: { id: "alphaino", name: "AlphainO" } } as never, "tool");
    await world.finish(agent.call(saveTabHandoff, {
      deviceName: "Desk",
      form: "computer",
      paths: ["Notes/a.md", "Private/secret.md", "私有/日记.md", "Notes/a.md"],
      active: "Private/secret.md",
    }));
    const key = orbit.person + "--" + orbit.store.device;
    const row = orbit.me.get(tabHandoff, key);
    assert.equal(row?.$.private, true);
    assert.deepEqual(row?.paths, ["Notes/a.md"]);
    assert.equal(row?.active, "Notes/a.md");
    assert.ok(!dev.disk.names().some(name => dev.disk.peek(name)?.includes("Private/secret.md")));
    assert.ok(!dev.disk.names().some(name => dev.disk.peek(name)?.includes("私有/日记.md")));

    await world.finish(agent.call(saveTabHandoff, {
      deviceName: "Desk",
      form: "computer",
      paths: ["Private/only.md"],
      active: "Private/only.md",
    }));
    const cleared = orbit.me.get(tabHandoff, key);
    assert.deepEqual(cleared?.paths, []);
    assert.equal(cleared?.active, null);
    assert.ok(!dev.disk.names().some(name => dev.disk.peek(name)?.includes("Private/only.md")));
    await world.finish(orbit.close());
  });

  it("openDeviceTabs filters private paths and private active tab before calling the host and counts them as skipped", async () => {
    const world = new World(145);
    const fakeB = createFakeWorkspaceHost({
      openPaths: ["Notes/b.md"],
      existingFiles: ["Notes/a.md", "Notes/b.md", "Private/secret.md", "私有/日记.md", "Diaries/today.md"],
    });
    const b = await bootDevice(world, fakeB, { workspace: { kind: "solo", name: "Mine" }, privateFolders: ["Diaries"] });
    const mixedKey = `${b.orbit.person}--remote-mixed`;
    await world.finish(b.orbit.store.commit({
      by: { person: b.orbit.person }, via: "sync", op: saveTabHandoff.id,
      do: [{
        in: tabHandoff.id, id: mixedKey, made: true, seen: [],
        set: {
          key: mixedKey, person: b.orbit.person, device: "remote-mixed", deviceName: "Studio Mac", form: "computer",
          paths: ["Notes/a.md", "Private/secret.md", "私有/日记.md", "Diaries/today.md", "Notes/missing.md"],
          active: "Private/secret.md",
          savedAt: new Date(world.now + 1_000).toISOString(),
        },
      }],
    }, undefined, undefined, true));

    const listed = (await world.finish(b.orbit.me.call(listDeviceTabs, {}))).out.snapshots;
    assert.deepEqual(listed.map(one => ({ paths: one.paths, active: one.active })), [{ paths: ["Notes/a.md"], active: "Notes/a.md" }]);

    const opened = (await world.finish(b.orbit.me.call(openDeviceTabs, { snapshotKey: mixedKey }, { press: b.orbit.press() }))).out;
    assert.deepEqual(fakeB.getOpenCalls(), [{ paths: ["Notes/a.md"], active: "Notes/a.md", mode: "append" }]);
    assert.deepEqual(opened, { opened: 1, skippedMissing: 4 });
    assert.deepEqual(fakeB.getOpenPaths(), ["Notes/b.md", "Notes/a.md"]);

    const allPrivateKey = `${b.orbit.person}--remote-private`;
    await world.finish(b.orbit.store.commit({
      by: { person: b.orbit.person }, via: "sync", op: saveTabHandoff.id,
      do: [{
        in: tabHandoff.id, id: allPrivateKey, made: true, seen: [],
        set: {
          key: allPrivateKey, person: b.orbit.person, device: "remote-private", deviceName: "Phone", form: "phone",
          paths: ["Private/secret.md", "Diaries/today.md"],
          active: "Private/secret.md",
          savedAt: new Date(world.now + 2_000).toISOString(),
        },
      }],
    }, undefined, undefined, true));
    const skippedAll = (await world.finish(b.orbit.me.call(openDeviceTabs, { snapshotKey: allPrivateKey, mode: "replace" }, { press: b.orbit.press() }))).out;
    assert.equal(fakeB.getOpenCalls().length, 1);
    assert.deepEqual(skippedAll, { opened: 0, skippedMissing: 2 });
    assert.deepEqual(fakeB.getOpenPaths(), ["Notes/b.md", "Notes/a.md"]);

    const strayActiveKey = `${b.orbit.person}--remote-stray-active`;
    await world.finish(b.orbit.store.commit({
      by: { person: b.orbit.person }, via: "sync", op: saveTabHandoff.id,
      do: [{
        in: tabHandoff.id, id: strayActiveKey, made: true, seen: [],
        set: {
          key: strayActiveKey, person: b.orbit.person, device: "remote-stray-active", deviceName: "Tablet", form: "computer",
          paths: ["Notes/a.md"],
          active: "Private/not-in-paths.md",
          savedAt: new Date(world.now + 3_000).toISOString(),
        },
      }],
    }, undefined, undefined, true));
    const strayResult = (await world.finish(b.orbit.me.call(openDeviceTabs, { snapshotKey: strayActiveKey }, { press: b.orbit.press() }))).out;
    assert.deepEqual(fakeB.getOpenCalls().at(-1), { paths: ["Notes/a.md"], active: "Notes/a.md", mode: "append" });
    assert.deepEqual(strayResult, { opened: 1, skippedMissing: 0 });

    await world.finish(b.orbit.me.call(saveTabHandoff, {
      deviceName: "Desk", form: "computer", paths: ["Notes/a.md", "Diaries/today.md"], active: "Diaries/today.md",
    }));
    const savedHere = b.orbit.me.get(tabHandoff, `${b.orbit.person}--${b.orbit.store.device}`);
    assert.deepEqual(savedHere?.paths, ["Notes/a.md"]);
    assert.equal(savedHere?.active, "Notes/a.md");

    await world.finish(b.orbit.close());
  });

  it("solo personal startup views stay out of shared history and never leak to a future team", async () => {
    const world = new World(398);
    const modules: readonly Module[] = [
      { of: guardModule, load: async () => ({ default: guardImpl }) },
      { of: layoutModule, load: async () => ({ default: layoutImpl }) },
    ];
    const soloDev = new Device(world, modules);
    const fake1 = createFakeWorkspaceHost({ hasStoredWorkspace: true });
    const first = await bootDevice(world, fake1, { device: soloDev, workspace: { kind: "solo", name: "Mine" } });
    await world.finish(first.orbit.me.call(setStartupViews, {
      scope: "person",
      entries: [{ kind: "note", target: "Private/Diary.md", place: "tab" }],
    }, { press: first.orbit.press() }));
    await world.finish(first.orbit.still());
    await world.finish(first.orbit.close());

    const sharedFiles = soloDev.disk.names("log/").filter(name => (soloDev.disk.peek(name) ?? "").includes("Diary"));
    assert.deepEqual(sharedFiles, []);
    const privateFiles = soloDev.disk.names("private/log/").filter(name => (soloDev.disk.peek(name) ?? "").includes("Diary"));
    assert.ok(privateFiles.length > 0);

    const fake2 = createFakeWorkspaceHost({ hasStoredWorkspace: true });
    const second = await bootDevice(world, fake2, { device: soloDev, workspace: { kind: "solo", name: "Mine" } });
    assert.deepEqual(fake2.getStartupOpened().map(entry => entry.target), ["Private/Diary.md"]);
    await world.finish(second.orbit.close());
  });
});
