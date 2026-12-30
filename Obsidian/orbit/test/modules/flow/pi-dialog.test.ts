import assert from "node:assert/strict";
import { test } from "node:test";
import { piModel } from "../../../src/contracts/crew.ts";
import { flowModule, turnOn } from "../../../src/contracts/flow.ts";
import { status } from "../../../src/contracts/model.ts";
import { drawAutomation } from "../../../src/modules/flow/dialog.ts";
import { Refusal, type Context, type Screen, type Stay } from "../../../src/kernel/index.ts";
import { Bench } from "../agent/bench.ts";
import { taskModules } from "../task/fixture.ts";
import { domHost } from "../../ui/dom-host.ts";

test("flow automation dialog refuses a Pi sign-in with one bilingual sentence and blocks Turn on", { tags: ["flow.automation"] }, async t => {
  const env = domHost();
  t.after(() => env.dispose());
  const calls: string[] = [];
  const fakeContext = {
    use: () => () => ({
      field: (el: HTMLElement, opts: { text: string }) => { el.textContent = opts.text; return { text: opts.text }; },
    }),
    work: { run: async () => {} },
  } as unknown as Context;
  const ending = new AbortController();
  const stay = {
    me: "me",
    signal: ending.signal,
    leaving: () => () => {},
    workspace: { kind: "solo" },
    say: (words: { readonly en: string }) => words.en,
    live: () => () => {},
    answer: (op: unknown, _input: unknown, onValue: (value: unknown) => void) => {
      if (op === status) {
        onValue({
          choice: { model: piModel(1, "openai-codex/gpt-5"), name: "gpt-5 (openai-codex)", level: "medium" },
          terms: null,
          signIn: { account: "account:pi-1", label: "ChatGPT 1", notice: { zh: "说明", en: "Notice" } },
          blocked: null,
        });
      }
      return () => {};
    },
    call: async (op: { id: string }) => { calls.push(op.id); return { out: {} }; },
  } as unknown as Stay;

  const place = env.win.document.createElement("div");
  env.win.document.body.append(place);
  const screen: Screen = {
    el: place, input: {}, signal: ending.signal, host: env.host,
    title() {}, heading() {}, close() { ending.abort(); }, pressed: () => undefined,
  };
  drawAutomation(fakeContext)(screen, stay);
  env.flushFrames();

  assert.match(place.textContent ?? "", /Automations can’t use a subscription in Pi/);
  const turnOnBtn = [...place.querySelectorAll<HTMLButtonElement>("button")].find(btn => btn.querySelector(".orbit-button-words")?.textContent?.trim() === "Turn on");
  assert.ok(turnOnBtn, `expected Turn on button in ${place.innerHTML}`);
  assert.equal(turnOnBtn.getAttribute("aria-disabled"), "true");
  assert.equal(turnOnBtn.hasAttribute("data-blocked"), true);
  turnOnBtn.click();
  env.flushFrames();
  assert.deepEqual(calls, [], "blocked Turn on button must never invoke turnOn");

  (env.host.language as { value: "zh" | "en" }).value = "zh";
  await new Promise(done => setTimeout(done, 0));
  env.flushFrames();
  assert.match(place.textContent ?? "", /自动化不能使用 Pi 中的订阅/);
  ending.abort();
  assert.deepEqual(env.errors, []);
});

test("flow.turn-on refuses a Pi subscription model even when called directly outside the dialog", { tags: ["flow.automation"] }, async t => {
  const bench = await new Bench({ more: [...taskModules, { of: flowModule, load: () => import("../../../src/modules/flow/index.ts") }] }).open();
  t.after(() => bench.device.close());
  await assert.rejects(
    bench.soon(bench.orbit.me.call(turnOn, {
      automation: null,
      when: "task.created",
      ask: "Review new tasks",
      agreed: { model: piModel(1, "openai-codex/pro"), thinking: "high", account: "account:pi-1", destination: "openai-codex" },
    }, { press: bench.orbit.press() })),
    (error: unknown) => error instanceof Refusal && error.code === "not-allowed"
      && /subscription in Pi/i.test(error.says.en) && /Pi 中的订阅/.test(error.says.zh),
  );
});
