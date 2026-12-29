import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { openOrbitApp } from "../../../e2e/app.ts";
import { Hand, pastFirstPage, sampleBundle } from "../../../e2e/hand.ts";
import { Touch } from "../../../e2e/touch.ts";

const shots = process.argv[2] ?? process.env.ORBIT_GATE_OUT;
const note = "# Unchanged\n";
const written = "# Kept across two failed starts\nMy last line is here.\n";
let session = await openOrbitApp({ name: "system-build", seedFiles: { "Keep.md": note, "Second.md": "# Second\n" }, deadlineMs: 200_000 });
const send = (method: string, args?: Record<string, unknown>) => session.host.cdp!.send(method, args);
const hand = new Hand(send as never, shots && join(shots, "build-"), 15_000);
const files = ["styles.css", "manifest.json", "main.js"];
const contents = () => Promise.all(files.map(name => readFile(join(session.pluginDir, name), "utf8")));

async function versions(form: "desktop" | "phone", version: string) {
  await hand.run(async () => {
    const app = (window as any).app, { orbit } = app.plugins.plugins.orbit.running;
    app.vault.setConfig("settingsPopoutWindow", false);
    await orbit.me.call(orbit.named("config.open"), { page: "maintenance" });
  });
  await hand.reach("Version and updates", () => [...document.querySelectorAll("button")].find(one => one.innerText.trim() === "Version and updates" || one.getAttribute("aria-label") === "Version and updates"));
  await hand.until("only the installed build is shown, without overflow", () => {
    const body = document.querySelector<HTMLElement>(".orbit-dialog-body"), rect = document.querySelector(".orbit-dialog")?.getBoundingClientRect();
    return body?.innerText.includes("Check for updates") && rect && rect.left >= -1 && rect.right <= innerWidth + 1 && rect.bottom <= innerHeight + 1 && body.scrollWidth <= body.clientWidth + 1;
  });
  const words = await hand.run(() => document.querySelector<HTMLElement>(".orbit-dialog")!.innerText);
  assert.ok(words.includes(version));
  assert.doesNotMatch(words, /Restart|Release notes|Update guide|Copy update prompt|team|member/i);
  await hand.picture(form);
  await hand.key("Escape", "Escape", 27);
  await hand.until("close with Escape", () => !document.querySelector(".orbit-dialog"));
  await hand.run(() => (window as any).app.setting.close());
  await hand.until("close settings", () => !document.querySelector(".modal.mod-settings"));
}

try {
  await session.launch({ enableOrbit: true });
  await pastFirstPage(hand);
  await send("Emulation.setDeviceMetricsOverride", { width: 1100, height: 800, deviceScaleFactor: 1, mobile: false });
  const original = await contents(), manifest = JSON.parse(original[1]!), version = manifest.version as string;
  await hand.run(async value => {
    const app = (window as any).app;
    app.changeTheme("moonstone");
    for (const name of ["Second.md", "Keep.md"]) {
      const leaf = app.workspace.getLeaf("tab");
      await leaf.openFile(app.vault.getAbstractFileByPath(name));
    }
    const view = app.workspace.activeLeaf.view;
    view.editor.setValue(value);
    await view.save();
    await app.workspace.requestSaveLayout().run();
  }, written);
  await versions("desktop", version);
  const broken = await sampleBundle("../../test/modules/system/build/break-start.ts", "modules", true, { minify: true });
  const wait = new Hand(send as never, undefined, 45_000);
  await wait.until("the working build is kept without a network check", () => !(window as any).app.loadLocalStorage("orbit:attempt"));
  assert.equal(await hand.run(() => (window as any).app.vault.adapter.read("Keep.md")), written);
  const next = version.replace(/(\d+)$/, n => String(Number(n) + 1));
  await hand.run(async () => {
    const app = (window as any).app;
    await app.plugins.disablePlugin("orbit");
    app.saveLocalStorage("orbit:restoring", true);
    app.saveLocalStorage("orbit:build-profile", "invalid");
  });
  await writeFile(join(session.pluginDir, "styles.css"), original[0] + "\n");
  await writeFile(join(session.pluginDir, "manifest.json"), JSON.stringify({ ...manifest, version: next }));
  await writeFile(join(session.pluginDir, "main.js"), broken);
  for (const tries of [1, 2]) {
    await hand.run(async version => {
      const app = (window as any).app;
      app.plugins.manifests.orbit.version = version;
      await app.plugins.enablePlugin("orbit");
      await app.plugins.plugins.orbit.ready;
    }, next);
    await hand.until("the failed start is counted", n => (window as any).app.loadLocalStorage("orbit:attempt")?.tries === n, tries);
    assert.equal(await hand.run(() => !!(window as any).app.plugins.plugins.orbit.running), false);
    if (tries === 1) {
      assert.equal(await hand.run(() => document.body.innerText.includes("Restore the last working build")), false);
      await hand.run(() => (window as any).app.plugins.disablePlugin("orbit"));
    }
  }
  await hand.until("one press is offered, nothing restored automatically", () => document.body.innerText.includes("Restore the last working build"));
  assert.equal((await contents())[2] === original[2], false);
  await hand.picture("offer");
  const origin = await hand.run(() => performance.timeOrigin);
  await hand.press("roll back once", "Restore the last working build");
  await session.host.waitFor((before, expected) => {
    const plugin = (window as any).app?.plugins?.plugins?.orbit;
    return performance.timeOrigin !== before && plugin?.manifest.version === expected && !!plugin.running;
  }, [origin, version], { label: "the last working build opens again", timeout: 30_000, interval: 100 });
  const restored = await contents();
  for (const [i, value] of original.entries()) assert.ok(restored[i] === value, files[i] + " must be byte-identical");
  assert.equal(await hand.run(() => (window as any).app.vault.adapter.read("Keep.md")), written);
  await hand.until("both tabs return", () => {
    const open = (window as any).app.workspace.getLeavesOfType("markdown").map((leaf: any) => leaf.getViewState().state.file);
    return open.includes("Keep.md") && open.includes("Second.md");
  });
  await hand.picture("restored");
  console.log("system.build-rollback: two failed starts, one press, exact program files, both tabs and edited note restored");
  assert.deepEqual(session.host.consoleErrors.filter(error => !error.includes("synthetic build startup failure")).slice(0, 3), []);
  const closed = await session.close();
  assert.ok(closed.dirGone && closed.allPidsGone, "the recovery profile closed");
  session = await openOrbitApp({ name: "system-build-phone", seedFiles: { "Keep.md": note }, deadlineMs: 90_000 });
  await session.launch({ enableOrbit: true });
  await pastFirstPage(hand);
  await new Touch(session).emulate("phone");
  await pastFirstPage(hand);
  const keep = await hand.run(() => [...document.querySelectorAll<HTMLElement>(".notice button")].find(node => /^(Keep as copy|New vault)$/.test(node.innerText))?.innerText);
  if (keep) {
    await hand.press("keep the simulated phone separate", keep);
    await hand.until("move notice closes", () => !document.querySelector(".notice button"));
  }
  await hand.run(() => (window as any).app.changeTheme("obsidian"));
  await versions("phone", version);
  assert.deepEqual(session.host.consoleErrors.slice(0, 3), []);
  console.log("system.release-announcements: running version only, no unverified actions, Escape on desktop and phone");
} catch (error) {
  await hand.picture("failure");
  console.log(await hand.run(() => {
    const app = (window as any).app;
    return { words: document.body.innerText.slice(-560), attempt: app?.loadLocalStorage("orbit:attempt"), version: app?.plugins?.plugins?.orbit?.manifest.version, running: !!app?.plugins?.plugins?.orbit?.running };
  }));
  console.log(session.host.consoleErrors.slice(-3).map(error => error.slice(0, 300)));
  throw error;
} finally {
  const { dirGone, allPidsGone } = await session.close();
  assert.ok(dirGone && allPidsGone, "isolated vault and app removed");
}
