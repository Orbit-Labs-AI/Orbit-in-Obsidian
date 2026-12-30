import { appCheckArgs } from "../../kit/app-parts.ts";
import assert from "node:assert/strict";
import { join, resolve } from "node:path";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, installWith, shows, walk } from "../../e2e/hand.ts";

const { shots } = appCheckArgs(), NOTE = "Notes/Harbour.md";
const session = await openOrbitApp({
  name: "chat-shelf",
  deadlineMs: 90_000,
  seedFiles: {
    [NOTE]: "# Harbour fees\n\nThe fee rises with the tide, but nobody has said by how much.\n\nTwelve boats lie here.\n",
  },
});
await installWith(session.pluginDir, resolve(import.meta.dirname, "shelf.modules.ts"));
const send = (method: string, params?: Record<string, unknown>) => session.host.cdp!.send(method, params);
const hand = new Hand(send, shots && join(shots, "shelf-"));
const rest = (ms: number) => new Promise(done => setTimeout(done, ms));

const said = (words: string) => hand.until(words, shows, words);
const gone = (words: string) => hand.until(`no ${words}`, (w: string) => !document.body.innerText.includes(w), words);
const desk = (what: "say" | "finish" | "fail", ...input: unknown[]) => hand.run((w: string, args: unknown[]) => (window as any).desk[w](...args), what, input);
const letters = async (text: string) => { for (const one of text) await hand.type(one); };
const enter = () => hand.key("Enter", "Enter", 13, 0);
const view = ".workspace-leaf-content[data-type='orbit-alphaino.chat']";
const command = (id: string) => hand.run((id: string) => { (window as any).app.commands.executeCommandById(`orbit:${id}`); }, id);
const triggerRowAction = async (rowText: string, actionLabel: string) => {
  const mode = await hand.run((view: string, rowText: string, actionLabel: string) => {
    const rows = [...document.querySelectorAll<HTMLElement>(`${view} .orbit-list [role=row]`)];
    const row = rows.find(r => r.getClientRects().length && r.textContent?.includes(rowText));
    if (!row) return "no-row";
    row.focus();
    const buttons = [...row.querySelectorAll<HTMLButtonElement>(".orbit-list-actions button")];
    const direct = buttons.find(b => b.textContent?.trim() === actionLabel || b.getAttribute("aria-label") === actionLabel);
    if (direct) { direct.click(); return "direct"; }
    const more = buttons.find(b => b.textContent?.trim() === "More" || b.getAttribute("aria-label") === "More") ?? buttons.at(-1);
    if (more) { more.click(); return "menu"; }
    return "no-button";
  }, view, rowText, actionLabel);
  assert.notEqual(mode, "no-row", `row exists for "${rowText}"`);
  assert.notEqual(mode, "no-button", `action button exists for "${rowText}"`);
  if (mode === "menu") await hand.press(`${actionLabel} in row menu`, actionLabel);
};
const chatOpen = () => hand.until("the field of the chat", () => [...document.querySelectorAll(".orbit-composer .cm-content")].some(one => one.getClientRects().length));
const call = (id: string, input: unknown) => hand.run(async (id: string, input: any) => {
  const { orbit } = (window as any).app.plugins.plugins.orbit.running;
  return (await orbit.me.call(orbit.named(id), input)).out;
}, id, input) as Promise<any>;

await walk(session, hand, "chat shelf", async () => {
  await hand.until("the kernel runs", () => !!(window as any).app?.plugins?.plugins?.orbit?.running?.orbit);
}, [
  ["answer stands at the centre and All chats lists Now, Today and Pinyin search", async () => {
    await hand.run(async (path: string) => {
      const { workspace } = (window as any).app;
      await workspace.openLinkText(path, "", false);
      (window as any).app.plugins.plugins.orbit.shell.host.language.value = "en";
    }, NOTE);
    await command("alphaino.open");
    await chatOpen();
    await call("alphaino.create-question", { words: "港口费用说明" });
    await call("alphaino.create-question", { words: "Harbour tide notes" });
    await letters("What is the mooring fee?");
    await enter();
    await hand.until("Stop button", () => [...document.querySelectorAll(".orbit-composer-foot button.mod-cta")].some(b => b.textContent?.trim() === "Stop"));
    await desk("say", "The harbour mooring fee is **40 crowns** at low tide and 55 at high tide.");
    await desk("finish");
    await said("40 crowns");
    const below = await hand.run(() => [".orbit-chat-clip button", ".orbit-chat-line", ".orbit-composer-foot button"].map(part => {
      const box = document.querySelector<HTMLElement>(".orbit-chat-writing " + part)!.getBoundingClientRect();
      return Math.round(box.top + box.height / 2);
    }));
    assert.ok(Math.max(...below) - Math.min(...below) <= 2, "the clip, the model and Send stand in one line: " + below.join(", "));
    await hand.picture("1-centre");

    await hand.press("All chats", "All chats");
    await said("港口费用说明");
    await said("Harbour tide notes");
    await hand.picture("2-list");

    const searchOpen = await hand.run((view: string) => {
      const root = document.querySelector<HTMLElement>(view);
      const input = root?.querySelector<HTMLInputElement>(".orbit-page-find input");
      if (input && input.getClientRects().length) { input.focus(); return "input"; }
      const seek = root?.querySelector<HTMLButtonElement>(".orbit-page-seek > button");
      if (seek && seek.getClientRects().length) { seek.click(); return "seek"; }
      const more = root?.querySelector<HTMLButtonElement>(".orbit-page-more > button");
      if (more && more.getClientRects().length) { more.click(); return "more"; }
      return "none";
    }, view);
    assert.notEqual(searchOpen, "none", "Page find control exists");
    if (searchOpen === "more") {
      await hand.until("Find in More menu", () => !!document.querySelector<HTMLElement>('.orbit-menu-line[data-line="page.find"]'));
      await hand.clickOn('.orbit-menu-line[data-line="page.find"]');
    }
    await hand.until("search input visible", (view: string) => {
      const input = document.querySelector<HTMLInputElement>(`${view} .orbit-page-find input`);
      return !!(input && input.getClientRects().length);
    }, view);
    await hand.run((view: string) => { document.querySelector<HTMLInputElement>(`${view} .orbit-page-find input`)!.focus(); }, view);
    await letters("gkfy");
    await said("港口费用说明");
    await gone("Harbour tide notes");
    await hand.picture("3-pinyin");
    await hand.run((view: string) => {
      const input = document.querySelector<HTMLInputElement>(`${view} .orbit-page-find input`)!;
      input.value = "";
      input.dispatchEvent(new Event("input", { bubbles: true }));
      document.querySelector<HTMLButtonElement>(`${view} [data-finding] .orbit-page-find > button`)?.click();
    }, view);
    await said("Harbour tide notes");
  }],
  ["rename, instant delete with Undo, and Restore from Deleted group all work in the list", async () => {
    await triggerRowAction("Harbour tide notes", "Rename");
    await hand.until("rename dialog", () => !!document.querySelector<HTMLInputElement>("[role=dialog] input"));
    await hand.run(() => {
      const input = document.querySelector<HTMLInputElement>("[role=dialog] input")!;
      input.focus();
      input.select();
    });
    await letters("Tide table 2026");
    await hand.reach("Save rename", () => [...document.querySelectorAll<HTMLButtonElement>("[role=dialog] button")].find(b => b.textContent?.trim() === "Rename"));
    await hand.until("rename dialog closed", () => !document.querySelector("[role=dialog]"));
    await said("Tide table 2026");

    await triggerRowAction("Tide table 2026", "Delete chat");
    await said("Deleted “Tide table 2026”.");
    assert.equal(await hand.run(() => !!document.querySelector("[role=alertdialog]")), false, "no confirm dialog");
    await hand.press("Undo delete", "Undo");
    await hand.until("restored row in list", (view: string) => [...document.querySelectorAll<HTMLElement>(`${view} .orbit-list [role=row]`)].some(r => r.textContent?.includes("Tide table 2026") && r.querySelector(".orbit-list-actions button")), view);

    await triggerRowAction("Tide table 2026", "Delete chat");
    await said("Deleted “Tide table 2026”.");
    await hand.run((view: string) => {
      const rows = [...document.querySelectorAll<HTMLElement>(`${view} .orbit-list [role=row]`)];
      const group = rows.find(r => r.textContent?.includes("Deleted"));
      group?.querySelector<HTMLElement>(".orbit-stem-fold")?.click();
    }, view);
    await said("Tide table 2026");
    await triggerRowAction("Tide table 2026", "Restore");
    await said("Restored “Tide table 2026”.");
    await hand.reach("the chat in the list", () => [...document.querySelectorAll<HTMLElement>(".orbit-list-line .orbit-list-words")].find(one => one.textContent === "Tide table 2026"));
    await chatOpen();
  }],
  ["pictures come in by button, drop and paste, survive restart, and blind/scan/locked/too-large files warn before Send", async () => {
    await hand.until("attachment picker ready", (view: string) => !!(document.querySelector(`${view} input.orbit-chat-file-input`) && document.querySelector(`${view} .orbit-chat-writing`)), view);
    await hand.run(() => {
      const mk = (name: string, type: string, bytes: number[]) => new File([new Uint8Array(bytes)], name, { type });
      const input = document.querySelector<HTMLInputElement>("input.orbit-chat-file-input")!;
      const dt1 = new DataTransfer();
      dt1.items.add(mk("harbour.png", "image/png", [0x89, 0x50, 0x4e, 0x47, 1, 2, 3]));
      input.files = dt1.files;
      input.dispatchEvent(new Event("change", { bubbles: true }));

      const composer = document.querySelector<HTMLElement>(".orbit-chat-writing")!;
      const dt2 = new DataTransfer();
      dt2.items.add(mk("tide.png", "image/png", [0x89, 0x50, 0x4e, 0x47, 4, 5, 6]));
      composer.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: dt2 }));

      const dt3 = new DataTransfer();
      dt3.items.add(mk("boat.png", "image/png", [0x89, 0x50, 0x4e, 0x47, 7, 8, 9]));
      composer.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: dt3 }));
    });
    await said("harbour.png");
    await said("tide.png");
    await said("boat.png");

    await hand.run(() => {
      for (const btn of document.querySelectorAll<HTMLButtonElement>(".orbit-toast button, [role=status] button, .orbit-layer button")) {
        if (btn.getAttribute("aria-label") === "Close" || btn.textContent?.trim() === "Close") btn.click();
      }
    });
    await rest(250);
    await hand.press("Switch to blind model", "Claude Opus 5.6 · medium");
    await said("Plain Text · medium");
    await said("Plain Text can’t see pictures, so this one is not sent.");

    await hand.run(() => {
      const composer = document.querySelector<HTMLElement>(".orbit-chat-writing")!;
      const enc = new TextEncoder();
      const lockedPdf = new File([enc.encode("%PDF-1.7\n1 0 obj << /Encrypt 2 0 R >> endobj\n%%EOF")], "secret.pdf", { type: "application/pdf" });
      const scanPdf = new File([enc.encode("%PDF-1.7\n1 0 obj << /Type /XObject /Subtype /Image >> endobj\n%%EOF")], "scan.pdf", { type: "application/pdf" });
      const hugePdf = new File([new Uint8Array(21 * 1024 * 1024)], "huge.pdf", { type: "application/pdf" });
      const dt = new DataTransfer();
      dt.items.add(lockedPdf);
      dt.items.add(scanPdf);
      dt.items.add(hugePdf);
      composer.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: dt }));
    });
    await said("secret.pdf: This file is locked with a password and will not be sent.");
    await said("scan.pdf: This file holds pictures only, no words; it may be a scan and will not be sent.");
    await said("huge.pdf: This file is too large to read and will not be sent.");
    await hand.picture("4-attach-warnings");

    const overflow = await hand.run(() => [...document.querySelectorAll<HTMLElement>(".orbit-page-body, .orbit-page-body *")]
      .filter(one => one.getClientRects().length && one.scrollWidth > one.clientWidth + 1 && getComputedStyle(one).overflowX === "visible" && getComputedStyle(one).display !== "inline" && !one.closest(".cm-editor, [data-unseen]") && !one.matches("[data-unseen]"))
      .map(one => `${one.className} ${one.scrollWidth}>${one.clientWidth}`)
      .slice(0, 6));
    assert.deepEqual(overflow, [], "no horizontal overflow in shelf view");

    await rest(400);
    await hand.run(async () => {
      const { plugins } = (window as any).app;
      await plugins.disablePlugin("orbit");
      await plugins.enablePlugin("orbit");
    });
    await hand.until("kernel runs after restart", () => !!(window as any).app?.plugins?.plugins?.orbit?.running?.orbit);
    await command("alphaino.open");
    await chatOpen();
    await said("harbour.png");
    await said("tide.png");
    await said("boat.png");
  }],
]);
