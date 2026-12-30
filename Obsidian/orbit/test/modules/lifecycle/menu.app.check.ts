import assert from "node:assert/strict";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, openOrbitMenu, pastFirstPage } from "../../e2e/hand.ts";

const path = "Launch.md", archived = "Archive/" + path;
const app = await openOrbitApp({
  name: "lifecycle-menu",
  seedFiles: {
    [path]: "# Launch\n\n![[map.png]]",
    "Draft.md": "# Draft",
    "map.png": Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2WQAAAAASUVORK5CYII=", "base64"),
  },
});
const hand = new Hand((method, params) => app.host.cdp!.send(method, params), process.env["ORBIT_LIFECYCLE_SHOTS"]);
const ready = () => hand.until("Orbit", () => !!(window as any).app.plugins.plugins.orbit?.running);
const call = (op: string, input: unknown) => hand.run(async (id: string, input: unknown) => {
  const { orbit } = (window as any).app.plugins.plugins.orbit.running;
  return (await orbit.me.call(orbit.named(id), input)).out;
}, op, input);
try {
  const first = await app.launch({ enableOrbit: true });
  await ready();
  await pastFirstPage(hand);
  const { file } = await call("document.ensure-key", { path });
  const { tasks: [task] } = await call("task.create", { title: "Pack the charts", files: [file] });
  const { thread } = await call("comment.create", { on: { item: file }, text: "Is the map ready?" });
  await call("comment.reply", { thread, text: "Ready to ship." });
  await hand.until("vault links ready for map.png", (note: string) => {
    const links = (window as any).app.plugins.plugins.orbit?.services?.links?.service;
    return Boolean(links?.complete && links.usedBy("map.png").includes(note));
  }, path);
  await hand.press("note menu", "Launch", "right");
  await openOrbitMenu(hand);
  await hand.until("archive in the file menu", () => [...document.querySelectorAll<HTMLElement>(".menu-item")].some(el => el.getClientRects().length && /^(Archive|归档)$/.test(el.innerText.trim())));
  const label = await hand.run(() => [...document.querySelectorAll<HTMLElement>(".menu-item")].some(el => el.getClientRects().length && el.innerText.trim() === "归档") ? "归档" : "Archive");
  await hand.press("preview", label);
  await hand.until("the main act has the focus once the preview is there", (label: string) => (document.activeElement as HTMLElement | null)?.closest(".orbit-dialog") && (document.activeElement as HTMLElement).innerText.trim() === label, label);
  await hand.press("what goes with it", label === "归档" ? "连同 1 个任务、1 个附件" : "With 1 task, 1 attachment");
  await hand.until("selected task and exclusive attachment", () => {
    const text = document.querySelector(".orbit-dialog")?.textContent ?? "";
    return text.includes("Pack the charts") && text.includes("map.png");
  });
  await hand.picture("archive");
  await hand.press("confirm", label);
  await hand.until("note moved", (path: string) => !!(window as any).app.vault.getFileByPath(path), archived);
  await hand.until("receipt", () => !document.querySelector(".orbit-dialog"));
  await hand.run(() => {
    localStorage.setItem("language", "zh");
    const { vault } = (window as any).app;
    vault.setConfig("theme", "obsidian");
    return vault.saveConfig?.();
  });
  const { launch, quit } = await app.relaunch({ enableOrbit: false });
  assert.ok(quit.gone && first.pid !== launch.pid);
  await ready();
  const registered = await call("document.get-key", { file });
  assert.equal(registered.path, archived);
  const profile = await call("task.get", { task });
  assert.equal(profile.fields.archived, true);
  assert.ok(await hand.run(() => !!(window as any).app.vault.getFileByPath("Archive/map.png") && !(window as any).app.vault.getFileByPath("map.png")));
  await hand.until("dark theme", () => document.body.classList.contains("theme-dark"));
  await hand.picture("restart");

  const restore = await call("lifecycle.open", { action: "restore", path: archived });
  assert.equal(restore.shown, "here");
  await hand.until("restore preview shows the original destination and the archive path", (from, to) => {
    const dialog = document.querySelector<HTMLElement>(".orbit-dialog");
    return dialog?.getClientRects().length && dialog.innerText.includes(from) && dialog.innerText.includes("恢复至") &&
      dialog.innerText.split("\n").some(line => line.trim() === to) &&
      [...dialog.querySelectorAll("button")].some(button => button.innerText.trim() === "恢复" && !button.disabled);
  }, archived, path);
  await hand.picture("restore");
  await hand.key("Escape", "Escape", 27);
  await hand.until("restore preview closes", () => !document.querySelector(".orbit-dialog"));
  assert.equal((await call("document.get-key", { file })).path, archived, "previewing a restore did not move the note");
  const draft = await call("document.ensure-key", { path: "Draft.md" });
  const keep = await call("task.create", { title: "复核图表", files: [draft.file] });
  await hand.press("note menu", "Draft", "right");
  await hand.reach("preview deletion", words => [...document.querySelectorAll<HTMLElement>(".menu-item")].find(el => el.getClientRects().length && el.innerText.trim() === words), "连同任务一起删除…");
  await hand.press("what goes with it", "连同 1 个任务");
  await hand.until("linked task", () => document.querySelector(".orbit-dialog")?.textContent?.includes("复核图表"));
  await hand.reach("the task checkbox", () => document.querySelector(".orbit-dialog label:has(input[type=checkbox])"));
  await hand.until("the line says that nothing goes along", () => document.querySelector(".orbit-dialog")?.textContent?.includes("不包含关联内容"));
  await hand.picture("delete");
  await hand.press("confirm deletion", "删除");
  await hand.until("note removed", () => !(window as any).app.vault.getFileByPath("Draft.md"));
  await hand.until("receipt", () => !document.querySelector(".orbit-dialog"));
  const left = await call("task.get", { task: keep.tasks[0] });
  assert.equal(left.fields.title, "复核图表");
  assert.equal(left.fields.archived, false);
  assert.equal(await hand.run(() => (window as any).app.vault.adapter.read(".trash/Draft.md")), "# Draft");
  console.log(JSON.stringify({ path: registered.path, archived: profile.fields.archived, first: first.pid, next: launch.pid }));
  assert.equal(app.host.consoleErrors.length, 0, app.host.consoleErrors.slice(0, 2).join("\n"));
} catch (error) {
  if (app.host.cdp) await hand.picture("failed");
  if (app.host.consoleErrors.length) console.error("console errors:\n" + app.host.consoleErrors.join("\n"));
  throw error;
} finally {
  const cleanup = await app.close();
  assert.ok(cleanup.dirGone && cleanup.allPidsGone);
}
