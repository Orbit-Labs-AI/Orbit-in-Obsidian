import assert from "node:assert/strict";
import { test } from "node:test";
import { buildLook } from "../../scripts/look/build.ts";
import { make, readMap, readRecorded } from "../../scripts/look/make.ts";

test("the look in the package is the one that the map and the tokens give", () => {
  const { text, there, problems } = buildLook();
  assert.deepEqual(problems, []);
  assert.ok(text === there, "src/modules/ui/theme.ts is stale: npm run check:look says what to do");
});

test("another look under the same version is refused, because nobody who has the look would get it", () => {
  const { there } = buildLook(), older = there!.replace("--radius-s: 5px", "--radius-s: 6px");
  assert.notEqual(older, there);
  assert.match(buildLook(older).problems.join(), /raise the version/);
  assert.deepEqual(buildLook(older.replace('version = "0.1.0"', 'version = "0.0.9"')).problems, []);
});

test("a name that Obsidian doesn't have, one that stands twice, and a token that the brand has by now are named", () => {
  const map = structuredClone(readMap()) as any;
  map.groups[0].set["--no-such-name"] = "#ffffff";
  map.groups[1].set["--background-primary"] = "#ffffff";
  map.proposed.color.app.light.window = { $value: "#ffffff" };
  const said = make(map, readRecorded()).problems.join("\n");
  for (const words of [/--no-such-name is not recorded/, /--background-primary stands twice/, /the brand has color\.app\.light\.window now/]) assert.match(said, words);
});
