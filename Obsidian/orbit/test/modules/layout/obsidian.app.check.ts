import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, walk } from "../../e2e/hand.ts";

const [shots] = process.argv.slice(2);
const seedFiles: Record<string, string> = {
  "Notes/plain.md": "# Plain note\n\nOrdinary body text for readable width checks.\n",
  "Notes/wide.md": "---\neditor-width: 60\n---\n# Wide note\n\nPer-note width override set to 60 (1300 px).\n",
};

const session = await openOrbitApp({ name: "layout", deadlineMs: 180_000, seedFiles });
const hand = new Hand((method, params) => session.host.cdp!.send(method, params), shots && join(shots, "layout-"));

const ready = async () => {
  await hand.until("Orbit kernel and layout module", () => {
    const app = (window as any).app;
    return Boolean(app?.plugins?.plugins?.orbit?.running && app?.commands?.commands?.["orbit:layout.widen-text"]);
  });
  console.log("Obsidian", await hand.run(() => (window as any).require("electron").ipcRenderer.sendSync("version")));
};

const settle = () => hand.run(async () => {
  await new Promise(requestAnimationFrame);
  await Promise.allSettled(document.getAnimations().filter(a => Number.isFinite(a.effect?.getComputedTiming().endTime)).map(a => a.finished));
});

const closeDialogs = async () => {
  for (let i = 0; i < 4 && await hand.run(() => Boolean(document.querySelector(".orbit-dialog"))); i += 1) {
    await hand.key("Escape", "Escape", 27);
    await new Promise(r => setTimeout(r, 150));
  }
};

/** How often this device has written its open tabs into the records that travel. */
const handedOn = () => hand.run(async () => {
  const { adapter } = (window as any).app.vault, texts: string[] = [];
  const walkThrough = async (folder: string): Promise<void> => {
    const { files, folders } = await adapter.list(folder);
    for (const file of files) texts.push(await adapter.read(file));
    for (const one of folders) await walkThrough(one);
  };
  await walkThrough("Orbit/log");
  return texts.join("\n").split("\n").filter(line => line.includes('"op":"layout.save-tab-handoff"') && !line.includes("remote-mac")).length;
});

const checkDialogLayout = async (label: string, width: number, dark: boolean, forbidTeam: boolean) => {
  await hand.run(d => (window as any).app.changeTheme(d ? "obsidian" : "moonstone"), dark);
  await session.host.cdp!.send("Emulation.setDeviceMetricsOverride", { width, height: 820, deviceScaleFactor: 1, mobile: width === 360 });
  await settle();
  const res = await hand.run(() => {
    const dialog = [...document.querySelectorAll<HTMLElement>(".orbit-dialog")].at(-1);
    if (!dialog) return null;
    const rect = dialog.getBoundingClientRect();
    const body = dialog.querySelector<HTMLElement>(".orbit-dialog-body") ?? dialog;
    return {
      overflow: Math.max(body.scrollWidth - body.clientWidth, rect.right - innerWidth, -rect.left),
      text: dialog.innerText,
    };
  });
  assert.ok(res, `${label}: dialog missing`);
  assert.ok(res.overflow <= 2, `${label}: horizontal overflow ${res.overflow}px`);
  if (forbidTeam) {
    assert.doesNotMatch(res.text, /\b(?:team offer|team layout|colleague|member)\b|团队方案|团队布置|同事|成员/i, `${label}: leaked team words in solo`);
  }
  await hand.picture(label);
};

const steps: [string, () => Promise<void>][] = [];
const step = (name: string, work: () => Promise<void>) => steps.push([name, work]);

step("status bar hosts text-width slider, commands adjust CSS vars, per-note editor-width overrides leaf, and hiding setting works", async () => {
  await hand.until("status bar text-width slider mounted", () =>
    Boolean(document.querySelector(".orbit-status-bar-host .orbit-text-width .orbit-text-width-slider")));

  await hand.run(async () => {
    const app = (window as any).app;
    await app.workspace.getLeaf("tab").openFile(app.vault.getAbstractFileByPath("Notes/plain.md"));
  });
  await hand.until("plain note active", () => (window as any).app.workspace.getActiveFile()?.path === "Notes/plain.md");

  await hand.run(() => (window as any).app.commands.executeCommandById("orbit:layout.widen-text"));
  await hand.until("widen sets 750px on body", () => document.body.style.getPropertyValue("--file-line-width") === "750px");
  assert.equal(await hand.run(() => document.body.style.getPropertyValue("--line-width")), "750px");

  await hand.run(() => (window as any).app.commands.executeCommandById("orbit:layout.reset-text-width"));
  await hand.until("reset clears body width", () => document.body.style.getPropertyValue("--file-line-width") === "");

  await hand.run(async () => {
    const app = (window as any).app;
    await app.workspace.getLeaf("tab").openFile(app.vault.getAbstractFileByPath("Notes/wide.md"));
  });
  await hand.until("wide note applies 1300px on leaf and shows note badge", () => {
    const badge = document.querySelector<HTMLElement>(".orbit-text-width-badge");
    const leaf = (window as any).app.workspace.activeLeaf;
    const leafPx = leaf?.view?.containerEl?.style?.getPropertyValue("--file-line-width");
    return leafPx === "1300px" && badge?.getAttribute("data-source") === "note" && (badge.innerText.includes("60"));
  });

  await hand.picture("status-bar-wide-note");

  await hand.run(async () => {
    const { orbit } = (window as any).app.plugins.plugins.orbit.running;
    await orbit.me.call(orbit.named("config.update"), { set: { "layout.status-bar-entries": ["Text width"] }, for: "device" });
  });
  await hand.until("hiding Text width removes slider", () => !document.querySelector(".orbit-status-bar-host .orbit-text-width"));

  await hand.run(async () => {
    const { orbit } = (window as any).app.plugins.plugins.orbit.running;
    await orbit.me.call(orbit.named("config.update"), { set: { "layout.status-bar-entries": [] }, for: "device" });
  });
  await hand.until("clearing hidden list restores slider", () => Boolean(document.querySelector(".orbit-status-bar-host .orbit-text-width")));
});

step("solo mode layout.offers hides team text and opens cross-device tabs cleanly across sizes", async () => {
  await hand.run(async () => { const { orbit } = (window as any).app.plugins.plugins.orbit.running; await orbit.me.call(orbit.named("layout.open-offers"), {}); });
  await hand.until("solo empty offers dialog", () => Boolean(document.querySelector(".orbit-dialog")));
  for (const dark of [false, true]) {
    for (const width of [1100, 760, 360]) {
      await checkDialogLayout(`solo-empty-${dark ? "dark" : "light"}-${width}`, width, dark, true);
    }
  }

  await hand.run(async () => {
    const { orbit } = (window as any).app.plugins.plugins.orbit.running;
    await orbit.store.commit({
      by: { person: orbit.person },
      via: "sync",
      op: "layout.save-tab-handoff",
      do: [{
        in: "layout.tab-handoff",
        id: `${orbit.person}--remote-mac`,
        made: true,
        seen: [],
        set: {
          key: `${orbit.person}--remote-mac`,
          person: orbit.person,
          device: "remote-mac",
          deviceName: "Studio Mac",
          form: "computer",
          paths: ["Notes/plain.md", "Notes/wide.md", "Notes/missing.md"],
          active: "Notes/plain.md",
          savedAt: new Date(Date.now() + 60_000).toISOString(),
        },
      }],
    });
  });
  await hand.until("Studio Mac tab handoff appears", () =>
    [...document.querySelectorAll<HTMLElement>(".orbit-dialog")].some(el => el.innerText.includes("Studio Mac")));
  await checkDialogLayout("solo-tabs-light-1100", 1100, false, true);
  await checkDialogLayout("solo-tabs-dark-360", 360, true, true);

  await session.host.cdp!.send("Emulation.setDeviceMetricsOverride", { width: 1100, height: 820, deviceScaleFactor: 1, mobile: false });
  await settle();
  const opened = await hand.run(async () => {
    const { orbit } = (window as any).app.plugins.plugins.orbit.running;
    const { out } = await orbit.me.call(orbit.named("layout.open-device-tabs"), { snapshotKey: `${orbit.person}--remote-mac`, mode: "append" }, { press: orbit.press() });
    return out;
  });
  assert.deepEqual(opened, { opened: 2, skippedMissing: 1 });
  await closeDialogs();
});

step("team mode shows concurrent offers side by side across en/zh, light/dark, 1100/760/360 px, and Undo restores exact sidebars", async () => {
  let alone = 0;
  await mkdir(join(session.vault, "Tools", "obsidian"), { recursive: true });
  await writeFile(join(session.vault, "Tools", "obsidian", "sync.json"), "{}");

  for (const language of ["en", "zh"] as const) {
    await hand.run(lang => localStorage.setItem("language", lang), language);
    await session.relaunch();
    await ready();
    await hand.until("team workspace active", () => (window as any).app.plugins.plugins.orbit.running.orbit.me.workspace.kind === "team");
    if (language === "en") alone = await handedOn();
    else assert.equal(await handedOn(), alone, "in a team no open tab goes into the shared log, also not after leaving and starting again");

    if (language === "en") {
      await hand.run(async () => {
        const { orbit } = (window as any).app.plugins.plugins.orbit.running;
        const snap = (title: string) => ({
          schema: 2, form: "computer",
          left: { id: "left-split", type: "split", width: 240, children: [{ id: "lt", type: "tabs", children: [{ id: "fe", type: "leaf", state: { type: "file-explorer", title } }] }] },
          right: { id: "right-split", type: "split", width: 280, children: [{ id: "rt", type: "tabs", children: [{ id: "s1", type: "leaf", state: { type: "search" } }] }] },
          ribbonHidden: {},
        });
        await orbit.store.commit({
          by: { person: "alice" },
          via: "sync",
          op: "layout.publish-team-layout",
          do: [
            { in: "layout.team-template", id: "offer-writing", made: true, seen: [], set: { id: "offer-writing", sidebars: snap("Writing"), startupViews: [{ kind: "note", target: "Notes/plain.md", place: "tab" }], note: "Writing setup", digest: "digest-writing-001", publishedBy: "alice", publishedAt: new Date().toISOString() } },
            { in: "layout.team-template", id: "offer-review", made: true, seen: [], set: { id: "offer-review", sidebars: snap("Review"), startupViews: [], note: "Review setup", digest: "digest-review-002", publishedBy: "bob", publishedAt: new Date().toISOString() } },
          ],
        });
      });
    }

    await hand.run(async () => { const { orbit } = (window as any).app.plugins.plugins.orbit.running; await orbit.me.call(orbit.named("layout.open-offers"), {}); });
    await hand.until("two concurrent team offers rendered", () =>
      [...document.querySelectorAll<HTMLElement>(".orbit-dialog")].some(el =>
        el.innerText.includes("Writing setup") && el.innerText.includes("Review setup")));

    for (const dark of [false, true]) {
      for (const width of [1100, 760, 360]) {
        await checkDialogLayout(`team-${language}-${dark ? "dark" : "light"}-${width}`, width, dark, false);
      }
    }

    if (language === "zh") {
      await session.host.cdp!.send("Emulation.setDeviceMetricsOverride", { width: 1100, height: 820, deviceScaleFactor: 1, mobile: false });
      await hand.run(() => (window as any).app.changeTheme("moonstone"));
      await settle();
      const beforeApply = await hand.run(() => JSON.stringify((window as any).app.workspace.getLayout().left));
      await hand.press("apply first team offer", "应用（保留我的栏宽）", "left", 0);
      await hand.until("undo bar appears after apply", () =>
        [...document.querySelectorAll<HTMLElement>(".orbit-dialog")].some(el => el.innerText.includes("撤销并恢复原布置")));
      await hand.picture("team-zh-undo-bar");
      await hand.press("undo team layout", "撤销并恢复原布置");
      await hand.until("undo bar disappears after restore", () =>
        ![...document.querySelectorAll<HTMLElement>(".orbit-dialog")].some(el => el.innerText.includes("撤销并恢复原布置")));
      const afterUndo = await hand.run(() => JSON.stringify((window as any).app.workspace.getLayout().left));
      assert.equal(afterUndo, beforeApply, "Undo must restore exact prior sidebar arrangement");
    }
    await closeDialogs();
  }
});

await walk(session, hand, "layout", ready, steps);
