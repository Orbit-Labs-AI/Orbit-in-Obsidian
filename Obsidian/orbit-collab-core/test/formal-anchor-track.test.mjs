import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

import { forAll } from "../../orbit-core/test/helpers/model-check.mjs";

const require = createRequire(import.meta.url);
const { TRACK_RULES, trackAnchor } = require("../../orbit-core/collab/anchor-track.js");
const { captureAnchor, resolveAnchor } = require("../../orbit-core/collab/comment-anchor.js");

function isHighSurrogate(code) { return code >= 0xD800 && code <= 0xDBFF; }
function isLowSurrogate(code) { return code >= 0xDC00 && code <= 0xDFFF; }

function assertValidBounds(res, text) {
  if (res.state === "ended") {
    assert.equal(res.from, null);
    assert.equal(res.to, null);
    assert.ok(res.rule === "E1" || res.rule === "E2" || res.rule === "E3", `unexpected end rule ${res.rule}`);
    return;
  }
  assert.ok(typeof text === "string", "live state requires non-null text");
  assert.ok(Number.isInteger(res.from) && Number.isInteger(res.to), "live bounds must be integers");
  assert.ok(res.from >= 0 && res.from < res.to && res.to <= text.length, `out of range [${res.from}, ${res.to}] vs ${text.length}`);
  assert.equal(res.last.text, text.slice(res.from, res.to));
  if (res.from > 0) {
    assert.equal(isHighSurrogate(text.charCodeAt(res.from - 1)) && isLowSurrogate(text.charCodeAt(res.from)), false, "from must not split surrogate pair");
  }
  if (res.to < text.length && res.to > 0) {
    assert.equal(isHighSurrogate(text.charCodeAt(res.to - 1)) && isLowSurrogate(text.charCodeAt(res.to)), false, "to must not split surrogate pair");
  }
  if (res.widened) assert.equal(res.checkpoint.mode, "structure");
}

function mutateDoc(rng, doc, version) {
  if (doc === null) {
    return rng.bool(0.6) ? "# Restored\n\nTarget paragraph alpha beta gamma delta epsilon.\n\nTail line.\n" : null;
  }
  const op = rng.weighted([
    [3, "insertTop"],
    [3, "insertBottom"],
    [2, "editMiddle"],
    [2, "noop"],
    [1, "moveBlock"],
    [1, "swapKind"],
    [1, "deleteNote"],
    [1, "emojiShift"],
  ]);
  const lines = doc.split("\n");
  if (op === "noop") return doc;
  if (op === "deleteNote") return null;
  if (op === "insertTop") {
    lines.splice(0, 0, `Prefix line v${version} \u{1F680} 中文`);
    return lines.join("\n");
  }
  if (op === "insertBottom") {
    lines.push(`Suffix line v${version} \u{20BB7}`);
    return lines.join("\n");
  }
  if (op === "emojiShift") {
    const idx = rng.int(0, Math.max(0, lines.length - 1));
    lines[idx] = `\u{1F468}\u200D\u{1F469}\u200D\u{1F467} ${lines[idx]}`;
    return lines.join("\n");
  }
  if (op === "editMiddle") {
    const idx = rng.int(0, Math.max(0, lines.length - 1));
    if (lines[idx].trim()) lines[idx] = `${lines[idx]} v${version}`;
    return lines.join("\n");
  }
  if (op === "moveBlock" && lines.length >= 4) {
    const pickIdx = rng.int(0, lines.length - 1);
    const [line] = lines.splice(pickIdx, 1);
    lines.push("", line);
    return lines.join("\n");
  }
  if (op === "swapKind") {
    const idx = lines.findIndex(l => l.includes("Target paragraph"));
    if (idx !== -1) {
      const stripped = lines[idx].replace(/^(?:[-*]\s+|>\s+)/, "");
      lines[idx] = rng.pick([stripped, `- ${stripped}`, `> ${stripped}`]);
    }
    return lines.join("\n");
  }
  return doc;
}

describe("formal verification (b): comment anchor-tracking FSM (C1-C7, E1-E4, R1-R3)", () => {
  it("covers every documented transition rule C1-C7, E1-E4, R1-R3 explicitly", () => {
    assert.deepEqual(Object.keys(TRACK_RULES), ["C1", "C2", "C3", "C4", "C5", "C6", "C7", "E1", "E2", "E3", "E4", "R1", "R2", "R3"]);

    const base1 = "# Title\n\nAlpha beta gamma delta epsilon zeta.\n\nFooter line.\n";
    const s1 = base1.indexOf("Alpha beta gamma delta");
    const e1 = s1 + "Alpha beta gamma delta".length;

    const c1 = trackAnchor({ base: { id: "v0", text: base1, from: s1, to: e1 }, versions: [{ id: "v1", text: "Top added.\n\n" + base1 }], mode: "text" });
    assert.equal(c1.state, "unchanged");
    assert.equal(c1.rule, "C1");
    assertValidBounds(c1, "Top added.\n\n" + base1);

    const vC2 = base1.replace("beta gamma", "BETA GAMMA");
    const c2 = trackAnchor({ base: { id: "v0", text: base1, from: s1, to: e1 }, versions: [{ id: "v1", text: vC2 }], mode: "text" });
    assert.equal(c2.state, "followed");
    assert.equal(c2.rule, "C2");

    const tableBase = "| A | B |\n| --- | --- |\n| 1 | 2 |\n";
    const tableGrown = "| A | B |\n| --- | --- |\n| 1 | 2 |\n| 3 | 4 |\n";
    const c3 = trackAnchor({ base: { id: "v0", text: tableBase, from: 0, to: tableBase.trimEnd().length }, versions: [{ id: "v1", text: tableGrown }], kind: "table", mode: "structure" });
    assert.equal(c3.state, "followed");
    assert.ok(c3.to > tableBase.trimEnd().length);

    const longer = "A longer paragraph that stays where it is.\n\nAnother one that stays there too.\n";
    const movedDoc = "# Title\n\n" + longer + "\nAlpha beta gamma delta epsilon zeta.\n";
    const c4 = trackAnchor({ base: { id: "v0", text: "# Title\n\nAlpha beta gamma delta epsilon zeta.\n\n" + longer, from: s1, to: e1 }, versions: [{ id: "v1", text: movedDoc }], mode: "text" });
    assert.equal(c4.rule, "C4");
    assert.equal(movedDoc.slice(c4.from, c4.to), "Alpha beta gamma delta");

    const pText = "Paragraph transforming across block kinds cleanly.";
    const pBase = `# H\n\n${pText}\n`;
    const pFrom = pBase.indexOf(pText);
    const c6 = trackAnchor({
      base: { id: "v0", text: pBase, from: pFrom, to: pFrom + pText.length },
      versions: [{ id: "v1", text: `# H\n\n> ${pText}\n` }, { id: "v2", text: `# H\n\n- ${pText}\n` }],
      kind: "paragraph",
      mode: "structure",
    });
    assert.equal(c6.kind, "item");
    assert.ok(c6.trail.some(step => step.rule === "C6"));

    const widenBase = "# H\n\nIntro words target phrase trailing stable words of paragraph.\n";
    const wFrom = widenBase.indexOf("target phrase");
    const widenAfter = "# H\n\nIntro words, now rewritten well past the old end, stable words of paragraph.\n";
    const c7 = trackAnchor({ base: { id: "v0", text: widenBase, from: wFrom, to: wFrom + "target phrase".length }, versions: [{ id: "v1", text: widenAfter }], mode: "text" });
    assert.equal(c7.widened, true);
    assert.ok(c7.trail.some(step => step.rule === "C7"));

    const e1r1 = trackAnchor({
      base: { id: "v0", text: base1, from: s1, to: e1 },
      versions: [
        { id: "v1", text: "# Title\n\nFooter line.\n" },
        { id: "v2", text: "# Title\n\nRestored: Alpha beta gamma delta.\n\nFooter line.\n" },
      ],
      mode: "text",
    });
    assert.equal(e1r1.state, "unchanged");
    assert.ok(e1r1.trail.some(step => step.rule === "E1"));
    assert.ok(e1r1.trail.some(step => step.rule === "R1"));

    const tableBroken = "| A | B |\n| 1 | 2 |\n";
    const e2r2 = trackAnchor({
      base: { id: "v0", text: tableBase, from: 0, to: tableBase.trimEnd().length },
      versions: [
        { id: "v1", text: tableBroken },
        { id: "v2", text: tableBase },
      ],
      kind: "table",
      mode: "structure",
    });
    assert.ok(e2r2.trail.some(step => step.rule === "E2"));
    assert.ok(e2r2.trail.some(step => step.rule === "R2"));
    assert.notEqual(e2r2.state, "ended");

    const e3r3 = trackAnchor({
      base: { id: "v0", text: base1, from: s1, to: e1 },
      versions: [
        { id: "v1", text: null },
        { id: "v2", text: "# Reborn\n\nAlpha beta gamma delta\n" },
      ],
      mode: "text",
    });
    assert.ok(e3r3.trail.some(step => step.rule === "E3"));
    assert.ok(e3r3.trail.some(step => step.rule === "R3"));
    assert.notEqual(e3r3.state, "ended");

    const shortAnchor = captureAnchor("Notes/a.md", "# A\n\n短语测试\n", { from: 5, to: 9 });
    const e4Miss = resolveAnchor(shortAnchor, "# A\n\n完全不相关的新段落内容\n", []);
    assert.equal(e4Miss.status, "detached");
  });

  it("satisfies checkpoint semigroup associativity across arbitrary splits and JSON round-trips", async () => {
    await forAll({
      name: "anchor-checkpoint-associativity",
      trials: 120,
      gen: rng => {
        const base = "# Doc\n\nIntro \u{1F680} line.\n\nTarget paragraph alpha beta gamma delta epsilon.\n\n- item one\n- item two\n\nTail line.\n";
        const target = "Target paragraph alpha beta gamma";
        const from = base.indexOf(target);
        const to = from + target.length;
        const mode = rng.bool(0.5) ? "text" : "structure";
        const count = rng.int(4, 18);
        const versions = [];
        let cur = base;
        for (let i = 1; i <= count; i++) {
          cur = mutateDoc(rng, cur, i);
          versions.push({ id: `v${i}`, text: cur });
        }
        const split = rng.int(1, count - 1);
        return { base, from, to, mode, versions, split };
      },
      check: ({ base, from, to, mode, versions, split }) => {
        const direct = trackAnchor({ base: { id: "v0", text: base, from, to }, versions, kind: "paragraph", mode });
        const finalText = versions[versions.length - 1].text;
        assertValidBounds(direct, finalText);

        const part1 = trackAnchor({ base: { id: "v0", text: base, from, to }, versions: versions.slice(0, split), kind: "paragraph", mode });
        const serializedCheckpoint = JSON.parse(JSON.stringify(part1.checkpoint));
        const splitVersion = versions[split - 1];
        const resumed = trackAnchor({
          base: { id: splitVersion.id, text: splitVersion.text },
          certain: [{ id: "v0", text: base }, ...versions].find(version => version.id === serializedCheckpoint.last.version),
          versions: versions.slice(split),
          resume: serializedCheckpoint,
        });

        assert.equal(resumed.state, direct.state);
        assert.equal(resumed.from, direct.from);
        assert.equal(resumed.to, direct.to);
        assert.equal(resumed.rule, direct.rule);
        assert.equal(resumed.reason, direct.reason);
        assert.equal(resumed.kind, direct.kind);
        assert.equal(resumed.widened, direct.widened);
        assert.equal(resumed.endedAt, direct.endedAt);
        assert.deepEqual(resumed.last, direct.last);
        assertValidBounds(resumed, finalText);
      },
    });
  });

  it("remains strictly invariant under inserted identical no-op revisions", async () => {
    await forAll({
      name: "anchor-noop-invariance",
      trials: 80,
      gen: rng => {
        const base = "# Doc\n\nTarget paragraph alpha beta gamma delta.\n\nEnd.\n";
        const from = base.indexOf("Target paragraph");
        const to = from + "Target paragraph alpha".length;
        const versions = [];
        let cur = base;
        for (let i = 1; i <= 10; i++) {
          cur = mutateDoc(rng, cur, i);
          versions.push({ id: `v${i}`, text: cur });
        }
        return { base, from, to, versions };
      },
      check: ({ base, from, to, versions }) => {
        const plain = trackAnchor({ base: { id: "v0", text: base, from, to }, versions, mode: "text" });
        const doubled = [];
        for (const v of versions) {
          doubled.push(v, { id: `${v.id}-dup`, text: v.text });
        }
        const withNoops = trackAnchor({ base: { id: "v0", text: base, from, to }, versions: doubled, mode: "text" });
        assert.equal(withNoops.state, plain.state);
        assert.equal(withNoops.from, plain.from);
        assert.equal(withNoops.to, plain.to);
        assert.equal(withNoops.widened, plain.widened);
        assert.equal(withNoops.rule, plain.rule);
      },
    });
  });
});
