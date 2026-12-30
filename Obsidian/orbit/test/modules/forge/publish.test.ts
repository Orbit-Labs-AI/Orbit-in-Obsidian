import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { authModule } from "../../../src/contracts/auth.ts";
import { documentModule, ensureFile, fileRegister, type FileRegister } from "../../../src/contracts/document.ts";
import { identityModule } from "../../../src/contracts/identity.ts";
import { connection, forgeModule, gitHubEntry, readGitHub } from "../../../src/contracts/forge.ts";
import { createComment, createIssue, reviewPull, settleAttempt, type Account } from "../../../src/contracts/forge-act.ts";
import { guardModule, privateFolder } from "../../../src/contracts/guard.ts";
import { checkNote, listPublished, publications, publishNote, recordPublication } from "../../../src/contracts/forge-publish.ts";
import { createProject } from "../../../src/contracts/project.ts";
import { net, secrets, surroundings, type Secrets } from "../../../src/contracts/services.ts";
import { files, offer, Orbit, updateSettings, type FileInfo, type Files } from "../../../src/kernel/index.ts";
import { keyOf } from "../../../src/modules/forge/once.ts";
import { fields } from "../../../src/contracts/editor.ts";
import { openPublishWindow } from "../../../src/modules/forge/publish/window.ts";
import { domHost } from "../../ui/dom-host.ts";
import { Device, World } from "../../kit/world/world.ts";
import { taskModules } from "../task/fixture.ts";
import { FakeGitHub, repo, response } from "./fake-github.ts";
import { asMaintainer } from "./fixture.ts";

for (const phone of [false, true]) test(`publish preview on ${phone ? "phone" : "desktop"} names the enterprise host, reveals converted links and confirms replacement`, async t => {
  const dom = domHost();
  t.after(dom.dispose);
  const target = "git.example.org/" + repo;
  const plan = {
    as: "pull", account: { host: "git.example.org", login: "alice" }, base: "main", repository: repo,
    title: "Guide", text: "**read** the guide", repositories: [repo], pulls: [], stops: [], sum: "one",
    taken: [{ kind: "vault-link", what: ["Private reference"] }], ticked: { keep: [], notes: [], along: [] },
    files: [{ to: "Guide.md", there: "something else", bytes: 60 }], into: { number: 8, changedThere: true },
    sameAs: { number: 8 }, left: { branch: "previous", sameWords: true },
  };
  const ui = { here: dom.ground, host: dom.host, stay: () => ({ call: async () => ({ out: plan }) }) };
  const editor = () => ({ show(el: HTMLElement, options: { text: string; external: boolean }) {
    assert.deepEqual(options, { text: plan.text, external: true });
    el.textContent = "rendered guide";
    return { unload() {} };
  } });
  const ctx = { has: () => true, use: (service: unknown) => service === fields ? editor : service === surroundings ? { form: phone ? "phone" : "computer" } : ui };
  openPublishWindow(ctx as never, {} as never, { path: "Guide.md" });
  const body = dom.win.document.body;
  const buttons = () => [...body.querySelectorAll("button")];
  const settle = async () => { for (let i = 0; i < 6; i++) { await Promise.resolve(); dom.flushFrames(); } };
  await settle();
  assert.deepEqual(dom.errors.map(String), []);
  assert.match(body.textContent!, /rendered guide/);
  assert.ok(body.textContent!.includes(target + "#8"));
  assert.equal(buttons().some(b => b.textContent === "Options"), phone);
  assert.match(body.textContent!, /plain text on GitHub/);
  assert.doesNotMatch(body.textContent!, /Last publish stopped|Somebody changed/);
  const publish = buttons().find(b => b.textContent?.includes("Publish to " + target))!;
  assert.equal(publish.getAttribute("aria-disabled"), "true");
  assert.match(publish.textContent!, /Confirm replacing/);
  buttons().find(b => b.textContent === "Markdown")!.click();
  await settle();
  assert.equal(body.querySelector("pre")?.textContent, plan.text);
  buttons().find(b => b.textContent?.includes("View list"))!.click();
  await settle();
  assert.match(body.textContent!, /Private reference/);
  assert.match(body.textContent!, /plain text on GitHub/);
  buttons().find(b => b.textContent?.includes("Files to send"))!.click();
  await settle();
  assert.match(body.textContent!, /Replaces existing/);
  assert.doesNotMatch(body.textContent!, /something else/);
  assert.deepEqual(dom.errors.map(String), []);
});

test("a stopped publish lists every reason with its own act at the edge", async t => {
  const dom = domHost();
  t.after(dom.dispose);
  const plan = {
    as: "pull", account: { host: "github.com", login: "alice" }, base: "main", repository: repo,
    title: "Guide", text: "read the guide", repositories: [repo], pulls: [], stops: ["signed-out", "no-destination"], sum: "one",
    taken: [], ticked: { keep: [], notes: [], along: [] }, files: [],
  };
  const ui = { here: dom.ground, host: dom.host, stay: () => ({ call: async () => ({ out: plan }) }) };
  const editor = () => ({ show(el: HTMLElement) { el.textContent = "rendered guide"; return { unload() {} }; } });
  const ctx = { has: () => true, use: (service: unknown) => service === fields ? editor : service === surroundings ? { form: "computer" } : ui };
  openPublishWindow(ctx as never, {} as never, { path: "Guide.md" });
  const body = dom.win.document.body;
  const settle = async () => { for (let i = 0; i < 6; i++) { await Promise.resolve(); dom.flushFrames(); } };
  await settle();
  assert.deepEqual(dom.errors.map(String), []);
  const bars = [...body.querySelectorAll<HTMLElement>(".orbit-action-row")].filter(row => row.textContent?.includes("Connect to GitHub first") || row.textContent?.includes("no GitHub repository yet"));
  assert.equal(bars.length, 2, "each stop reason has a row of its own");
  assert.match(bars[0]!.textContent!, /Connect to GitHub first/);
  assert.match(bars[1]!.textContent!, /no GitHub repository yet/);
  assert.doesNotMatch(body.textContent!, /\+\d+ more|另有/);
  assert.ok(bars[0]!.querySelector(".orbit-action-row-end button"), "the connect act ends at the edge of its reason");
  assert.equal(bars[1]!.querySelector("button"), null, "a reason without an act keeps its row plain");
});

test("publish window keeps its folds when a property, a file and an embedded note can be ticked", async t => {
  const dom = domHost();
  t.after(dom.dispose);
  const asked: { ticked?: { keep: string[]; along: string[]; notes: string[] } }[] = [];
  const plan = {
    as: "pull", account: { host: "github.com", login: "alice" }, base: "main", repository: repo,
    title: "Guide", text: "read the guide", repositories: [repo], pulls: [], stops: [], sum: "one",
    taken: [
      { kind: "property", what: ["author", "status"] },
      { kind: "attachment", what: ["picture.png"] },
      { kind: "embed", what: ["Other.md"] },
      { kind: "vault-link", what: ["Private reference"] },
    ],
    ticked: { keep: [], notes: [], along: [] },
    files: [{ to: "Guide.md", there: "nothing", bytes: 60 }],
  };
  const ui = { here: dom.ground, host: dom.host, stay: () => ({ call: async (_op: unknown, input: { ticked?: typeof plan.ticked }) => { asked.push(input); return { out: plan }; } }) };
  const editor = () => ({ show(el: HTMLElement) { el.textContent = "rendered guide"; return { unload() {} }; } });
  const ctx = { has: () => true, use: (service: unknown) => service === fields ? editor : service === surroundings ? { form: "computer" } : ui };
  openPublishWindow(ctx as never, {} as never, { path: "Guide.md" });
  const body = dom.win.document.body;
  const buttons = () => [...body.querySelectorAll("button")];
  const settle = async () => { for (let i = 0; i < 6; i++) { await Promise.resolve(); dom.flushFrames(); } };
  const box = (label: string) => [...body.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].find(one => one.closest("label")?.textContent?.includes(label));
  const open = async (fold: string) => { buttons().find(b => b.textContent?.includes(fold))!.click(); await settle(); };
  await settle();
  await open("Properties");
  for (const label of ["Include property author", "Include property status"]) assert.ok(box(label), label + " stands in the opened fold");
  box("Include property author")!.click();
  await settle();
  assert.equal(box("Include property author")!.checked, true);
  assert.deepEqual(asked.at(-1)?.ticked, { keep: ["author"], along: [], notes: [] });
  await open("Images and attachments");
  box("Include file picture.png")!.click();
  await settle();
  assert.deepEqual(asked.at(-1)?.ticked, { keep: ["author"], along: ["picture.png"], notes: [] });
  await open("Embedded notes");
  box("Include note Other.md")!.click();
  await settle();
  assert.deepEqual(asked.at(-1)?.ticked, { keep: ["author"], along: ["picture.png"], notes: ["Other.md"] });
  assert.doesNotMatch(body.textContent!, /could not be shown/);
  await open("Files to send");
  assert.deepEqual(dom.errors.map(String), []);
  assert.match(body.textContent!, /Guide\.md · 60 B/);
  buttons().find(b => b.textContent?.includes("View list"))!.click();
  await settle();
  assert.match(body.textContent!, /Private reference/);
  assert.deepEqual(dom.errors.map(String), []);
});

test("the last-publish banner buttons publish at once: Continue resumes the left attempt and Start anew settles it", async t => {
  for (const choice of ["Continue last publish", "Start anew"] as const) {
    const dom = domHost();
    t.after(dom.dispose);
    const plan = {
      as: "pull", account: { host: "github.com", login: "alice" }, base: "main", repository: repo,
      title: "Guide", text: "read the guide", repositories: [repo], pulls: [], stops: [], sum: "one",
      taken: [], ticked: { keep: [], notes: [], along: [] },
      files: [{ to: "Guide.md", there: "nothing", bytes: 60 }],
      left: { attempt: "attempt:left", branch: "previous", sameWords: true },
    };
    const calls: { readonly id: string }[] = [];
    const reply = (out: unknown) => Object.assign(Promise.resolve({ out, act: "act-1" }), { [Symbol.asyncIterator]: async function* () {} });
    const stay = {
      get: () => ({ "$": { revision: "r1" } }),
      call: async (op: { readonly id: string }) => {
        calls.push(op);
        return reply(op.id === publishNote.id ? { publication: "publication:x", as: "pull", number: 1 } : plan);
      },
    };
    const ui = { here: dom.ground, host: dom.host, stay: () => stay, pressed: () => undefined };
    const editor = () => ({ show(el: HTMLElement) { el.textContent = "rendered guide"; return { unload() {} }; } });
    const ctx = { has: () => true, use: (service: unknown) => service === fields ? editor : service === surroundings ? { form: "computer" } : ui, now: () => 1000 };
    openPublishWindow(ctx as never, {} as never, { path: "Guide.md" });
    const body = dom.win.document.body;
    const buttons = () => [...body.querySelectorAll("button")];
    const settle = async () => { for (let i = 0; i < 8; i++) { await Promise.resolve(); dom.flushFrames(); } };
    await settle();
    assert.deepEqual(dom.errors.map(String), []);
    const button = buttons().find(b => b.textContent?.includes(choice));
    assert.ok(button, choice + " stands in the banner");
    button!.click();
    await settle();
    assert.ok(calls.some(op => op.id === publishNote.id), choice + " publishes");
    assert.equal(calls.some(op => op.id === settleAttempt.id), choice === "Start anew");
    assert.deepEqual(dom.errors.map(String), []);
  }
});

test("Start anew after a lost reply retries without settling the new attempt, for pull requests and issues", async t => {
  for (const as of ["pull", "issue"] as const) {
    const dom = domHost();
    t.after(dom.dispose);
    const base = {
      as, account: { host: "github.com", login: "alice" }, base: "main", repository: repo,
      title: "Guide", text: "read the guide", repositories: [repo], pulls: [], stops: [], sum: "one",
      taken: [], ticked: { keep: [], notes: [], along: [] },
      files: [{ to: "Guide.md", there: "nothing", bytes: 60 }],
    };
    const old = { ...base, left: { attempt: "attempt:old", branch: "previous", sameWords: true } };
    const fresh = { ...base, left: { attempt: "attempt:new", branch: as === "pull" ? "fresh" : null, sameWords: true } };
    let publishes = 0;
    const settled: string[] = [];
    const reply = (out: unknown) => Object.assign(Promise.resolve({ out, act: "act-1" }), { [Symbol.asyncIterator]: async function* () {} });
    const lost = (error: unknown) => ({ async *[Symbol.asyncIterator]() { throw error; } });
    const stay = {
      get: () => ({ "$": { revision: "r1" } }),
      call: (op: { readonly id: string }, input: { attempt?: string }) => {
        if (op.id === checkNote.id) return reply(publishes === 0 ? old : fresh);
        if (op.id === settleAttempt.id) { settled.push(input.attempt!); return reply({}); }
        if (op.id === publishNote.id) {
          publishes += 1;
          if (publishes === 1) return lost(Object.assign(new Error("unsure"), { code: "unsure", says: { zh: "结果不确定", en: "The reply was lost" } }));
          return reply({ publication: "publication:x", as, number: 2 });
        }
        return reply({});
      },
    };
    const ui = { here: dom.ground, host: dom.host, stay: () => stay, pressed: () => undefined };
    const editor = () => ({ show(el: HTMLElement) { el.textContent = "rendered guide"; return { unload() {} }; } });
    const ctx = { has: () => true, use: (service: unknown) => service === fields ? editor : service === surroundings ? { form: "computer" } : ui, now: () => 1000 };
    openPublishWindow(ctx as never, {} as never, { path: "Guide.md" });
    const body = dom.win.document.body;
    const buttons = () => [...body.querySelectorAll("button")];
    const settle = async () => { for (let i = 0; i < 10; i++) { await Promise.resolve(); dom.flushFrames(); } };
    await settle();
    const anew = buttons().find(b => b.textContent?.includes("Start anew"));
    assert.ok(anew, "Start anew stands in the banner for " + as);
    anew!.click();
    await settle();
    assert.deepEqual(settled, ["attempt:old"], "Start anew settles only the old attempt for " + as);
    assert.equal(publishes, 1);
    assert.match(body.textContent!, /The reply was lost/);
    const retry = buttons().find(b => b.textContent?.includes("Publish to "));
    assert.ok(retry, "Publish stands after the lost reply for " + as);
    retry!.click();
    await settle();
    assert.equal(publishes, 2, "retry publishes again for " + as);
    assert.deepEqual(settled, ["attempt:old"], "the new uncertain attempt is resumed, never settled for " + as);
    assert.deepEqual(dom.errors.map(String), []);
  }
});

class MemoryVault implements Files {
  readonly data = new Map<string, Uint8Array>();
  readonly enc = new TextEncoder();
  readonly dec = new TextDecoder();
  put(path: string, text: string | Uint8Array) {
    this.data.set(path, typeof text === "string" ? this.enc.encode(text) : text);
  }
  del(path: string) { this.data.delete(path); }
  *all(): Iterable<FileInfo> {
    for (const [path, bytes] of this.data) yield { path, bytes: bytes.byteLength, changed: 1, folder: false };
  }
  get(path: string): FileInfo | undefined {
    const bytes = this.data.get(path);
    return bytes ? { path, bytes: bytes.byteLength, changed: 1, folder: false } : undefined;
  }
  async read(path: string): Promise<string> {
    const bytes = this.data.get(path);
    if (!bytes) throw new Error("missing");
    return this.dec.decode(bytes);
  }
  async bytes(path: string): Promise<Uint8Array> {
    const bytes = this.data.get(path);
    if (!bytes) throw new Error("missing");
    return bytes;
  }
  async write(path: string, _seen: string | null, text: string): Promise<boolean> {
    this.put(path, text);
    return true;
  }
  async move(from: string, to: string): Promise<boolean> {
    const bytes = this.data.get(from);
    if (!bytes) return false;
    this.data.delete(from);
    this.data.set(to, bytes);
    return true;
  }
  async trash(path: string): Promise<void> { this.data.delete(path); }
}

async function desk(t: TestContext, kind: "solo" | "team" = "team", fake = new FakeGitHub(), undecided = false) {
  const world = new World();
  const vault = new MemoryVault();
  const mods = [...taskModules, { of: guardModule, load: () => import("../../../src/modules/guard/index.ts") }, { of: authModule, load: () => import("../../../src/modules/auth/index.ts") }, { of: identityModule, load: () => import("../../../src/modules/identity/index.ts") }, { of: documentModule, load: () => import("../../../src/modules/document/index.ts") }, { of: forgeModule, load: () => import("../../../src/modules/forge/index.ts") }];
  const device = new Device(world, mods, "alice");
  const secretStore = new Map<string, string>();
  const sec: Secrets = {
    get: async name => secretStore.get(name),
    set: async (name, value) => { if (value === null) secretStore.delete(name); else secretStore.set(name, value); },
  };
  async function open(first: boolean) {
    device.orbit = await world.finish(Orbit.open(device.host(), device.modules, {
      ...device.setup(), workspace: { kind, name: kind === "team" ? "Team" : "" },
      services: [offer(net, fake.controller.service), offer(secrets, sec), offer(files, vault)],
    }));
    await world.finish(device.orbit.caughtUp());
    await world.finish(device.orbit.part("guard").start());
    await world.finish(device.orbit.part("document").start());
    if (first) await asMaintainer(device.orbit, async () => {
      if (kind === "team" && !undecided) await world.finish(device.orbit.me.call(updateSettings, { for: "team", set: { [privateFolder.id]: "Diary" } }));
      await world.finish(device.orbit.me.call(createProject, { name: "Docs", repositories: [repo] }));
    });
  }
  await open(true);
  t.after(() => device.close());
  await world.finish(device.orbit.me.call(readGitHub, { repository: repo, mode: "copy" }));
  let entry: { change: (t: string | null, c: typeof device.orbit.me, p: ReturnType<typeof device.orbit.press>) => Promise<unknown> } | undefined;
  const stop = device.orbit.me.items(gitHubEntry, all => { entry = all[0]?.code; });
  await world.run();
  stop();
  await world.finish(entry!.change("synthetic-first-entry", device.orbit.me, device.orbit.press()));
  const account = (): Account => {
    const row = [...device.orbit.me.all(connection)][0]!;
    return { host: row.host ?? "github.com", login: "alice", connection: row.revision };
  };
  return { fake, world, vault, device, me: () => device.orbit.me, press: () => device.orbit.press(), account, async crash() { device.cut("power"); await open(false); } };
}

test("risk-agent 1: forge.check-note and forge.publish-note must block notes with unknown privacy in an undecided team vault", { tags: ["forge.publish-guard"] }, async t => {
  const { world, vault, device, fake, me, press, account } = await desk(t, "team", new FakeGitHub(), true);
  const path = "UndecidedPrivate/roadmap.md";
  vault.put(path, "# Confidential Roadmap\nAcquisition target: Acme");
  let register: FileRegister | undefined;
  const stop = me().items(fileRegister, all => { register = all[0]?.code; });
  await world.run();
  stop();
  assert.equal(register?.privacy(path, me()), "unknown");
  const before = fake.requests.length, count = fake.items.length;
  const plan = (await world.finish(me().call(checkNote, { path, as: "issue" }))).out;
  await assert.rejects(world.finish(me().call(publishNote, {
    account: account(), file: plan.file, path, as: "issue", repository: repo, title: plan.title, sum: plan.sum,
  }, { key: keyOf(publishNote, [path, plan.sum], "unk"), press: press() })), { code: "stays-here" });
  assert.equal(fake.items.length, count);
  const agent = device.orbit.as({ person: "alice", agent: { id: "helper" } }, "tool");
  for (const preview of [plan, (await world.finish(agent.call(checkNote, { path, as: "issue" }))).out]) {
    assert.ok(preview.stops.includes("stays-here"));
    assert.equal(preview.text, null);
    assert.equal(preview.title, "");
    assert.deepEqual(preview.files, []);
  }
  assert.equal(fake.requests.length, before);
});

test("a press cannot send missing or private files, nested embeds, linked names or GitHub replies", { tags: ["forge.publish-guard", "forge.comment"] }, async t => {
  const { world, vault, me, fake, press, account } = await desk(t);
  vault.put("doc.md", "# Ready\n![[chapter]]");
  vault.put("chapter.md", "[[Diary/hidden]]");
  vault.put("Diary/hidden.md", "Private chapter");
  vault.put("Diary/chart.png", new Uint8Array([1]));
  const before = fake.requests.length;
  for (const ticked of [
    { keep: [], along: [], notes: ["chapter"] },
    { keep: [], along: [], notes: ["missing"] },
    { keep: [], along: ["Diary/chart.png"], notes: [] },
    { keep: [], along: ["missing.png"], notes: [] },
  ]) {
    const { out } = await world.finish(me().call(checkNote, { path: "doc.md", ticked }));
    assert.ok(out.stops.includes("stays-here"));
    assert.equal(out.text, null);
  }
  const target = { account: account(), repository: repo, number: 1 }, text = "See [[Diary/hidden]]";
  await assert.rejects(world.finish(me().call(createComment, { ...target, text }, { press: press(), key: "private-comment" })), { code: "stays-here" });
  await assert.rejects(world.finish(me().call(reviewPull, { ...target, text, seen: { head: "abc", base: "main" }, verdict: "comment" }, { press: press(), key: "private-review" })), { code: "stays-here" });
  await assert.rejects(world.finish(me().call(createIssue, { account: account(), repository: repo, title: text, text: "Body" }, { press: press(), key: "private-issue" })), { code: "stays-here" });
  assert.equal(fake.requests.length, before);
});

test("a file disappearing in the network queue blocks the first blob before dispatch", { tags: ["forge.publish-guard"] }, async t => {
  const fake = new FakeGitHub();
  const net = fake.controller.service, open = net.open.bind(net);
  t.mock.method(net, "open", (request: Parameters<typeof open>[0], signal: AbortSignal) => {
    if (request.url.endsWith("/git/blobs")) {
      vault.del("chart.png");
    }
    return open(request, signal);
  });
  const { world, vault, me, press, account } = await desk(t, "solo", fake);
  const path = "guide.md", ticked = { keep: [], notes: [], along: ["chart.png"] };
  vault.put(path, "# Guide\n![[chart.png]]");
  vault.put("chart.png", new Uint8Array([1, 2]));
  const { out: plan } = await world.finish(me().call(checkNote, { path, as: "pull", ticked }));
  assert.deepEqual(plan.stops, []);
  assert.equal(plan.files.length, 2);
  await assert.rejects(world.finish(me().call(publishNote, {
    account: account(), path, file: plan.file, as: "pull", repository: repo, ticked, sum: plan.sum,
  }, { press: press(), key: "gone-before-blob" })), { code: "stays-here" });
  assert.equal(vault.get("chart.png"), undefined);
  assert.equal(fake.requests.some(request => request.path.endsWith("/git/blobs")), false);
});

test("a note disappearing during the final issue lookup cannot be sent", { tags: ["forge.publish-guard"] }, async t => {
  const { world, vault, me, fake, press, account } = await desk(t, "solo");
  const path = "guide.md";
  vault.put(path, "# My guide\nDraft");
  const { out: plan } = await world.finish(me().call(checkNote, { path, as: "issue" }));
  assert.deepEqual(plan.stops, []);
  const count = fake.items.length;
  fake.intercept = (url, _, reply) => {
    if (url.pathname.endsWith("/issues")) vault.del(path);
    return reply;
  };
  await assert.rejects(world.finish(me().call(publishNote, {
    account: account(), path, file: plan.file, as: "issue", repository: repo, sum: plan.sum,
  }, { press: press(), key: "gone-before-post" })), { code: "stays-here" });
  assert.equal(fake.items.length, count);
});

test("publish guard blocks private notes, embedded private notes, in-review notes, read-only repos, changed sums and agents", { tags: ["forge.publish-guard", "forge.no-agent-posts", "access.card-publish"] }, async t => {
  const { fake, world, vault, device, me, press, account } = await desk(t, "team");
  vault.put("Private/secret.md", "# Secret");
  vault.put("guide.md", "---\norbit_review_status: waiting\n---\n# Guide\nBody");
  vault.put("public.md", "# Public\n![[Private/secret.md]]");
  vault.put("ok.md", "# Hello\nClean words");

  const privPlan = (await world.finish(me().call(checkNote, { path: "Private/secret.md" }))).out;
  assert.ok(privPlan.stops.includes("stays-here"));

  const revPlan = (await world.finish(me().call(checkNote, { path: "guide.md" }))).out;
  assert.ok(revPlan.stops.includes("in-review"));

  const embedPlan = (await world.finish(me().call(checkNote, { path: "public.md", ticked: { keep: [], along: [], notes: ["Private/secret.md"] } }))).out;
  assert.ok(embedPlan.stops.includes("stays-here"));

  const agent = device.orbit.as({ person: "alice", agent: { id: "helper" } }, "tool");
  const agentPlan = (await world.finish(agent.call(checkNote, { path: "ok.md" }))).out;
  assert.equal(agentPlan.text, null);

  const okPlan = (await world.finish(me().call(checkNote, { path: "ok.md" }))).out;
  assert.deepEqual(okPlan.stops, []);
  vault.put("ok.md", "# Hello\nModified after preview");
  await assert.rejects(world.finish(me().call(publishNote, {
    account: account(), file: okPlan.file, path: "ok.md", as: "pull", repository: repo, sum: okPlan.sum,
  }, { key: "p-changed", press: press() })), { code: "changed" });
  assert.equal(fake.items.length, 1);

  fake.repoInfo = { default_branch: "main", private: false, permissions: { push: false } };
  const roPlan = (await world.finish(me().call(checkNote, { path: "ok.md" }))).out;
  assert.ok(roPlan.stops.includes("read-only"));
});

test("publish as PR creates one commit, resumes cleanly across a dropped PR reply, rejects Bob's branch move, and tracks publication list", { tags: ["forge.publish-pr", "forge.publish-resume", "forge.publish-record", "forge.published-list"] }, async t => {
  const { fake, world, vault, me, press, account } = await desk(t, "solo");
  vault.put("notes/guide.md", "# 指南\n正文内容\n![[pic.png]]");
  vault.put("notes/pic.png", new Uint8Array([1, 2, 3, 4]));
  const { out: { file } } = await world.finish(me().call(ensureFile, { path: "notes/guide.md" }));

  const plan = (await world.finish(me().call(checkNote, {
    path: "notes/guide.md", as: "pull", ticked: { keep: [], along: ["notes/pic.png"], notes: [] }, message: "Publish guide",
  }))).out;
  assert.deepEqual(plan.stops, []);
  assert.equal(plan.files.length, 2);
  assert.ok(plan.files[0]!.to.startsWith("docs/human/zh-CN/"));

  let dropPull = true;
  fake.intercept = (url, _, ans) => {
    if (dropPull && url.pathname.endsWith("/pulls") && ans.status === 201) {
      dropPull = false;
      return response(503);
    }
    return ans;
  };
  const key = keyOf(publishNote, [file, plan.sum], "pr1");
  const first = await world.finish(me().call(publishNote, {
    account: account(), file, path: "notes/guide.md", as: "pull", repository: repo,
    ticked: plan.ticked, to: plan.files[0]!.to, title: plan.title, message: "Publish guide", sum: plan.sum,
  }, { key, press: press() }));
  assert.equal(first.out.as, "pull");
  assert.equal(fake.items.filter(item => item.pull_request).length, 1);

  const listed = (await world.finish(me().call(listPublished, {}))).out.published;
  assert.equal(listed.length, 1);
  assert.equal(listed[0]?.changed, "no");

  vault.put("notes/guide.md", "# 指南\n已修改的正文");
  const listedAfterEdit = (await world.finish(me().call(listPublished, {}))).out.published;
  assert.equal(listedAfterEdit[0]?.changed, "yes");

  const plan2 = (await world.finish(me().call(checkNote, { path: "notes/guide.md", as: "pull", into: first.out.number }))).out;
  const openBranch = plan2.branch!;
  fake.refs.set("heads/" + openBranch, "bobs-new-commit-sha");
  await assert.rejects(world.finish(me().call(publishNote, {
    account: account(), file, path: "notes/guide.md", as: "pull", repository: repo,
    into: first.out.number, to: plan2.files[0]!.to, title: plan2.title, sum: plan2.sum,
  }, { key: "pr-bob-conflict", press: press() })), { code: "changed" });
});

test("publish as a pull request updates the same open pull request with one branch PATCH and an updated record", { tags: ["forge.publish-guard", "forge.publish-pr", "forge.publish-record"] }, async t => {
  const { fake, world, vault, me, press, account } = await desk(t, "solo");
  vault.put("guide.md", "# Guide\nFirst version.");
  const { out: { file } } = await world.finish(me().call(ensureFile, { path: "guide.md" }));
  const p1 = (await world.finish(me().call(checkNote, { path: "guide.md", as: "pull" }))).out;
  assert.deepEqual(p1.stops, []);
  const first = await world.finish(me().call(publishNote, {
    account: account(), file, path: "guide.md", as: "pull", repository: repo, to: p1.files[0]!.to, title: p1.title, sum: p1.sum,
  }, { key: "pr-first", press: press() }));
  assert.equal(first.out.as, "pull");
  const pubBefore = [...me().all(publications)].filter(row => row.number === first.out.number);
  assert.equal(pubBefore.length, 1);

  vault.put("guide.md", "# Guide\nSecond version with more words.");
  const p2 = (await world.finish(me().call(checkNote, { path: "guide.md", as: "pull", into: first.out.number }))).out;
  assert.equal(p2.into?.number, first.out.number);
  assert.equal(p2.into?.state, "open");
  assert.deepEqual(p2.stops, []);

  const reqBefore = fake.requests.length;
  const second = await world.finish(me().call(publishNote, {
    account: account(), file, path: "guide.md", as: "pull", repository: repo, into: first.out.number,
    to: p2.files[0]!.to, title: p2.title, sum: p2.sum,
  }, { key: "pr-second", press: press() }));
  const sent = fake.requests.slice(reqBefore);
  assert.equal(second.out.number, first.out.number);
  assert.equal(second.out.as, "pull");
  assert.equal(second.out.publication, first.out.publication);
  assert.equal(sent.filter(r => r.method === "PATCH" && r.path.includes("/git/refs/heads/")).length, 1, "one PATCH of the branch");
  assert.equal(sent.filter(r => r.method === "POST" && r.path.endsWith("/pulls")).length, 0, "no second pull request");
  assert.equal(fake.items.filter(i => i.pull_request).length, 1);

  const pubsAfter = [...me().all(publications)].filter(row => row.number === first.out.number);
  assert.equal(pubsAfter.length, 1);
  assert.notEqual(pubsAfter[0]!.sum, pubBefore[0]!.sum, "publication record updated");
  const after = (await world.finish(me().call(checkNote, { path: "guide.md", as: "pull" }))).out;
  assert.equal(after.files[0]?.there, "the same", "fake serves the new blob at the updated branch head");
});

test("publish as issue creates and updates the same issue, flags changedThere, and keeps both concurrent records", { tags: ["forge.publish-issue", "forge.publish-record"] }, async t => {
  const { fake, world, vault, me, press, account } = await desk(t, "solo");
  vault.put("Internal Note.md", "Internal guide");
  vault.put("other.md", "Other");
  vault.put("bug.md", "# Bug Report\nSteps to reproduce with [[Internal Note|internal guide]] and [other](other.md).");
  const { out: { file } } = await world.finish(me().call(ensureFile, { path: "bug.md" }));

  const p1 = (await world.finish(me().call(checkNote, { path: "bug.md", as: "issue" }))).out;
  assert.equal(p1.title, "Bug Report");
  assert.equal(p1.text, "Steps to reproduce with internal guide and other.");
  assert.ok(!p1.text.includes("[[") && !p1.text.includes("other.md"));

  const created = await world.finish(me().call(publishNote, {
    account: account(), file, path: "bug.md", as: "issue", repository: repo, title: p1.title, sum: p1.sum,
  }, { key: "iss-1", press: press() }));
  assert.equal(created.out.as, "issue");

  const unchanged = (await world.finish(me().call(checkNote, { path: "bug.md", as: "issue" }))).out;
  assert.equal(unchanged.into?.changedThere, false, "the note heading became the issue title, not an edit on GitHub");
  fake.items.find(i => i.number === created.out.number)!.body = "Edited on GitHub by Bob";
  const p2 = (await world.finish(me().call(checkNote, { path: "bug.md", as: "issue" }))).out;
  assert.equal(p2.into?.number, created.out.number);
  assert.equal(p2.into?.changedThere, true);

  await world.finish(me().call(publishNote, {
    account: account(), file, path: "bug.md", as: "issue", repository: repo, into: created.out.number, title: p2.title, sum: p2.sum,
  }, { key: "iss-2", press: press() }));
  assert.equal(fake.items.find(i => i.number === created.out.number)!.body, "Steps to reproduce with internal guide and other.");

  await world.finish(me().call(recordPublication, {
    file, path: "bug.md", host: "github.com", repository: repo, as: "issue", number: 99, login: "bob", sum: "abc".padEnd(64, "0"),
  }));
  const all = (await world.finish(me().call(listPublished, {}))).out.published;
  assert.equal(all.length, 2);

  vault.put("resume.md", "# Resume Note\nSame words for resume.");
  const { out: { file: rFile } } = await world.finish(me().call(ensureFile, { path: "resume.md" }));
  const rPlan = (await world.finish(me().call(checkNote, { path: "resume.md", as: "pull" }))).out;
  fake.intercept = (url, _, ans) => {
    if (url.pathname.endsWith("/pulls") && ans.status === 201) return response(503);
    if (url.pathname.endsWith("/pulls") && ans.status === 200) return response(200, []);
    return ans;
  };
  await assert.rejects(world.finish(me().call(publishNote, {
    account: account(), file: rFile, path: "resume.md", as: "pull", repository: repo,
    to: rPlan.files[0]!.to, title: rPlan.title, sum: rPlan.sum,
  }, { key: "initial-window-key", press: press() })), { code: "unsure" });
  delete fake.intercept;
  const commitsBefore = fake.requests.filter(r => r.path.endsWith("/git/commits") && r.method === "POST").length;
  const afterFail = (await world.finish(me().call(checkNote, { path: "resume.md", as: "pull" }))).out;
  assert.ok(afterFail.left?.attempt);
  assert.equal(afterFail.left?.sameWords, true);
  assert.ok(afterFail.left?.branch);
  const resumed = await world.finish(me().call(publishNote, {
    account: account(), file: rFile, path: "resume.md", as: "pull", repository: repo,
    to: afterFail.files[0]!.to, title: afterFail.title, sum: afterFail.sum,
  }, { key: afterFail.left!.attempt, press: press() }));
  assert.equal(resumed.out.as, "pull");
  const commitsAfter = fake.requests.filter(r => r.path.endsWith("/git/commits") && r.method === "POST").length;
  assert.equal(commitsAfter, commitsBefore);
  const afterDone = (await world.finish(me().call(checkNote, { path: "resume.md", as: "pull" }))).out;
  assert.equal(afterDone.left, null);
});

test("publish rejects traversal/non-md target paths, Orbit-Ob notes, 404 repos, missing base ref cleanly, and scopes left attempts per account", { tags: ["forge.publish-guard", "forge.publish-resume"] }, async t => {
  const { fake, world, vault, device, me, press, account } = await desk(t, "team");
  vault.put("Orbit-Ob/internal.md", "# Internal");
  vault.put("clean.md", "# Clean\nBody text");

  const orbitPlan = (await world.finish(me().call(checkNote, { path: "Orbit-Ob/internal.md" }))).out;
  assert.ok(orbitPlan.stops.includes("stays-here"));

  const travPlan = (await world.finish(me().call(checkNote, { path: "clean.md", as: "pull", to: "../.github/workflows/evil.yml" }))).out;
  assert.ok(travPlan.stops.includes("no-destination"));

  const nonMdPlan = (await world.finish(me().call(checkNote, { path: "clean.md", as: "pull", to: "docs/no-ext" }))).out;
  assert.ok(nonMdPlan.stops.includes("no-destination"));

  const badRepoPlan = (await world.finish(me().call(checkNote, { path: "clean.md", as: "pull", repository: "evil/other" }))).out;
  assert.ok(badRepoPlan.stops.includes("no-destination"));
  assert.equal(badRepoPlan.repository, null);

  const okPlan = (await world.finish(me().call(checkNote, { path: "clean.md", as: "pull" }))).out;
  assert.deepEqual(okPlan.stops, []);
  fake.intercept = (url, _, ans) => {
    if (url.pathname.includes("/git/ref/heads/")) return response(200, { object: {} });
    return ans;
  };
  await assert.rejects(world.finish(me().call(publishNote, {
    account: account(), file: okPlan.file, path: "clean.md", as: "pull", repository: repo,
    to: okPlan.files[0]!.to, title: okPlan.title, sum: okPlan.sum,
  }, { key: "missing-base-sha", press: press() })), { code: "missing" });

  fake.intercept = (url, _, ans) => {
    if (url.pathname === `/repos/${repo}`) return response(404, { message: "Not Found" });
    return ans;
  };
  const missingRepoPlan = (await world.finish(me().call(checkNote, { path: "clean.md", as: "pull" }))).out;
  assert.ok(missingRepoPlan.stops.includes("read-only"));

  fake.intercept = (url, _, ans) => {
    if (url.pathname.endsWith("/pulls") && ans.status === 201) return response(503);
    if (url.pathname.endsWith("/pulls") && ans.status === 200) return response(200, []);
    return ans;
  };
  await assert.rejects(world.finish(me().call(publishNote, {
    account: account(), file: okPlan.file, path: "clean.md", as: "pull", repository: repo,
    to: okPlan.files[0]!.to, title: okPlan.title, sum: okPlan.sum,
  }, { key: "alice-left", press: press() })), { code: "unsure" });
  delete fake.intercept;
  const aliceLeft = (await world.finish(me().call(checkNote, { path: "clean.md", as: "pull" }))).out;
  assert.ok(aliceLeft.left?.attempt);

  let entry: { change: (t: string | null, c: typeof device.orbit.me, p: ReturnType<typeof device.orbit.press>) => Promise<unknown> } | undefined;
  const stop = me().items(gitHubEntry, all => { entry = all[0]?.code; });
  await world.run();
  stop();
  const firstSwitch = await world.finish(entry!.change("synthetic-second-entry", me(), press())) as { ticket?: number };
  assert.ok(firstSwitch.ticket);
  await world.finish(entry!.change({ accept: firstSwitch.ticket } as never, me(), press()));
  const bobPlan = (await world.finish(me().call(checkNote, { path: "clean.md", as: "pull" }))).out;
  assert.equal(bobPlan.left, null);
});

test("risk-forge-astra #15613 blockers: no private filename GET, sanitized PR title/body with Q19 warning, host-scoped prior, remote issue edit sum, and tree-matched resume", { tags: ["forge.publish-guard", "forge.publish-pr", "forge.publish-issue", "forge.publish-resume", "forge.publish-record"] }, async t => {
  const { fake, world, vault, me, press, account } = await desk(t, "solo");
  vault.put("Private/secret-salary.md", "# Confidential");
  vault.put("note.md", "# Launch\nClean body.");
  const { out: { file } } = await world.finish(me().call(ensureFile, { path: "note.md" }));

  const reqsBeforePrivate = fake.requests.length;
  const privPlan = (await world.finish(me().call(checkNote, { path: "Private/secret-salary.md", as: "pull" }))).out;
  assert.ok(privPlan.stops.includes("stays-here"));
  const privateReqs = fake.requests.slice(reqsBeforePrivate);
  assert.equal(privateReqs.some(r => r.path.toLowerCase().includes("secret-salary")), false, "blocked private preview must never send filename in GET");

  const linkPlan = (await world.finish(me().call(checkNote, {
    path: "note.md", as: "pull",
    title: "Release [[Private/secret-salary|Q4 plan]]",
    message: "Context [[Private/secret-salary|hidden]] and ![[Private/secret-salary]]",
  }))).out;
  assert.ok(linkPlan.stops.includes("stays-here"));
  assert.equal(linkPlan.title, "");
  assert.equal(linkPlan.message, "");
  assert.equal(fake.requests.length, reqsBeforePrivate);
  vault.put("shared.md", "A shared note");

  await world.finish(me().call(recordPublication, {
    file, path: "note.md", host: "ghe.example.com", repository: repo, as: "issue", number: 1, login: "alice", sum: "a".repeat(64),
  }));
  const ghPlan = (await world.finish(me().call(checkNote, { path: "note.md", as: "issue" }))).out;
  assert.equal(ghPlan.into, null, "GHES prior must not target github.com #1");

  fake.items[0]!.body = "First remote edit by Bob";
  fake.items[0]!.updated_at = "2026-12-29T10:00:00Z";
  const remotePlan1 = (await world.finish(me().call(checkNote, { path: "note.md", as: "issue", into: 1 }))).out;
  fake.items[0]!.body = "Second distinct remote edit by Carol";
  fake.items[0]!.updated_at = "2026-12-29T10:05:00Z";
  const remotePlan2 = (await world.finish(me().call(checkNote, { path: "note.md", as: "issue", into: 1 }))).out;
  assert.notEqual(remotePlan1.sum, remotePlan2.sum, "distinct remote issue edits must yield distinct confirmation sums");
  await assert.rejects(world.finish(me().call(publishNote, {
    account: account(), file, path: "note.md", as: "issue", repository: repo, into: 1, title: remotePlan1.title, sum: remotePlan1.sum,
  }, { key: "stale-issue-edit", press: press() })), { code: "changed" });

  const oldPlan = (await world.finish(me().call(checkNote, { path: "note.md", as: "pull", to: "docs/old.md" }))).out;
  fake.intercept = (url, _, ans) => {
    if (url.pathname.endsWith("/pulls") && ans.status === 201) return response(503);
    if (url.pathname.endsWith("/pulls") && ans.status === 200) return response(200, []);
    return ans;
  };
  await assert.rejects(world.finish(me().call(publishNote, {
    account: account(), file, path: "note.md", as: "pull", repository: repo,
    to: "docs/old.md", title: oldPlan.title, sum: oldPlan.sum,
  }, { key: "lost-old-path", press: press() })), { code: "unsure" });
  delete fake.intercept;

  const newPlan = (await world.finish(me().call(checkNote, {
    path: "note.md", as: "pull", to: "docs/new.md",
    title: "Release [[shared|Q4 plan]]",
    message: "Notes [[shared|hidden]] and ![[shared]]",
  }))).out;
  assert.ok(newPlan.taken.some(row => row.kind === "vault-link"));
  assert.ok(newPlan.taken.some(row => row.kind === "embed"));
  assert.equal(newPlan.left?.sameWords, false, "changed target path must not claim sameWords reuse of old Git tree");
  const movedRes = await world.finish(me().call(publishNote, {
    account: account(), file, path: "note.md", as: "pull", repository: repo,
    to: "docs/new.md", title: "Release [[shared|Q4 plan]]", message: "Notes [[shared|hidden]] and ![[shared]]", sum: newPlan.sum,
  }, { key: "publish-new-path", press: press() }));
  assert.equal(movedRes.out.as, "pull");
  const prHeadSha = String((fake.pulls.get(movedRes.out.number)?.head as { sha?: string } | undefined)?.sha ?? "");
  const prCommit = fake.git.get("/git/commits/" + prHeadSha);
  const prTree = fake.git.get("/git/trees/" + String(prCommit?.tree ?? ""));
  const actualPaths = Array.isArray(prTree?.tree) ? prTree.tree.map(entry => String((entry as { path?: string }).path ?? "")) : [];
  assert.deepEqual(actualPaths, ["docs/new.md"], "PR head commit tree must contain docs/new.md, not docs/old.md");
  const createdPr = fake.items.find(item => item.number === movedRes.out.number);
  assert.ok(createdPr);
  assert.equal(createdPr.title.includes("[["), false);
  assert.equal((createdPr.body ?? "").includes("[["), false);
  assert.equal((createdPr.body ?? "").includes("secret-salary"), false);
});
