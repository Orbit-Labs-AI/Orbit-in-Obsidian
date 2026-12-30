import { appCheckArgs } from "../../kit/app-parts.ts";
import assert from "node:assert/strict";
import { join } from "node:path";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, walk } from "../../e2e/hand.ts";

const { shots } = appCheckArgs(), ROOT = "团队/成员与分工", NOTE = "Notes/Linking.md";
const session = await openOrbitApp({ name: "identity-folders", deadlineMs: 120_000, seedFiles: {
  "Collaboration/team/marker.json": "{}", [NOTE]: `See [the plan](<${ROOT}/Ada/Plan.md>) first.\n\n`,
} });
const hand = new Hand((method, params) => session.host.cdp!.send(method, params), shots ? join(shots, "folders-") : undefined);
const ready = () => hand.until("a team vault", () => (window as any).app?.plugins?.plugins?.orbit?.running?.orbit?.me?.workspace.kind === "team");
const called = (name: string) => hand.run(async name => {
  const { orbit } = (window as any).app.plugins.plugins.orbit.running;
  await orbit.me.call(orbit.named("identity.join"), { name }, { press: orbit.press() });
}, name);
const paths = () => hand.run(() => (window as any).app.vault.getAllLoadedFiles().map((one: any) => one.path).filter((path: string) => path.startsWith("团队/")).sort());
const onDisk = (path: string) => hand.run(async path => (window as any).app.vault.adapter.read(path), path);
const links = (on: boolean) => hand.run(on => { (window as any).app.vault.setConfig("alwaysUpdateLinks", on); }, on);
const there = (path: string) => hand.until(path, path => !!(window as any).app.vault.getAbstractFileByPath(path), path);
const dialogs = () => hand.run(() => [...document.querySelectorAll<HTMLElement>(".modal")].map(one => one.innerText));

await walk(session, hand, "identity-folders", ready, [
  ["joining makes no folder; my first page makes it", async () => {
    await links(true);
    await hand.run(() => { (window as any).app.vault.setConfig("newLinkFormat", "absolute"); });
    await called("Ada");
    await new Promise(done => setTimeout(done, 1_500));
    assert.deepEqual(await paths(), []);
    await hand.run(async root => {
      const { vault } = (window as any).app;
      for (const at of ["团队", root, `${root}/Ada`]) await vault.createFolder(at);
      await vault.create(`${root}/Ada/Plan.md`, "The plan.\n");
    }, ROOT);
    await there(`${ROOT}/Ada/Plan.md`);
  }],
  ["a new name moves the folder, the link follows, and the words typed a moment ago stay", async () => {
    await hand.run(async note => { await (window as any).app.workspace.openLinkText(note, "", false); }, NOTE);
    await hand.until("the note", () => document.querySelector(".workspace-leaf.mod-active .cm-content")?.textContent?.includes("first."));
    await hand.run(() => { const { editor } = (window as any).app.workspace.activeEditor; editor.focus(); editor.setCursor(editor.lastLine(), 0); });
    await hand.type("Typed just now. ");
    const saved = await onDisk(NOTE);
    await called("Adele");
    await hand.type("And typed meanwhile.");
    await there(`${ROOT}/Adele/Plan.md`);
    await hand.until("both in the file", async (note: string) => { const text = await (window as any).app.vault.adapter.read(note); return text.includes("typed meanwhile") && text.includes("Adele"); }, NOTE);
    const text = await onDisk(NOTE), shown = await hand.run(() => (window as any).app.workspace.activeEditor.editor.getValue());
    assert.ok(!saved.includes("Typed just now"), "the words weren't in the file yet when the folder moved");
    assert.equal(text.trimEnd(), `See [the plan](<${ROOT}/Adele/Plan.md>) first.\n\nTyped just now. And typed meanwhile.`);
    assert.equal(shown.trimEnd(), text.trimEnd());
    assert.deepEqual(await paths(), [ROOT, `${ROOT}/Adele`, `${ROOT}/Adele/Plan.md`]);
    assert.deepEqual(await dialogs(), []);
    await hand.picture("moved");
  }],
  ["with link updates switched off nothing is lost, and what Obsidian asks is seen", async () => {
    await links(false);
    await called("Ada Lin");
    await new Promise(done => setTimeout(done, 3_000));
    await hand.picture("links-off");
    console.log("with link updates off:", JSON.stringify({ paths: await paths(), dialogs: await dialogs(), note: await onDisk(NOTE) }));
    assert.equal((await paths()).filter((path: string) => path.endsWith("/Plan.md")).length, 1);
  }],
]);
