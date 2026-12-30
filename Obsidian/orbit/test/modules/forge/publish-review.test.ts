import assert from "node:assert/strict";
import { test } from "node:test";
import { accessReads } from "../../../src/contracts/access.ts";
import { checkReview, reviewModule, type ReviewCheckOutput } from "../../../src/contracts/review.ts";
import { fileRegister, type FileKey, type FileRegister } from "../../../src/contracts/document.ts";
import type { Account } from "../../../src/contracts/forge-act.ts";
import { recordPublication } from "../../../src/contracts/forge-publish.ts";
import { projects, type Project } from "../../../src/contracts/project.ts";
import { files, type Context, type Eye, type FileInfo } from "../../../src/kernel/index.ts";
import type { Line } from "../../../src/modules/forge/once.ts";
import { makePlan } from "../../../src/modules/forge/publish/plan.ts";
import { publishNoteReach } from "../../../src/modules/forge/publish/send.ts";
import type { Session } from "../../../src/modules/forge/session.ts";

const repoA = "Orbit/Docs", repoB = "Orbit/Wiki";
const reviewStatus = (over: Partial<ReviewCheckOutput>): ReviewCheckOutput => ({
  exists: true, approved: false, review: "review:1", file: "file:guide" as FileKey, path: "Notes/guide.md", title: "Guide",
  fileState: "here", state: "waiting", round: 1, currentVersion: "v1", approvedVersion: null, reason: "", note: "",
  waiting: true, since: null, holding: null, others: [], answered: null,
  askedBy: { person: "bob", agent: null }, people: [], turn: ["bob"], enough: "one", due: null, rule: "legacy-single-verdict", seats: [], can: [],
  revision: "rev-1" as ReviewCheckOutput["revision"],
  ...over,
});

function harness() {
  const ac = new AbortController(), enc = new TextEncoder(), dec = new TextDecoder();
  const vault = new Map<string, string>(), reviewCalls: unknown[] = [], sent: { method: string; path: string }[] = [];
  const account: Account = { host: "github.com", login: "alice", connection: 1 };
  const project = {
    key: "project:docs", name: "Docs", archived: false, repositories: [repoA, repoB], folders: { docs: "Notes" }, files: [], branches: {}, targets: {},
  } as unknown as Project;
  const info = (path: string): FileInfo => {
    const bytes = enc.encode(vault.get(path) ?? "");
    return { path, bytes: bytes.byteLength, changed: 1, created: 1, folder: false };
  };
  const store = {
    get: (path: string) => vault.has(path) ? info(path) : undefined,
    all: () => [...vault.keys()].map(info),
    read: async (path: string) => vault.get(path)!,
    bytes: async (path: string) => enc.encode(vault.get(path)!),
  };
  const fileReg = {
    privacy: () => "shared",
    keyOf: (path: string) => `file:${path}` as FileKey,
    about: () => ({ is: "missing" }),
    same: (a: FileKey, b: FileKey) => a === b,
  } as unknown as FileRegister;

  let reviewOn = true, reviewOut: ReviewCheckOutput = reviewStatus({}), onSend: ((method: string, path: string) => void) | null = null;

  const line = {
    account, base: "https://api.github.com",
    get: async (path: string) => {
      if (path.endsWith("/git/ref/heads/main")) return { is: "done", data: { object: { sha: "a".repeat(40) } } };
      if (path.includes("/contents/") || path.includes("/git/ref/heads/")) return { is: "refused", why: "missing" };
      if (path.includes("/pulls?")) return { is: "done", data: [] };
      return { is: "done", data: { default_branch: "main", permissions: { push: true } } };
    },
    send: async (method: "POST" | "PATCH" | "PUT" | "DELETE", path: string) => {
      sent.push({ method, path });
      onSend?.(method, path);
      if (path.endsWith("/git/blobs")) return { is: "done", data: { sha: "b".repeat(40) } };
      if (path.endsWith("/git/trees")) return { is: "done", data: { sha: "t".repeat(40) } };
      if (path.endsWith("/git/commits")) return { is: "done", data: { sha: "c".repeat(40) } };
      if (path.endsWith("/pulls")) return { is: "done", data: { number: 7 } };
      return { is: "done", data: {} };
    },
    graph: async () => ({ is: "done", data: {} }),
  } as unknown as Line;

  const ctx = {
    workspace: { kind: "team", name: "Team" }, me: "alice", now: () => 1_700_000_000_000, signal: ac.signal,
    has: (service: unknown) => service === files,
    use: (service: unknown) => {
      if (service === files) return store;
      throw new Error("unexpected service");
    },
    items: (point: unknown, show: (items: unknown[]) => void) => {
      if (point === fileRegister) show([{ module: "document", code: fileReg }]);
      else if (point === accessReads) show([{ module: "access", code: { may: () => ({ yes: true }) } }]);
      else show([]);
      return () => {};
    },
    isOn: (module: unknown) => module === reviewModule && reviewOn,
    own: {
      call: async (op: unknown, input: unknown) => {
        if (op !== checkReview) throw new Error("unexpected operation");
        reviewCalls.push(input);
        return { out: reviewOut };
      },
    },
  } as unknown as Context;

  const eye = { by: { person: "alice" }, signal: ac.signal, all: (of: unknown) => of === projects ? [project] : [], get: () => undefined } as unknown as Eye;
  const session = { account, host: "github.com", lineOf: async () => line } as unknown as Session;
  const turn = {
    by: { person: "alice" }, signal: ac.signal, key: "turn-1", all: eye.all, get: () => undefined,
    call: async (op: unknown) => op === recordPublication ? { out: { publication: "publication:1" } } : { out: {} },
  };

  return {
    ctx, session, eye, reviewCalls, sent,
    put: (path: string, text: string) => { vault.set(path, text); },
    setReview: (out: ReviewCheckOutput) => { reviewOut = out; },
    setReviewOn: (on: boolean) => { reviewOn = on; },
    onSend: (fn: ((method: string, path: string) => void) | null) => { onSend = fn; },
    makePlan: (input: Parameters<typeof makePlan>[2]) => makePlan(ctx, session, input, eye),
    runSend: async (input: Record<string, unknown>) => {
      const steps: string[] = [];
      const running = publishNoteReach(ctx, session).run(input as never, turn as never) as AsyncGenerator<string, unknown, void>;
      for await (const step of running) steps.push(step);
      return steps;
    },
  };
}

test("publish review gate lets modern review state govern and falls back to legacy frontmatter only without one", { tags: ["forge.publish-guard"] }, async () => {
  const h = harness(), path = "Notes/guide.md";
  h.put(path, "---\norbit_review_status: waiting\n---\n# Guide\nBody");

  h.setReview(reviewStatus({ exists: true, approved: true, state: "approved", approvedVersion: "v1", waiting: false }));
  const approved = (await h.makePlan({ path, repository: repoA })).plan;
  assert.equal(approved.repository, repoA);
  assert.ok(!approved.stops.includes("in-review"), "modern approval overrides stale legacy frontmatter");

  h.setReview(reviewStatus({ exists: true, approved: false, state: "sent-back", waiting: true }));
  assert.ok((await h.makePlan({ path, repository: repoA })).plan.stops.includes("in-review"));

  h.setReview(reviewStatus({ exists: false, approved: false, state: null, review: null }));
  assert.ok((await h.makePlan({ path, repository: repoA })).plan.stops.includes("in-review"));

  h.setReviewOn(false);
  assert.ok((await h.makePlan({ path, repository: repoA })).plan.stops.includes("in-review"));
});

test("publish plan sum and send recheck bind the approved review to the chosen repository", { tags: ["forge.publish-guard"] }, async () => {
  const h = harness(), path = "Notes/guide.md", approvedOne = reviewStatus({ exists: true, approved: true, state: "approved", approvedVersion: "v1", waiting: false, round: 1 });
  h.put(path, "# Guide\nBody");
  h.setReview(approvedOne);

  const inputA = { path, repository: repoA, as: "pull" as const };
  const builtA = await h.makePlan(inputA);
  assert.deepEqual(builtA.plan.stops, []);
  const builtB = await h.makePlan({ ...inputA, repository: repoB });
  assert.notEqual(builtA.plan.sum, builtB.plan.sum);

  h.setReview({ ...approvedOne, round: 2, revision: "rev-2" as ReviewCheckOutput["revision"] });
  const roundTwo = await h.makePlan(inputA);
  assert.notEqual(roundTwo.plan.sum, builtA.plan.sum, "a fresh approval round changes the confirmed plan sum");

  h.setReview(approvedOne);
  const fresh = await h.makePlan(inputA);
  const pubInput = { ...inputA, account: { host: "github.com", login: "alice", connection: 1 }, file: fresh.plan.file, sum: fresh.plan.sum };

  h.setReview({ ...approvedOne, round: 2, revision: "rev-2" as ReviewCheckOutput["revision"] });
  await assert.rejects(h.runSend(pubInput), { code: "changed" });
  assert.equal(h.sent.length, 0, "press with an older review sum refuses before upload");

  h.setReview(approvedOne);
  h.onSend((method, requestPath) => {
    if (method === "POST" && requestPath.endsWith("/git/refs")) {
      h.setReview(reviewStatus({ exists: true, approved: false, state: "waiting", approvedVersion: null, waiting: true }));
    }
  });
  await assert.rejects(h.runSend(pubInput), { code: "in-review" });
  assert.equal(h.sent.some(one => one.method === "POST" && one.path === `/repos/${repoA}/pulls`), false);

  h.onSend(null);
  h.setReview(approvedOne);
  await assert.rejects(h.runSend({ ...pubInput, repository: repoB }), { code: "changed" });
  assert.equal(h.sent.some(one => one.path.startsWith(`/repos/${repoB}/`) && one.method === "POST"), false);
});
