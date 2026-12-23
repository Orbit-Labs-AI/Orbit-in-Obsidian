import { test } from "node:test";
import assert from "node:assert/strict";
import loader from "../../orbit-testkit/loader.cjs";
import { parseYaml, stringifyYaml } from "../../orbit-testkit/obsidian/yaml.mjs";
import { forAll } from "../../orbit-testkit/random.mjs";

const { source } = loader.createSandbox({ parseYaml, stringifyYaml });
const { createdProperties, patchProperties } = source("orbit-core/collab/frontmatter-patch.js");
const { splitFrontmatter } = source("orbit-core/markdown/frontmatter.js");
const { plain, withoutMark } = source("orbit-core/storage/note-text.js");
const propertiesOf = raw => splitFrontmatter(raw, parseYaml).properties;
const savedIn = (raw, changes) => withoutMark(text => patchProperties(text, changes))(raw);
const windows = text => text.replace(/\n/g, "\r\n");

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

test("in a page with Windows line ends a change writes its own line and leaves every other one, also where Obsidian wrote the properties", () => {
  const page = "---\r\norbit_kind: document-task\r\n# set by hand\r\nreviewed_with: Bob and Carol\r\n---\r\nText\r\n", line = "reviewed_with: Bob and Carol";
  assert.equal(patchProperties(page, { orbit_rank: 5 }), page.replace(`${line}\r\n`, `${line}\r\norbit_rank: 5\r\n`));
  const written = "---\r\norbit_kind: document-task\n# set by hand\nreviewed_with: Bob and Carol\n---\r\nText\n";
  assert.equal(patchProperties(written, { orbit_rank: 5 }), written.replace(`${line}\n`, `${line}\norbit_rank: 5\r\n`));
});

test("a page whose first line ends in a blank is changed in its own block, and no second block comes above it", () => {
  assert.equal(patchProperties("--- \nupdated: 2026-12-01\n---\nBody\n", { updated: "2026-12-23" }), "--- \nupdated: 2026-12-23\n---\nBody\n");
});

test("a new value leaves nothing of the old one behind, whatever stood in its quotes, and a remark beside it stays", () => {
  const changed = (line, changes) => patchProperties(`---\norbit_kind: document-task\n${line}\n---\nText\n`, changes).split("\n").slice(2, -3).join("\n");
  const described = [
    ['"See issue #12"', "Done"],
    ["'it''s #1 of 3'  # by Ann", "Done  # by Ann"],
    ['"a \\" #1" # "b" #2', 'Done # "b" #2'],
    ["it's #1 of 3", "Done #1 of 3"],
    ['"two #1\n  lines"', "Done"],
    ["# nothing yet", "Done # nothing yet"],
  ];
  for (const [old, now] of described) assert.equal(changed(`orbit_description: ${old}`, { orbit_description: "Done" }), `orbit_description: ${now}`, old);
  assert.equal(changed('orbit_labels: ["bug #12", sync] # mine', { orbit_labels: [] }), "orbit_labels: [] # mine");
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
const FLOW_LINES = ["{\"mood\": \"calm\",", "  \"orbit_status\": \"todo\"}"];
const TASK_LINES = ["orbit_kind: document-task", "orbit_status: todo # set by hand", "orbit_due: 2026-12-01", "orbit_rank: 3", "orbit_labels:\n  - old\n  - older"];
const CHANGES = [["orbit_status", "in-review"], ["orbit_due", "2026-12-31"], ["orbit_rank", -7.5], ["orbit_labels", ["new", "with: colon"]], ["orbit_archived", true], ["orbit_related_note", "Notes/a b.md"], ["orbit_description", "two\nlines"], ["updated", "2026-12-23"]];

test("a change of some properties keeps every other one, the text of the member's own lines and the body, and neither the line ends nor a byte order mark matter to it", async () => {
  await forAll({
    name: "front matter patch",
    trials: 400,
    gen: random => {
      const some = (list, chance) => random.shuffle(list.filter(() => random.bool(chance)));
      const flow = random.bool(0.15), lines = flow ? FLOW_LINES : random.shuffle([...some(OWN_LINES, 0.6), ...some(TASK_LINES, 0.5)]);
      const body = random.pick(["", "Body", "Body\n", "\n# Title\n\n---\nmood: not a property\n---\n"]), head = [random.pick(["---", "---", "--- "]), ...lines, random.pick(["---", "---", "...", "--- "])].join("\n");
      const text = head + (body ? `\n${body}` : random.pick(["", "\n"])), changes = Object.fromEntries(some(CHANGES, 0.4).filter(([, value]) => !flow || typeof value === "string"));
      return { text, body, changes, mark: random.pick(["", "\ufeff"]), ends: text.split("\n").map(() => random.pick(["\n", "\r\n"])) };
    },
    check: ({ text, body, changes, mark, ends }) => {
      const next = patchProperties(text, changes);
      assert.deepEqual(propertiesOf(next), { ...propertiesOf(text), ...changes });
      assert.ok(next.endsWith(body), "the body stays");
      for (const line of OWN_LINES) if (text.includes(line)) assert.ok(next.includes(line), line);
      assert.equal(savedIn(mark + windows(text), changes), mark + windows(next), "Windows line ends");
      const mix = part => { let at = text.slice(0, text.length - part.length).split("\n").length - 1; return part.replace(/\n/g, () => ends[at++]); };
      const mixed = savedIn(mark + mix(text), changes);
      assert.equal(plain(mixed), next, "mixed line ends");
      assert.ok(mixed.startsWith(mark) && mixed.endsWith(mix(body)), "the mark and the line ends of the body stay");
    },
  });
});

test("a page an agent creates names the agent as author and the member as owner and reviewer; what the caller wrote about people stays", () => {
  assert.deepEqual(createdProperties({}, "alice", "agent"), { Author: ["agent"], Owner: "alice", Agent: [], Reviewer: ["alice"], Types: [] });
  assert.deepEqual(createdProperties({ Types: ["Plan"] }, "alice", "operator"), { Types: ["Plan"], Author: ["alice"], Owner: "alice", Agent: [], Reviewer: ["alice"] });
  assert.deepEqual(createdProperties({ Author: ["bob"], orbit_owner: "carol", origin: "agent" }, "alice", "agent"), { Author: ["bob"], origin: "agent", Owner: "carol" });
});

test("a page created with the old orbit_author alone has that member as author and owner, and a name that is no login is refused, not dropped", () => {
  assert.deepEqual(createdProperties({ orbit_author: "@Bob" }, "alice", "agent"), { Author: ["bob"], Owner: "bob", Agent: [], Reviewer: ["bob"], Types: [] });
  assert.deepEqual(createdProperties({ orbit_author: "bob", origin: "agent" }, "alice", "agent"), { origin: "agent", Author: ["bob"], Owner: "bob" });
  assert.deepEqual(createdProperties({ orbit_author: "bob", Author: [] }, "alice", "agent").Author, [], "an explicit empty list stands");
  assert.deepEqual(createdProperties({ orbit_author: null }, "alice", "agent"), { Author: [], Owner: "alice", Agent: [], Reviewer: ["alice"], Types: [] }, "an empty field names nobody");
  assert.throws(() => createdProperties({ orbit_author: "Bob Smith" }, "alice", "agent"), /GitHub logins/);
});
