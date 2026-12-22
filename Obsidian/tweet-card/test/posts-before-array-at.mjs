import assert from "node:assert/strict";
import { isMainThread } from "node:worker_threads";
import { createSandbox } from "../../orbit-testkit/loader.cjs";
import * as fixtures from "./fixtures.mjs";

assert.ok(!isMainThread, "the older runtime belongs to a separate worker");
const { prunePost, visibleSegments } = createSandbox({}).source("tweet-card/src/providers/x.js");
delete Array.prototype.at;
const posts = [fixtures.entities, fixtures.reply, fixtures.linkCard, fixtures.poll, fixtures.quote, fixtures.media, fixtures.article, fixtures.player, fixtures.quoteLink, fixtures.wrapped];
for (const post of posts) assert.ok(prunePost(post));
assert.deepEqual(visibleSegments([], {}), []);
