import assert from "node:assert/strict";
import { join } from "node:path";
import { openOrbitApp } from "../../../e2e/app.ts";
import { Hand, pastFirstPage } from "../../../e2e/hand.ts";

const note = "# Unchanged\n";
const session = await openOrbitApp({ name: "system-care", seedFiles: { "Keep.md": note }, deadlineMs: 150_000 });
const send = (method: string, args?: Record<string, unknown>) => session.host.cdp!.send(method, args);
const shots = process.argv[2] ?? process.env.ORBIT_GATE_OUT;
const hand = new Hand(send as never, shots && join(shots, "care-"));
const images = () => hand.run(async () => {
  const { orbit } = (window as any).app.plugins.plugins.orbit.running;
  return (await orbit.host.local.list("kernel")).filter((path: string) => path.startsWith("kernel/task.tasks.") && path.endsWith(".json"));
});
try {
  await session.launch({ enableOrbit: true });
  await pastFirstPage(hand);
  await send("Emulation.setDeviceMetricsOverride", { width: 1100, height: 800, deviceScaleFactor: 1, mobile: false });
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
  await hand.press("rebuild this device", "Rebuild caches");
  await hand.until("one quiet result", () => /Read \d+ log entr(y|ies) in \d+ ms/.test(document.body.innerText));
  assert.equal(await hand.run(() => !!document.querySelector(".orbit-dialog")), false);
  await hand.picture("row");
  const rebuilt = await images();
  assert.notEqual(rebuilt[0], before[0]);
  await hand.run(() => (window as any).app.setting.close());
  await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: false });
  await hand.run(() => (window as any).app.commands.executeCommandById("orbit:system.clean-device"));
  await hand.until("command rebuilds without a dialog", async old => {
    const { orbit } = (window as any).app.plugins.plugins.orbit.running;
    return !document.querySelector(".orbit-dialog") && !(await orbit.host.local.list("kernel")).includes(old);
  }, rebuilt[0]);
  await hand.picture("done");
  const after = await images();
  assert.equal(after.length, 1);
  assert.notEqual(after[0], rebuilt[0]);
  assert.equal(await hand.run(() => (window as any).app.vault.adapter.read("Keep.md")), note);
  assert.deepEqual(session.host.consoleErrors.slice(0, 3), []);
  console.log("system.clean-device-and-rebuild: one press from Maintenance or command at 390 px, new index, unchanged note");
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
