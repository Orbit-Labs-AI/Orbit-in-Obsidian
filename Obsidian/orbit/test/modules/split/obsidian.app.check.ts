import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, walk } from "../../e2e/hand.ts";

const [scenario = "ground", shots] = process.argv.slice(2);
assert.ok(["ground", "menus"].includes(scenario), scenario);
const seedFiles: Record<string, string> = {
  "Notes/plan.md": "# Q4 Plan\n",
  "Notes/2026-12-28-brief.md": "# Brief\n",
  "Drafts/idea.md": "# Draft idea\n",
  ".split-explorer": "/Drafts/legacy-agent.md\n",
  "Drafts/legacy-agent.md": "# Legacy agent note\n",
};
const session = await openOrbitApp({ name: "split-" + scenario, deadlineMs: 90_000, seedFiles });
const hand = new Hand((method, params) => session.host.cdp!.send(method, params), shots && join(shots, scenario + "-"));
const ready = () => hand.until("Orbit kernel", () => !!(window as any).app?.plugins?.plugins?.orbit?.running);
const steps: [string, () => Promise<void>][] = [];
const step = (name: string, work: () => Promise<void>) => steps.push([name, work]);

if (scenario === "ground") {
  step("Obsidian reads the dot file at startup and follows outside edits without writing it", async () => {
    const file = join(session.vault, ".split-explorer");
    const expect = (path: string, section: string, kind: string | null) =>
      hand.until(path + " " + section + " " + kind, async (path, section, kind) => {
        const { orbit } = (window as any).app.plugins.plugins.orbit.running;
        const { out } = await orbit.me.call(orbit.named("split.inspect-path"), { path });
        return out.section === section && out.kind === kind;
      }, path, section, kind);
    await expect("Drafts/legacy-agent.md", "agent", null);
    assert.equal(await readFile(file, "utf8"), seedFiles[".split-explorer"]);
    const edited = "/Notes\nrecord: /Notes\nrecord: !/Notes/plan.md\n";
    await writeFile(file, edited);
    await expect("Drafts/legacy-agent.md", "human", null);
    await expect("Notes/plan.md", "agent", null);
    await expect("Notes/2026-12-28-brief.md", "agent", "record");
    assert.equal(await readFile(file, "utf8"), edited);
    await writeFile(file, "");
    await expect("Notes/2026-12-28-brief.md", "human", null);
    assert.equal(await readFile(file, "utf8"), "");
  });
  step("the active note receives the section commands and the native picker", async () => {
    const commands = await hand.run(async () => {
      const app = (window as any).app;
      await app.workspace.getLeaf("tab").openFile(app.vault.getAbstractFileByPath("Notes/plan.md"));
      return Object.keys(app.commands.commands).filter(id => id.startsWith("orbit:split.") || id.includes("move-file"));
    });
    console.log("Registered:", commands.join(", "));
    assert.equal(commands.filter(c => c.startsWith("orbit:split.")).length, 13);
    const press = async (id: string) => assert.ok(await hand.run(id =>
      (window as any).app.commands.executeCommandById("orbit:split." + id), id), id);
    const selected = (section: string) => hand.until("active note is " + section, async section => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      const { out } = await orbit.me.call(orbit.named("split.inspect-path"), { path: "Notes/plan.md" });
      return out.section === section;
    }, section);
    await press("move-to-agent");
    await selected("agent");
    await press("undo-last-change");
    await selected("human");
    await press("move-to-agent");
    await selected("agent");
    await press("move-to-human");
    await selected("human");
    await press("open-folder-picker");
    await hand.until("native file move prompt", () => !!document.querySelector(".prompt input"));
    await hand.key("Escape", "Escape", 27);
    await press("create-snapshot");
    await hand.until("snapshot available", async () => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      return (await orbit.me.call(orbit.named("split.list-history"), {})).out.entries.some((e: { source: string }) => e.source === "snapshot");
    });
    await press("open-history");
    await hand.until("history explains what stays unchanged", () => [...document.querySelectorAll<HTMLElement>(".orbit-dialog")].some(el => el.innerText.includes(".split-explorer")));
    await hand.picture("history");
    await hand.key("Escape", "Escape", 27);
  });
  step("native folder renames carry child sections and marks", async () => {
    await hand.run(async () => {
      const app = (window as any).app, { orbit } = app.plugins.plugins.orbit.running;
      const paths = ["Notes/plan.md"];
      await orbit.me.call(orbit.named("split.switch-section"), { paths, section: "agent" });
      await orbit.me.call(orbit.named("split.mark-kind"), { paths, kind: "record" });
      await app.fileManager.renameFile(app.vault.getAbstractFileByPath("Notes"), "Papers");
    });
    await hand.until("only the renamed note has the assignment", async () => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      const inspect = async (path: string) => (await orbit.me.call(orbit.named("split.inspect-path"), { path })).out;
      const after = await inspect("Papers/plan.md"), before = await inspect("Notes/plan.md");
      return after.exists && after.section === "agent" && after.kind === "record" && before.section === "human" && !before.kind;
    });
  });
} else {
  step("file/folder/files-multi menus offer dev.23 entries and hide Agent items when Agent pane is hidden", async () => {
    const menuCheck = async () => hand.run(async () => {
      const app = (window as any).app;
      const notesFile = app.vault.getAbstractFileByPath("Notes/plan.md");
      const notesFolder = app.vault.getAbstractFileByPath("Notes");
      const draftFile = app.vault.getAbstractFileByPath("Drafts/idea.md");
      const collect = (eventName: string, target: unknown) => {
        const titles: string[] = [];
        const fakeMenu: any = {
          items: [],
          sections: [],
          addSections() { return fakeMenu; },
          setSectionSubmenu() { return fakeMenu; },
          addSeparator() { return fakeMenu; },
          setNoIcon() { return fakeMenu; },
          setUseNativeMenu() { return fakeMenu; },
          addItem(cb: (item: any) => void) {
            let title = "";
            const item: any = {
              setSection() { return item; },
              setTitle(t: string) { title = t; return item; },
              setIcon() { return item; },
              setWarning() { return item; },
              setDisabled() { return item; },
              setChecked() { return item; },
              setSubmenu() { return fakeMenu; },
              onClick() { return item; },
            };
            cb(item);
            if (title) titles.push(title);
            return fakeMenu;
          },
        };
        app.workspace.trigger(eventName, fakeMenu, target, "file-explorer");
        return titles;
      };
      return {
        file: collect("file-menu", notesFile),
        folder: collect("file-menu", notesFolder),
        multi: collect("files-menu", [notesFile, draftFile]),
      };
    });

    const visibleMenus = await menuCheck();
    const hasAgentEntry = (arr: string[]) => arr.some(t => t.includes("Agent") && (t.includes("Switch") || t.includes("切换")));
    assert.ok(hasAgentEntry(visibleMenus.file), "file menu missing Agent switch: " + JSON.stringify(visibleMenus.file));
    assert.ok(hasAgentEntry(visibleMenus.folder), "folder menu missing Agent switch: " + JSON.stringify(visibleMenus.folder));
    assert.ok(hasAgentEntry(visibleMenus.multi), "files-multi menu missing Agent switch: " + JSON.stringify(visibleMenus.multi));
    assert.ok(visibleMenus.folder.some(t => t.includes("New note") || t.includes("新建笔记")), "folder menu missing New note");
    assert.ok(!visibleMenus.multi.some(t => t.includes("New note") || t.includes("新建笔记")), "files-multi must omit single-folder New note");

    // Hide Agent pane on device -> Agent-only menu entries vanish from file, folder, and files-multi
    await hand.run(async () => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      await orbit.me.call(orbit.named("split.update-pane"), { action: "hide", pane: "agent", scope: "device" });
      await orbit.still();
    });
    const hiddenMenus = await menuCheck();
    assert.ok(!hasAgentEntry(hiddenMenus.file), "file menu must hide Agent switch when Agent pane hidden: " + JSON.stringify(hiddenMenus.file));
    assert.ok(!hasAgentEntry(hiddenMenus.folder), "folder menu must hide Agent switch when Agent pane hidden: " + JSON.stringify(hiddenMenus.folder));
    assert.ok(!hasAgentEntry(hiddenMenus.multi), "files-multi menu must hide Agent switch when Agent pane hidden: " + JSON.stringify(hiddenMenus.multi));
  });

  step("settings page shows split live status summary card", async () => {
    await hand.run(async () => {
      const app = (window as any).app;
      app.vault.setConfig("settingsPopoutWindow", false);
      const { orbit } = app.plugins.plugins.orbit.running;
      await orbit.me.call(orbit.named("config.open"), { page: "files" });
    });
    await hand.until("settings shows split status card", () => {
      const text = document.body.innerText;
      return text.includes("Current counts:") || text.includes("当前统计：");
    });
    await hand.picture("settings");
  });
}

await walk(session, hand, "split-" + scenario, ready, steps);
