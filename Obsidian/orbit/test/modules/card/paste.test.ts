import assert from "node:assert/strict";
import { test } from "node:test";
import { createCardPasting } from "../../../src/modules/card/paste.ts";
import type { PastedAt } from "../../../src/ui/host.ts";
import type { From } from "../../../src/ui/press.ts";

const fakeFrom = {} as From;

function makeAt(overrides: Partial<PastedAt> & { readonly text: string }): { at: PastedAt; replaced: string[] } {
  const replaced: string[] = [];
  const at: PastedAt = {
    text: overrides.text,
    path: overrides.path ?? "Notes/Read.md",
    isAlone: overrides.isAlone ?? true,
    from: overrides.from ?? 0,
    to: overrides.to ?? overrides.text.length,
    replace(next) {
      replaced.push(next);
    },
  };
  return { at, replaced };
}

test("card.paste formats a standalone URL as a link card and offers card, short link, and plain address", { tags: ["card.paste"] }, () => {
  const pasting = createCardPasting({ enabled: () => true });
  const pasted = { text: "https://example.com/guide", path: "Notes/Read.md", isAlone: true };

  assert.equal(pasting.instead?.(pasted), '[example.com · guide](https://example.com/guide "card")');

  const offers = pasting.offers(pasted);
  assert.deepEqual(offers.map(o => [o.id, o.current ?? false]), [
    ["card.paste.card", true],
    ["card.paste.short", false],
    ["card.paste.plain", false],
  ]);
  assert.deepEqual(offers.map(o => o.label), [
    ["链接卡片", "Link card"],
    ["短链接", "Short link"],
    ["原来的网址", "Plain address"],
  ]);

  const a = makeAt({ text: pasted.text, isAlone: true });
  offers[0]!.onPress(a.at, fakeFrom);
  offers[1]!.onPress(a.at, fakeFrom);
  offers[2]!.onPress(a.at, fakeFrom);
  assert.deepEqual(a.replaced, [
    '[example.com · guide](https://example.com/guide "card")',
    "[example.com · guide](https://example.com/guide)",
    "https://example.com/guide",
  ]);
});

test("card.paste formats an in-sentence URL as a short link and offers short link and plain address only", { tags: ["card.paste"] }, () => {
  const pasting = createCardPasting({ enabled: () => true });
  const pasted = { text: "https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/pull/23", path: "Notes/Read.md", isAlone: false };

  assert.equal(
    pasting.instead?.(pasted),
    "[Orbit-Labs-AI/Orbit-in-Obsidian#23](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/pull/23)",
  );

  const offers = pasting.offers(pasted);
  assert.deepEqual(offers.map(o => [o.id, o.current ?? false]), [
    ["card.paste.short", true],
    ["card.paste.plain", false],
  ]);
});

test("card.paste leaves the URL plain when pasteAsCard is off while still offering card and short link in the strip", { tags: ["card.paste"] }, () => {
  const pasting = createCardPasting({ enabled: () => false });
  const alone = { text: "https://x.com/alice/status/1234567890", path: null, isAlone: true };

  assert.equal(pasting.instead?.(alone), null);
  const offers = pasting.offers(alone);
  assert.deepEqual(offers.map(o => [o.id, o.current ?? false]), [
    ["card.paste.card", false],
    ["card.paste.short", false],
    ["card.paste.plain", true],
  ]);

  const { at, replaced } = makeAt({ text: alone.text, path: null, isAlone: true });
  offers[0]!.onPress(at, fakeFrom);
  assert.deepEqual(replaced, ['[X @alice](https://x.com/alice/status/1234567890 "card")']);
});

test("card.paste skips archived/excluded notes, non-URL text, and unsafe schemes without touching fields", { tags: ["card.paste"] }, () => {
  const pasting = createCardPasting({
    enabled: () => true,
    skipped: path => path.startsWith("Archive/"),
  });

  assert.equal(pasting.instead?.({ text: "https://example.com/a", path: "Archive/Old.md", isAlone: true }), null);
  assert.deepEqual(pasting.offers({ text: "https://example.com/a", path: "Archive/Old.md", isAlone: true }), []);

  assert.equal(
    pasting.instead?.({ text: "  https://example.com/a  ", path: null, isAlone: true }),
    '[example.com · a](https://example.com/a "card")',
  );

  for (const bad of ["hello world", "javascript:alert(1)", "file:///etc/passwd", "https://a.com https://b.com", "https://a.com\nline2"]) {
    assert.equal(pasting.instead?.({ text: bad, path: "Note.md", isAlone: true }), null, bad);
    assert.deepEqual(pasting.offers({ text: bad, path: "Note.md", isAlone: true }), [], bad);
  }
});
