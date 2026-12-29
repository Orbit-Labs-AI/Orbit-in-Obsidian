import assert from "node:assert/strict";
import { join } from "node:path";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, pastFirstPage } from "../../e2e/hand.ts";

const app = await openOrbitApp({ name: "document-create", seedFiles: { "Notes/Start.md": "# Start" } });
const shots = process.env["ORBIT_GATE_OUT"];
const hand = new Hand((method, params) => app.host.cdp!.send(method, params), shots && join(shots, "document-"), 18000);
const open = async () => {
  await hand.run(() => (window as Window & { app?: { commands: { executeCommandById(id: string): boolean } } }).app!.commands.executeCommandById("orbit:document.create"));
  await hand.until("new note title", () => !!document.querySelector(".orbit-dialog input[type=text]"));
};
try {
  const first = await app.launch({ enableOrbit: true });
  await pastFirstPage(hand);
  await open();
  await hand.clickOn(".orbit-dialog input[type=text]");
  await hand.type("Harbour");
  await hand.until("it can be made", () => !document.querySelector(".orbit-dialog .orbit-button[data-tone=main]")?.hasAttribute("aria-disabled"));
  assert.doesNotMatch(await hand.run(() => document.querySelector<HTMLElement>(".orbit-dialog")!.innerText), /合著|co-author/i);
  await hand.key("Escape", "Escape", 27);
  await hand.until("dismissed", () => !document.querySelector(".orbit-dialog"));
  const { launch, quit } = await app.relaunch({ enableOrbit: false });
  assert.ok(quit.gone && launch.pid !== first.pid);
  await pastFirstPage(hand);
  await open();
  await hand.until("restored title", () => document.querySelector<HTMLInputElement>(".orbit-dialog input[type=text]")?.value === "Harbour");
  await hand.picture("draft");
  await hand.clickOn(".orbit-dialog input[type=text]");
  await hand.key("Enter", "Enter", 13);
  await hand.until("new note open", () => {
    const app = (window as Window & { app?: { workspace: { getActiveFile(): { basename: string } | null } } }).app!;
    return !document.querySelector(".orbit-dialog") && app.workspace.getActiveFile()?.basename === "Harbour";
  });
  await hand.picture("created");
  const paths = await hand.run(() => (window as Window & { app?: { vault: { getMarkdownFiles(): { basename: string }[] } } }).app!.vault.getMarkdownFiles().map(file => file.basename));
  assert.equal(paths.filter(name => name.startsWith("Harbour")).length, 1);
  assert.ok(paths.includes("Start"));
  assert.deepEqual(app.host.consoleErrors.slice(0, 2), []);
  console.log("document.create-attributed: the draft survived Escape and restart; Enter created and opened Harbour once.");
} catch (error) {
  if (app.host.cdp) await hand.picture("failure");
  throw error;
} finally {
  const cleanup = await app.close();
  assert.ok(cleanup.dirGone && cleanup.allPidsGone);
}
