import { test } from "node:test";
import assert from "node:assert/strict";
import loader from "../../orbit-testkit/loader.cjs";
import { parseYaml, stringifyYaml } from "../../orbit-testkit/obsidian/yaml.mjs";
import { forAll } from "../../orbit-testkit/random.mjs";

const { source } = loader.createSandbox({ parseYaml, stringifyYaml });
const { createdProperties, patchProperties } = source("orbit-core/collab/frontmatter-patch.js");
const { splitFrontmatter } = source("orbit-core/markdown/frontmatter.js");
const propertiesOf = raw => splitFrontmatter(raw, parseYaml).properties;

test("a change goes into an empty front matter block, and a ... terminator stays", () => {
  const empty = patchProperties("---\n---\nBody\n", { orbit_status: "done" });
  assert.equal(propertiesOf(empty).orbit_status, "done");
  assert.ok(empty.endsWith("---\nBody\n"));
  const crlf = patchProperties("---\r\n---\r\nBody\r\n", { orbit_status: "done" });
  assert.equal(propertiesOf(crlf).orbit_status, "done");
  assert.ok(crlf.endsWith("---\r\nBody\r\n"));
  const dotted = patchProperties("---\ntitle: x\n...\nBody\n", { orbit_status: "done" });
  assert.ok(dotted.endsWith("\n...\nBody\n"));
  assert.deepEqual(propertiesOf(dotted), { title: "x", orbit_status: "done" });
});

const OWN_LINES = [
  "mood: calm # since Monday",
  "quote: 'it''s fine'",
  "nested:\n  deep:\n    - 1\n    - two",
  "notes: |\n  first line\n\n  second: line",
  "links:\n- a\n- b",
  "\"odd: key\": 1",
  "进度: 三成",
  "# a remark on its own line",
];
const TASK_LINES = ["orbit_kind: document-task", "orbit_status: todo # set by hand", "orbit_due: 2026-12-01", "orbit_rank: 3", "orbit_labels:\n  - old\n  - older"];
const CHANGES = [["orbit_status", "in-review"], ["orbit_due", "2026-12-31"], ["orbit_rank", -7.5], ["orbit_labels", ["new", "with: colon"]], ["orbit_archived", true], ["orbit_related_note", "Notes/a b.md"], ["orbit_description", "two\nlines"], ["updated", "2026-12-23"]];

test("a change of some properties keeps every other one, the text of the member's own lines and the body", async () => {
  await forAll({
    name: "front matter patch",
    trials: 400,
    gen: random => {
      const some = (list, chance) => random.shuffle(list.filter(() => random.bool(chance)));
      const body = random.pick(["", "Body\n", "\n# Title\n\n---\nmood: not a property\n---\n"]), lines = random.shuffle([...some(OWN_LINES, 0.6), ...some(TASK_LINES, 0.5)]);
      return { raw: random.pick(["", "\ufeff"]) + ["---", ...lines, random.pick(["---", "..."]), body].join("\n"), body, changes: Object.fromEntries(some(CHANGES, 0.4)) };
    },
    check: ({ raw, body, changes }) => {
      const next = patchProperties(raw, changes), before = propertiesOf(raw);
      assert.deepEqual(propertiesOf(next), { ...before, ...changes });
      assert.ok(next.endsWith(body), "the body stays");
      for (const line of OWN_LINES) if (raw.includes(line)) assert.ok(next.includes(line), line);
    },
  });
});

test("a page an agent creates names the agent as author and the member as owner and reviewer; what the caller wrote about people stays", () => {
  assert.deepEqual(createdProperties({}, "alice", "agent"), { Author: ["agent"], Owner: "alice", Agent: [], Reviewer: ["alice"], Types: [] });
  assert.deepEqual(createdProperties({ Types: ["Plan"] }, "alice", "operator"), { Types: ["Plan"], Author: ["alice"], Owner: "alice", Agent: [], Reviewer: ["alice"] });
  assert.deepEqual(createdProperties({ Author: ["bob"], orbit_owner: "carol", origin: "agent" }, "alice", "agent"), { Author: ["bob"], origin: "agent", Owner: "carol" });
});
