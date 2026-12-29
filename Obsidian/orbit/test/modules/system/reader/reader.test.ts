import assert from "node:assert/strict";
import { resolve } from "node:path";
import { test } from "node:test";
import { emptyPackedGuide, packBytes, packGuide, packGuideOwners } from "../../../../scripts/guide-pack.ts";
import { packedGuideOwners } from "../../../../src/ui/guide-pack.ts";
import {
  guideCommand,
  guideFeature,
  guideTop,
  guideView,
  openGuide,
  readerContract,
  readerPart,
} from "../../../../src/contracts/system-reader.ts";
import { contract, give, implement, offer, type Given, type Setup } from "../../../../src/kernel/index.ts";
import { finder } from "../../../../src/modules/config/finder.ts";
import { buildTabGroups } from "../../../../src/modules/config/tab.ts";
import { scopeSvgThemeCss } from "../../../../src/modules/system/reader/drawings.ts";
import { envFromStay } from "../../../../src/modules/system/reader/view.ts";
import { systemModule } from "../../../../src/contracts/system.ts";
import {
  createGuideHelp,
  guideUnpackCounts,
  loadGuideBody,
  loadGuideMeta,
  screens,
  setGuidePackForTest,
  state,
  type Host,
  type Screens,
} from "../../../../src/ui/index.ts";
import type { Declared } from "../../../../src/ui/shell/stage.ts";
import { placesOf } from "../../../../src/ui/shell/ways.ts";
import type { ModuleState } from "../../../../src/contracts/config.ts";
import { Device, World } from "../../../kit/world/world.ts";
import { fakeFrame } from "../../../ui/fakes.ts";
import { createStandinStay, loadRegisterSettings } from "../../config/standin.ts";

const repoRoot = resolve(import.meta.dirname, "../../../../../..");

function fakeHost(language: "zh" | "en" = "en"): Host {
  return {
    ...fakeFrame(),
    home: {} as any,
    life: {} as any,
    language: state(language),
    clock: { now: () => 0, after: () => () => {} },
    report: error => { throw error; },
    keep: { read: () => null, write: () => true },
    icon: () => null,
    keys: () => () => {},
    above: () => false,
    front: () => ({ elements: [], presses: "", bars: [] }),
  };
}

function fakeScreens(language: "zh" | "en" = "en"): { readonly service: Screens; readonly opened: { what: unknown; input: unknown }[] } {
  const host = fakeHost(language);
  const opened: { what: unknown; input: unknown }[] = [];
  const service: Screens = {
    host,
    stay: () => { throw new Error("not used"); },
    pressed: () => undefined,
    here: {} as any,
    note: state(null),
    notes: { picked: () => null, cursor: () => null, text: async () => null, show: async () => {} },
    again: () => {},
    open: async (what, input) => { opened.push({ what, input }); },
    lines: () => [],
  };
  return { service, opened };
}

async function openReaderDevice(
  workspace: { readonly kind: "solo" | "team"; readonly name: string },
  extraModules: readonly { of: ReturnType<typeof contract>; load: () => Promise<any> }[] = [],
  role?: "maintainer",
) {
  const world = new World();
  const ui = fakeScreens("en");
  class Here extends Device {
    override setup(): Setup {
      const setup = super.setup();
      return {
        ...setup,
        workspace,
        ...(role ? { environment: { ...(setup.environment ?? {}), role } } : {}),
        services: [...(setup.services ?? []), offer(screens, ui.service)],
      };
    }
  }
  const device = new Here(world, [
    { of: systemModule, load: () => import("../../../../src/modules/system/index.ts") },
    ...extraModules,
  ]);
  const orbit = await device.open();
  return { world, device, orbit, ui };
}

test("system.guide-reader: start does not unpack anything; first open unpacks lazily and memoizes (with planted fault)", {
  tags: ["system.guide-reader"],
}, async () => {
  const packed = packGuide(repoRoot);
  setGuidePackForTest(packed);
  try {
    const { device, orbit, world, ui } = await openReaderDevice({ kind: "solo", name: "Personal" });
    await world.finish(orbit.part("system").start());

    // Nothing unpacked at plugin / module start
    assert.deepEqual(guideUnpackCounts(), { meta: 0, body: 0 }, "start must not unpack guide meta or body");

    // First openGuide call unpacks meta once (not body until the view renders)
    const first = await orbit.me.call(openGuide, { page: "tasks", section: "write" });
    assert.deepEqual(first.out, { page: "tasks", section: "write" });
    assert.equal(ui.opened.length, 1);
    assert.equal(ui.opened[0]!.what, guideView);
    assert.deepEqual(guideUnpackCounts(), { meta: 1, body: 0 });

    // Second openGuide call reuses memoized meta without re-unpacking
    await orbit.me.call(openGuide, { page: "settings" });
    assert.deepEqual(guideUnpackCounts(), { meta: 1, body: 0 });

    // First loadGuideBody unpacks body once and memoizes
    const body = await loadGuideBody();
    assert.ok(body.pages["tasks"]?.en?.includes("Write a task down"));
    assert.deepEqual(guideUnpackCounts(), { meta: 1, body: 1 });
    await loadGuideBody();
    assert.deepEqual(guideUnpackCounts(), { meta: 1, body: 1 });

    // Planted fault: eagerly unpacking at startup would fail the zero-unpack invariant
    setGuidePackForTest(packed);
    await loadGuideMeta();
    await loadGuideBody();
    assert.deepEqual(guideUnpackCounts(), { meta: 1, body: 1 }, "planted eager startup unpack raises unpack counts above zero");

    await device.close();
  } finally {
    setGuidePackForTest(undefined);
  }
});

test("system.guide-reader: no place in the Places line, no ribbon icon, command + General part + guide-top contribution", {
  tags: ["system.guide-reader"],
}, async () => {
  const packed = packGuide(repoRoot);
  setGuidePackForTest(packed);
  try {
    // No rank -> not in Places line; no ribbon icon (#5815)
    assert.equal((guideView.data as { rank?: number }).rank, undefined);
    assert.equal(readerContract.gives.some(g => (g.kind as string) === "ribbon"), false);
    assert.equal(guideCommand.kind, "command");
    assert.equal(guideCommand.id, "system.open-guide");
    assert.equal(readerPart.id, "system.guide");
    assert.equal(guideView.id, "system.guide-view");
    assert.equal(guideView.feature, guideFeature);

    const declared: Declared[] = [{ module: "system", what: guideView as unknown as Declared["what"] }];
    assert.deepEqual(placesOf(declared), [], "Guide view is never in the places bar");

    // A contributor (zone quality checklist/tour) can contribute to system.guide-top
    const topItem = give(guideTop, { id: "quality.checklist", feature: "system.getting-started-guide", data: { id: "quality.checklist", order: 1 } });
    const contributor = contract({
      id: "tour",
      name: { zh: "导览", en: "Tour" },
      gives: [topItem],
    });
    const { device, orbit, world } = await openReaderDevice(
      { kind: "solo", name: "Personal" },
      [{ of: contributor, load: async () => ({ default: implement(contributor, () => ({ gives: { "quality.checklist": () => {} } })) }) }],
    );

    const seenTops: string[] = [];
    const stop = orbit.me.items(guideTop, items => {
      seenTops.splice(0, seenTops.length, ...items.map(i => i.id));
    });
    await world.finish(orbit.part("system").start());
    assert.deepEqual(seenTops, ["system.first-steps", "quality.checklist"]);
    stop();

    // General settings entry points to openGuide
    const alive = await world.finish(orbit.part("system").start());
    const shownLines: unknown[] = [];
    (alive.handlers.gives?.["system.guide"] as (stay: unknown, show: (lines: readonly unknown[]) => void) => void)(orbit.me, lines => {
      shownLines.push(...lines);
    });
    assert.equal(shownLines.length, 1);
    assert.equal((shownLines[0] as { control: { act: { by: { id: string } } } }).control.act.by.id, "system.open-guide");

    await device.close();
  } finally {
    setGuidePackForTest(undefined);
  }
});

test("system.guide-reader: solo openGuide redirects team page to its common target without exposing team content", {
  tags: ["system.guide-reader"],
}, async () => {
  const packed = packGuide(repoRoot);
  setGuidePackForTest(packed);
  try {
    const { device, orbit, world } = await openReaderDevice({ kind: "solo", name: "Personal" });
    await world.finish(orbit.part("system").start());
    const redirected = await orbit.me.call(openGuide, { page: "share-tasks", section: "give" });
    assert.deepEqual(redirected.out, { page: "tasks" });
    await device.close();
  } finally {
    setGuidePackForTest(undefined);
  }
});

test("system.guide-reader: a team maintainer resolves the maintainer page while a member and solo redirect", {
  tags: ["system.guide-reader"],
}, async () => {
  const packed = packGuide(repoRoot);
  setGuidePackForTest(packed);
  try {
    await Promise.all([loadGuideMeta(), loadGuideBody()]);
    const team = async (role?: "maintainer") => {
      const opened = await openReaderDevice({ kind: "team", name: "Team" }, [], role);
      await opened.world.finish(opened.orbit.part("system").start());
      return opened;
    };

    const maintainer = await team("maintainer");
    assert.deepEqual((await maintainer.world.finish(maintainer.orbit.me.call(openGuide, { page: "lead-start" }))).out, { page: "lead-start" });
    assert.equal(envFromStay(maintainer.orbit.me).role, "maintainer");
    await maintainer.device.close();

    const member = await team();
    assert.deepEqual((await member.world.finish(member.orbit.me.call(openGuide, { page: "lead-start" }))).out, { page: "join" });
    assert.equal(envFromStay(member.orbit.me).role, undefined);
    await member.device.close();

    const solo = await openReaderDevice({ kind: "solo", name: "Personal" });
    await solo.world.finish(solo.orbit.part("system").start());
    assert.deepEqual((await solo.world.finish(solo.orbit.me.call(openGuide, { page: "lead-start" }))).out, { page: "devices" });
    assert.equal(envFromStay(solo.orbit.me).role, undefined);
    await solo.device.close();
  } finally {
    setGuidePackForTest(undefined);
  }
});

test("system.guide-reader: another person's speaker or agent does not claim the local maintainer's guide page", {
  tags: ["system.guide-reader"],
}, async () => {
  const packed = packGuide(repoRoot);
  setGuidePackForTest(packed);
  try {
    await Promise.all([loadGuideMeta(), loadGuideBody()]);
    const { world, device, orbit } = await openReaderDevice({ kind: "team", name: "Team" }, [], "maintainer");
    await world.finish(orbit.part("system").start());

    const other = orbit.as({ person: "lin" }, "window");
    assert.deepEqual((await world.finish(other.call(openGuide, { page: "lead-start" }))).out, { page: "join" });

    const otherAgent = orbit.as({ person: "lin", agent: { id: "helper" } }, "agent");
    assert.deepEqual((await world.finish(otherAgent.call(openGuide, { page: "lead-start" }))).out, { page: "join" });

    const ownAgent = orbit.as({ person: orbit.me.me, agent: { id: "helper" } }, "agent");
    assert.deepEqual((await world.finish(ownAgent.call(openGuide, { page: "lead-start" }))).out, { page: "lead-start" });

    await device.close();
  } finally {
    setGuidePackForTest(undefined);
  }
});

test("system.guide-reader: settings groups carry features for How this works while settings search excludes guide pages", {
  tags: ["system.guide-reader"],
}, async () => {
  const packed = packGuide(repoRoot);
  setGuidePackForTest(packed);
  try {
    const settings = loadRegisterSettings();
    const byModule = new Map<string, typeof settings[number][]>();
    for (const s of settings) {
      const mod = s.id.split(".")[0]!;
      byModule.set(mod, [...(byModule.get(mod) ?? []), s]);
    }
    const modules: ModuleState[] = [...byModule.entries()].map(([id, list]) => ({
      id,
      name: { zh: id, en: id },
      what: { zh: id, en: id },
      state: "running",
      takes: [],
      settings: list,
    }));
    const { stay } = createStandinStay({ modules, workspace: { kind: "solo" } });
    const rootGroups = buildTabGroups({ host: fakeHost("en"), stay, modules, language: "en" });
    const pages = rootGroups.flatMap(section => section.rows).filter((r): r is Extract<typeof r, { groups: readonly unknown[] }> => "groups" in r);
    const general = pages.find(p => p.id === "general");
    assert.ok(general, "General page present");

    const collectGroups = (list: readonly { groups: readonly (typeof pages[number]["groups"][number])[] }[]): typeof pages[number]["groups"][number][] => {
      const out: typeof pages[number]["groups"][number][] = [];
      for (const p of list) {
        for (const g of p.groups) {
          out.push(g);
          const nested = g.rows.filter((r): r is Extract<typeof r, { groups: readonly unknown[] }> => "groups" in r);
          if (nested.length) out.push(...collectGroups(nested));
        }
      }
      return out;
    };
    const groups = collectGroups(pages);
    const headedGroups = groups.filter(g => g.heading && g.features?.length);
    assert.ok(headedGroups.length > 0, "headed settings groups carry their feature IDs");
    assert.deepEqual(groups.filter(g => g.heading && !g.features?.length).map(g => g.id), [], "every headed group of every section carries its feature IDs");

    const soloHelp = createGuideHelp(() => ({ workspace: "solo" }), async () => {});
    assert.equal(soloHelp.find(["inbox.open"])?.page, "waiting");
    assert.deepEqual(guideUnpackCounts(), { meta: 0, body: 0 }, "startup inbox must not unpack guide data");
    const exportGroup = headedGroups.find(g => g.id === "writing/export");
    assert.ok(exportGroup, "writing/export headed settings group exists");
    const exportLink = soloHelp.find(exportGroup!.features!);
    assert.ok(exportLink && exportLink.page === "export" && exportLink.section === "page", "writing/export settings group resolves to export#page");

    const commentsAdvGroup = headedGroups.find(g => g.id === "writing/comments");
    assert.ok(commentsAdvGroup, "writing/comments headed group exists");
    const commentsLink = soloHelp.find(commentsAdvGroup!.features!);
    assert.ok(commentsLink && commentsLink.page === "comment" && commentsLink.section === "find", "writing/comments settings group resolves to comment#find");

    const reviewsGroup = headedGroups.find(g => g.id === "writing/reviews");
    assert.ok(reviewsGroup, "writing/reviews headed group exists");
    assert.equal(soloHelp.find(reviewsGroup!.features!), null, "unowned advanced feature group hides How this works");

    assert.deepEqual(guideUnpackCounts(), { meta: 0, body: 0 }, "settings must not unpack guide data");
    const owners = { ...packedGuideOwners() };
    delete owners["inbox.open"];
    setGuidePackForTest({ ...packed, owners: packGuideOwners(owners) });
    assert.equal(soloHelp.find(["inbox.open"]), null, "an omitted page has no help link");
    const meta = await loadGuideMeta();
    assert.equal(soloHelp.find([meta.plain[0]!]), null, "plain feature hides How this works");

    // Settings search does not list guide pages
    const search = finder({
      env: { workspace: { kind: "solo" }, form: "computer", carrier: null, activeModules: new Set(modules.map(m => m.id)) },
      modules,
      commands: [],
      pages: new Set(pages.map(p => p.id)),
    });
    const hits = search("Keep track of tasks");
    assert.equal(hits.hits.some(h => h.kind === "page" && (h.of.id as string) === "tasks"), false);
  } finally {
    setGuidePackForTest(undefined);
  }
});

test("system.guide-reader: SVG theme CSS scoping binds dark styles to Obsidian .theme-dark instead of OS media query", {
  tags: ["system.guide-reader"],
}, () => {
  const raw = "text{fill:#2b2b33}.b{fill:#f6f5fa}@media(prefers-color-scheme:dark){text{fill:#e7e6ee}.b{fill:#2a2932}}";
  const scoped = scopeSvgThemeCss(raw, "orbit-guide-svg-1");
  assert.equal(scoped.includes("prefers-color-scheme"), false, "OS media query replaced by Obsidian theme class");
  assert.ok(scoped.includes(".orbit-guide-svg-1 text{fill:#2b2b33}"));
  assert.ok(scoped.includes(".theme-dark .orbit-guide-svg-1 text{fill:#e7e6ee}"));
  assert.ok(scoped.includes(".theme-dark .orbit-guide-svg-1 .b{fill:#2a2932}"));

  // Planted fault: missing dark media query would leave dark rules absent
  const noDark = scopeSvgThemeCss("text{fill:#2b2b33}", "orbit-guide-svg-2");
  assert.equal(noDark.includes(".theme-dark"), false);
});

test("system.guide-reader: small guide data uses the shared base64 fallback through Web DecompressionStream", {
  tags: ["system.guide-reader"],
}, async () => {
  const rawMeta = {
    groups: [{ id: "begin", for: "everybody", en: "Begin", zh: "开始" }],
    top: { everybody: ["start"], team: [], maintainer: [] },
    pages: [{ id: "start", group: "begin", en: "Start", zh: "开始", question: { en: "How?", zh: "怎么用？" }, sections: [] }],
    plain: [],
    written: ["start"],
  };
  const rawBody = { pages: { start: { en: "# Start\n\nHello", zh: "# 开始\n\n你好" } }, drawings: {} };
  const metaPack = packBytes(JSON.stringify(rawMeta));
  const bodyPack = packBytes(JSON.stringify(rawBody));
  assert.ok(!metaPack.startsWith("~") && !bodyPack.startsWith("~"));
  setGuidePackForTest({ ...emptyPackedGuide(), meta: metaPack, body: bodyPack });
  try {
    assert.deepEqual(guideUnpackCounts(), { meta: 0, body: 0 });
    const meta = await loadGuideMeta();
    const body = await loadGuideBody();
    assert.equal(meta.written[0], "start");
    assert.equal(body.pages["start"]?.zh, "# 开始\n\n你好");
    assert.deepEqual(guideUnpackCounts(), { meta: 1, body: 1 });
  } finally {
    setGuidePackForTest(undefined);
  }
});
