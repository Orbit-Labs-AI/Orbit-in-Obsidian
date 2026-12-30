// Erasing an AlphainO conversation for good, in the real Obsidian: node test/modules/store/erase-chat.app.check.ts [chat] [folder for pictures]
import { appCheckArgs } from "../../kit/app-parts.ts";
import assert from "node:assert/strict";
import { openOrbitApp } from "../../e2e/app.ts";
import { pastFirstPage } from "../../e2e/hand.ts";
import { call, closeOrbitLayers, foundBytes, indexedDbHoldings, makeHand, needles, ready, skipState, snapshotFiles, still, waitFor } from "../../e2e/walk-kit.ts";

export const appParts = ["chat"] as const;
const { shots } = appCheckArgs(appParts);
const PRIVATE_BYTES = "PRIVATE-FILE-BYTES-7a2e";
const TITLE = "海港附件核对 K9X2";
const QUESTION = "请保存这个附件-7b41";

const session = await openOrbitApp({ name: "erase-chat", deadlineMs: 200_000, seedFiles: { "Notes/Keep.md": "# Keep\n" } });
const hand = makeHand(session, shots, "erase-chat-", 12_000);
const settle = () => still(hand);
const eraseDialog = async (title: string, expected: readonly string[]) => {
  await hand.until("the erase dialog", () => [...document.querySelectorAll<HTMLElement>('[role="alertdialog"]')].some(one => one.getClientRects().length > 0));
  const text = await hand.run(() => [...document.querySelectorAll<HTMLElement>('[role="alertdialog"]')].filter(one => one.getClientRects().length > 0).map(one => one.innerText.replace(/\s+/g, " ").trim()).join("\n"));
  for (const one of [...expected, title, "取消", "彻底抹除"]) assert.ok(text.includes(one), "dialog missing " + one + ": " + text);
  return text;
};
function rowErase(title: string): Element | null {
  const row = [...document.querySelectorAll<HTMLElement>(".workspace-leaf.mod-active .orbit-list-line[data-kind=row]")].find(one => one.innerText.includes(title));
  return [...row?.querySelectorAll<HTMLElement>(".orbit-list-actions button") ?? []].find(one => (one.getAttribute("aria-label") ?? one.innerText.trim()) === "彻底抹除…") ?? null;
}
function rowMore(title: string): Element | null {
  const row = [...document.querySelectorAll<HTMLElement>(".workspace-leaf.mod-active .orbit-list-line[data-kind=row]")].find(one => one.innerText.includes(title));
  return [...row?.querySelectorAll<HTMLElement>(".orbit-list-actions button") ?? []].find(one => (one.getAttribute("aria-label") ?? one.innerText.trim()) === "更多") ?? null;
}
const listWords = [...needles(TITLE, "title"), ...needles(QUESTION, "question")];

let failed = 0;
try {
  await session.launch({ enableOrbit: true });
  await ready(hand, "orbit:alphaino.open");
  await pastFirstPage(hand);
  await hand.run(() => localStorage.setItem("language", "zh"));
  await session.relaunch({ enableOrbit: false });
  await ready(hand, "orbit:alphaino.open");
  await settle();
  await session.host.cdp!.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });

  const privateFile = await hand.run(async (bytes: string) => {
    const { orbit } = (window as any).app.plugins.plugins.orbit.running;
    const name = await orbit.store.putPrivateFile(new TextEncoder().encode(bytes));
    const out = (await orbit.me.call(orbit.named("alphaino.create-question"), { words: "请保存这个附件-7b41", files: [{ name, title: "secret-note.txt", type: "text/plain" }] }, { press: orbit.press() })).out;
    await orbit.me.call(orbit.named("alphaino.update-chat"), { chat: out.chat, title: "海港附件核对 K9X2" }, { press: orbit.press() });
    await orbit.still();
    return name as string;
  }, PRIVATE_BYTES);
  await settle();
  const attachmentWords = [...needles(PRIVATE_BYTES, "private-bytes"), ["hash", Buffer.from(privateFile + ".bin", "utf8")] as const];
  const allWords = [...attachmentWords, ...listWords];
  const before = await foundBytes([session.vault], skipState, allWords);
  for (const kind of ["private-bytes", "hash", "title", "question"]) assert.ok(before.some(hit => hit.includes(kind)), "positive control: the vault holds the " + kind + " words before erasing: " + JSON.stringify(before));
  const idbWords = [TITLE, QUESTION, PRIVATE_BYTES, privateFile];
  console.log("IndexedDB before erasing: " + JSON.stringify(await indexedDbHoldings(hand, idbWords)));

  await hand.run(() => { (window as any).app.commands.executeCommandById("orbit:alphaino.open"); });
  await hand.until("the chat page", () => !!document.querySelector(".workspace-leaf.mod-active .orbit-page"));
  if (await hand.run(() => [...document.querySelectorAll<HTMLElement>(".workspace-leaf.mod-active button")].some(one => one.getClientRects().length > 0 && one.innerText.trim() === "全部对话"))) {
    await hand.press("all conversations", "全部对话");
  }
  await hand.until("the private chat row", () => [...document.querySelectorAll<HTMLElement>(".workspace-leaf.mod-active .orbit-list-line[data-kind=row]")].some(one => one.getClientRects().length > 0 && one.innerText.includes("海港附件核对 K9X2")));

  const openRowErase = async () => {
    const actions = await hand.run((title: string) => {
      const row = [...document.querySelectorAll<HTMLElement>(".workspace-leaf.mod-active .orbit-list-line[data-kind=row]")].find(one => one.innerText.includes(title));
      row?.focus();
      const buttons = [...row?.querySelectorAll<HTMLElement>(".orbit-list-actions button") ?? []].filter(one => one.getClientRects().length > 0);
      return { direct: buttons.some(one => (one.getAttribute("aria-label") ?? one.innerText.trim()) === "彻底抹除…"), more: buttons.some(one => (one.getAttribute("aria-label") ?? one.innerText.trim()) === "更多"), names: buttons.map(one => one.getAttribute("aria-label") ?? one.innerText.trim()) };
    }, TITLE);
    assert.ok(actions.direct || actions.more, "the chat row exposes erase or its more menu: " + JSON.stringify(actions));
    if (actions.more) {
      await hand.reach("row more menu", rowMore, TITLE);
      await hand.until("row menu open", () => [...document.querySelectorAll<HTMLElement>("[role=menuitem], .orbit-menu-line, .orbit-layer button")].some(one => one.getClientRects().length > 0 && one.innerText.trim() === "彻底抹除…"));
      const order = await hand.run(() => [...document.querySelectorAll<HTMLElement>("[role=menuitem], .orbit-menu-line, .orbit-layer button")].filter(one => one.getClientRects().length > 0 && !one.closest("[inert]")).map(one => one.innerText.trim()).filter(Boolean));
      const erase = order.indexOf("彻底抹除…"), del = order.findIndex(word => word.startsWith("删除"));
      assert.ok(erase >= 0 && del === erase + 1, "erase stands just before Delete in the chat row menu: " + JSON.stringify(order));
      await hand.picture("chat-row-menu");
      await hand.press("erase", "彻底抹除…");
    } else {
      await hand.reach("erase directly on row", rowErase, TITLE);
    }
    await eraseDialog(TITLE, ["与“删除”不同", "无法撤销"]);
  };

  await openRowErase();
  await hand.picture("chat-dialog");
  const beforeCancel = await snapshotFiles(session.vault, skipState);
  await hand.press("cancel", "取消");
  await hand.until("the erase dialog closes on Cancel", () => ![...document.querySelectorAll<HTMLElement>('[role="alertdialog"]')].some(one => one.getClientRects().length > 0));
  assert.deepEqual(await snapshotFiles(session.vault, skipState), beforeCancel, "Cancel wrote nothing");
  assert.equal((await call(hand, "alphaino.list-chats", { words: TITLE })).chats.length, 1, "Cancel keeps the chat");

  await openRowErase();
  await hand.press("erase for good", "彻底抹除");
  await waitFor("the chat is gone", async () => (await call(hand, "alphaino.list-chats", { words: TITLE })).chats.length === 0, 15_000);
  await settle();

  const vaultHits = await foundBytes([session.vault], skipState, allWords);
  assert.deepEqual(vaultHits, [], "every word of the conversation and its attachment is gone from the vault: " + vaultHits.join(", "));
  const idbAfter = await indexedDbHoldings(hand, idbWords);
  assert.deepEqual(idbAfter.filter(hit => /^orbit[:\-]/.test(hit.database)), [], "Orbit IndexedDB holds no live record with the conversation words: " + JSON.stringify(idbAfter));
  if (idbAfter.length) console.log("other IndexedDB holds only path keys: " + JSON.stringify(idbAfter));
  const deviceClean = async (when: string) => {
    const hits = await foundBytes([session.userdata], () => false, allWords);
    const outsideWal = hits.filter(hit => !/\.indexeddb\.leveldb\/[^/]+\.log /.test(hit));
    assert.deepEqual(outsideWal, [], "no conversation word or attachment byte remains in the device's Orbit data " + when + ": " + outsideWal.join(", "));
    if (hits.length) console.log("browser IndexedDB WAL keeps old bytes until compaction (#24495), not Orbit records, " + when + ": " + hits.length + " hit(s)");
  };
  await deviceClean("after erasing");

  await session.relaunch({ enableOrbit: false });
  await ready(hand, "orbit:alphaino.open");
  await settle();
  assert.equal((await call(hand, "alphaino.list-chats", { words: TITLE })).chats.length, 0, "chat still gone after restart");
  assert.deepEqual(await foundBytes([session.vault], skipState, allWords), [], "still no words or attachment bytes in the vault after restart");
  assert.deepEqual((await indexedDbHoldings(hand, idbWords)).filter(hit => /^orbit[:\-]/.test(hit.database)), [], "Orbit IndexedDB still holds no live record with the conversation words after restart");
  await deviceClean("after restart");
  await hand.picture("chat-after-restart");
  const errors = session.host.consoleErrors.filter(one => /orbit/i.test(one));
  assert.deepEqual(errors.slice(0, 3), [], "no Orbit console errors");
  console.log("PASS erase-chat: menu order (or row action), dialog, Cancel writes nothing, confirm clears every conversation word and attachment byte from the vault and from device data except Chromium LevelDB WAL (#24495); gone after restart");
} catch (error) {
  failed = 1;
  console.log("FAIL " + ((error as Error)?.stack ?? error));
  await hand.failure("erase-chat", error).catch(() => {});
} finally {
  await closeOrbitLayers(hand).catch(() => {});
  await session.close().catch(() => {});
}
process.exit(failed ? 1 : 0);
