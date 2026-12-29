import assert from "node:assert/strict";
import { join } from "node:path";
import { openOrbitApp } from "../../../e2e/app.ts";
import { Hand, pastFirstPage } from "../../../e2e/hand.ts";

const session = await openOrbitApp({ name: "system-build", seedFiles: { "Keep.md": "# Unchanged\n" }, deadlineMs: 140_000 });
const send = (method: string, args?: Record<string, unknown>) => session.host.cdp!.send(method, args);
const hand = new Hand(send as never, process.argv[2] && join(process.argv[2], "build-"));
try {
  await session.launch({ enableOrbit: true });
  await pastFirstPage(hand);
  const version = await hand.run(async () => {
    const app = (window as any).app, plugin = app.plugins.plugins.orbit;
    app.changeTheme("obsidian");
    app.vault.setConfig("settingsPopoutWindow", false);
    await plugin.ready;
    const { orbit } = plugin.running;
    await orbit.me.call(orbit.named("config.open"), { page: "maintenance" });
    return plugin.manifest.version;
  });
  await hand.until("the ready plugin clears the trying mark", () => !(window as any).app.loadLocalStorage("orbit:attempt"));
  await hand.press("versions", "Version and updates");
  await hand.until("no unverified release is offered", () => document.querySelector<HTMLElement>(".orbit-dialog")?.innerText.includes("Check for updates"));
  await send("Emulation.setDeviceMetricsOverride", { width: 360, height: 780, deviceScaleFactor: 1, mobile: false });
  await hand.until("the dialog fits", () => {
    const body = document.querySelector<HTMLElement>(".orbit-dialog-body"), rect = document.querySelector(".orbit-dialog")?.getBoundingClientRect();
    return body && rect && rect.left >= -1 && rect.right <= innerWidth + 1 && rect.bottom <= innerHeight + 1 && body.scrollWidth <= body.clientWidth + 1;
  });
  const words = await hand.run(() => document.querySelector<HTMLElement>(".orbit-dialog")!.innerText);
  assert.ok(words.includes(version));
  assert.doesNotMatch(words, /Restart|Release notes|Update guide|Copy update prompt|team|member/i);
  await hand.picture("unchecked");
  await hand.key("Escape", "Escape", 27);
  await hand.until("close with Escape", () => !document.querySelector(".orbit-dialog"));
  assert.equal(await hand.run(() => (window as any).app.vault.adapter.read("Keep.md")), "# Unchanged\n");
  assert.deepEqual(session.host.consoleErrors.slice(0, 3), []);
  console.log("system.release-announcements: boot mark cleared, running version only, no unverified actions, Escape at 360 px");
} catch (error) {
  await hand.picture("failure");
  console.log(await hand.run(() => document.body.innerText.slice(-700)));
  throw error;
} finally {
  const { dirGone, allPidsGone } = await session.close();
  assert.ok(dirGone && allPidsGone, "isolated vault and app removed");
}
