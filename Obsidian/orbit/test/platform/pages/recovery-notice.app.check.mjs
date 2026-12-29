import assert from "node:assert/strict";
import { join } from "node:path";
import { stat, writeFile } from "node:fs/promises";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand } from "../../e2e/hand.ts";
import { closeFirstStart } from "./first-start.mjs";

const paths = ["Recovered.md", "First.md", "Launch.md"];
const seeds = { "Recovered.md": "", "First.md": "# First\n", "Launch.md": "# Launch\n" };
const session = await openOrbitApp({ name: "pages-notice", seedFiles: seeds, deadlineMs: 125_000 });
try {
  await session.launch({ enableOrbit: true });
  const probe = join(session.vault, "Launch.md");
  const before = await stat(probe);
  const stamps = await session.host.eval(async () => {
    const { vault } = window.app;
    const file = vault.getFileByPath("Launch.md");
    const previous = await vault.adapter.stat(file.path);
    await vault.process(file, () => "");
    return { previous, cut: await vault.adapter.stat(file.path) };
  });
  const after = await stat(probe);
  assert.equal(after.size, 0);
  console.log("ctime across vault.process", { adapter: [stamps.previous.ctime, stamps.cut.ctime], birthtime: [before.birthtimeMs, after.birthtimeMs], inodeChange: [before.ctimeMs, after.ctimeMs] });
  await session.host.eval(async paths => {
    const { app } = window;
    const plugin = app.plugins.plugins.orbit;
    await plugin.ready;
    const records = new Map();
    for (const [i, path] of paths.entries()) {
      const stat = await app.vault.adapter.stat(path);
      const id = crypto.randomUUID();
      const was = "# " + path.slice(0, -3) + "\nEntire note\n";
      const file = { ctime: stat.ctime, mtime: stat.mtime - 1000 };
      const at = stat.mtime - 500 + i;
      const confirmed = path === "Launch.md";
      const dir = confirmed ? "private/pages-confirmed/" : "private/pages-recovery/";
      records.set(dir + id + ".json", JSON.stringify({ id, path, file, at, kind: "text", was, wanted: was + "Added\n", ...confirmed && { confirmed } }));
    }
    await plugin.running.host.local.write(records);
  }, paths);
  await session.relaunch();
  await session.host.eval(async () => { await window.app.plugins.plugins.orbit.ready; });
  const hand = new Hand((method, params) => session.host.cdp.send(method, params));
  await closeFirstStart(session.host);
  const card = name => [...document.querySelectorAll(".orbit-toast-card")].find(el => el.textContent.includes(name));
  await hand.until("the latest note has a kept version", card, "Launch.md");
  const read = path => hand.run(path => window.app.vault.adapter.read(path), path);
  assert.equal(await read("Recovered.md"), "# Recovered\nEntire note\n");
  assert.equal(await read("Launch.md"), "");
  assert.match(await hand.run(() => document.querySelector(".orbit-toast").innerText), /1/);
  if (process.env.ORBIT_GATE_OUT) {
    const { data } = await session.host.cdp.send("Page.captureScreenshot", { format: "png" });
    await writeFile(join(process.env.ORBIT_GATE_OUT, "recovery.png"), Buffer.from(data, "base64"));
  }
  await hand.reach("open the repaired note", () => [...document.querySelectorAll(".orbit-toast .orbit-item-link")].find(el => el.textContent.includes("Recovered.md")));
  await hand.until("the repaired note opens", () => window.app.workspace.getActiveFile()?.path === "Recovered.md");
  const bringBack = () => hand.reach("bring it back", () => document.querySelector(".orbit-toast-actions > .orbit-button"));
  await bringBack();
  await hand.until("the earlier note is next", card, "First.md");
  assert.equal(await read("Launch.md"), "# Launch\nEntire note\n");
  assert.equal(await read("First.md"), seeds["First.md"]);
  const previous = await hand.run(async () => {
    const { orbit } = window.app.plugins.plugins.orbit.running;
    const list = (await orbit.me.call(orbit.named("guard.list-versions"), {}, { press: orbit.press() })).out.versions;
    const words = [];
    for (const item of list.filter(i => i.path === "Launch.md")) {
      words.push((await orbit.me.call(orbit.named("guard.show-version"), { id: item.id }, { press: orbit.press() })).out.text);
    }
    return words;
  });
  assert.ok(previous.includes(""), "restoring must keep the shorter current file");
  await bringBack();
  await hand.until("both choices resolved", () => !document.querySelector(".orbit-toast-actions > .orbit-button"));
  assert.equal(await read("First.md"), "# First\nEntire note\n");
  console.log("Recovery notice: automatic repair, open link, newest first, trusted restore and displaced version verified");
} finally {
  const closed = await session.close();
  assert.ok(closed.dirGone && closed.allPidsGone && closed.allPortsClosed);
}
