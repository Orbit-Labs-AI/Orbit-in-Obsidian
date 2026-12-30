// Version guard in the real Obsidian: node test/modules/guard/versions.app.check.ts [solo|team] [folder for pictures]
import { appCheckArgs } from "../../kit/app-parts.ts";
import assert from "node:assert/strict";
import { join } from "node:path";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, pastFirstPage } from "../../e2e/hand.ts";

export const appParts = ["solo", "team"] as const;
const { part, shots: pictures } = appCheckArgs(appParts), team = part === "team";
const note = process.platform === "win32" ? "Notes/Keep.md" : "Notes/Why?.md";
const changed = "---\r\nstatus: ready\r\n---\r\nstart\r\n";
const session = await openOrbitApp({ name: team ? "guard-versions-team" : "guard-versions", deadlineMs: 155_000, seedFiles: {
  ...(team && { "Collaboration/team/marker.json": "{}" }),
  [note]: "start\r\n", "Archive/X.md": "unchanged", "Notes/Excluded.md": "mine",
} });
const hand = new Hand((method, params) => session.host.cdp!.send(method, params), pictures && join(pictures, team ? "versions-team-" : "versions-"));
try {
  await session.launch({ enableOrbit: true });
  await pastFirstPage(hand);
  if (team) {
    await hand.until("the guard runs", () => (window as any).app.plugins.plugins.orbit.running.orbit.parts()
      .some((part: { id: string; state: string }) => part.id === "guard" && part.state === "running"));
    await hand.run(async () => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      await orbit.part("orbit").start();
      await orbit.still();
      const status = await orbit.me.call(orbit.named("guard.team-status"), {});
      if (status.out?.verified !== true) await orbit.me.call(orbit.named("guard.begin-team"), { folder: "" }, { press: orbit.press() });
      await orbit.still();
    });
    await hand.until("the maintainer is verified", () => (window as any).app.plugins.plugins.orbit.running.orbit.me.role() === "maintainer");
  }
  assert.deepEqual(await hand.run(async (note, team) => {
    const { app } = window as any, plugin = app.plugins.plugins.orbit, { orbit } = plugin.running;
    if (team) await orbit.me.call(orbit.named("config.update"), { for: "team", set: { "guard.private-folder": "" } });
    await orbit.still();
    const write = (path: string) => plugin.pages.service.turn(path, { is: "orbit", module: "property", by: { person: orbit.person } },
      ({ raw }: { raw: string }) => ({ write: "---\r\nstatus: ready\r\n---\r\n" + raw, then: (ok: boolean) => ok }), new AbortController().signal);
    const kept = await write(note);
    const { file } = (await orbit.me.call(orbit.named("document.ensure-key"), { path: note })).out;
    if (!team) await orbit.me.call(orbit.named("comment.create"), { on: { item: file }, text: "A reason" });
    await orbit.me.call(orbit.named("config.update"), { for: "device", set: { "document.excluded-folders": ["Notes"] } });
    await orbit.still();
    const refused = [];
    for (const path of ["Archive/X.md", "Notes/Excluded.md"]) {
      try { await write(path); } catch (error: any) { refused.push(error.code); }
    }
    await orbit.me.call(orbit.named("config.update"), { for: "device", set: { "document.excluded-folders": null } });
    return [orbit.me.workspace.kind, kept, await app.vault.adapter.read(note), ...refused, await app.vault.adapter.read("Archive/X.md"), await app.vault.adapter.read("Notes/Excluded.md")];
  }, note, team), [team ? "team" : "solo", true, changed, "forbidden", "forbidden", "unchanged", "mine"]);
  for (const zh of [false, true]) {
    if (zh) {
      await hand.run(() => { localStorage.setItem("language", "zh"); });
      await session.relaunch();
      await pastFirstPage(hand);
      assert.deepEqual(await hand.run(async note => {
        const { app } = window as any, { orbit } = app.plugins.plugins.orbit.running;
        const call = async (name: string, input = {}) => (await orbit.me.call(orbit.named("guard." + name), input, { press: orbit.press() })).out;
        const { id } = (await call("list-versions")).versions.find((v: any) => v.path === note);
        const { text } = await call("show-version", { id });
        await call("restore-version", { id });
        const current = (await call("list-versions")).versions.find((v: any) => v.reason === "restore");
        return [text, await app.vault.adapter.read(note), (await call("show-version", { id: current.id })).text];
      }, note), ["start\r\n", "start\r\n", changed]);
    }
    await hand.run(async () => {
      const { app } = window as any, { orbit } = app.plugins.plugins.orbit.running;
      await orbit.me.call(orbit.named("config.open"), { page: "files", setting: "document.excluded-folders" });
    });
    await hand.until("folder list", () => Array.from(document.querySelectorAll<HTMLElement>(".orbit-settings-row"))
      .some(row => row.getClientRects().length > 0 && row.innerText.includes("Templates")));
    for (const dark of [false, true]) {
      await hand.run(dark => (window as any).app.changeTheme(dark ? "obsidian" : "moonstone"), dark);
      await hand.until("settled", () => !document.getAnimations().some(animation => animation.playState === "running" && animation.effect?.getTiming().iterations !== Infinity));
      await hand.picture((zh ? "zh" : "en") + (dark ? "-dark" : "-light"));
    }
  }
  assert.equal(session.host.consoleErrors.length, 0, session.host.consoleErrors.slice(0, 3).join("\n"));
  console.log("✔ guard versions: kept, shown, restored and excluded");
} catch (error) {
  await hand.picture("failed");
  throw error;
} finally {
  const clean = await session.close();
  assert.ok(clean.allPidsGone && clean.dirGone && clean.allPortsClosed);
}
