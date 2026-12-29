import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { LastPicture } from "../../../src/contracts/ui.ts";
import { createLastPictures } from "../../../src/platform/host/pictures.ts";
import { projection } from "../../../src/platform/host/storage.ts";
import type { Local } from "../../../src/platform/host/local.ts";

const sample = (of: string, markup = "<p>Hi</p>"): LastPicture => ({
  of,
  at: 1_700_000_000_000,
  under: { build: "0.1.0-dev.24", workspace: "Vault", language: "zh" },
  width: 600,
  markup,
});

describe("host last pictures storage", { tags: ["store.view-snapshots"] }, () => {
  it("stores per-person pictures, validates stored records, forgets closed tabs and prunes with keepOnly", async () => {
    const aliceArea = projection(), bobArea = projection();
    const alice = createLastPictures(aliceArea), bob = createLastPictures(bobArea);
    await alice.write(sample("board.main:leaf-1", "<p>Alice</p>"));
    await alice.write(sample("decision.list:leaf-2", "<p>Decisions</p>"));
    await bob.write(sample("board.main:leaf-1", "<p>Bob</p>"));

    assert.equal((await alice.read("board.main:leaf-1"))?.markup, "<p>Alice</p>");
    assert.equal((await bob.read("board.main:leaf-1"))?.markup, "<p>Bob</p>");

    await alice.keepOnly(["board.main:leaf-1"]);
    assert.equal((await alice.read("board.main:leaf-1"))?.markup, "<p>Alice</p>");
    assert.equal(await alice.read("decision.list:leaf-2"), null);

    await aliceArea.write(new Map([["picture/board.main:leaf-1", { of: "wrong:id", at: 1, width: 100, markup: "<p>Bad</p>", under: { build: "1", workspace: "V", language: "en" } }]]));
    assert.equal(await alice.read("board.main:leaf-1"), null);

    await alice.forget("board.main:leaf-1");
    assert.equal(await alice.read("board.main:leaf-1"), null);
  });

  it("swallows storage refusals without throwing or exposing partial state", async () => {
    const failing: Local = {
      async read() { throw new Error("quota"); },
      async write() { throw new Error("quota"); },
      async keys() { throw new Error("quota"); },
    };
    const store = createLastPictures(failing);
    assert.equal(await store.read("board.main:1"), null);
    await assert.doesNotReject(() => store.write(sample("board.main:1")));
    await assert.doesNotReject(() => store.forget("board.main:1"));
    await assert.doesNotReject(() => store.keepOnly([]));
  });
});
