import assert from "node:assert/strict";
import { join } from "node:path";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, pastFirstPage } from "../../e2e/hand.ts";

const session = await openOrbitApp({ name: "guard-versions", deadlineMs: 155_000, seedFiles: {
  "Notes/Keep.md": "start\r\n", "Archive/X.md": "unchanged", "Notes/Excluded.md": "mine",
} });
const hand = new Hand((method, params) => session.host.cdp!.send(method, params), process.argv[2] && join(process.argv[2], "versions-"));
try {
  await session.launch({ enableOrbit: true });
  await pastFirstPage(hand);
  assert.deepEqual(await hand.run(async () => {
    const { app } = window as any, plugin = app.plugins.plugins.orbit, { orbit } = plugin.running;
    const write = (path: string) => plugin.pages.service.turn(path, { is: "orbit", module: "docmodel", by: { person: orbit.person } },
      () => ({ write: "changed", then: (ok: boolean) => ok }), new AbortController().signal);
    const kept = await write("Notes/Keep.md");
    await orbit.me.call(orbit.named("config.update"), { for: "device", set: { "document.excluded-folders": ["Notes"] } });
    await orbit.still();
    const refused = [];
    for (const path of ["Archive/X.md", "Notes/Excluded.md"]) {
      try { await write(path); } catch (error: any) { refused.push(error.code); }
    }
    await orbit.me.call(orbit.named("config.update"), { for: "device", set: { "document.excluded-folders": null } });
    return [kept, ...refused, await app.vault.adapter.read("Archive/X.md"), await app.vault.adapter.read("Notes/Excluded.md")];
  }), [true, "forbidden", "forbidden", "unchanged", "mine"]);
  for (const zh of [false, true]) {
    if (zh) {
      await hand.run(() => { localStorage.setItem("language", "zh"); });
      await session.relaunch();
      await pastFirstPage(hand);
      assert.deepEqual(await hand.run(async () => {
        const { app } = window as any, { orbit } = app.plugins.plugins.orbit.running;
        const call = async (name: string, input = {}) => (await orbit.me.call(orbit.named("guard." + name), input, { press: orbit.press() })).out;
        const { id } = (await call("list-versions")).versions.find((v: any) => v.path === "Notes/Keep.md");
        const { text } = await call("show-version", { id });
        await call("restore-version", { id });
        const current = (await call("list-versions")).versions.find((v: any) => v.reason === "restore");
        return [text, await app.vault.adapter.read("Notes/Keep.md"), (await call("show-version", { id: current.id })).text];
      }), ["start\r\n", "start\r\n", "changed"]);
    }
    await hand.run(async () => {
      const { app } = window as any, { orbit } = app.plugins.plugins.orbit.running;
      app.vault.setConfig("settingsPopoutWindow", false);
      await orbit.me.call(orbit.named("config.open"), { page: "files", setting: "document.excluded-folders" });
    });
    await hand.until("folder list", () => document.body.innerText.includes("Templates"));
    for (const dark of [false, true]) {
      await hand.run(dark => (window as any).app.changeTheme(dark ? "obsidian" : "moonstone"), dark);
      await hand.until("settled", () => !document.getAnimations().some(animation => animation.playState === "running" && animation.effect?.getTiming().iterations !== Infinity));
      await hand.picture((zh ? "zh" : "en") + (dark ? "-dark" : "-light"));
    }
  }
  assert.equal(session.host.consoleErrors.length, 0, session.host.consoleErrors.slice(0, 3).join("\n"));
} catch (error) {
  await hand.picture("failed");
  throw error;
} finally {
  const clean = await session.close();
  assert.ok(clean.allPidsGone && clean.dirGone && clean.allPortsClosed);
}
