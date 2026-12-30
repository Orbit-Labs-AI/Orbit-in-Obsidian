import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { openOrbitApp, type OrbitAppSession } from "../../e2e/app.ts";
import { pastFirstPage } from "../../e2e/hand.ts";
import { startOrbitTeam, type GuardCall } from "../../kit/two-host/team-guard.ts";

const PNG_1X1 = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2WQAAAAASUVORK5CYII=", "base64");
const shots = process.env["ORBIT_SHOTS"] || process.env["ORBIT_GATE_OUT"];
const sleep = (ms: number) => new Promise(done => setTimeout(done, ms));

const TARGET_BODY = [
  "# Target note",
  "",
  "Exclusive: ![[Attachments/exclusive.png]]",
  "Property: ![[Attachments/prop.png]]",
  "Reference: ![[Attachments/ref.png]]",
  "HTML: ![[Attachments/html.png]]",
  "Canvas: ![[Attachments/canvas.png]]",
  "Private-used: ![[Attachments/private-used.png]]",
  "",
].join("\n");

const PROP_BODY = [
  "---",
  'cover: "[[Attachments/prop.png]]"',
  "---",
  "# Uses via property",
  "",
].join("\n");

const REF_BODY = [
  "# Uses via reference",
  "",
  "![chart][c]",
  "",
  "[c]: Attachments/ref.png",
  "",
].join("\n");

const HTML_BODY = [
  "# Uses via HTML",
  "",
  '<img src="Attachments/html.png">',
  "",
].join("\n");

const CANVAS_BODY = JSON.stringify({
  nodes: [
    { id: "n1", type: "file", file: "Attachments/canvas.png", x: 0, y: 0, width: 200, height: 100 },
  ],
  edges: [],
});

function buildManifest400(): string {
  const realNames = [
    "exclusive.png",
    "prop.png",
    "ref.png",
    "html.png",
    "canvas.png",
    "private-used.png",
  ];
  const assets: Record<string, unknown>[] = realNames.map((name, idx) => ({
    path: "Attachments/" + name,
    bytes: PNG_1X1.length,
    original_names: [name],
    related_notes: ["Plans/Target.md"],
    custom_row: { seq: idx, keep: true, tag: name },
  }));
  for (let i = realNames.length; i < 400; i++) {
    const num = String(i).padStart(3, "0");
    const name = `item-${num}.png`;
    assets.push({
      path: "Attachments/" + name,
      bytes: PNG_1X1.length,
      original_names: [name],
      related_notes: [],
      custom_row: { seq: i, keep: true, tag: name },
    });
  }
  return JSON.stringify({
    schema: 1,
    custom_top: { team: "alpha", keepMe: [1, 2, 3] },
    assets,
  }, null, 2) + "\n";
}

const call = (session: OrbitAppSession, op: string, input: unknown, pressed = false) =>
  session.host.eval(async (id: string, body: unknown, withPress: boolean) => {
    const { orbit } = (window as any).app.plugins.plugins.orbit.running;
    const opts = withPress ? { press: orbit.press() } : undefined;
    return (await orbit.me.call(orbit.named(id), body, opts)).out;
  }, op, input, pressed);

async function until<T>(label: string, probe: () => Promise<T>, holds: (v: T) => boolean, limitMs = 15_000): Promise<T> {
  let latest = await probe();
  for (const end = Date.now() + limitMs; !holds(latest) && Date.now() < end; latest = await probe()) await sleep(80);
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
  name: "lifecycle-attachments",
  deadlineMs: 170_000,
  seedFiles: {
    "Tools/obsidian/sync.json": "{}",
    "Plans/Target.md": TARGET_BODY,
    "Other/Props.md": PROP_BODY,
    "Other/Ref.md": REF_BODY,
    "Other/Html.md": HTML_BODY,
    "Private/Secret.md": "# Secret\n\n![[Attachments/private-used.png]]\n",
    "Board.canvas": CANVAS_BODY,
    "Attachments/exclusive.png": PNG_1X1,
    "Attachments/prop.png": PNG_1X1,
    "Attachments/ref.png": PNG_1X1,
    "Attachments/html.png": PNG_1X1,
    "Attachments/canvas.png": PNG_1X1,
    "Attachments/private-used.png": PNG_1X1,
    "Attachments/item-042.png": PNG_1X1,
    "Attachments/manifest.json": buildManifest400(),
  },
});

const run = promisify(execFile);
const env = { PATH: process.env.PATH, HOME: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_TERMINAL_PROMPT: "0" };
const git = async (cwd: string, ...args: string[]) => (await run("git", args, { cwd, env, timeout: 15_000 })).stdout.trim();
const tmp = await mkdtemp(join(process.env.ORBIT_E2E_TMP ?? tmpdir(), "orbit-attachments-"));
const server = join(tmp, "server.git");
await git(tmp, "init", "-q", "--bare", "-b", "main", server);
await git(session.vault, "init", "-q", "-b", "main");
for (const [key, value] of [["user.name", "Ann"], ["user.email", "ann@example.invalid"], ["commit.gpgSign", "false"], ["core.autocrlf", "false"], ["core.hooksPath", ".git/hooks"]]) await git(session.vault, "config", key!, value!);
await git(session.vault, "add", "-A", "--", ".", ":(exclude).obsidian");
await git(session.vault, "commit", "-qm", "seed");
await git(session.vault, "remote", "add", "origin", server);
await git(session.vault, "push", "-q", "-u", "origin", "main");

try {
  await session.launch({ enableOrbit: true });
  await until(
    "Orbit running in team workspace",
    () => session.host.eval(() => (window as any).app.plugins.plugins.orbit?.running?.orbit?.me?.workspace?.kind ?? null),
    kind => kind === "team",
    20_000,
  );
  await pastFirstPage(session);
  await call(session, "config.update", { for: "device", set: { "sync.git": true } });
  await session.relaunch({ enableOrbit: true });
  await until(
    "Orbit running in team workspace after relaunch",
    () => session.host.eval(() => (window as any).app.plugins.plugins.orbit?.running?.orbit?.me?.workspace?.kind ?? null),
    kind => kind === "team",
    20_000,
  );
  await pastFirstPage(session);
  const teamCall: GuardCall = (operation, input = {}, press = false) =>
    session.host.eval(async (operation: string, input: Record<string, unknown>, withPress: boolean) => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      try {
        const res = await orbit.me.call(orbit.named(operation), input, withPress ? { press: orbit.press() } : {});
        return { ok: true, value: JSON.parse(JSON.stringify(res?.out ?? null)) };
      } catch (error: any) {
        return { ok: false, code: error?.code, error: error?.says?.en ? (error.code ?? "refused") + ": " + error.says.en : String(error?.message ?? error) };
      }
    }, operation, input, press);
  const founded = await startOrbitTeam(teamCall, { folder: "Private", canFound: true });
  assert.ok(founded.configured, JSON.stringify(founded));

  await call(session, "config.update", {
    for: "team",
    set: {
      "guard.private-folder": "Private",
      "lifecycle.attachment-lists": ["Attachments/manifest.json"],
    },
  }, true);

  const linksReady = await until(
    "vault.links complete with property, reference, HTML, canvas and private links",
    () => session.host.eval(() => {
      const links = (window as any).app.plugins.plugins.orbit?.services?.links?.service;
      if (!links) return null;
      return {
        complete: links.complete,
        exclusive: links.usedBy("Attachments/exclusive.png"),
        prop: links.usedBy("Attachments/prop.png"),
        ref: links.usedBy("Attachments/ref.png"),
        html: links.usedBy("Attachments/html.png"),
        canvas: links.usedBy("Attachments/canvas.png"),
        priv: links.usedBy("Attachments/private-used.png"),
      };
    }),
    v => Boolean(
      v
      && v.complete
      && v.exclusive.includes("Plans/Target.md")
      && v.prop.includes("Other/Props.md")
      && v.ref.includes("Other/Ref.md")
      && v.html.includes("Other/Html.md")
      && v.canvas.includes("Board.canvas")
      && v.priv.includes("Private/Secret.md"),
    ),
    20_000,
  );

  const settled = () => until(
    "Git sync settled",
    () => session.host.eval(async () => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      const { out } = await orbit.me.call(orbit.named("sync.now"), {});
      return out.phase;
    }),
    phase => phase === "settled",
    20_000,
  );
  // Whether Git ignores a file is known only after a round has covered it (core-169).
  await settled();
  const preview = await call(session, "lifecycle.impact", { path: "Plans/Target.md", action: "delete" }) as {
    stamp: string;
    attachments?: readonly { path: string; destination: string; stays: { en: string; zh: string } | null }[];
  };
  assert.ok(preview.attachments, "impact must include attachments when vault.links is complete");
  const byPath = new Map(preview.attachments.map(a => [a.path, a]));
  assert.equal(byPath.get("Attachments/exclusive.png")?.stays, null, "exclusive attachment must be eligible to delete");
  for (const kept of [
    "Attachments/prop.png",
    "Attachments/ref.png",
    "Attachments/html.png",
    "Attachments/canvas.png",
    "Attachments/private-used.png",
  ]) {
    const row = byPath.get(kept);
    assert.ok(row?.stays, `${kept} must stay`);
    assert.equal(row!.stays!.en.includes("Private") || row!.stays!.en.includes("Secret"), false, "stays reason must never leak private path");
  }

  await settled();
  await call(session, "lifecycle.delete", { path: "Plans/Target.md", stamp: preview.stamp });

  const afterDelete = await until(
    "target note and exclusive attachment trashed while non-exclusive attachments stay",
    () => session.host.eval(() => {
      const { vault } = (window as any).app;
      return {
        targetGone: !vault.getFileByPath("Plans/Target.md"),
        exclusiveGone: !vault.getFileByPath("Attachments/exclusive.png"),
        propKept: Boolean(vault.getFileByPath("Attachments/prop.png")),
        refKept: Boolean(vault.getFileByPath("Attachments/ref.png")),
        htmlKept: Boolean(vault.getFileByPath("Attachments/html.png")),
        canvasKept: Boolean(vault.getFileByPath("Attachments/canvas.png")),
        privKept: Boolean(vault.getFileByPath("Attachments/private-used.png")),
      };
    }),
    v => v.targetGone && v.exclusiveGone && v.propKept && v.refKept && v.htmlKept && v.canvasKept && v.privKept,
    15_000,
  );

  const afterDeleteManifest = await until(
    "400-row manifest drops deleted exclusive attachment and updates related_notes without leaking Private/Secret.md",
    () => session.host.eval(async () => {
      const { vault } = (window as any).app;
      const file = vault.getFileByPath("Attachments/manifest.json");
      if (!file) return null;
      const parsed = JSON.parse(await vault.read(file));
      const assets = parsed.assets as Record<string, unknown>[];
      return {
        count: assets.length,
        hasExclusive: assets.some(a => a["path"] === "Attachments/exclusive.png"),
        privRow: assets.find(a => a["path"] === "Attachments/private-used.png"),
        propRow: assets.find(a => a["path"] === "Attachments/prop.png"),
        customTop: parsed.custom_top,
      };
    }),
    v => Boolean(
      v
      && v.count === 399
      && !v.hasExclusive
      && Array.isArray(v.privRow?.["related_notes"])
      && (v.privRow!["related_notes"] as string[]).length === 0
      && Array.isArray(v.propRow?.["related_notes"])
      && (v.propRow!["related_notes"] as string[]).includes("Other/Props.md"),
    ),
    15_000,
  );
  assert.deepEqual(afterDeleteManifest!.customTop, { team: "alpha", keepMe: [1, 2, 3] });

  await session.host.eval(async () => {
    const { vault } = (window as any).app;
    const item = vault.getFileByPath("Attachments/item-042.png");
    if (item) await vault.rename(item, "Attachments/renamed-042.png");
  });

  const afterRenameManifest = await until(
    "400-row manifest follows rename, appends original_names, and keeps unknown row fields",
    () => session.host.eval(async () => {
      const { vault } = (window as any).app;
      const file = vault.getFileByPath("Attachments/manifest.json");
      if (!file) return null;
      const parsed = JSON.parse(await vault.read(file));
      const assets = parsed.assets as Record<string, unknown>[];
      const moved = assets.find(a => a["path"] === "Attachments/renamed-042.png");
      return {
        count: assets.length,
        moved,
        customTop: parsed.custom_top,
        allHaveCustom: assets.every(a => typeof (a["custom_row"] as { seq?: unknown } | undefined)?.seq === "number"),
      };
    }),
    v => Boolean(v && v.moved && v.allHaveCustom),
    15_000,
  );
  assert.equal(afterRenameManifest!.count, 399);
  assert.deepEqual(afterRenameManifest!.moved!["original_names"], ["item-042.png", "renamed-042.png"]);
  assert.deepEqual(afterRenameManifest!.moved!["custom_row"], { seq: 42, keep: true, tag: "item-042.png" });
  assert.deepEqual(afterRenameManifest!.customTop, { team: "alpha", keepMe: [1, 2, 3] });

  await picture(session, "attachments-verified");
  console.log(JSON.stringify({ linksReady, afterDelete, manifestCount: afterRenameManifest!.count }));
  assert.equal(session.host.consoleErrors.length, 0, session.host.consoleErrors.slice(0, 3).join("\n"));
} catch (error) {
  if (session.host.cdp) await picture(session, "attachments-failed");
  throw error;
} finally {
  const cleanup = await session.close();
  await rm(tmp, { recursive: true, force: true });
  assert.ok(cleanup.dirGone && cleanup.allPidsGone);
}
