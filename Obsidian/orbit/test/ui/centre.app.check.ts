import { appCheckArgs } from "../kit/app-parts.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { openOrbitApp } from "../e2e/app.ts";
import { Hand, pastFirstPage } from "../e2e/hand.ts";
import { ensureVisualProbe } from "../e2e/touch.ts";
import { PageSweep } from "../e2e/package/sweep.ts";
import {
  CENTRE_SIZES,
  checkBaseline,
  formatBaselineDiff,
  measureCentre,
  type BaselineEntry,
  type CentreKind,
  type CentreMeasure,
  type MeasuredSurface,
} from "../kit/visual/centre.ts";

const SETTINGS_OWNERS: Readonly<Record<string, string>> = {
  general: "ui",
  features: "ui",
  sync: "core",
  files: "ui",
  writing: "content",
  notify: "talk",
  agents: "agent",
  github: "work",
  identity: "talk",
  team: "talk",
  maintenance: "ui",
};

const MEASURE_SOURCE = measureCentre.toString();

const shotsDir = appCheckArgs().shots;

const day = (offset: number): string => {
  const at = new Date();
  at.setDate(at.getDate() + offset);
  return String(at.getFullYear()) + "-" + String(at.getMonth() + 1).padStart(2, "0") + "-" + String(at.getDate()).padStart(2, "0");
};

const session = await openOrbitApp({
  name: "centre-count",
  deadlineMs: 260_000,
  seedFiles: {
    "Guide.md": [
      "# Spring bird guide",
      "",
      "Put the 36 photographs in the order of the moult, each with its date, place and tide.",
      "",
      "- Spoon-billed sandpiper and red-necked stint on one page",
      "- One scale of 2 cm for all",
      "",
    ].join("\n"),
  },
});

const hand = new Hand(
  (method, params) => session.host.cdp!.send(method, params),
  shotsDir ? join(shotsDir, "app-") : undefined,
  20_000,
);

const ready = () => hand.until(
  "the kernel runs",
  () => {
    const app = (window as any).app;
    return Boolean(app?.plugins?.plugins?.orbit?.running && app?.commands?.commands?.["orbit:config.open"]);
  },
);

const call = (name: string, input: object = {}, expect: string | null = null): Promise<any> =>
  hand.run(
    async (opName: string, opInput: object, opExpect: string | null) => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      return (await orbit.me.call(orbit.named(opName), opInput, { press: orbit.press(), ...(opExpect ? { expect: opExpect } : {}) })).out;
    },
    name,
    input,
    expect,
  );

const execCommand = (id: string) =>
  hand.run((cmdId: string) => {
    if (!(window as any).app.commands.executeCommandById(cmdId)) {
      throw new Error("command failed or missing: " + cmdId);
    }
  }, id);

const hasCommand = (id: string): Promise<boolean> =>
  hand.run((cmdId: string) => Boolean((window as any).app.commands.commands[cmdId]), id);

const light = async () => {
  await hand.run(() => {
    (window as any).app.changeTheme("moonstone");
    for (const one of document.querySelectorAll<HTMLElement>(".notice")) one.remove();
  });
  await session.host.cdp!.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 2, y: 2 });
};

const rest = async () => {
  const look = () => hand.run(() =>
    [...document.querySelectorAll(".orbit-view *, .orbit-dialog *, .modal-container *")].reduce((sum, one) => {
      const { left, top, width, height } = one.getBoundingClientRect();
      return (sum * 31 + Math.round(left) * 7 + Math.round(top) * 5 + Math.round(width) * 3 + Math.round(height)) % 1e9;
    }, 7),
  );
  let last = await look();
  let still = 0;
  for (let turn = 0; still < 3 && turn < 50; turn += 1) {
    await new Promise(done => setTimeout(done, 50));
    const now = await look();
    still = now === last ? still + 1 : 0;
    last = now;
  }
};

const setSize = async (width: number, height: number, touch: boolean) => {
  const cdp = session.host.cdp!;
  const mobileNow = await hand.run(() => Boolean((window as any).app.isMobile));
  await cdp.send("Emulation.setDeviceMetricsOverride", {
    width,
    height,
    deviceScaleFactor: 2,
    mobile: touch,
  });
  await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: touch, maxTouchPoints: touch ? 5 : 1 });
  if (mobileNow !== touch) {
    const before = await hand.run(() => performance.timeOrigin);
    await hand.run((on: boolean) => { setTimeout(() => (window as any).app.emulateMobile(on), 0); }, touch);
    await session.host.waitFor(
      (origin: number) => {
        const app = (window as any).app;
        return performance.timeOrigin !== origin
          && Boolean(app?.workspace?.layoutReady)
          && Boolean(app?.plugins?.plugins?.orbit?.running)
          && Boolean(app?.commands?.commands?.["orbit:config.open"]);
      },
      [before],
      { label: "Orbit after viewport form switch", interval: 100, timeout: 25_000 },
    );
    await hand.run(async () => {
      await (window as any).app.plugins.plugins.orbit.running.orbit.still();
    });
  }
  await light();
  await ensureVisualProbe(hand, session);
};

const clear = async () => {
  await hand.run(() => {
    const app = (window as any).app;
    app.setting?.close?.();
    app.workspace?.leftSplit?.collapse?.();
    app.workspace?.rightSplit?.collapse?.();
    for (const one of document.querySelectorAll<HTMLElement>(".notice")) one.remove();
  });
  for (let turn = 0; turn < 6; turn += 1) {
    const open = await hand.run(() => Boolean(document.querySelector(".orbit-dialog, .modal-container .modal")));
    if (!open) break;
    await hand.key("Escape", "Escape", 27);
    await new Promise(done => setTimeout(done, 150));
  }
};

const ensureGuideActive = async () => {
  await hand.run(async () => {
    const app = (window as any).app;
    const file = app.vault.getAbstractFileByPath("Guide.md");
    if (!file) throw new Error("Guide.md missing");
    let leaf = app.workspace.getMostRecentLeaf?.();
    if (!leaf || leaf.getViewState?.()?.type !== "markdown") {
      leaf = app.workspace.getLeaf(false);
    }
    await leaf.openFile(file);
    app.workspace.setActiveLeaf(leaf, { focus: true });
  });
  await hand.until("Guide.md is active", () => (window as any).app.workspace.getActiveFile()?.path === "Guide.md");
};

const sweep = process.env.ORBIT_PACKAGE_SWEEP ? new PageSweep(session, hand) : undefined;
const failureIssues: string[] = [];
const measureSelector = async (
  page: string,
  selectors: readonly string[],
  kind: CentreKind,
  width: number,
  height: number,
): Promise<CentreMeasure> => {
  const { measure, issues } = await hand.run(
    (payload: { page: string; selectors: readonly string[]; kind: CentreKind; width: number; height: number; fnSource: string }) => {
      let target: HTMLElement | null = null;
      for (const sel of payload.selectors) {
        const list = [...document.querySelectorAll<HTMLElement>(sel)].filter(el => {
          const r = el.getBoundingClientRect();
          return r.width >= 20 && r.height >= 20;
        });
        if (list.length > 0) {
          target = list.at(-1)!;
          break;
        }
      }
      if (!target) throw new Error("target not found for selectors: " + payload.selectors.join(", "));
      const fn = new Function("return (" + payload.fnSource + ")")() as typeof measureCentre;
      const measure = fn(target, {
        page: payload.page,
        kind: payload.kind,
        viewportWidth: payload.width,
        viewportHeight: payload.height,
        clipToViewport: true,
      });
      const issues: string[] = (window as any).__orbitVisual.orbitFailureIssues(target, payload.page);
      return { measure, issues };
    },
    { page, selectors, kind, width, height, fnSource: MEASURE_SOURCE },
  );
  if (issues.length) {
    failureIssues.push(...issues);
    await hand.picture(`red-${page.replaceAll("/", "-")}-${width}x${height}`);
  }
  if (sweep) await sweep.visit(page, selectors, width, height, rest);
  return measure;
};

const measured: MeasuredSurface[] = [];
const skipped: { page: string; size: string; reason: string }[] = [];

try {
  await session.launch({ enableOrbit: true });
  await ready();
  await setSize(1100, 800, false);

  const firstPage = await hand.run(async () => {
    const { orbit } = (window as any).app.plugins.plugins.orbit.running;
    await orbit.still();
    for (const end = Date.now() + 2000; Date.now() < end; await new Promise(done => setTimeout(done, 50))) if (document.querySelector(".orbit-dialog")) return true;
    return Boolean(document.querySelector(".orbit-dialog"));
  });
  if (firstPage) {
    await rest();
    measured.push({
      page: "first-page",
      size: "1100x800",
      owner: "ui",
      measure: await measureSelector("first-page", [".orbit-dialog"], "dialog", 1100, 800),
    });
    await pastFirstPage(hand);
  }

  const { project: guide } = await call("project.create", { name: "Spring bird guide" });
  const { project: water } = await call("project.create", { name: "Estuary water log" });
  const keys = new Map<string, string>();
  const makeTask = async (id: string, title: string, more: object = {}) => {
    const { tasks: [key] } = await call("task.create", { title, ...more });
    keys.set(id, key);
    return key as string;
  };
  const book = await makeTask("book", "Spring bird guide goes to print", { project: guide, due: day(24), priority: "high" });
  const plates = await makeTask("plates", "Sort chapter three: waders in winter plumage", {
    project: guide,
    parent: book,
    due: day(3),
    priority: "high",
    status: "in-progress",
    description: "Put the 36 photographs in the order of the moult, each with its date, place and tide.\n\n- Spoon-billed sandpiper and red-necked stint on one page\n- One scale of 2 cm for all",
  });
  const scale = await makeTask("scale", "Check the scale on 36 photographs", { project: guide, parent: plates });
  await makeTask("captions", "Write the captions for the spoon-billed sandpiper", { project: guide, parent: plates });
  await makeTask("dates", "Add the dates of three photographs", { project: guide, parent: plates });
  const printTask = await makeTask("print", "Ask the printer for paper samples", { project: guide, due: day(0) });
  await makeTask("chart", "Draw the tide chart again", { project: guide, due: day(-1) });
  await makeTask("index", "Make the index of species", { project: guide, due: day(12), prerequisites: [plates] });
  await makeTask("salt", "Check the salinity table of December", { project: water, due: day(5) });
  const filter = await makeTask("filter", "Clean the filter holder", { project: water });
  await makeTask("blank", "Work out the blank again from the raw data", { project: water, status: "backlog" });
  const scaleRec = await call("task.get", { task: scale });
  await call("task.finish", { tasks: [scale] }, scaleRec.revision);

  const makeDecision = async (id: string, question: string, more: object) => {
    const { decisions: [key] } = await call("decision.create", { question, ...more });
    keys.set(id, key);
    return key as string;
  };
  const paper = await makeDecision("paper", "Which paper for the cover and the plates?", {
    closes: day(4),
    background: "The printer needs to know by 6 January.",
    waiting: [printTask],
    options: [
      { words: "Lightweight paper", for: ["Light to carry"], against: ["Pictures show through"] },
      { words: "Matte coated paper", for: ["No glare in daylight"], against: ["6 yuan more for each copy"] },
    ],
  });
  await makeDecision("size", "How large is the guide to be?", {
    options: [{ words: "Fits a pocket" }, { words: "As large as a notebook" }],
  });
  await makeDecision("names", "Which list of bird names do we follow?", {
    options: [{ words: "Zheng, 4th edition" }, { words: "The IOC list" }],
  });

  const { file: guideFile } = await call("document.ensure-key", { path: "Guide.md" });
  const { thread: commentThread } = await call("comment.create", {
    on: { item: guideFile },
    text: "Check the 2 cm scale bar on the spoon-billed sandpiper plate before print.",
  });
  await call("comment.reply", {
    thread: commentThread,
    text: "Verified against the autumn banding sheet.",
  });

  if (sweep) {
    const old = await makeTask("discard", "Old index of species");
    const { revision } = await call("task.get", { task: old });
    await call("task.delete", { tasks: [old] }, revision);
    await sweep.submitReview("Guide.md");
  }

  const sweepSize = async (sz: (typeof CENTRE_SIZES)[number]) => {
    await setSize(sz.width, sz.height, sz.touch);

    const recordDialog = async (
      page: string,
      owner: string,
      open: () => Promise<unknown>,
      readySel: string,
      measureSels: readonly string[],
      extraWait?: () => Promise<unknown>,
    ) => {
      await clear();
      await open();
      await hand.until(page + " opens", (sel: string) => {
        const list = [...document.querySelectorAll<HTMLElement>(sel)].filter(el => el.getBoundingClientRect().width >= 20);
        return list.length > 0 && !document.querySelector(".orbit-loading-state");
      }, readySel);
      if (extraWait) await extraWait();
      await rest();
      if (shotsDir && sz.name === "1100x800") await hand.picture(page.replaceAll("/", "-") + "-" + sz.name).catch(() => {});
      measured.push({
        page,
        size: sz.name,
        owner,
        measure: await measureSelector(page, measureSels, "dialog", sz.width, sz.height),
      });
    };

    const recordPage = async (
      page: string,
      owner: string,
      open: () => Promise<unknown>,
      measureSels: readonly string[] = [".workspace-leaf.mod-active .orbit-view .orbit-page", ".orbit-view .orbit-page"],
      extraWait?: () => Promise<unknown>,
    ) => {
      await clear();
      await open();
      await hand.until(page + " stands", (sels: readonly string[]) => {
        for (const sel of sels) {
          const list = [...document.querySelectorAll<HTMLElement>(sel)].filter(el => {
            const r = el.getBoundingClientRect();
            return r.width >= 80 && r.height >= 80;
          });
          if (list.length > 0 && !document.querySelector(".orbit-loading-state")) return true;
        }
        return false;
      }, measureSels);
      if (extraWait) await extraWait();
      await rest();
      if (shotsDir && sz.name === "1100x800") await hand.picture(page.replaceAll("/", "-") + "-" + sz.name).catch(() => {});
      measured.push({
        page,
        size: sz.name,
        owner,
        measure: await measureSelector(page, measureSels, "page", sz.width, sz.height),
      });
    };

    await recordDialog("dialog/task", "work", () => call("detail.open", { item: plates }), ".orbit-dialog", [".orbit-dialog"]);
    await recordDialog("dialog/task-plain", "work", () => call("detail.open", { item: filter }), ".orbit-dialog", [".orbit-dialog"]);
    await recordDialog("dialog/new-task", "work", () => execCommand("orbit:task.new"), ".orbit-dialog", [".orbit-dialog"]);
    await recordDialog("dialog/decision", "work", () => call("detail.open", { item: paper }), ".orbit-dialog", [".orbit-dialog"]);
    await recordDialog(
      "dialog/comment",
      "talk",
      () => call("comment.open", { thread: commentThread }),
      ".orbit-dialog",
      [".orbit-dialog"],
      () => hand.until("comment entries shown", () => document.querySelectorAll(".orbit-dialog [data-entry]").length >= 1),
    );

    if (await hasCommand("orbit:editor.open-drafts")) {
      await recordDialog(
        "dialog/drafts",
        "content",
        () => execCommand("orbit:editor.open-drafts"),
        ".orbit-dialog",
        [".orbit-dialog"],
        () => hand.until("drafts dialog settled", () => Boolean(
          document.querySelector(".orbit-dialog .orbit-empty-state, .orbit-dialog .orbit-list"),
        )),
      );
    } else {
      skipped.push({ page: "dialog/drafts", size: sz.name, reason: "command orbit:editor.open-drafts unavailable" });
    }

    assert.ok(await hasCommand("orbit:export.open"), `missing command orbit:export.open at ${sz.name}`);
    const pdf = await hand.run(() => (window as any).app.plugins.plugins.orbit.exportModule.canPrint);
    assert.ok(pdf || sz.touch, "desktop PDF preview unavailable");
    const preview = pdf
      ? ".orbit-dialog:has(.orbit-export-page :is(canvas, iframe.orbit-export-frame))"
      : ".orbit-dialog:has(.orbit-export-sheet)";
    await recordDialog(
      pdf ? "dialog/export-pdf" : "dialog/export-pdf-unavailable",
      "content",
      async () => {
        await ensureGuideActive();
        await call("export.open", { path: "Guide.md", format: "pdf" });
      },
      preview, [preview],
      pdf ? undefined : async () => {
        await hand.press("export options", "Options");
        await hand.until("mobile PDF requirement explained", () =>
          document.querySelector<HTMLElement>(".orbit-dialog")?.innerText.includes("1.16"));
        await hand.press("export preview", "Preview");
        await hand.until("export sheet returns", () => document.querySelector(".orbit-dialog .orbit-export-sheet"));
      },
    );
    console.log(`PDF ${sz.name}: ${pdf ? "preview measured" : "mobile print unavailable; explanation measured"}`);

    if (await hasCommand("orbit:export.run-word")) {
      await recordDialog(
        "dialog/export-word",
        "content",
        async () => {
          await ensureGuideActive();
          await execCommand("orbit:export.run-word");
        },
        ".orbit-dialog:has(.orbit-export-sheet)",
        [".orbit-dialog:has(.orbit-export-sheet)"],
        () => hand.until("word summary settled", () => Boolean(
          document.querySelector(".orbit-dialog .orbit-export-sheet")
          && !document.querySelector(".orbit-dialog .orbit-loading-state"),
        )),
      );
    } else {
      skipped.push({ page: "dialog/export-word", size: sz.name, reason: "command orbit:export.run-word unavailable" });
    }

    const waitText = (label: string, text: string) => hand.until(
      label,
      (needle: string) => [...document.querySelectorAll<HTMLElement>(".orbit-view .orbit-page")].some(el => {
        const r = el.getBoundingClientRect();
        return r.width >= 80 && r.height >= 80 && (el.innerText ?? "").includes(needle);
      }),
      text,
    );
    await recordPage("board/today", "work", () => call("board.open", { view: { layout: "today" } }), undefined, () => hand.until("board/today settled", () => [...document.querySelectorAll<HTMLElement>(".orbit-view .orbit-page")].some(el => {
      const r = el.getBoundingClientRect();
      const txt = el.innerText ?? "";
      return r.width >= 80 && r.height >= 80 && (txt.includes("Draw the tide chart again") || txt.includes("Nothing for today"));
    })));
    await recordPage("board/list", "work", () => call("board.open", { view: { layout: "list" } }), undefined, () => waitText("board/list rows loaded", "Draw the tide chart again"));
    await recordPage("board/columns", "work", () => call("board.open", { view: { layout: "columns" } }), undefined, () => waitText("board/columns rows loaded", "Draw the tide chart again"));
    await recordPage("board/table", "work", () => call("board.open", { view: { layout: "table" } }), undefined, () => waitText("board/table rows loaded", "Draw the tide chart again"));
    if (sweep) await sweep.more(sz, { rest, clear, ensureGuideActive, hasCommand, execCommand });

    if (await hasCommand("orbit:graph.open")) {
      await recordPage("board/causes", "work", () => execCommand("orbit:graph.open"));
    } else {
      skipped.push({ page: "board/causes", size: sz.name, reason: "command orbit:graph.open not registered" });
    }

    await recordPage("decisions", "work", () => execCommand("orbit:decision.open"), undefined, () => waitText("decisions rows loaded", "Which paper for the cover"));
    await recordPage("inbox", "talk", () => execCommand("orbit:inbox.open"), [
      ".workspace-leaf.mod-active .orbit-view .orbit-page",
      ".workspace-split.mod-right-split .orbit-view .orbit-page",
      ".orbit-view .orbit-page",
    ], () => waitText("inbox rows loaded", "Draw the tide chart again"));
    await recordPage("identity", "talk", () => execCommand("orbit:identity.open"));

    const optionalPages: readonly { page: string; owner: string; commands: readonly string[] }[] = [
      { page: "message-board", owner: "talk", commands: ["orbit:message.open"] },
      { page: "activity", owner: "talk", commands: ["orbit:activity.open"] },
      { page: "calendar", owner: "work", commands: ["orbit:calendar.open"] },
      { page: "statistics", owner: "work", commands: ["orbit:metrics.open"] },
      { page: "agents", owner: "agent", commands: ["orbit:alphaino.open"] },
    ];
    for (const opt of optionalPages) {
      let matched: string | null = null;
      for (const cmd of opt.commands) {
        if (await hasCommand(cmd)) {
          matched = cmd;
          break;
        }
      }
      if (matched) {
        await recordPage(opt.page, opt.owner, () => execCommand(matched!));
      } else {
        skipped.push({ page: opt.page, size: sz.name, reason: "none of " + opt.commands.join(", ") + " registered" });
      }
    }

    await clear();
    await call("config.open", {});
    await hand.until("settings home stands", () => {
      const box = document.querySelector<HTMLElement>(".modal-container .vertical-tab-content");
      return Boolean(box && box.getBoundingClientRect().width >= 80 && box.querySelector(".setting-item"));
    });
    await rest();
    if (shotsDir && sz.name === "1100x800") await hand.picture("settings-home-" + sz.name).catch(() => {});
    measured.push({
      page: "settings",
      size: sz.name,
      owner: "ui",
      measure: await measureSelector("settings", [".modal-container .vertical-tab-content", ".modal-container .modal-content"], "page", sz.width, sz.height),
    });

    const activeSettingsPages: string[] = await hand.run(() => {
      const app = (window as any).app;
      const tabs: any[] = app.setting?.pluginTabs ?? [];
      const orbitTab = tabs.find(t => t.id === "orbit") ?? tabs.find(t => t.plugin?.manifest?.id === "orbit");
      if (!orbitTab || typeof orbitTab.getSettingDefinitions !== "function") return [];
      const defs = orbitTab.getSettingDefinitions() as any[];
      const ids: string[] = [];
      for (const group of defs) {
        for (const item of group.items ?? []) {
          if (item?.type === "page" && typeof item.id === "string") ids.push(item.id);
        }
      }
      return ids;
    });

    for (const pageId of activeSettingsPages) {
      await call("config.open", { page: pageId });
      await hand.until("settings/" + pageId + " stands", () => {
        const box = document.querySelector<HTMLElement>(".modal-container .vertical-tab-content");
        return Boolean(box && box.getBoundingClientRect().width >= 80 && box.querySelector(".setting-item"));
      });
      await rest();
      if (shotsDir && sz.name === "1100x800") await hand.picture("settings-" + pageId + "-" + sz.name).catch(() => {});
      measured.push({
        page: "settings/" + pageId,
        size: sz.name,
        owner: SETTINGS_OWNERS[pageId] ?? "ui",
        measure: await measureSelector("settings/" + pageId, [".modal-container .vertical-tab-content", ".modal-container .modal-content"], "page", sz.width, sz.height),
      });
    }

    const solo = await hand.run(() => (window as any).app.plugins.plugins.orbit.running.orbit.me.workspace.kind === "solo");
    for (const expectedId of Object.keys(SETTINGS_OWNERS)) {
      if (activeSettingsPages.includes(expectedId)) continue;
      if (expectedId === "team" && solo) {
        console.log(`settings/team ${sz.name}: solo profile; team page checked by test/modules/guard/found-team.app.check.ts`);
        continue;
      }
      skipped.push({ page: "settings/" + expectedId, size: sz.name, reason: "page not populated in current build" });
    }
  };

  await sweepSize(CENTRE_SIZES[0]);
  await setSize(390, 844, true);
  const phoneFirst = await hand.run(() => Boolean(document.querySelector(".orbit-dialog")));
  if (phoneFirst) {
    await rest();
    measured.push({
      page: "first-page",
      size: "390x844",
      owner: "ui",
      measure: await measureSelector("first-page", [".orbit-dialog"], "dialog", 390, 844),
    });
    await pastFirstPage(hand);
  } else {
    await setSize(390, 844, true);
  }
  await sweepSize(CENTRE_SIZES[1]);

  const baselineAll = JSON.parse(
    readFileSync(new URL("./centre-baseline.json", import.meta.url), "utf8"),
  ) as BaselineEntry[];
  const appBaseline = baselineAll.filter(entry => !entry.page.startsWith("gallery/"));
  for (const skip of skipped) {
    const message = `${skip.page} ${skip.size}: ${skip.reason}`;
    if (skip.size === CENTRE_SIZES[0].name) failureIssues.push("missing desktop entry " + message);
    else console.log("SKIP " + message);
  }
  sweep?.verify();
  assert.equal(failureIssues.length, 0, failureIssues.join("\n"));
  const diff = checkBaseline(measured, appBaseline);
  assert.ok(
    diff.regressions.length === 0 && diff.improvements.length === 0 && diff.unreasoned.length === 0,
    "App one-centre check failed against Obsidian/orbit/test/ui/centre-baseline.json:\n" + formatBaselineDiff(diff),
  );
  console.log(
    "centre.app.check: " + String(measured.length) + " app surfaces checked ("
    + String(measured.filter(m => m.measure.excesses.length > 0).length) + " baselined over limit, "
    + String(skipped.length) + " unwired/skipped)",
  );
} catch (error) {
  await hand.failure("app pages", error);
  throw error;
} finally {
  await session.close();
}
