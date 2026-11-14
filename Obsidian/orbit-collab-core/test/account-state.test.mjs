import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { FUTURE, utf8Bytes } = require("../../orbit-core/storage/account-state.js");
const { AccountState, accountPath } = require("../account-state.js");

function makeMemoryApp() {
  const files = new Map();
  const events = new Map();
  return {
    files,
    vault: {
      adapter: {
        exists: async p => files.has(p) || [...files.keys()].some(k => k.startsWith(`${p}/`)),
        mkdir: async () => {},
        list: async dir => ({
          files: [...files.keys()].filter(k => k.startsWith(`${dir}/`) && !k.slice(dir.length + 1).includes("/")),
          folders: [],
        }),
        stat: async p => ({ size: utf8Bytes(files.get(p) || ""), mtime: 1 }),
        read: async p => files.get(p),
        write: async (p, text) => { files.set(p, text); },
      },
      on: (evt, fn) => { events.set(evt, fn); return evt; },
      offref: () => {},
    },
  };
}

describe("orbit-collab-core AccountState", () => {
  it("caps inbound remote stamps strictly below local +24h ceiling across Collab account files (V3-37)", async () => {
    const app = makeMemoryApp();
    const nowMs = 50_000_000;
    const localDev = "00000000-0000-4000-8000-000000000000";
    const remoteDev = "ffffffff-ffff-4fff-8fff-ffffffffffff";
    const collabStore = new AccountState(app, {
      login: "al",
      namespace: "board",
      device: localDev,
      clock: () => nowMs,
    });
    const collabRemote = accountPath("al", "board", remoteDev);
    app.files.set(collabRemote, JSON.stringify({
      schema: 1,
      login: "al",
      namespace: "board",
      device: remoteDev,
      entries: { "task:pin": ["remote", nowMs + FUTURE] },
    }));
    await collabStore.read(collabRemote);
    assert.equal(collabStore.get("task:pin"), "remote");
    assert.equal(collabStore.set("task:pin", "local"), true);
    assert.equal(collabStore.get("task:pin"), "local");
    assert.ok(collabStore.stamp("task:pin") > nowMs + FUTURE - 60_000);
    await collabStore.dispose();
  });
});
