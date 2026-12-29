import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "preact";
import { mount } from "../../../../src/ui/index.ts";
import { EmptyState, type EmptyExit } from "../../../../src/ui/parts/empty-state/empty-state.ts";
import { domHost } from "../../dom-host.ts";

const nothing = () => {};
const exit: EmptyExit = { label: ["清除筛选", "Clear filters"], onPress: nothing };

test("only the empty state fills its exit; a recovery state offers it quietly beside the act of its page", t => {
  for (const [kind, tone] of [["empty", "main"], ["filtered", "quiet"], ["off", "quiet"], ["locked", "quiet"], ["elsewhere", "quiet"]] as const) {
    const env = domHost();
    const root = env.win.document.createElement("div");
    env.win.document.body.append(root);
    const mounted = mount(env.host, root, () => createElement(EmptyState, { kind, reason: ["这里没有内容。", "Nothing here."], primary: exit }));
    env.flushFrames();
    assert.equal(root.querySelector("button")?.getAttribute("data-tone"), tone, kind);
    mounted.end();
    env.dispose();
  }
});

test("a switched-off module shows the power-off sign, and a sign of its own takes its place", t => {
  const env = domHost(), asked: string[] = [];
  t.after(env.dispose);
  const host = { ...env.host, icon: (name: string) => { asked.push(name); return null; } };
  const root = env.win.document.createElement("div");
  env.win.document.body.append(root);
  const fallback = mount(host, root, () => createElement(EmptyState, { kind: "off", reason: ["评论模块已停用。", "Comments is switched off."] }));
  env.flushFrames();
  fallback.end();
  const own = mount(host, root, () => createElement(EmptyState, { kind: "off", icon: "message-square", reason: ["评论模块已停用。", "Comments is switched off."] }));
  env.flushFrames();
  own.end();
  assert.deepEqual(asked, ["power-off", "message-square"]);
});
