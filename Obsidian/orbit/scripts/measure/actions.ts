import { setTimeout as delay } from "node:timers/promises";
import type { Host } from "../../../orbit-collab-core/e2e/host.mjs";
import { Hand } from "../../test/e2e/hand.ts";
import { memory, settled, type Meter } from "./machine.ts";
import { thousand } from "./tasks.ts";
import { traceActions, type Step } from "./trace.ts";

export async function actions(host: Host, meter: Meter, cycles: number, leaveBoard = false) {
  const hand = new Hand((method, params) => host.cdp!.send(method, params));
  const legacy = host.device.name === "legacy", bare = host.device.name === "bare";
  const row = legacy ? ".orbit-board-task-row" : ".orbit-list-line[data-kind=row] .orbit-list-name";
  const detail = legacy ? ".orbit-board-task-detail .orbit-board-detail-body" : ".orbit-dialog .orbit-text";
  const settings = legacy ? ".orbit-comments-settings" : bare ? ".vertical-tab-content .setting-item" : ".orbit-setting-find input";
  const command = (name: string) => host.eval(name => {
    if (!(window as any).app.commands.executeCommandById(name)) throw new Error("Unavailable command: " + name);
  }, name);
  const ready: Step = async (name, act, selector, words = "") => {
    await act();
    await host.waitFor((selector, words) => [...document.querySelectorAll<HTMLElement>(selector)]
      .some(el => el.getClientRects().length && el.innerText.includes(words)), [selector, words], { interval: 30, timeout: 12_000, label: name });
  };
  const board = (step: Step) => step("board", () => command(legacy ? "orbit-board:open-board" : "orbit:board.open"), row, "Edit draft");
  const task = (step: Step) => step("task", () => host.eval(async (selector, legacy) => {
    const item = document.querySelector<HTMLElement>(selector)!;
    if (legacy) await (window as any).app.plugins.plugins["orbit-board"].openTask(item.dataset.taskId);
    else item.click();
  }, row, legacy), detail);
  const margin = ".orbit-margin-card[data-open]";
  const thread = `:is(.orbit-dialog, ${margin})`;
  const closeDialog = async () => {
    const open = `.orbit-dialog, .modal-container .modal, ${margin}`;
    for (let i = 0; i < 5 && await host.eval(s => !!document.querySelector(s), open); i++) {
      await host.eval(selector => {
        const card = document.querySelector<HTMLElement>(selector);
        if (card && !card.contains(document.activeElement)) card.focus({ preventScroll: true });
      }, margin);
      await hand.key("Escape", "Escape", 27);
      await delay(100);
    }
    await hand.until("dialog closed", s => !document.querySelector(s), open);
  };
  const closeBoard = async () => {
    await host.eval(selector => {
      const row = document.querySelector(selector);
      const leaves: { detach(): void }[] = [];
      (window as any).app.workspace.iterateAllLeaves((leaf: any) => {
        if (row && leaf.view.containerEl.contains(row)) leaves.push(leaf);
      });
      if (leaves.length !== 1) throw new Error("Expected one open board, found " + leaves.length);
      leaves[0]!.detach();
    }, row);
    await hand.until("board closed", s => !document.querySelector(s), row);
  };
  const openSettings = (step: Step) => step("settings", () => host.eval(variant => {
    const { app } = window as any;
    app.setting.open();
    if (variant !== "bare") app.setting.openTabById(variant === "legacy" ? "orbit-comments" : "orbit");
  }, host.device.name), settings);
  const closeSettings = async () => {
    await host.eval(() => { (window as any).app.setting.close(); });
    await hand.until("settings closed", () => !document.querySelector(".modal-container .modal"));
  };
  const write = async (step: Step) => {
    if (legacy) await hand.reach("Add a description", () => document.querySelector(".orbit-board-detail-body button"));
    const field = legacy ? ".orbit-board-description-editor .cm-content, .orbit-board-description-editor textarea" : ".orbit-dialog .orbit-text";
    await hand.reach("description", (s, n) => document.querySelectorAll(s)[n], field, legacy ? 0 : 1);
    await hand.until("description focused", s => !!document.activeElement?.closest(s), field);
    await step("write", () => hand.type("Correct the draft"), field, "Correct the draft");
  };
  const comment = async (step: Step) => {
    await host.eval(async () => {
      const { app } = window as any;
      await app.workspace.getLeaf(false).openFile(app.vault.getAbstractFileByPath("Notes/Draft 0.md"));
    });
    await command(legacy ? "orbit-comments:comment-document" : "orbit:comment.open-new");
    const editor = legacy ? ".orbit-discussion-live" : thread + " .orbit-composer";
    await hand.until("comment focused", s => !!document.activeElement?.closest(s), editor);
    const comment = "Please check the title";
    await hand.type(comment);
    await step("comment", async () => {
      await hand.key("Enter", "Enter", 13, 4);
      if (!legacy && await host.eval(s => document.activeElement?.closest(s)?.textContent?.includes("Please check the title"), editor)) {
        await hand.key("Enter", "Enter", 13, 4);
      }
    }, legacy ? ".orbit-comments-sent, .orbit-discussion-text, .orbit-comments-note-body" : thread + " [data-entry]", comment);
    await closeDialog();
  };

  await host.eval(() => { (window as any).app.vault.setConfig("settingsPopoutWindow", false); });
  if (!bare) await thousand(host);
  if (leaveBoard) { await board(ready); return; }
  await settled(host, meter);
  let drawn: { elements: number; rows: number; inWindow: number } | undefined;
  const times = await traceActions(host, async step => {
    if (!bare) {
      await board(step);
      drawn = await host.eval(selector => {
        const lines = [...document.querySelectorAll(selector)];
        const root = lines[0]!.closest(".workspace-leaf-content")!;
        const inWindow = lines.filter(line => {
          const rect = line.getBoundingClientRect();
          return rect.width && rect.height && rect.top < innerHeight && rect.bottom > 0;
        }).length;
        return { elements: root.getElementsByTagName("*").length, rows: lines.length, inWindow };
      }, row);
      await task(step);
      await write(step);
      await closeDialog();
      await closeBoard();
      await comment(step);
    }
    await openSettings(step);
    if (!bare && !legacy) {
      await host.eval(s => { document.querySelector<HTMLInputElement>(s)!.select(); }, settings);
      await step("search", () => hand.type("export"), ".orbit-setting-find-results");
    }
    await closeSettings();
  });
  await settled(host, meter);
  const before = await memory(host, meter);
  for (let i = 0; i < cycles; i++) {
    if (!bare) {
      await board(ready);
      await task(ready);
      await closeDialog();
      await closeBoard();
    }
    await openSettings(ready);
    await closeSettings();
  }
  await settled(host, meter);
  const after = await memory(host, meter);
  return { times, drawn, before, cycles, after };
}
