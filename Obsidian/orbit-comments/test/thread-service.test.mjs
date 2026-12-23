import assert from "node:assert/strict";
import { contract } from "../../orbit-testkit/contracts/index.mjs";
import { serviceScene } from "./helpers-service.mjs";
import { COMMENT_CHANGED, commentRecord, THREAD_CHANGED, threadScene } from "./helpers-threads.mjs";

const reply = ({ api, root }, text, options = {}) => {
  const { comments } = api, rec = api.get("comment", root);
  return comments.add({ topicKind: "document", topicId: root, parentId: root, text, ...comments.revision("document", root), expectedParentHeads: rec.heads, ...options });
};
const wordsOf = ({ api }) => api.list("comment").map(({ values }) => values.text).sort();

const threadCases = {
  async "saves a reply once, under its author, its parent and the ID it was given"(scene) {
    const id = crypto.randomUUID(), saved = await reply(scene, "A reply", { id });
    assert.equal(saved.id, id);
    const { values, heads } = scene.api.get("comment", id);
    assert.deepEqual([values.owner, values.text, values.parentId, values.documentId, heads.length], ["alice", "A reply", scene.root, scene.root, 1]);
    assert.deepEqual(wordsOf(scene), ["A reply", "Question"]);
  },
  async "refuses a second text for an ID that is taken and keeps the first"(scene) {
    const { id } = await reply(scene, "The first text");
    await assert.rejects(async () => reply(scene, "Another text", { id }), { message: COMMENT_CHANGED });
    assert.deepEqual(wordsOf(scene), ["Question", "The first text"]);
  },
  async "refuses a reply to a version of the thread that is no longer the latest"(scene) {
    await assert.rejects(async () => reply(scene, "Too late", { expectedTopicHeads: ["an-older-version"] }), { message: THREAD_CHANGED });
    assert.deepEqual(wordsOf(scene), ["Question"]);
  },
  async "gives an edited comment its new words and a new version"(scene) {
    const { id, heads } = await reply(scene, "Short"), before = [...heads];
    await scene.api.comments.edit(id, { text: "Longer" }, { ...scene.api.comments.revision("document", scene.root), expectedHeads: before });
    const saved = scene.api.get("comment", id);
    assert.equal(saved.values.text, "Longer");
    assert.notDeepEqual(saved.heads, before);
  },
  async "refuses an edit of a version that is no longer the latest and changes nothing"(scene) {
    const { id, heads } = await reply(scene, "Short"), older = [...heads], { comments } = scene.api, revision = comments.revision("document", scene.root);
    await comments.edit(id, { text: "Longer" }, { ...revision, expectedHeads: older });
    await assert.rejects(async () => comments.edit(id, { text: "Based on the short one" }, { ...revision, expectedHeads: older }), { message: COMMENT_CHANGED });
    assert.equal(scene.api.get("comment", id).values.text, "Longer");
  },
};

contract("A comment thread", threadCases, {
  async provider(t) {
    const { api, state, clock } = await serviceScene(t, { "a.md": "# Plan\n" }), { comments } = api, { documentHash } = comments.document("a.md");
    state.actor = "bob";
    const anchor = await comments.capture({ path: "a.md", expectedHash: documentHash });
    const { id } = await clock.until(comments.add({ topicKind: "document", anchor, text: "Question", expectedSourceHash: documentHash, expectedTopicHeads: [] }));
    state.actor = "alice";
    return { api, root: id };
  },
  "stand-in": t => ({ api: threadScene(t, { records: [commentRecord("t1", { owner: "bob", text: "Question" })] }).api, root: "t1" }),
});
