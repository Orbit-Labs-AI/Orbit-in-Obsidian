import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { checkSites, isName, javaScriptOf, sourceFiles } from "./helpers/source-walk.mjs";

const FRAME_TIMING_RULE = "frame.js is the one owner of frame, idle and turn timing: requestAnimationFrame, requestIdleCallback and MessageChannel appear in no module but orbit-core/runtime/frame.js and orbit-core/runtime/schedule.js.";
const FRAME_TIMING_OWNERS = Object.freeze(["orbit-core/runtime/frame.js", "orbit-core/runtime/schedule.js"]);
const FRAME_TIMING_NAMES = Object.freeze(["requestAnimationFrame", "requestIdleCallback", "MessageChannel"]);

function frameTimingSites(model) {
  const sites = [];
  model.tokens.forEach((token, index) => {
    if (FRAME_TIMING_NAMES.some(name => isName(token, name))) sites.push({ file: model.rel, line: model.lineOf(index), key: token.value });
  });
  return sites;
}

describe("frame, idle and turn timing belong to frame.js", () => {
  it("the check finds planted frame, idle and turn timing and ignores comments, strings and other names", () => {
    const planted = javaScriptOf("orbit-board/src/planted.js", [
      "const frame = win.requestAnimationFrame(draw);",
      "window.requestIdleCallback?.(save, { timeout: 500 });",
      "const channel = new MessageChannel();",
      "const Channel = win.MessageChannel;",
      "/* requestAnimationFrame requestIdleCallback MessageChannel */",
      "const label = \"requestAnimationFrame\";",
      "win.cancelAnimationFrame(frame);",
      "const requestAnimationFrameLater = 1;",
    ].join("\n"));
    assert.deepEqual(frameTimingSites(planted).map(site => `${site.line} ${site.key}`), [
      "1 requestAnimationFrame",
      "2 requestIdleCallback",
      "3 MessageChannel",
      "4 MessageChannel",
    ]);
  });

  it("the owners hold the timing that the check keeps out of every other module", () => {
    const files = sourceFiles();
    for (const owner of FRAME_TIMING_OWNERS) assert.ok(files.includes(owner), `${owner} is a source file`);
    assert.deepEqual(
      [...new Set(frameTimingSites(javaScriptOf("orbit-core/runtime/frame.js")).map(site => site.key))].sort(),
      [...FRAME_TIMING_NAMES].sort(),
    );
  });

  it(FRAME_TIMING_RULE, t => {
    const sites = sourceFiles().filter(rel => !FRAME_TIMING_OWNERS.includes(rel)).flatMap(rel => frameTimingSites(javaScriptOf(rel)));
    const result = checkSites(t, { check: "frame-timing", rule: FRAME_TIMING_RULE, sites });
    assert.ok(result.ok, result.message);
  });
});
