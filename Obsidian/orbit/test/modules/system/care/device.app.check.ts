import assert from "node:assert/strict";
import { join } from "node:path";
import { openOrbitApp } from "../../../e2e/app.ts";
import { Hand, pastFirstPage } from "../../../e2e/hand.ts";

const note = "# Unchanged\n";
const session = await openOrbitApp({ name: "system-care", seedFiles: { "Keep.md": note }, deadlineMs: 150_000 });
const send = (method: string, args?: Record<string, unknown>) => session.host.cdp!.send(method, args);
const hand = new Hand(send as never, process.argv[2] && join(process.argv[2], "care-"));
const says = (words: string) => document.querySelector<HTMLElement>(".orbit-dialog")?.innerText.includes(words);
const images = () => hand.run(async () => {
  const { orbit } = (window as any).app.plugins.plugins.orbit.running;
  return (await orbit.host.local.list("kernel")).filter((path: string) => path.startsWith("kernel/task.tasks.") && path.endsWith(".json"));
});
try {
  await session.launch({ enableOrbit: true });
  await pastFirstPage(hand);
  await hand.run(async () => {
    const app = (window as any).app, { orbit } = app.plugins.plugins.orbit.running;
    app.changeTheme("moonstone");
    app.vault.setConfig("settingsPopoutWindow", false);
    await orbit.me.call(orbit.named("task.create"), { title: "MARK private task" });
    await orbit.still();
    await orbit.store.saveNow();
    await orbit.me.call(orbit.named("config.open"), { page: "maintenance" });
  });
  const before = await images();
  assert.equal(before.length, 1);
  await hand.reach("Advanced", () => [...document.querySelectorAll<HTMLElement>(".setting-item-name")].find(node => node.innerText.trim() === "Advanced"));
  await hand.press("preview this device", "Review");
  await hand.until("the size of the current indexes", says, "bytes");
  assert.doesNotMatch(await hand.run(() => document.querySelector<HTMLElement>(".orbit-dialog")!.innerText), /MARK|team|member|git|kernel\//i);
  await hand.press("cancel", "Cancel");
  await hand.until("cancel returns to settings", () => !document.querySelector(".orbit-dialog"));
  assert.deepEqual(await images(), before);
  await hand.run(() => (window as any).app.setting.close());
  await send("Emulation.setDeviceMetricsOverride", { width: 360, height: 780, deviceScaleFactor: 1, mobile: false });
  await hand.run(() => (window as any).app.commands.executeCommandById("orbit:system.clean-device"));
  await hand.until("the rebuild command opens the same preview", says, "bytes");
  await hand.until("the dialog fits", () => {
    const body = document.querySelector<HTMLElement>(".orbit-dialog-body"), rect = document.querySelector(".orbit-dialog")?.getBoundingClientRect();
    return body && rect && rect.left >= -1 && rect.right <= innerWidth + 1 && rect.bottom <= innerHeight + 1 && body.scrollWidth <= body.clientWidth + 1;
  });
  await hand.picture("review");
  await hand.run(() => [...document.querySelectorAll<HTMLElement>(".orbit-dialog button")].find(b => b.innerText.trim() === "Rebuild caches")!.focus());
  await hand.key("Enter", "Enter", 13);
  await hand.until("the result reports what was read", says, "Rebuilt the local indexes");
  await hand.picture("done");
  const after = await images();
  assert.equal(after.length, 1);
  assert.notEqual(after[0], before[0]);
  assert.equal(await hand.run(() => (window as any).app.vault.adapter.read("Keep.md")), note);
  assert.deepEqual(session.host.consoleErrors.slice(0, 3), []);
  console.log("system.clean-device-and-rebuild: Maintenance, cancel, command, Enter at 360 px, new index, unchanged note");
} catch (error) {
  await hand.picture("failure");
  console.log(await hand.run(() => ({
    dialog: document.querySelector<HTMLElement>(".orbit-dialog")?.innerText,
    errors: (window as any).app.plugins.plugins.orbit?.running?.orbit.problems?.map((p: any) => [p.where, String(p.error)]).slice(-3),
  })));
  throw error;
} finally {
  const { dirGone, allPidsGone } = await session.close();
  assert.ok(dirGone && allPidsGone, "isolated vault and app removed");
}
