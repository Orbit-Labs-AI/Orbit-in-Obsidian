import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, walk } from "../../e2e/hand.ts";

const [shots] = process.argv.slice(2);
const old = "Plans/Delta.md", target = "Notes/Sea Level.md", other = "Review.md";
const before = {
  [old]: "\uFEFF# Delta\r\n\r\nA bank of silt.[^s] ^bank\r\n\r\nThree waves.\r\n\r\n[^s]: Sample 4.\r\n",
  [target]: "# Sea Level\n\nThe shore.\n",
  [other]: "Read [[Delta#^bank|the sample]].\n",
};
const session = await openOrbitApp({ name: "compose-move", deadlineMs: 105_000, seedFiles: before });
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

await walk(session, hand, "moving blocks", ready, [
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
