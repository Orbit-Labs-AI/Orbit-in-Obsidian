import { deepStrictEqual, rejects, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import type { Local } from "../../src/platform/host/local.ts";
import { keepVersion, listVersions, purgeVersions, readVersion } from "../../src/platform/host/versions.ts";
import { memoryProfile } from "./host/profile.ts";

const enc = (text: string) => new TextEncoder().encode(text);

test("purgeVersions removes only exact path matches, updates usage accounting, isolates profiles, and survives empty/repeated/failed writes", { tags: ["store.erase-copies"] }, async () => {
  const open = memoryProfile();
  const user: Local = open("user");
  const other: Local = open("other-profile");
  const baseNow = Date.UTC(2026, 11, 1, 12, 0, 0);

  const targetA1 = await keepVersion(user, "Orbit/Tasks.md", enc("secret one"), "module", baseNow);
  const targetA2 = await keepVersion(user, "Orbit/Tasks.md", enc("secret two longer"), "carrier", baseNow + 1_000);
  const caseSibling = await keepVersion(user, "orbit/tasks.md", enc("different case"), "module", baseNow + 2_000);
  const prefixSibling = await keepVersion(user, "Orbit/Tasks.md.bak", enc("prefix sibling"), "module", baseNow + 3_000);
  const nestedSibling = await keepVersion(user, "Orbit/Tasks/sub.md", enc("nested sibling"), "module", baseNow + 4_000);
  const otherProfileCopy = await keepVersion(other, "Orbit/Tasks.md", enc("other profile copy"), "module", baseNow + 5_000);

  strictEqual(await purgeVersions(user, []), 0);
  strictEqual(await purgeVersions(user, [""]), 0);

  let writeCalls = 0;
  const failingUser: Local = {
    read: keys => user.read(keys),
    keys: prefix => user.keys(prefix),
    async write() {
      writeCalls++;
      throw new Error("disk-full");
    },
  };
  await rejects(purgeVersions(failingUser, ["Orbit/Tasks.md"]), /disk-full/);
  strictEqual(writeCalls, 1);
  strictEqual((await listVersions(user, baseNow + 6_000)).count, 5);
  strictEqual(new TextDecoder().decode((await readVersion(user, targetA1, baseNow + 6_000)).bytes), "secret one");

  const purged = await purgeVersions(user, ["Orbit/Tasks.md", "Orbit/Tasks.md"]);
  strictEqual(purged, 2);
  strictEqual(await purgeVersions(user, ["Orbit/Tasks.md"]), 0);

  await rejects(readVersion(user, targetA1, baseNow + 7_000), { code: "missing" });
  await rejects(readVersion(user, targetA2, baseNow + 7_000), { code: "missing" });

  const after = await listVersions(user, baseNow + 7_000);
  const expectedKeptBytes = enc("different case").byteLength + enc("prefix sibling").byteLength + enc("nested sibling").byteLength;
  strictEqual(after.count, 3);
  strictEqual(after.used, expectedKeptBytes);
  deepStrictEqual(after.versions.map(v => v.id).sort(), [caseSibling, nestedSibling, prefixSibling].sort());

  const usageRow = (await user.read(["private/version-room"])).get("private/version-room") as { used: number; count: number; oldest: number };
  strictEqual(usageRow.used, expectedKeptBytes);
  strictEqual(usageRow.count, 3);
  strictEqual(usageRow.oldest, baseNow + 2_000);

  const otherAfter = await listVersions(other, baseNow + 7_000);
  strictEqual(otherAfter.count, 1);
  strictEqual(otherAfter.versions[0]!.id, otherProfileCopy);
  strictEqual(new TextDecoder().decode((await readVersion(other, otherProfileCopy, baseNow + 7_000)).bytes), "other profile copy");
});
