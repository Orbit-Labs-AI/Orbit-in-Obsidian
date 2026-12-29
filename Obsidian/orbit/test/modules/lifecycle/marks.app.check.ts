import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { openOrbitApp, type OrbitAppSession } from "../../e2e/app.ts";
import { pastFirstPage } from "../../e2e/hand.ts";

const PNG_1X1 = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2WQAAAAASUVORK5CYII=", "base64");
const shots = process.env["ORBIT_SHOTS"] || process.env["ORBIT_GATE_OUT"];
const sleep = (ms: number) => new Promise(done => setTimeout(done, ms));

const INDEX_BODY = [
  "# Link status check",
  "",
  "Archived wiki: [[Old]]",
  "",
  "Archived markdown: [Old note](Plans/Old.md)",
  "",
  "Deleted wiki: [[Gone]]",
  "",
  "Reference image: ![Chart][chart-ref]",
  "",
  "HTML image: <img src=\"media/banner.png\">",
  "",
  "Live link: [[Live]]",
  "",
  "Inline code stays unmarked: `[[Old]]` and `[[Gone]]`",
  "",
  "```markdown",
  "[[Old]]",
  "[Old note](Plans/Old.md)",
  "[[Gone]]",
  "```",
  "",
  "[chart-ref]: media/chart.png",
  "",
].join("\n");

const CANVAS_BODY = JSON.stringify({
  nodes: [
    { id: "n1", type: "file", file: "media/canvas-pic.png", x: 0, y: 0, width: 200, height: 100 },
    { id: "n2", type: "text", text: "Canvas ref ![r][c]\n\n[c]: media/canvas-ref.png", x: 240, y: 0, width: 200, height: 100 },
  ],
  edges: [],
});

interface BadgeRow {
  readonly id: string;
  readonly tone: string;
  readonly text: string;
}

const readBadges = (session: OrbitAppSession): Promise<readonly BadgeRow[]> =>
  session.host.eval(() =>
    [...document.querySelectorAll<HTMLElement>('span.orbit-note-mark-badge[data-orbit-mark-owner="lifecycle.link-marks"]')]
      .map(el => ({
        id: el.dataset["orbitMarkId"] ?? "",
        tone: el.dataset["orbitTone"] ?? "",
        text: el.innerText.trim(),
      })),
  );

const call = (session: OrbitAppSession, op: string, input: unknown) =>
  session.host.eval(async (id: string, body: unknown) => {
    const { orbit } = (window as any).app.plugins.plugins.orbit.running;
    return (await orbit.me.call(orbit.named(id), body)).out;
  }, op, input);

async function until<T>(label: string, probe: () => Promise<T>, holds: (v: T) => boolean, limitMs = 10_000): Promise<T> {
  let latest = await probe();
  for (const end = Date.now() + limitMs; !holds(latest) && Date.now() < end; latest = await probe()) await sleep(50);
  assert.ok(holds(latest), `${label}: ${JSON.stringify(latest)}`);
  return latest;
}

async function picture(session: OrbitAppSession, name: string): Promise<void> {
  if (!shots) return;
  await mkdir(shots, { recursive: true });
  const { data } = await session.host.cdp!.send("Page.captureScreenshot", { format: "png" }) as { data: string };
  await writeFile(join(shots, `${name}.png`), Buffer.from(data, "base64"));
}

const session = await openOrbitApp({
  name: "lifecycle-marks",
  deadlineMs: 170_000,
  seedFiles: {
    "Index.md": INDEX_BODY,
    "Plans/Old.md": "# Old\n",
    "Plans/Gone.md": "# Gone\n",
    "Live.md": "# Live\n",
    "Empty.md": "",
    "Board.canvas": CANVAS_BODY,
    "media/chart.png": PNG_1X1,
    "media/banner.png": PNG_1X1,
    "media/canvas-pic.png": PNG_1X1,
    "media/canvas-ref.png": PNG_1X1,
  },
});

try {
  await session.launch({ enableOrbit: true });
  await until("Orbit running", () => session.host.eval(() => Boolean((window as any).app.plugins.plugins.orbit?.running)), Boolean, 20_000);
  await pastFirstPage(session);

  const linkSnapshot = await until(
    "vault.links complete with reference, HTML and canvas links",
    () => session.host.eval(() => {
      const links = (window as any).app.plugins.plugins.orbit?.services?.links?.service;
      if (!links) return null;
      return {
        complete: links.complete,
        chart: links.usedBy("media/chart.png"),
        banner: links.usedBy("media/banner.png"),
        canvasPic: links.usedBy("media/canvas-pic.png"),
        canvasRef: links.usedBy("media/canvas-ref.png"),
        oldUsedBy: links.usedBy("Plans/Old.md"),
        resolvedHasEmpty: Object.prototype.hasOwnProperty.call((window as any).app.metadataCache.resolvedLinks, "Empty.md"),
      };
    }),
    v => Boolean(v && v.complete && v.chart.includes("Index.md") && v.banner.includes("Index.md") && v.canvasPic.includes("Board.canvas") && v.canvasRef.includes("Board.canvas") && v.oldUsedBy.includes("Index.md")),
    15_000,
  );

  await call(session, "document.ensure-key", { path: "Plans/Old.md" });
  await call(session, "document.ensure-key", { path: "Plans/Gone.md" });
  const archivePreview = await call(session, "lifecycle.impact", { path: "Plans/Old.md", action: "archive" });
  const archiveMove = await call(session, "lifecycle.archive", { path: "Plans/Old.md", stamp: archivePreview.stamp }) as { tickets: readonly string[] };
  await until(
    "archived note and sync hold settled before delete",
    () => session.host.eval(async (ticket: string) => {
      const { app } = window as any;
      const { orbit } = app.plugins.plugins.orbit.running;
      const outcome = (await orbit.me.call(orbit.named("lifecycle.result"), { ticket })).out as { state: string };
      const sync = (await orbit.me.call(orbit.named("sync.settle"), {})).out as { settled: boolean };
      return {
        archivedExists: Boolean(app.vault.getFileByPath("Archive/Plans/Old.md")),
        oldGone: !app.vault.getFileByPath("Plans/Old.md"),
        state: outcome.state,
        settled: sync.settled,
      };
    }, archiveMove.tickets[0]!),
    v => v.archivedExists && v.oldGone && v.state === "applied" && v.settled,
    10_000,
  );
  const delPreview = await call(session, "lifecycle.impact", { path: "Plans/Gone.md", action: "delete" });
  await call(session, "lifecycle.delete", { path: "Plans/Gone.md", stamp: delPreview.stamp });

  await until(
    "archived and deleted files settled on disk",
    () => session.host.eval(() => {
      const { vault } = (window as any).app;
      return {
        archivedExists: Boolean(vault.getFileByPath("Archive/Plans/Old.md")),
        oldGone: !vault.getFileByPath("Plans/Old.md"),
        goneDeleted: !vault.getFileByPath("Plans/Gone.md"),
      };
    }),
    v => v.archivedExists && v.oldGone && v.goneDeleted,
    10_000,
  );

  await session.host.eval(async () => {
    await (window as any).app.workspace.openLinkText("Index.md", "", false);
  });
  await session.host.cdp!.send("Emulation.setDeviceMetricsOverride", { width: 1100, height: 800, deviceScaleFactor: 1, mobile: false });

  const shown = await until(
    "live preview link-marks badges (2 archived + 1 deleted, code blocks unmarked)",
    () => readBadges(session),
    rows => rows.length === 3
      && rows.filter(r => r.tone === "muted").length === 2
      && rows.filter(r => r.tone === "warn").length === 1,
    10_000,
  );
  await picture(session, "marks-live");

  const codeMarks = await session.host.eval(() =>
    [...document.querySelectorAll<HTMLElement>('.HyperMD-codeblock [data-orbit-mark-owner="lifecycle.link-marks"], .cm-inline-code[data-orbit-mark-owner="lifecycle.link-marks"]')].length,
  );
  assert.equal(codeMarks, 0, "code blocks and inline code must never carry link-state marks");

  const startedAt = Date.now();
  await session.host.eval(async () => {
    const { vault } = (window as any).app;
    const archived = vault.getFileByPath("Archive/Plans/Old.md");
    if (archived) await vault.rename(archived, "Plans/Old.md");
    await vault.create("Plans/Gone.md", "# Gone returned\n");
  });

  await until("marks clear after notes return", () => readBadges(session), rows => rows.length === 0, 5_000);
  const elapsedMs = Date.now() - startedAt;
  assert.ok(elapsedMs < 1_500, `expected marks to clear quickly after return, took ${elapsedMs}ms`);
  await picture(session, "marks-cleared");

  console.log(JSON.stringify({ linkSnapshot, shown, elapsedMs }));
  assert.equal(session.host.consoleErrors.length, 0, session.host.consoleErrors.slice(0, 3).join("\n"));
} catch (error) {
  if (session.host.cdp) await picture(session, "marks-failed");
  throw error;
} finally {
  const cleanup = await session.close();
  assert.ok(cleanup.dirGone && cleanup.allPidsGone);
}
