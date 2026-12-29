import assert from "node:assert/strict";
import { join } from "node:path";
import { openOrbitApp } from "../../../e2e/app.ts";
import { Hand, pastFirstPage } from "../../../e2e/hand.ts";

const note = "# Unchanged\n";
const session = await openOrbitApp({ name: "system-care", seedFiles: { "Keep.md": note }, deadlineMs: 150_000 });
const send = (method: string, args?: Record<string, unknown>) => session.host.cdp!.send(method, args);
const shots = process.argv[2] ?? process.env.ORBIT_GATE_OUT;
const hand = new Hand(send as never, shots && join(shots, "care-"));
const title = "MARK private task";
const taskImage = async (task: string) => {
  const state = await hand.run(async task => {
    const { orbit } = (window as any).app.plugins.plugins.orbit.running;
    const { local } = orbit.host;
    const { images } = JSON.parse(await local.read("kernel/head.json")) as { images: [string, { file: string; delta?: string }][] };
    const image = images.find(([id]) => id === "task.tasks")?.[1];
    if (!image) throw new Error("Missing task checkpoint");
    const parts: string[] = image.file ? [await local.read(image.file)] : [];
    if (image.delta) parts.push(image.delta);
    const cached = parts.some(text => JSON.parse(text).rows.some(([key]: [string]) => key === task));
    const files = (await local.list("kernel")).filter((path: string) => path.startsWith("kernel/task.tasks.") && path.endsWith(".json"));
    const { out } = await orbit.me.call(orbit.named("task.get"), { task });
    return { file: image.file, files, cached, title: out.fields.title };
  }, task);
  assert.ok(state.cached, "the checkpoint contains the original task");
  assert.deepEqual(state.files, state.file ? [state.file] : []);
  assert.equal(state.title, title);
  return state.file;
};
try {
  await session.launch({ enableOrbit: true });
  await pastFirstPage(hand);
  await send("Emulation.setDeviceMetricsOverride", { width: 1100, height: 800, deviceScaleFactor: 1, mobile: false });
  const task = await hand.run(async title => {
    const app = (window as any).app, { orbit } = app.plugins.plugins.orbit.running;
    app.changeTheme("moonstone");
    app.vault.setConfig("settingsPopoutWindow", false);
    const { out } = await orbit.me.call(orbit.named("task.create"), { title });
    await orbit.still();
    await orbit.store.saveNow();
    await orbit.me.call(orbit.named("config.open"), { page: "maintenance" });
    return out.tasks[0] as string;
  }, title);
  const before = await taskImage(task);
  await hand.reach("Advanced settings", () => [...document.querySelectorAll<HTMLButtonElement>(".modal button.orbit-setting-fold")]
    .find(node => node.getClientRects().length && node.getAttribute("aria-expanded") === "false" && /^(Advanced settings|高级设置)\b/.test(node.innerText.trim())) ?? null);
  await hand.press("rebuild this device", "Rebuild caches");
  await hand.until("one quiet result", () => /Read \d+ log entr(y|ies) in \d+ ms/.test(document.body.innerText));
  assert.equal(await hand.run(() => !!document.querySelector(".orbit-dialog")), false);
  await hand.picture("row");
  const rebuilt = await taskImage(task);
  assert.ok(rebuilt && rebuilt !== before, "Maintenance wrote a fresh task image");
  await hand.run(() => (window as any).app.setting.close());
  await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: false });
  await hand.run(() => (window as any).app.commands.executeCommandById("orbit:system.clean-device"));
  await hand.until("command rebuilds without a dialog", async old => {
    const { orbit } = (window as any).app.plugins.plugins.orbit.running;
    return !document.querySelector(".orbit-dialog") && !(await orbit.host.local.list("kernel")).includes(old);
  }, rebuilt);
  await hand.picture("done");
  const after = await taskImage(task);
  assert.ok(after && after !== rebuilt, "the command replaced the task image");
  assert.equal(await hand.run(() => (window as any).app.vault.adapter.read("Keep.md")), note);
  assert.deepEqual(session.host.consoleErrors.slice(0, 3), []);
  console.log("system.clean-device-and-rebuild: one press from Maintenance or command at 390 px, new indexes, unchanged task and note");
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
