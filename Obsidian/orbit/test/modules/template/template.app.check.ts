import { appCheckArgs } from "../../kit/app-parts.ts";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, walk } from "../../e2e/hand.ts";

const log = "# {{title}}\n\n{{date}} · {{Station}}\n\n<% tp.file.include('[[Sites/Pier]]') %>\n";
const restricted = "# {{title}}\n\n<% tp.file.include('[[Sites/Appendix]]') %>";
const secret = "Only the night crew has a key.";
const session = await openOrbitApp({
  name: "template", deadlineMs: 90_000,
  seedFiles: {
    "Templates/Field log.md": log,
    "Templates/Crew report.md": restricted,
    "Sites/Pier.md": "Read at low tide.",
    "Sites/Appendix.md": "<% tp.file.include('[[Private/Diary]]') %>",
    "Private/Diary.md": secret,
  },
});
const { shots } = appCheckArgs();
const hand = new Hand((method, params) => session.host.cdp!.send(method, params), shots && join(shots, "template-"));
const ready = () => hand.until("the template command is ready", () => (window as any).app.commands.commands["orbit:template.new-note"]);
const read = (path: string) => readFile(join(session.vault, path), "utf8");
const today = () => new Date().toLocaleDateString("sv-SE");
const choose = async (name: string) => {
  await hand.run(() => (window as any).app.commands.executeCommandById("orbit:template.new-note"));
  await hand.reach(name, name => document.querySelector(`.orbit-dialog [role=row][data-id="Templates/${name}.md"]`), name);
};
const fill = async (name: string, value: string) => {
  await hand.reach(name, name => {
    const label = [...document.querySelectorAll<HTMLLabelElement>(".orbit-dialog label")].find(label => label.textContent === name);
    return label ? label.control ?? document.getElementById(label.htmlFor) : null;
  }, name);
  await hand.type(value);
};
const missing = async (path: string) => {
  await hand.until(path + " is absent from the vault", path => !(window as any).app.vault.getFileByPath(path), path);
  await assert.rejects(read(path), { code: "ENOENT" });
};
const title = "North harbour", path = title + ".md", station = "北岸 · A & B";

await walk(session, hand, "template", ready, [
  ["the template picker previews a title, a custom field and a shared include, then creates the same note on disk and in the editor", async () => {
    await hand.run(async () => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      await orbit.me.call(orbit.named("config.update"), { for: "team", set: { "template.folder": "Templates" } });
      await orbit.me.call(orbit.named("config.update"), { for: "device", set: { "system.module-guides": false } });
    });
    await choose("Field log");
    await fill("Title of new note", title);
    await fill("Station", station);
    await hand.until("the preview has both answers and the shared passage", (title, station) => {
      const preview = document.querySelector(".orbit-dialog")?.textContent;
      return preview?.includes("Preview: # " + title) && preview.includes(station) && preview.includes("Read at low tide.");
    }, title, station);
    await hand.picture("preview");
    const before = today();
    await hand.press("create the note", "New note");
    await hand.until("the new note is open for editing", path => {
      const view = (window as any).app.workspace.activeLeaf?.view;
      return view?.file?.path === path && view.editor?.getValue();
    }, path);
    const text = await read(path);
    assert.ok([before, today()].some(day => text === `# ${title}\n\n${day} · ${station}\n\nRead at low tide.\n`), text);
    assert.equal(await hand.run(() => (window as any).app.workspace.activeLeaf.view.editor.getValue()), text);
    await hand.picture("created");
  }],
  ["Take back removes the created note, not the template or the included note", async () => {
    await hand.press("undo creation", "Take back");
    await missing(path);
    assert.equal(await read("Templates/Field log.md"), log);
    assert.equal(await read("Sites/Pier.md"), "Read at low tide.");
    await hand.picture("undo");
  }],
  ["a shared template cannot write a private note through a second include", async () => {
    await choose("Crew report");
    await fill("Title of new note", "Public report");
    await hand.until("the owner can preview the resolved include", secret => document.querySelector(".orbit-dialog")?.textContent?.includes(secret), secret);
    await hand.press("try the shared destination", "New note");
    await hand.until("the dialog asks for a private destination", () => document.querySelector(".orbit-dialog .orbit-alert-bar")?.textContent?.includes("The template or an included note is not shared."));
    await hand.run(() => document.querySelector(".orbit-dialog .orbit-alert-bar")!.scrollIntoView({ block: "center" }));
    await missing("Public report.md");
    assert.equal(await read("Private/Diary.md"), secret);
    assert.equal(await read("Templates/Crew report.md"), restricted);
    await hand.picture("private-include");
  }],
]);
