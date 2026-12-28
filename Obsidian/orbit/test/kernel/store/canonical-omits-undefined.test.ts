import { strict as assert } from "node:assert";
import { test } from "node:test";
import { canonical } from "../../../src/kernel/store/act.ts";
import { collection, contract, implement, maybe, operation, shape, text, writes } from "../../../src/kernel/index.ts";
import { Device, World } from "../../kit/world/world.ts";

test("canonical JSON omits undefined object properties and matches RFC 8785 across takeOver digests", async () => {
  assert.equal(canonical({ a: 1, b: undefined }), '{"a":1}');
  assert.equal(canonical([1, undefined, 2]), "[1,null,2]");

  const items = collection({
    id: "canon.items", feature: "canon.items", key: { id: text(80) },
    fields: { title: text(80), note: maybe(text(80)) },
  });
  const take = operation({
    id: "canon.take", feature: "canon.items", does: "write", agent: "may",
    name: { en: "Take", zh: "导入" }, what: { en: "Take", zh: "导入" }, says: () => "take",
    input: shape({ id: text(80), explicit: text(10) }),
    writes: [writes(items, { create: true, fields: ["title", "note"] })],
  });
  const of = contract({ id: "canon", name: { en: "Canon", zh: "Canon" }, collections: [items], operations: { take } });
  const mod = {
    of,
    load: async () => ({
      default: implement(of, () => ({
        operations: {
          take(tx, { id, explicit }) {
            if (explicit === "yes") {
              tx.takeOver(items, id, {
                from: "dev23", place: "note.md", at: "2025-01-01T00:00:00Z", by: undefined,
                made: { by: undefined, at: "2024-01-01T00:00:00Z" },
                values: { title: "Same", note: undefined },
              } as any);
            } else {
              tx.takeOver(items, id, {
                from: "dev23", place: "note.md", at: "2025-01-01T00:00:00Z",
                made: { at: "2024-01-01T00:00:00Z" },
                values: { title: "Same" },
              });
            }
          },
        },
      })),
    }),
  };

  const w1 = new World(), d1 = await new Device(w1, [mod], "ada").open();
  const w2 = new World(), d2 = await new Device(w2, [mod], "bob").open();
  const r1 = await w1.finish(d1.me.call(take, { id: "rec1", explicit: "yes" }));
  const r2 = await w2.finish(d2.me.call(take, { id: "rec1", explicit: "no" }));
  const a1 = await w1.finish(d1.store.log.find(r1.act!));
  const a2 = await w2.finish(d2.store.log.find(r2.act!));
  assert.equal(a1?.do[0]?.old?.sum, a2?.do[0]?.old?.sum);
  assert.equal(a1?.req, a2?.req);
});
