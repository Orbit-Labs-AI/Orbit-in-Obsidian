import assert from "node:assert/strict";
import { test } from "node:test";
import { openChrome, within } from "../kit/chrome.ts";
import { serve } from "../kit/serve.ts";

test("words of a picture that cover each other or leave its frame are found; a clear picture and words that are not drawn are not", async () => {
  const files = await serve();
  const chrome = await openChrome();
  try {
    const screen = await chrome.page(`${files.url}/test/ui/gallery/index.html?bare`);
    await screen.size(800, 600);
    await within(20_000, "the page did not start", (async () => { while (!await screen.run(() => "orbit" in window)) await new Promise(done => setTimeout(done, 10)); })());
    const found = await screen.run(async (source: string) => {
      const { faults } = await import(source);
      const picture = (from: string, words: string) => `<div class="orbit" data-from="${from}"><svg width="200" height="80" viewBox="0 0 200 80">${words}</svg></div>`;
      const stage = document.createElement("div");
      stage.innerHTML = [
        picture("clear", '<text x="10" y="20">Handbook</text><text x="10" y="60">Product</text>'),
        picture("crowded", '<text x="10" y="20">Handbook</text><text x="10" y="24">Product</text>'),
        picture("over", '<text x="160" y="20">Handbook</text>'),
        picture("unseen", '<text x="10" y="20">Handbook</text><text x="10" y="24" visibility="hidden">Product</text><text x="10" y="24" display="none">Hidden</text>'),
      ].join("");
      document.body.append(stage);
      return ["clear", "crowded", "over", "unseen"].map((from): string[] => faults(stage.querySelector<HTMLElement>(`[data-from="${from}"]`)!, { edge: { left: 0, right: innerWidth }, page: "#ffffff" }).wrong);
    }, `${files.url}/test/ui/gallery/faults.ts`);
    assert.deepEqual(found[0], []);
    assert.deepEqual(found[3], []);
    assert.deepEqual(found[1], ["lies over Product: crowded text Handbook"]);
    assert.deepEqual(found[2]?.map(one => one.replace(/\d+/, "N")), ["runs over the picture by N: over text Handbook"]);
  } finally {
    await chrome.close();
    files.close();
  }
});
