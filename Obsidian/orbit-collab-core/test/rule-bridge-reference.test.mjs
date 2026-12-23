import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { absolutePath } from "./helpers/source-walk.mjs";
import { REFERENCES, REGENERATE, answeredOperations, declarationProblems, referenceProblems, rewrite } from "./helpers/bridge-reference.mjs";

const REFERENCE_RULE = "The agent bridge reference has, in both languages, one row with an answer for every request a router declares, with exactly the parameters the router accepts, and the stable request codes.";
const DECLARED_RULE = "Every operation a router answers declares the parameters it accepts, apart from those its plugin checks itself, and no router declares an operation it does not answer.";

describe("agent bridge reference", () => {
  it("the declaration check finds a planted undeclared operation and a planted stale declaration", () => {
    const answered = new Map([["demo.get", { operation: "demo.get", plugin: "orbit-demo" }], ["demo.set", { operation: "demo.set", plugin: "orbit-demo" }], ["demo.comment.add", { operation: "demo.comment.add", plugin: "orbit-demo" }]]);
    const router = { id: "orbit-demo", module: "orbit-demo/src/request-fields.js", delegated: { "demo.comment.": "Demo Comments" } };
    const fields = new Map([["demo.get", []], ["demo.old", ["id"]]]);
    assert.deepEqual(declarationProblems(answered, [router], () => fields), [
      "orbit-demo: demo.set declares no parameters in orbit-demo/src/request-fields.js",
      "orbit-demo: orbit-demo/src/request-fields.js declares demo.old, which no router of orbit-demo answers",
    ]);
  });

  it("the page check finds planted faults in a row and in the codes, and writes only parameters and codes", () => {
    const declared = new Map([["demo.get", []], ["demo.set", ["id", "to"]], ["demo.new", ["id"]]]), codes = [["GONE", "It is gone."], ["LATE", "It is late."]];
    const page = (none, comma, meanings) => [
      "| Operation | Parameters | Answer |", "| --- | --- | --- |",
      `| \`demo.get\` | ${none} | \`"a" \\| "b"\` |`, `| \`demo.set\` | \`id\`${comma}\`to\` | Done |`,
      "", "Text with `demo.set` | and a line.", "", "| Code | Meaning |", "| --- | --- |", ...codes.map(([code], index) => `| \`${code}\` | ${meanings[index]} |`), "", "End",
    ].join("\n");
    const [english, chinese] = REFERENCES, good = page("none", ", ", ["It is gone.", "It is late."]);
    const faulty = good.replace("| none |", "| `old` |").replace("Done |", " |").replace("It is late.", "It is early.").replace("\n\nText", "\n| `demo.old` | none | Done |\n| `demo.get` | none | Twice |\n\nText");
    assert.deepEqual(referenceProblems(good, english, declared, codes), ["demo.new has no row"]);
    assert.deepEqual(referenceProblems(faulty, english, declared, codes), [
      "line 3: demo.get takes no parameters", "line 4: demo.set has no answer", "line 5: no router declares demo.old",
      "line 6: demo.get has a second row", "demo.new has no row", "LATE has another meaning",
    ]);
    assert.equal(rewrite(good.replace("| none |", "| `old` |").replace("It is late.", "It is early."), english, declared, codes), good);
    const translated = page("无", "、", ["不见了。", "晚了。"]).replace("| Operation |", "| 请求 |").replace("| Code |", "| 代码 |");
    assert.equal(rewrite(translated.replace("| 无 |", "| none |"), chinese, declared, codes), translated);
    assert.deepEqual(referenceProblems(translated.replace("晚了。", ""), chinese, declared, codes), ["demo.new has no row", "LATE has another meaning"]);
    const renamed = [["NEW", "It is new."], codes[1]];
    assert.match(rewrite(translated, chinese, declared, renamed), /\| `NEW` \|  \|\n\| `LATE` \| 晚了。 \|\n\nEnd/);
  });

  it(DECLARED_RULE, () => {
    assert.deepEqual(declarationProblems(answeredOperations()), []);
  });

  it(REFERENCE_RULE, () => {
    for (const reference of REFERENCES) assert.deepEqual(referenceProblems(readFileSync(absolutePath(reference.file), "utf8"), reference), [], `${reference.file}: ${REGENERATE}`);
  });
});
