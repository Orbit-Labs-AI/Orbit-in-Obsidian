import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { createObsidian } from "../../orbit-testkit/obsidian.mjs";
import { startDevice, whileWaitingForSync } from "./helpers/lifecycle-devices.mjs";

const page = "Notes/a.md", other = "Notes/b.md", image = "Attachments/photo.png", second = "Attachments/two.png";
const shows = (...pictures) => pictures.map(picture => "![[" + picture + "]]").join(" ");
const files = { [page]: shows(image), [other]: shows(image), [image]: "photo" };
const request = (action, ...pictures) => ({ paths: [page], action, choices: Object.fromEntries(pictures.map(picture => ["attachment:" + picture, action])) });
const unused = async device => (await device.service.scan()).findings.filter(finding => finding.type === "orphan-attachment").map(finding => finding.path);

function wordsOf(t, device, options) {
  const host = createObsidian();
  t.after(() => host.dispose());
  const { openImpactDialog } = host.sandbox().require(fileURLToPath(new URL("../lifecycle-dialog.js", import.meta.url)));
  const answer = openImpactDialog(device.service, options), [modal] = host.modals, words = modal.contentEl.textContent;
  modal.close();
  return answer.then(() => words);
}

for (const action of ["delete", "archive"]) test("while Obsidian has not read the links of every note, a picture stays and the dialog says why: " + action, async t => {
  const device = await startDevice(t, { ...files, "Attachments/spare.png": "spare" }, { pace: 100 }), wanted = request(action, image);
  device.forgetLinks(other);
  const impact = await device.service.impact(wanted);
  assert.deepEqual([impact.attachments.collected, impact.attachments.linksUnread, impact.affected], [[], true, true]);
  assert.match(await wordsOf(t, device, { ...wanted, impact }), /still reading the links/);
  assert.deepEqual(await unused(device), [], "nobody can say yet which attachments are unused");
  await device.service.apply(wanted);
  assert.deepEqual([device.has(page), device.has(image)], [false, true]);
  device.readLinks();
  assert.deepEqual(await unused(device), ["Attachments/spare.png"]);
  const { attachments, affected } = await device.service.impact({ paths: [other], action });
  assert.deepEqual([attachments.collected.map(({ path }) => path), attachments.linksUnread, affected], [[image], undefined, true]);
});

const board = "Notes/board.canvas", brokenCanvas = { [board]: "{" };
const readBoard = device => { device.put(board, JSON.stringify({ nodes: [], edges: [] })); };
const waits = {
  "the links of another note": { begin: device => device.forgetLinks(other), end: device => device.readLinks() },
  "the links of the page itself": { begin: device => device.forgetLinks(page), end: device => device.readLinks() },
  "a canvas": { extra: brokenCanvas, begin() {}, end: readBoard },
};
for (const [what, { extra = {}, begin, end }] of Object.entries(waits)) for (const action of ["delete", "archive"]) test("a page goes as confirmed and its picture stays when " + what + " could be read only after the question: " + action, async t => {
  const device = await startDevice(t, { [page]: shows(image), [other]: "Nothing.", [image]: "photo", ...extra }, { pace: 100 }), wanted = request(action);
  begin(device);
  const shown = await device.service.impact(wanted);
  assert.deepEqual(shown.attachments.collected, []);
  end(device);
  assert.deepEqual((await device.service.impact(wanted)).attachments.collected.map(({ path }) => path), [image], "now it would go");
  const { operation } = await device.service.apply({ ...wanted, shown });
  assert.deepEqual([device.has(page), device.textOf(image), operation.state], [false, "photo", "applied"]);
});

test("a page that an agent deletes goes and its picture stays when Obsidian finishes reading the links between the check and the deletion", async t => {
  const device = await startDevice(t, { [page]: shows(image), [other]: "Nothing.", [image]: "photo" }, { pace: 100 });
  device.forgetLinks(other);
  whileWaitingForSync(device, device.readLinks);
  await device.service.apply(request("delete"));
  assert.deepEqual([device.has(page), device.has(image)], [false, true]);
});

test("nothing goes when a picture that every note's links had shown as used by another one would go with the page after all", async t => {
  const device = await startDevice(t, files), shown = await device.service.impact(request("delete"));
  device.put(other, "Nothing.");
  await assert.rejects(device.service.apply({ ...request("delete"), shown }), { code: "CONFLICT" });
  assert.deepEqual([page, image].filter(device.has), [page, image]);
});

test("the pictures of a deleted page go with it although Obsidian reads links again after each file", async t => {
  const device = await startDevice(t, { [page]: shows(image, second), [other]: "Nothing.", [image]: "photo", [second]: "two" });
  for (const path of [page, image]) device.gate.faults.after("trash", { path }, () => { device.forgetLinks(other); setTimeout(device.readLinks, 30); });
  device.forgetLinks(page);
  setTimeout(device.readLinks, 30);
  await device.service.apply(request("delete", image, second));
  assert.deepEqual([page, image, second].filter(device.has), []);
});

test("a picture stays when a note arrives while the page is being deleted and Obsidian has not read that note", async t => {
  const device = await startDevice(t, { [page]: shows(image, second), [image]: "photo", [second]: "two" }, { pace: 100 });
  device.gate.faults.after("trash", { path: image }, () => { device.put(other, shows(second)); device.forgetLinks(other); });
  await device.service.apply(request("delete", image, second));
  assert.deepEqual([page, image, second].filter(device.has), [second]);
});
