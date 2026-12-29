import assert from "node:assert/strict";
import { test } from "node:test";
import { confirm } from "../../../../src/ui/parts/confirm/confirm.ts";
import type { Words } from "../../../../src/ui/words.ts";
import { domHost } from "../../dom-host.ts";

const title: Words = ["永久删除这 3 条评论？", "Delete these 3 comments for good?"], says: Words = ["评论不会进回收站。", "Comments do not go to the trash."], verb: Words = ["删除 3 条评论", "Delete 3 comments"];

function ask(parts: { readonly title?: Words; readonly says?: Words; readonly label?: Words } = {}) {
  const env = domHost();
  try {
    const layer = confirm({ title, says, ...parts, act: { label: parts.label ?? verb, onPress: () => {} } })({ at: env.dom.document.body, ground: env.ground, life: env.life, event: new env.win.Event("click") });
    return {
      open: layer?.open ?? false,
      shown: [...env.dom.document.querySelectorAll(".orbit-confirm-title, .orbit-confirm-says, .orbit-confirm-foot > button")].map(one => one.textContent ?? ""),
      broken: env.dom.document.querySelector(".orbit-broken") !== null,
      errors: env.errors.map(error => error instanceof Error ? error.message : String(error)),
    };
  } finally { env.dispose(); }
}

test("a question in both languages is asked, and its button is the act", () => {
  const asked = ask();
  assert.deepEqual([asked.open, asked.broken, asked.errors], [true, false, []]);
  assert.deepEqual(asked.shown.slice(0, 2), ["Delete these 3 comments for good?", "Comments do not go to the trash."]);
  assert.ok(asked.shown.at(-1)?.includes("Delete 3 comments"), asked.shown.join(" | "));
});

test("a question that is blank in either language is not asked: it is reported where it was written", () => {
  const cases = [
    { where: "title", parts: { title: ["", ""] as Words } },
    { where: "says", parts: { says: [" ", "Comments do not go to the trash."] as Words } },
    { where: "act.label", parts: { label: ["删除 3 条评论", "  "] as Words } },
  ];
  for (const { where, parts } of cases) {
    const asked = ask(parts);
    assert.deepEqual([where, asked.broken, asked.shown, asked.errors], [where, true, [], [`confirm.${where}: words must not be empty in either language`]]);
  }
});
