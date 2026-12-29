import { doesNotMatch, match, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { BUILT_IN } from "../../../src/contracts/agent.ts";
import { commentOf, createComment, deleteThread, restoreThread, threads, type CommentKey, type ThreadKey } from "../../../src/contracts/comment.ts";
import { packer, type Packer } from "../../../src/contracts/context.ts";
import { ensureFile } from "../../../src/contracts/document.ts";
import type { Handle } from "../../../src/contracts/mention.ts";
import type { Key } from "../../../src/kernel/index.ts";
import { about, harbour, NOTE, taskIn, type Harbour } from "./harbour.ts";

const OLD = "The old paint peels.";
const noteIn = async (lab: Harbour): Promise<Key> => (await lab.soon(lab.orbit.me.call(ensureFile, { path: NOTE }))).out.file;
type Names = (on: Key, thread: ThreadKey, first: CommentKey) => readonly Handle[];
const chosen: Names = (on, thread) => [about(on), about(thread, "chosen")], byComment: Names = (on, _, first) => [about(on), about(first, "chosen")];
const ways: readonly (readonly [string, (lab: Harbour) => Promise<Key>, Names])[] = [
  ["on the task that is asked about", taskIn, on => [about(on)]],
  ["on a task, chosen for the question", taskIn, chosen],
  ["on a task, one of whose comments was chosen", taskIn, byComment],
  ["on a note, chosen for the question", noteIn, chosen],
  ["on a note, one of whose comments was chosen", noteIn, byComment],
];

for (const [where, place, names] of ways) test(`no word of a deleted thread ${where} is read or leaves for the model, and once it is restored all of it is there again`, { tags: ["context.pack", "agent.offer"] }, async () => {
  const lab = await harbour(), { me } = lab.orbit, on = await place(lab);
  const { thread, comment: first } = (await lab.soon(me.call(createComment, { on: { item: on }, text: OLD }))).out;
  let code!: Packer;
  me.items(packer, ([item]) => { if (item?.code) code = item.code; });
  await lab.pass();
  const agent = lab.orbit.stay(lab.orbit.as({ person: me.me, agent: { id: BUILT_IN } }, "agent"), me.signal);
  const reads = async (key: string): Promise<readonly string[]> => {
    const asking = commentOf(key), request = lab.request({ key: asking, words: `@AlphainO Which colour, ${key}?`, about: [about(asking), ...names(on, thread, first)] }), seal = await lab.sealed(request);
    await lab.soon(me.call(createComment, { on: { item: on }, text: request.ask.words, comment: asking }));
    const packet = await lab.soon(code.pack(agent, request.ask, 8_000), 9_000);
    strictEqual(await lab.soon(lab.port().create(request, seal)), null);
    await lab.ends(request, 9_000);
    await lab.pass();
    strictEqual(lab.state(request)[0], "answered");
    return [JSON.stringify(packet), lab.door.sent.at(-1)!.event.body];
  };
  await lab.soon(me.call(deleteThread, { thread }, { expect: me.get(threads, thread)!.$.revision }));
  for (const text of await reads("deleted")) doesNotMatch(text, /old paint/);
  await lab.soon(me.call(restoreThread, { thread }, { expect: me.get(threads, thread)!.$.revision }));
  for (const text of await reads("restored")) match(text, /old paint/);
});
