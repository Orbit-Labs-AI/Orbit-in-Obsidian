import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const mentionsModule = require("../collab/mentions.js");
const md = require("../collab/markdown.js");

const { maskLiterals, mentions, mentionSpans, resolveAssignments, replaceMentions, rosterIndex } = mentionsModule;

const members = [
  { id: "alice", label: "Alice Chen" },
  { id: "bob", label: "Bob" },
];

function countCalls(owner, name, run) {
  const original = owner[name];
  let calls = 0;
  owner[name] = function (...args) {
    calls++;
    return original.apply(this, args);
  };
  try {
    run();
  } finally {
    owner[name] = original;
  }
  return calls;
}

function rosterOf(size) {
  return Array.from({ length: size }, (_, index) => ({ id: `member${index}`, label: `Member ${index}`, aliases: [`m${index}`, `成员${index}`] }));
}

function listNote(items) {
  return `${Array.from({ length: items }, (_, index) => `- [ ] Item ${index} @member${index % 7}`).join("\n")}\n`;
}

describe("collab mention scanner", () => {
  it("mention tokens for statistics are the scanner's own: read from the masked text, keyed like a roster name, broadcasts marked", () => {
    const { mentionTokens, mentionNameKey } = mentionsModule;
    const text = "Ask @{ Alice Chen } and @Bob, not `@carol` or %% @dave %%; tell @所有人.";
    assert.deepEqual(mentionTokens(text).map(({ key, all }) => [key, all]), [["alice chen", false], ["bob", false], ["所有人", true]]);
    assert.equal(mentionNameKey(" ＡＬＩＣＥ "), "alice");
    assert.deepEqual(mentionTokens("no mention here"), []);
    assert.deepEqual(mentionSpans("Ask @{ Alice Chen }", members).map(span => span.login), ["alice"]);
  });

  it("a display math block ends at the next $$, also after content on its line, so later mentions count", () => {
    assert.ok(maskLiterals("$$\nx\ny$$\n@bob").endsWith("@bob"));
    assert.deepEqual(mentions("$$\na = b\nc = d$$\n\n- [ ] Ship @bob\n", members), ["bob"]);
    assert.deepEqual(mentions("$$a = b\nc = d$$\n\n- [ ] Ship @bob\n", members), ["bob"]);
    assert.deepEqual(mentions("$$E=mc^2$$ is famous\n\nThen @bob\n", members), ["bob"]);
    assert.deepEqual(mentions("- [ ] $$x$$ task @bob\n- [ ] next @alice\n", members), ["bob", "alice"]);
    assert.deepEqual(mentions("$$\n@alice\n$$\n@bob\n", members), ["bob"]);
    assert.deepEqual(mentions("$$\n@alice\n\\$$ still math @alice\n", members), []);
  });

  it("text inside Obsidian %% comments mentions nobody, inline, as a block or left open to the end", () => {
    assert.deepEqual(mentions("Intro\n\n%%\n- [ ] hidden task @alice\n%%\n\n- [ ] visible @bob\n", members), ["bob"]);
    assert.deepEqual(mentions("%% private: ask @bob later %%", members), []);
    assert.deepEqual(mentions("Ask @bob %% not @alice %% today", members), ["bob"]);
    assert.deepEqual(mentions("@bob before\n%%\nnever closed @alice\n", members), ["bob"]);
    assert.deepEqual(mentions("`%%` is literal in code, @bob", members), ["bob"]);
  });

  it("a code span never crosses a blank line, so a lone backtick hides no later mention", () => {
    assert.deepEqual(mentions("# Notes\n\nUse the ` key to open it.\n\n- [ ] Ship it @bob\n\nAnother ` here.\n", members), ["bob"]);
    assert.deepEqual(mentions("Press the ` key.\n\nThen @bob please.\n\nAnd ` again", members), ["bob"]);
    assert.deepEqual(mentions("Code `@alice` and ``a ` @alice`` but @bob", members), ["bob"]);
    assert.deepEqual(mentions("Two lines `start\n@alice end` of one span, then @bob", members), ["bob"]);
    assert.deepEqual(mentions("```x``` is a code span, then @bob\n", members), ["bob"]);
  });

  it("a fence or display math opener inside an HTML or %% comment opens nothing", () => {
    assert.deepEqual(mentions("<!--\n```\n-->\n- [ ] task @bob\n", members), ["bob"]);
    assert.deepEqual(mentions("%%\n$$\n%%\n- [ ] task @bob\n", members), ["bob"]);
    assert.deepEqual(mentions("```\n<!--\n```\n@bob\n", members), ["bob"]);
    assert.deepEqual(mentions("The formula $$\nx = @alice\n$$ and then @bob\n\n- [ ] next @alice\n", members), ["bob", "alice"]);
    assert.deepEqual(mentions("Paragraph with `open\n```js\nconst a = 1;\n```\nclosed` and @bob\n", members), ["bob"]);
  });

  it("inline math follows Obsidian's rule: dollar amounts are text, $…$ and mid-line $$…$$ are math", () => {
    assert.deepEqual(mentions("costs $5, ask @bob for $10", members), ["bob"]);
    assert.deepEqual(mentions("$x @alice$ and @bob", members), ["bob"]);
    assert.deepEqual(mentions("text $$a @alice$$ more @bob", members), ["bob"]);
  });

  it("masking keeps every offset and line break of the text", () => {
    const text = "a `b\nc` %% d\ne %% $$\nf\n$$ g @bob\r\n```\nh\n```\n";
    const masked = maskLiterals(text);
    assert.equal(masked.length, text.length);
    assert.deepEqual([...masked.matchAll(/\r?\n/g)].map(match => match.index), [...text.matchAll(/\r?\n/g)].map(match => match.index));
    assert.equal(mentionSpans(text, members)[0].from, text.indexOf("@bob"));
  });

  it("a brace mention with spaces and a mixed-case login resolve like a typed login", () => {
    assert.deepEqual(mentions("ask @{ Alice Chen } now", members), ["alice"]);
    assert.deepEqual(resolveAssignments(["Dave"], members), ["dave"]);
    assert.deepEqual(resolveAssignments("Dave, Bob", members), ["dave", "bob"]);
    assert.deepEqual(mentions("ping @Dave", []), ["dave"]);
  });

  it("removing a mention takes its separating space and never the indentation or a list marker", () => {
    assert.equal(replaceMentions("Task @alice @bob due soon ^abc", ["carol"], members), "Task due soon @carol ^abc");
    assert.equal(replaceMentions("- [ ] @alice Ship it", [], members), "- [ ] Ship it");
    assert.equal(replaceMentions("  @alice indented", [], members), "  indented");
    assert.equal(replaceMentions("Ask @alice, then go", [], members), "Ask, then go");
    assert.equal(replaceMentions("(@alice)", ["bob"], members), "() @bob");
    assert.equal(replaceMentions("@alice", ["bob"], members), " @bob");
  });

  it("one roster index serves every lookup of a scan: name normalization grows with the mentions, never with lookups times roster", () => {
    const scan = (items, size) => countCalls(String.prototype, "normalize", () => md.scanMarkdown("Notes/n.md", listNote(items), null, rosterOf(size)));
    const base = scan(100, 20);
    assert.ok(scan(200, 20) - base <= 4 * 100, "each further mention costs a bounded number of normalizations");
    assert.ok(scan(100, 40) - base <= 4 * 20, "each further roster name is normalized once per scan");
    assert.ok(base <= 4 * 20 + 4 * 100 + 10);
  });

  it("the roster index of a list follows an in-place change of the list or of a member", () => {
    const roster = [{ id: "alice", label: "Alice" }, { id: "bob", label: "Bob", aliases: ["Bobby"] }];
    assert.strictEqual(rosterIndex(roster), rosterIndex(roster));
    assert.deepEqual(mentions("@{Ally Chen}", roster), []);
    roster[0].label = "Ally Chen";
    assert.deepEqual(mentions("@{Ally Chen}", roster), ["alice"]);
    roster[1].aliases.push("Robert");
    assert.deepEqual(mentions("@Robert", roster), ["bob"]);
    roster.push({ id: "carol", label: "Carol" });
    assert.deepEqual(mentions("@Carol and @all", roster), ["carol", "alice", "bob"]);
  });
});
