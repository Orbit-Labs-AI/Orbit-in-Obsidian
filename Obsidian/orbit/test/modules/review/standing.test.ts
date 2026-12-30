import { test } from "node:test";
import assert from "node:assert/strict";
import {
  evaluateReview, reviewRights, versionOf, type Review, type ReviewDecision, type ReviewRequest, type ReviewTeam,
} from "../../../src/contracts/review.ts";
import type { FileRegister } from "../../../src/contracts/document.ts";
import type { Context, Eye, FileInfo, Files, Look, Stamp } from "../../../src/kernel/index.ts";
import { countedReviews } from "../../../src/modules/review/counted.ts";
import { Reviews } from "../../../src/modules/review/read.ts";
import { heldOf, mayDo, type Actor } from "../../../src/modules/review/rights.ts";
import type { Actor as AccessActor, RecordChange } from "../../../src/contracts/access.ts";
import { mayChangeReview, mayChangeReviewText } from "../../../src/modules/review/rule.ts";
import { reviews, reviewTexts } from "../../../src/contracts/review.ts";
import { Versions } from "../../../src/modules/review/versions.ts";
import { identities } from "../../../src/shared/held.ts";

const v1 = versionOf("one"), v2 = versionOf("two");
const minute = (n: number) => new Date(Date.UTC(2026, 11, 29, 9, n)).toISOString();
let n = 0;
const asks = (by: string, more: Partial<ReviewRequest> = {}): ReviewRequest => ({ id: `r${++n}`, round: 1, kind: "submit", version: v1, versionAt: 1, note: "", by, agent: null, at: minute(n), ...more });
const says = (by: string, kind: ReviewDecision["kind"], more: Partial<ReviewDecision> = {}): ReviewDecision => ({ id: `d${++n}`, round: 1, kind, version: v1, versionAt: 1, reason: "", by, at: minute(n), supersedes: [], ...more });
const team = (more: Partial<ReviewTeam> = {}): ReviewTeam => ({ asked: ["bob", "carol"], enough: "one", asker: "alice", ...more });
const stands = (requests: ReviewRequest[], decisions: ReviewDecision[], now: string | null, of: ReviewTeam = team()) => {
  const { state, turn, people, holding } = evaluateReview({ requests, decisions }, now, { team: of });
  return { state, turn, people: people.map(one => `${one.person} ${one.is}`), holding: holding?.id ?? null };
};

test("one approval is enough, and a later change asks the one who approved, not the one who never looked", { tags: ["review.several"] }, () => {
  const asked = asks("alice"), bob = says("bob", "approve");
  assert.deepEqual(stands([asked], [], v1), { state: "waiting", turn: ["bob", "carol"], people: ["bob waiting", "carol waiting"], holding: null });
  assert.deepEqual(stands([asked], [bob], v1), { state: "approved", turn: [], people: ["bob approved", "carol waiting"], holding: bob.id });
  assert.deepEqual(stands([asked], [bob], v2), { state: "changed", turn: ["bob"], people: ["bob changed", "carol waiting"], holding: bob.id });
  const again = says("bob", "approve", { version: v2, supersedes: [bob.id] });
  assert.equal(stands([asked], [bob, again], v2).state, "approved");
});

test("everybody has to approve the same version, and an approval of this version isn't asked for twice", { tags: ["review.several"] }, () => {
  const every = team({ enough: "every" }), asked = asks("alice"), bob = says("bob", "approve"), carol = says("carol", "approve", { version: v2 });
  assert.deepEqual(stands([asked], [bob], v1, every), { state: "waiting", turn: ["carol"], people: ["bob approved", "carol waiting"], holding: null });
  assert.deepEqual(stands([asked], [bob, carol], v2, every), { state: "changed", turn: ["bob"], people: ["bob changed", "carol approved"], holding: bob.id });
  const again = says("bob", "approve", { version: v2, supersedes: [bob.id, carol.id] });
  assert.equal(stands([asked], [bob, carol, again], v2, every).state, "approved");
});

test("a request for changes stands against an approval that didn't know of it, whichever came first", { tags: ["review.two-devices"] }, () => {
  const asked = asks("alice"), bob = says("bob", "approve"), carol = says("carol", "send-back", { reason: "The fees are wrong" });
  for (const both of [[bob, carol], [carol, bob]]) assert.deepEqual(stands([asked], both, v1), { state: "sent-back", turn: ["alice"], people: ["bob approved", "carol sent-back"], holding: carol.id });
  const knowing = says("bob", "approve", { supersedes: [bob.id, carol.id] });
  assert.equal(stands([asked], [bob, carol, knowing], v1).state, "approved", "where one is enough, whoever approves knowing it settles it");
  assert.equal(stands([asked], [bob, carol, knowing], v1, team({ enough: "every" })).state, "sent-back", "where everybody has to approve, only its author does");
  const revised = asks("alice", { kind: "revise", round: 2, version: v2 });
  assert.deepEqual(stands([asked, revised], [bob, carol], v2), { state: "revised", turn: ["bob", "carol"], people: ["bob waiting", "carol waiting"], holding: null });
});

test("nothing is approved by somebody leaving, and nobody is waited for who has left", { tags: ["review.new-reviewer"] }, () => {
  const left = (who: string) => who === "carol", every = team({ enough: "every", left }), asked = asks("alice"), bob = says("bob", "approve");
  assert.deepEqual(stands([asked], [bob], v1, every), { state: "waiting", turn: ["alice"], people: ["bob approved", "carol left"], holding: null });
  assert.equal(stands([asked], [bob], v1, { ...every, asked: ["bob"] }).state, "approved", "until whoever asked goes on without her");
  assert.deepEqual(stands([asked], [], v1, team({ asked: [] })), { state: "waiting", turn: ["alice"], people: [], holding: null }, "all gave it back");
});

test("a withdrawn review waits for nobody, and a late answer to it changes nothing", { tags: ["review.withdraw"] }, () => {
  const asked = asks("alice"), withdrawn = asks("alice", { kind: "withdraw", round: 2 }), late = says("bob", "approve");
  assert.deepEqual(stands([asked, withdrawn], [late], v1), { state: "withdrawn", turn: [], people: ["bob waiting", "carol waiting"], holding: null });
});

test("a legacy approval settles the same person's older request for changes without calling anyone back", { tags: ["review.legacy"] }, () => {
  const back = says("bob", "send-back", { version: "" });
  const approved = says("bob", "approve", { version: "", supersedes: [back.id] });
  const result = evaluateReview({ requests: [asks("alice")], decisions: [back, approved] }, v2, { team: team({ asked: ["bob"] }) });
  assert.equal(result.state, "approved");
  assert.equal(result.waiting, false);
  assert.deepEqual(result.turn, []);
  assert.equal(result.approvedVersion, null);
  assert.equal(result.holding?.id, approved.id);
});

test("a mixed legacy and known result proves a version only when one known approval suffices", { tags: ["review.legacy", "review.several"] }, () => {
  const old = says("bob", "approve", { version: "", versionAt: 9000 }), current = says("carol", "approve", { version: v2 });
  const row = { requests: [asks("alice")], decisions: [old, current] };
  const all = evaluateReview(row, v2, { team: team({ enough: "every" }) });
  assert.equal(all.state, "approved");
  assert.equal(all.approvedVersion, null);
  assert.deepEqual(all.turn, []);
  assert.equal(all.waiting, false);
  assert.equal(evaluateReview(row, v2, { team: team() }).approvedVersion, v2);
  assert.equal(evaluateReview(row, v1, { team: team() }).approvedVersion, null);
  assert.equal(evaluateReview(row, null, { team: team() }).approvedVersion, v2);
});

test("the version is the words and properties, not line ends, byte order mark or the coloured line of an old Orbit", { tags: ["review.what-counts"] }, () => {
  const words = "---\nStatus: Draft\n---\n\n# Plan\n\nTwo days.\n", id = "6f1d3c0b-9a7e-4d2f-8c8b-1a0e9d7c6b5a", line = (type: string, says: string) => words.replace("# Plan", `> [!${type}|orbit-review-${id}] Agent 撰写 · ${says}\n\n# Plan`);
  assert.equal(versionOf("\uFEFF" + words.replaceAll("\n", "\r\n")), versionOf(words));
  assert.equal(versionOf(line("danger", "待 bob 审阅")), versionOf(line("success", "bob 已审阅通过")));
  assert.equal(versionOf(line("success", "bob 已审阅通过")), versionOf(words));
  const below = (type: string, says: string) => `${"Typed above it.\n".repeat(30)}> [!${type}|orbit-review-${id}]- Agent 撰写 · ${says}\n\n# Plan`;
  assert.equal(versionOf(below("danger", "待 bob、carol 审阅")), versionOf(below("info", "已修改，待 bob、carol 复审")), "with a number it is found wherever it was pushed");
  for (const other of [words.replace("Two", "Ten"), words.replace("Draft", "Final"), words + "\n> [!note] Agent"]) assert.notEqual(versionOf(other), versionOf(words));
});

test("only the line that dev.23 writes itself is left out: whatever a person wrote in its place counts", { tags: ["review.what-counts"] }, () => {
  const number = "|orbit-review-6f1d3c0b-9a7e-4d2f-8c8b-1a0e9d7c6b5a", far = "Line.\n".repeat(40), top = "---\nStatus: Draft\n---\n";
  const counts = (before: string, after: string, why: string) => assert.notEqual(versionOf(before), versionOf(after), why);
  counts(far + "> [!danger] Agent 撰写 · pay 100", far + "> [!danger] Agent 撰写 · pay 900", "a callout of the note, far down");
  counts(`${top}> [!danger] Agent 撰写 · pay 100`, `${top}> [!danger] Agent 撰写 · pay 900`, "words in its place at the top");
  counts(`${top}> [!danger${number}] Agent 撰写 · pay 100`, `${top}> [!danger${number}] Agent 撰写 · pay 900`, "words in the line with a number");
  counts(`${top}> [!danger${number}] pay 100\n\nText`, `${top}> [!danger${number}] pay 900\n\nText`, "words instead of its own");
  counts(far + "> [!danger] Agent 撰写 · 待 bob 审阅", far + "> [!success] Agent 撰写 · bob 已审阅通过", "without a number dev.23 looks at the first 20 lines only");
  counts(`${top}\`\`\`\n> [!danger${number}] Agent 撰写 · 待 bob 审阅\n\`\`\``, `${top}\`\`\`\n> [!success${number}] Agent 撰写 · bob 已审阅通过\n\`\`\``, "an example in a code block");
  const shown = `${top}> [!danger${number}] Agent 撰写 · 待 bob 审阅\n\n# Report\n\n`, quoted = "> [!warning] Agent 撰写 · bob 要求修改";
  counts(shown + quoted, shown + quoted.replace("bob", "carol"), "the second one is text");
  assert.equal(versionOf(shown + quoted), versionOf(shown.replace("danger", "success").replace("待 bob 审阅", "bob 已审阅通过") + quoted));
});

const stamp = (person: string, more: Partial<Stamp> = {}) => ({ act: "a.1", n: 1, by: { person }, device: person, ...more }) as Stamp;
test("only what a person decided himself counts, whatever name stands in the decision", { tags: ["review.people-decide"] }, () => {
  const good = says("bob", "approve"), agent = says("bob", "approve"), forged = says("bob", "approve"), old = says("carol", "send-back");
  const writers: Record<string, Stamp> = {
    [good.id]: stamp("bob"), [agent.id]: stamp("bob", { by: { person: "bob", agent: { id: "alphaino" } } } as Partial<Stamp>), [forged.id]: stamp("dan"),
    [old.id]: stamp("maintainer", { old: { from: "decision/1", place: "Collaboration" } } as Partial<Stamp>), bob: stamp("alice"), "": stamp("alice"),
  };
  const row = { review: "review:1", requests: [], decisions: [good, agent, forged, old], asked: ["bob"], enough: "every" } as unknown as Review;
  const look = { wrote: (_of: unknown, _key: unknown, _field: unknown, member: string) => writers[member] ?? null } as unknown as Pick<Look, "wrote">;
  const held = heldOf([row], look, identities("team", "bob", "bob", { old: true }), false);
  assert.deepEqual(held.decisions.map(one => one.id), [good.id, old.id]);
  assert.deepEqual(held.void.map(one => one.id), [agent.id, forged.id]);
  assert.deepEqual([held.asked, held.enough], [["bob"], "every"]);
});

test("of two records of one note, made before two devices had met, the stricter rule and the earlier day hold, in either order", { tags: ["review.several", "review.two-devices"] }, () => {
  const row = (review: string, more: object) => ({ review, requests: [], decisions: [], asked: [], ...more }) as unknown as Review, look = { wrote: () => null } as unknown as Pick<Look, "wrote">;
  const loose = row("review:1", { enough: "one", due: "2027-01-08" }), strict = row("review:2", { enough: "every", due: "2027-01-05" }), plain = row("review:3", {});
  for (const rows of [[loose, strict, plain], [plain, strict, loose]]) {
    const { enough, due } = heldOf(rows, look, identities("team", "bob", "bob"), false);
    assert.deepEqual([enough, due], ["every", "2027-01-05"]);
  }
  assert.deepEqual([heldOf([plain], look, identities("team", "bob", "bob"), false)].map(held => [held.enough, held.due]), [["one", null]]);
});

test("the numbers count what each person did: giving back and withdrawing are no request, and Carol's approval takes nothing from Bob's", { tags: ["review.several", "metrics.personal-reviews"] }, async () => {
  const bob = says("bob", "send-back"), again = says("bob", "approve", { supersedes: [bob.id] }), carol = says("carol", "approve", { supersedes: [bob.id, again.id] });
  const row = { review: "review:1", $: {}, asked: ["bob", "carol"], enough: "every", decisions: [bob, again, carol], requests: [asks("alice"), asks("bob", { kind: "give-back" }), asks("alice", { kind: "withdraw", round: 2 })] } as unknown as Review;
  const look = { all: () => [row], wrote: (_of: unknown, _key: unknown, _field: unknown, member: string) => stamp([...row.requests, ...row.decisions].find(one => one.id === member)?.by ?? "alice") } as unknown as Eye;
  const source = countedReviews(new Reviews({ workspace: { kind: "team", name: "Crew" }, me: "alice", device: "alice", setting: () => "one", signal: new AbortController().signal, items: () => () => {}, defer: () => {} } as unknown as Context, async () => undefined, () => []));
  assert.deepEqual((await source.read(look)).map(one => [one.metric, one.by?.person, one.to]), [["review.requested", "alice", undefined], ["review.approved", "bob", ["alice"]], ["review.approved", "carol", ["alice"]]]);
  assert.deepEqual(source.now!(look, "2026-12-29"), [{ metric: "review.waiting", n: 0 }]);
});

test("who may do what follows from the state, his part and what he has answered; an agent never decides", { tags: ["review.people-decide", "review.flow"] }, () => {
  const actor = (person: string, more: Partial<Actor> = {}): Actor => ({ person, solo: false, maintains: false, writes: false, ...more });
  const waiting = evaluateReview({ requests: [asks("alice")], decisions: [says("carol", "approve")] }, v1, { team: team({ enough: "every" }) });
  assert.deepEqual(mayDo(actor("bob"), waiting, "alice"), ["approve", "send-back", "give-back"]);
  assert.deepEqual(mayDo(actor("carol"), waiting, "alice"), ["send-back"], "she has approved this version and can still ask for changes");
  assert.deepEqual(mayDo(actor("alice", { writes: true }), waiting, "alice"), ["submit", "update", "withdraw"]);
  assert.deepEqual(mayDo(actor("dan", { writes: true }), waiting, "alice"), [], "somebody who isn't asked can't put himself in");
  assert.deepEqual(mayDo(actor("bob", { agent: { id: "alphaino" } }), waiting, "alice"), ["give-back"]);
  assert.deepEqual(mayDo(actor("alice", { agent: { id: "alphaino" } }), waiting, "alice"), ["submit", "update", "withdraw"]);
  assert.deepEqual(mayDo(actor("dan", { writes: true }), null, null), ["submit"]);
  assert.deepEqual(mayDo(actor("me", { solo: true, maintains: true, writes: true }), evaluateReview({ requests: [asks("me")], decisions: [] }, v1), null), ["submit", "approve", "send-back", "withdraw"]);
  for (const [action, { agent }] of Object.entries(reviewRights)) {
    if (["approve", "send-back", "reopen"].includes(action)) assert.equal(agent, "never", action);
    else assert.equal(agent, "may", action);
  }
});

test("a note is read once, again only when it has changed, and never answered with an old version", { tags: ["review.list"] }, async () => {
  const notes = new Map([["a.md", { text: "one", changed: 1 }], ["b.md", { text: "two", changed: 1 }], ["Private/s.md", { text: "secret", changed: 1 }]]);
  let reads = 0;
  const vault = {
    get: (path: string) => { const one = notes.get(path); return one && { path, bytes: one.text.length, changed: one.changed, folder: false } satisfies FileInfo; },
    read: async (path: string) => { reads++; const one = notes.get(path); if (!one) throw new Error("gone"); return one.text; },
  } as unknown as Files, versions = new Versions(() => vault);
  const look = { by: { person: "me" } } as unknown as Look;
  const register = { privacy: (path: string) => path.startsWith("Private/") ? "unknown" : "shared" } as unknown as FileRegister;
  assert.equal(versions.peek("a.md", look, register), undefined);
  await versions.read(["a.md", "b.md", "a.md", "missing.md", "Private/s.md"], look, register);
  assert.deepEqual([versions.peek("a.md", look, register), versions.peek("b.md", look, register), versions.peek("missing.md", look, register), versions.peek("Private/s.md", look, register), reads], [v1, v2, undefined, undefined, 2]);
  await versions.read(["a.md", "b.md", "Private/s.md"], look, register);
  assert.equal(reads, 2);
  notes.set("a.md", { text: "two", changed: 2 });
  assert.equal(versions.peek("a.md", look, register), undefined);
  assert.deepEqual([await versions.of("a.md", look, register), await versions.of("a.md", look, register), reads], [v2, v2, 3]);
  notes.delete("a.md");
  assert.equal(await versions.of("a.md", look, register), null);
  assert.equal(await versions.of("Private/s.md", look, register), null);
  assert.equal(await versions.of("a.md", look, undefined), null);
});

test("same-version send-back beats approval regardless of file clock skew, and unasked decisions never count in a team", { tags: ["review.two-devices", "review.people-decide"] }, () => {
  const asked = asks("alice");
  const approveNewerClock = says("bob", "approve", { version: v1, versionAt: 9000 });
  const sendBackOlderClock = says("bob", "send-back", { version: v1, versionAt: 1000, reason: "Fix section 2" });
  const soloEval = evaluateReview({ requests: [asked], decisions: [approveNewerClock, sendBackOlderClock] }, v1);
  assert.equal(soloEval.state, "sent-back");
  assert.equal(soloEval.holding?.id, sendBackOlderClock.id);

  const rogueApprove = says("dan", "approve", { version: v1 });
  const rogueSendBack = says("dan", "send-back", { version: v1, reason: "Sneak in" });
  const teamEval = evaluateReview({ requests: [asked], decisions: [rogueApprove, rogueSendBack] }, v1, { team: team({ asked: ["bob", "carol"] }) });
  assert.equal(teamEval.state, "waiting", "unasked dan cannot approve or block a team review");
  assert.equal(teamEval.people.some(p => p.person === "dan"), false, "unasked dan must not enter people or gain reviewer role");
  assert.deepEqual(mayDo({ person: "dan", solo: false, maintains: false, writes: true }, teamEval, "alice"), []);

  const withdrawn = asks("alice", { kind: "withdraw", round: 2 });
  const sameRoundRogue = says("bob", "approve", { round: 2, version: v1 });
  const wEval = evaluateReview({ requests: [asked, withdrawn], decisions: [sameRoundRogue] }, v1, { team: team() });
  assert.equal(wEval.state, "withdrawn");
  assert.deepEqual(mayDo({ person: "bob", solo: false, maintains: false, writes: false }, wEval, "alice"), []);
});

test("record rules enforce decision immutability, author-only undo, asked reviewers, answered lock and immutable texts", { tags: ["review.people-decide", "review.approve"] }, () => {
  const st = (person: string, more: Partial<Stamp> = {}) => ({ act: "a.1", n: 1, by: { person }, device: person, ...more }) as Stamp;
  const act = (person: string, more: Partial<AccessActor> = {}): AccessActor => ({ person, device: person, maintains: false, solo: false, now: 1000, restores: false, ...more });
  const askReq = asks("alice"), bobDec = says("bob", "approve", { version: v1 });
  const baseRow = {
    review: "review:1", file: "file:1", requests: [askReq], decisions: [bobDec], asked: ["bob", "carol"], enough: "every", due: null,
    $: { of: reviews.id, revision: "r1", made: st("alice"), last: st("bob"), private: false, open: [] },
  } as unknown as Review;
  const writers: Record<string, Stamp> = {
    [`requests:${askReq.id}`]: st("alice"),
    [`decisions:${bobDec.id}`]: st("bob"),
    "asked:bob": st("alice"),
    "asked:carol": st("alice"),
  };
  const change = <F extends keyof Review>(field: F, next: Review[F]): RecordChange<typeof reviews> => ({
    key: baseRow.review, is: "change", field, old: baseRow[field], new: next, before: baseRow,
    wrote: (f: keyof typeof reviews.fields, m?: string) => writers[m ? `${f}:${m}` : f] ?? null, other: () => null,
  } as unknown as RecordChange<typeof reviews>);
  const codeOf = (m: ReturnType<typeof mayChangeReview>) => m.yes ? null : m.code;

  const carolDec = says("carol", "approve", { version: v1 });
  assert.equal(mayChangeReview(change("decisions", [bobDec, carolDec]), act("carol")).yes, true);
  assert.equal(mayChangeReview(change("decisions", [bobDec, carolDec]), act("bob")).yes, false, "cannot forge Carol's by");
  assert.equal(mayChangeReview(change("decisions", [bobDec, carolDec]), act("carol", { agent: { id: "alphaino" } })).yes, false, "agent never writes decisions");
  assert.equal(codeOf(mayChangeReview(change("decisions", [bobDec, says("dan", "approve", { version: v1 })]), act("dan"))), "not-asked", "unasked Dan refused");
  assert.equal(mayChangeReview(change("decisions", [{ ...bobDec, reason: "edited" }]), act("bob")).yes, false, "decisions are never edited");
  assert.equal(mayChangeReview(change("decisions", []), act("bob")).yes, false, "cannot remove own decision outside undo");
  assert.equal(mayChangeReview(change("decisions", []), act("bob", { restores: true })).yes, true, "author may undo own decision");
  assert.equal(mayChangeReview(change("decisions", []), act("carol", { restores: true })).yes, false, "another person cannot undo Bob's decision");
  assert.equal(mayChangeReview(change("decisions", [bobDec]), act("carol")).yes, false, "unchanged value write is not allowed");
  assert.equal(codeOf(mayChangeReview(change("asked", ["carol"]), act("alice", { restores: true }))), "answered", "cannot take off reviewer who answered, even via undo");
  assert.equal(mayChangeReview(change("asked", ["bob"]), act("carol")).yes, true, "carol who hasn't answered can give back");
  assert.equal(mayChangeReview(change("enough", "every"), act("dan")).yes, false);
  assert.equal(mayChangeReview(change("enough", "every"), act("alice")).yes, true);
  assert.equal(mayChangeReview(change("due", "2027-01-10"), act("dan", { maintains: true })).yes, true);

  const textRow = { kept: "review-text:1-v1", file: "file:1", version: v1, text: { length: 10 }, parts: [], $: { of: reviewTexts.id, revision: "r1", made: st("bob"), last: st("bob"), private: false, open: [] } } as any;
  const textChange = (is: "create" | "change" | "delete" | "restore") => (is === "create"
    ? { key: textRow.kept, is, set: { file: "file:1", version: v1, text: "hello", parts: [] }, other: () => null }
    : is === "change"
      ? { key: textRow.kept, is, field: "text", old: textRow.text, new: "tampered", before: textRow, wrote: () => st("bob"), other: () => null }
      : { key: textRow.kept, is, before: textRow, wrote: () => st("bob"), other: () => null }) as unknown as RecordChange<typeof reviewTexts>;
  assert.equal(mayChangeReviewText(textChange("create"), act("bob")).yes, true);
  assert.equal(mayChangeReviewText(textChange("create"), act("bob", { agent: { id: "alphaino" } })).yes, false);
  assert.equal(mayChangeReviewText(textChange("change"), act("bob")).yes, false, "text is written once and never changed");
  assert.equal(mayChangeReviewText(textChange("delete"), act("bob")).yes, false);
  assert.equal(mayChangeReviewText(textChange("delete"), act("bob", { restores: true })).yes, true);
  assert.equal(mayChangeReviewText(textChange("delete"), act("carol", { restores: true })).yes, false);
});

test("quality-60: heldOf, mayChangeReview, and countedReviews handle imported team reviews, bare fromNote requests, and reject imported team me", { tags: ["review.legacy", "review.people-decide"] }, async () => {
  const oldStamp = (person?: string): Stamp => ({ act: "old.1", n: 1, device: null, old: { from: "team:review", place: "Docs/Note.md" }, ...(person ? { by: { person } } : {}) }) as Stamp;
  const act = (person: string, more: Partial<AccessActor> = {}): AccessActor => ({ person, device: person, maintains: false, solo: false, now: 1000, restores: false, ...more });
  const askReq = asks("alice", { version: "", versionAt: 0 }), bobDec = says("bob", "approve", { version: "", versionAt: 0 });
  const rogueDec = says("me", "approve", { version: "", versionAt: 0 });
  const baseRow = {
    review: "review:old-1", file: "file:1", requests: [askReq], decisions: [bobDec, rogueDec], asked: ["bob", "carol", "me"], enough: "every", due: null,
    $: { of: reviews.id, revision: "r1", made: oldStamp("bob"), last: oldStamp("bob"), private: false, open: [] },
  } as unknown as Review;
  const writers: Record<string, Stamp> = {
    [`requests:${askReq.id}`]: oldStamp("alice"),
    [`decisions:${bobDec.id}`]: oldStamp("bob"),
    [`decisions:${rogueDec.id}`]: oldStamp("me"),
    "asked:bob": oldStamp("alice"),
    "asked:carol": oldStamp("alice"),
    "asked:me": oldStamp("me"),
  };
  const wrote = (f: keyof typeof reviews.fields, m?: string) => writers[m ? `${f}:${m}` : f] ?? null;
  const held = heldOf([baseRow], { wrote: (_of, _key, f, m) => wrote(f as keyof typeof reviews.fields, m) }, identities("team", "bob", "bob", { old: true }), false);
  assert.deepEqual(held.asked, ["bob", "carol"]);
  assert.deepEqual(held.requests.map(one => one.by), ["alice"]);
  assert.deepEqual(held.decisions.map(one => one.by), ["bob"]);
  assert.deepEqual(held.void.map(one => one.id), [rogueDec.id]);

  const change = <F extends keyof Review>(field: F, next: Review[F]): RecordChange<typeof reviews> => ({
    key: baseRow.review, is: "change", field, old: baseRow[field], new: next, before: baseRow, wrote, other: () => null,
  } as unknown as RecordChange<typeof reviews>);
  const codeOf = (m: ReturnType<typeof mayChangeReview>) => m.yes ? null : m.code;
  const carolDec = says("carol", "approve", { version: v1 });
  assert.equal(mayChangeReview(change("decisions", [bobDec, rogueDec, carolDec]), act("carol")).yes, true);
  assert.equal(codeOf(mayChangeReview(change("decisions", [bobDec, rogueDec, says("dan", "approve", { version: v1 })]), act("dan"))), "not-asked");
  assert.equal(codeOf(mayChangeReview(change("asked", ["carol"]), act("alice"))), "answered");
  assert.equal(mayChangeReview(change("asked", ["bob", "me"]), act("carol")).yes, true);
  assert.equal(mayChangeReview(change("due", "2027-01-12"), act("alice")).yes, true);
  assert.equal(mayChangeReview(change("due", "2027-01-12"), act("dan")).yes, false);
  assert.equal(mayChangeReview(change("decisions", [rogueDec]), act("bob", { restores: true })).yes, false);
  assert.equal(mayChangeReview({ key: baseRow.review, is: "delete", before: baseRow, wrote, other: () => null } as unknown as RecordChange<typeof reviews>, act("bob", { restores: true })).yes, false);

  const bareReq = asks("", { kind: "revise", round: 2, at: "", version: "", versionAt: 0 });
  const bobRound2 = says("bob", "approve", { round: 2, version: v1 });
  const bareRow = {
    review: "review:old-bare", file: "file:2", requests: [bareReq], decisions: [bobRound2], asked: ["bob"], enough: "one", due: null,
    $: { of: reviews.id, revision: "r1", made: oldStamp(), last: oldStamp(), private: false, open: [] },
  } as unknown as Review;
  const bareLook = {
    all: () => [bareRow],
    wrote: (_of: unknown, _key: unknown, field: string, member?: string) => field === "decisions" && member === bobRound2.id
      ? ({ act: "live.1", n: 2, by: { person: "bob" }, device: "bob" } as Stamp)
      : oldStamp(),
  } as unknown as Eye;
  const source = countedReviews(new Reviews({ workspace: { kind: "team", name: "Crew" }, me: "bob", device: "bob", setting: () => "one", signal: new AbortController().signal, items: () => () => {}, defer: () => {} } as unknown as Context, async () => undefined, () => []));
  const metrics = await source.read(bareLook);
  assert.deepEqual(metrics.map(one => [one.metric, one.by?.person, one.to]), [["review.approved", "bob", undefined]]);
});
