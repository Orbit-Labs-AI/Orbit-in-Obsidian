import { appCheckArgs } from "../../kit/app-parts.ts";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, pastFirstPage, walk } from "../../e2e/hand.ts";

const { shots } = appCheckArgs();
const old = "Plans/Delta.md", target = "Notes/Sea Level.md", other = "Review.md";
const long = "Plans/Long.md", parts = ["Notes/One.md", "Notes/Two.md", "Notes/Three.md", "Notes/Four.md", "Notes/Five.md"];
const before = {
  [old]: "\uFEFF# Delta\r\n\r\nA bank of silt.[^s] ^bank\r\n\r\nThree waves.\r\n\r\n[^s]: Sample 4.\r\n",
  [target]: "# Sea Level\n\nThe shore.\n",
  [other]: "Read [[Delta#^bank|the sample]].\n",
  [long]: "# Long\n\n" + Array.from({ length: 30 }, (_, i) => `## Part ${i + 1}\n\nThe words of part ${i + 1}.\n`).join("\n"),
  ...Object.fromEntries(parts.map((path, i) => [path, `# ${path.slice(6, -3)}\n\nA short note, number ${i + 1}.\n`])),
};
const session = await openOrbitApp({ name: "compose-move", deadlineMs: 240_000, seedFiles: before });
const hand = new Hand((method, params) => session.host.cdp!.send(method, params), shots && join(shots, "move-"));
const ready = () => hand.until("the kernel", () => (window as any).app?.plugins?.plugins?.orbit?.running);
const onDisk = (path: string) => readFile(join(session.vault, path), "utf8");
const call = <T>(id: string, input: object) => hand.run(async (id, input) => {
  const { orbit } = (window as any).app.plugins.plugins.orbit.running;
  return (await orbit.me.call(orbit.named(id), input)).out;
}, id, input) as Promise<T>;
const open = (path: string) => hand.run(async path => {
  const { workspace, vault } = (window as any).app;
  await workspace.getLeaf(false).openFile(vault.getFileByPath(path));
}, path);
const choose = async () => {
  const { blocks, version } = await call<{ blocks: { text: string; at: string }[]; version: string }>("docmodel.get", { file: old });
  return { file: old, blocks: [blocks.find(({ text }) => text.includes("bank of silt"))!.at], since: version };
};
async function undo() {
  await hand.reach("Undo", () => [...document.querySelectorAll("button")].find(one => one.innerText.trim() === "Undo"));
  await hand.until("taken back", async () => {
    const { orbit } = (window as any).app.plugins.plugins.orbit.running;
    const { out } = await orbit.me.call(orbit.named("compose.list"), {});
    return out.works[0]?.state === "undone";
  });
  for (const [path, text] of Object.entries(before)) assert.equal(await onDisk(path), text);
}

const shape = (width: number, height: number, finger: boolean) => session.host.cdp!.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: finger ? 2 : 1, mobile: finger });
const touch = (on: boolean) => session.host.cdp!.send("Emulation.setTouchEmulationEnabled", on ? { enabled: true, maxTouchPoints: 5 } : { enabled: false });
const night = (on: boolean) => hand.run(on => { (window as any).app.changeTheme(on ? "obsidian" : "moonstone"); }, on);
const settle = () => new Promise(done => setTimeout(done, 300));
const inputs = { split: { as: "split", path: long }, join: { as: "join", paths: parts } } as const;
const acts = {
  en: { split: "Split into 30 notes", join: "Join 5 notes", remove: "Remove" },
  zh: { split: "拆成 30 篇笔记", join: "合并 5 篇笔记", remove: "移出" },
} as const;
const shown = (name: "split" | "join") => hand.until("the " + name + " dialog", () => Boolean(document.querySelector(".orbit-dialog button[data-tone=main]")));
const gone = () => hand.until("the dialog closes", () => !document.querySelector(".orbit-dialog"));
/** What the dialog shows, in the words of the language it was opened in. */
const facts = (remove: string) => hand.run(remove => {
  const dialog = document.querySelector<HTMLElement>(".orbit-dialog")!;
  const named = [...dialog.querySelectorAll("button")].map(one => one.getAttribute("aria-label") || one.innerText.trim());
  const row = dialog.querySelector<HTMLElement>(".orbit-setting-sheet button"), search = dialog.querySelector<HTMLElement>(".orbit-setting-sheet input");
  return {
    act: dialog.querySelector<HTMLElement>(".orbit-setting-sheet-act [data-tone=main]")?.innerText.trim() ?? null,
    filled: [...dialog.querySelectorAll<HTMLElement>("button[data-tone=main]")].filter(one => one.getClientRects().length).length,
    paths: named.filter(text => text.endsWith(".md")).length,
    chosen: [...dialog.querySelectorAll<HTMLElement>(".orbit-action-row > .orbit-sentence-pattern")].filter(one => one.getClientRects().length).map(one => one.innerText.trim()),
    removes: named.filter(text => text === remove).length,
    above: row && search ? Boolean(row.compareDocumentPosition(search) & Node.DOCUMENT_POSITION_FOLLOWING) : null,
  };
}, remove);
/** Nothing of the dialog leaves the window. */
const stuck = () => hand.run(() => {
  const dialog = document.querySelector<HTMLElement>(".orbit-dialog")!;
  const { left, right } = dialog.getBoundingClientRect(), wrong: string[] = [];
  if (left < -1 || right > innerWidth + 1) wrong.push("the dialog leaves the window");
  for (const one of dialog.querySelectorAll<HTMLElement>(".orbit-setting-sheet *")) { const box = one.getBoundingClientRect(); if (box.width > 1 && (box.left < left - 1 || box.right > right + 1)) wrong.push(String(one.className) + " sticks out"); }
  return wrong;
});
async function looks(language: "en" | "zh") {
  for (const dark of [false, true]) for (const [width, height, finger] of [[1100, 800, false], [390, 844, true], [360, 740, true]] as const) {
    await night(dark);
    await hand.until("the requested theme", dark => document.body.classList.contains(dark ? "theme-dark" : "theme-light"), dark);
    await shape(width, height, finger);
    await touch(finger);
    for (const name of ["split", "join"] as const) {
      await call("compose.open", inputs[name]);
      await shown(name);
      await settle();
      await hand.picture(`${language}-${dark ? "dark" : "light"}-${width}-${name}`);
      await hand.key("Escape", "Escape", 27);
      await gone();
    }
  }
  await shape(1100, 800, false);
  await touch(false);
  await night(false);
}
async function proves(language: "en" | "zh") {
  for (const name of ["split", "join"] as const) {
    await shape(1100, 800, false);
    await touch(false);
    await call("compose.open", inputs[name]);
    await shown(name);
    await settle();
    const seen = await facts(acts[language].remove);
    assert.equal(seen.act, acts[language][name], "the act names the count");
    assert.equal(seen.filled, 1, "one visible filled button");
    assert.equal(seen.paths, 0, "no button is named by a path");
    assert.equal(seen.removes, name === "join" ? 5 : 0, "each chosen note is removed by its verb");
    if (name === "join") {
      assert.equal(seen.above, true, "the chosen order stands above the picker");
      assert.deepEqual(seen.chosen, parts, "the selected notes are named in order");
    }
    for (const [width, height] of [[390, 844], [360, 740]] as const) {
      await shape(width, height, true);
      await touch(true);
      await settle();
      assert.deepEqual(await stuck(), [], name + " at " + width + " px");
    }
    await hand.key("Escape", "Escape", 27);
    await gone();
  }
  await shape(1100, 800, false);
  await touch(false);
}
await walk(session, hand, "moving blocks", ready, [
  ["the split and join dialogs stand at three sizes in both looks and both languages, the act names the count, the chosen order stands above the picker and nothing sticks out under a finger", async () => {
    await looks("en");
    await hand.run(() => { localStorage.setItem("language", "zh"); });
    await session.keepStored("language");
    await session.relaunch({ enableOrbit: true });
    await ready();
    await pastFirstPage(hand);
    await looks("zh");
    await proves("zh");
    await hand.run(() => { localStorage.setItem("language", "en"); });
    await session.keepStored("language");
    await session.relaunch({ enableOrbit: true });
    await ready();
    await pastFirstPage(hand);
    await proves("en");
  }],
  ["a block and its footnote move, another note follows, Undo restores all bytes", async () => {
    await open(old);
    const answer = await call<{ twice: boolean; along: { footnotes: number } }>("compose.move", { ...await choose(), to: target });
    assert.equal(answer.twice, false);
    assert.equal(answer.along.footnotes, 1);
    assert.match(await onDisk(target), /A bank of silt\.\[\^s\] \^bank/);
    assert.match(await onDisk(target), /Sample 4/);
    assert.doesNotMatch(await onDisk(old), /A bank of silt/);
    assert.match(await onDisk(other), /Sea Level#\^bank\|the sample/);
    await hand.picture("moved");
    await undo();
    await hand.picture("back");
  }],
  ["taking a passage into a new note leaves its link, Undo takes the new note back", async () => {
    const result = await call<{ made: { path: string }[] }>("compose.take-out", { ...await choose(), title: "Silt sample" });
    assert.equal(result.made[0]!.path, "Plans/Silt sample.md");
    assert.match(await onDisk(result.made[0]!.path), /Sample 4/);
    assert.match(await onDisk(old), /Silt sample/);
    await hand.picture("taken-out");
    await undo();
    await assert.rejects(onDisk(result.made[0]!.path), { code: "ENOENT" });
  }],
]);
