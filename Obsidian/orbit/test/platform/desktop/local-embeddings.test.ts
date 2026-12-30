import { deepEqual, equal, ok, rejects, throws } from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { mkdir, mkdtemp, readdir, realpath, rm, symlink, writeFile } from "node:fs/promises";
import http from "node:http";
import https from "node:https";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { desktopEmbeddings } from "../../../src/platform/desktop/local-embeddings.ts";
import { createDesktopProcesses } from "../../../src/platform/desktop/processes.ts";
import { desktopNetTransport } from "../../../src/platform/desktop/net.ts";
import { EmbeddingPrograms, embeddingProgram, entry } from "../../../src/platform/desktop/program.ts";
import { createFakeNet } from "../../kit/services/net.ts";
import { createFakeProcesses } from "../../kit/services/processes.ts";

const desktop = { tags: ["model.search-models"], skip: process.platform === "win32" };
const digest = (text: string) => createHash("sha256").update(text).digest("hex");

async function homeOf(t: TestContext) {
  const home = await realpath(await mkdtemp(join(tmpdir(), "orbit-local-search-"))), old = process.env.HOME;
  const vault = join(home, "vault"), life = new AbortController(), { signal } = life;
  const net = createFakeNet({ signal });
  const processes = createFakeProcesses({ signal, open: () => ({
    async write() {}, ended: Promise.resolve(1), out: (async function* () {})(),
  }) });
  t.after(async () => {
    life.abort();
    net.dispose();
    await processes.dispose();
    if (old === undefined) delete process.env.HOME; else process.env.HOME = old;
    await rm(home, { recursive: true, force: true });
  });
  process.env.HOME = home;
  equal(homedir(), home);
  await mkdir(vault);
  const programs = new EmbeddingPrograms(signal);
  const use = (where = vault) => desktopEmbeddings(where, processes.service, net, programs, undefined).for({ module: "model", by: { person: "me" }, signal });
  return { home, vault, use, signal, net, processes, dir: join(home, ".cache", "orbit", "embeddinggemma-2", digest(vault)) };
}

test("a symlink in the model cache or a vault containing the cache reports unavailable without following or writing", desktop, async t => {
  const { home, vault, use, net } = await homeOf(t);
  await symlink(vault, join(home, ".cache"));
  for (const here of [use(), use(home)]) {
    const info = await here.inspect();
    equal(info.supported, false);
    equal(info.bytes, 0);
    equal(info.sha, "");
  }
  deepEqual(await readdir(vault), []);
  equal(net.requests.length, 0);
});

test("only abandoned Orbit partials are removed; a live owner, unfamiliar files and verified weights stay", desktop, async t => {
  const { dir, use, signal, processes, net } = await homeOf(t);
  const text = "synthetic local weights", sha = digest(text), keep = [sha + ".gguf", "user.part", process.pid + "-" + randomUUID() + ".part"];
  await mkdir(dir, { recursive: true });
  for (const name of [...keep, randomUUID() + ".part", "2147483647-" + randomUUID() + ".part"]) await writeFile(join(dir, name), text);
  const here = use();
  equal((await here.inspect()).sha, sha);
  deepEqual((await readdir(dir)).sort(), keep.sort());
  await rejects(here.embed(sha, ["query"], { signal, leaves: () => true }), { code: "local-unavailable" });
  equal(processes.calls.length, 1);
  equal(net.requests.length, 0);
});

test("embeddingProgram accepts only a native executable outside the vault; a copied command loses its authority", desktop, async t => {
  const { home, vault } = await homeOf(t);
  const name = "llama-embedding", file = join(home, name);
  await writeFile(join(vault, name), Buffer.from([127, 69, 76, 70]), { mode: 0o700 });
  await writeFile(file, "#!/bin/sh", { mode: 0o700 });
  equal(await embeddingProgram(vault, [vault, home]), undefined);
  await writeFile(file, Buffer.from([127, 69, 76, 70]));
  equal(await embeddingProgram(vault, [vault, home]), file);
  const programs = new EmbeddingPrograms(t.signal);
  const command = programs.command("weights.gguf", ["one\ntwo", "three"], () => false);
  deepEqual(command.files, { "input.txt": "one two\nthree" });
  deepEqual(command.args, []);
  await rejects(entry({ ...command, files: { ...command.files } }, vault, "open", undefined, programs), { code: "forbidden" });
  await rejects(entry(command, vault, "open", undefined, new EmbeddingPrograms(t.signal)), { code: "forbidden" });
  const handle = programs.take(command.files!);
  ok(handle);
  throws(handle.check, { code: "changed" });
  equal(programs.take(command.files!), undefined);
});

test("ending a process controller revokes outstanding handles and prevents further approvals", async t => {
  const owner = new AbortController(), programs = new EmbeddingPrograms(owner.signal);
  const first = programs.command("one.gguf", ["one"], () => true);
  const pending = programs.command("two.gguf", ["two"], () => true);
  const active = programs.take(first.files!)!;
  active.check();
  owner.abort();
  throws(active.check, { code: "forbidden" });
  equal(programs.take(pending.files!), undefined);
  const controller = createDesktopProcesses({ signal: t.signal });
  const issue = controller.programs.command;
  await controller.dispose();
  throws(() => issue("weights.gguf", ["query"], () => true), { code: "forbidden" });
});

test("desktop model downloads follow only HTTPS Hugging Face redirects and forward just the byte range", { tags: ["model.search-models"] }, async t => {
  const requests: { url: string; headers: Record<string, string> }[] = [];
  let redirect = "";
  t.mock.method(http, "request", () => { throw new Error("HTTP was not allowed"); });
  t.mock.method(https, "request", (url: URL, { headers }: { headers: Record<string, string> }, receive: (response: unknown) => void) => {
    requests.push({ url: url.href, headers });
    const first = url.pathname === "/source";
    const request = new EventEmitter();
    return Object.assign(request, {
      end() {
        receive({ statusCode: first ? 302 : 206, headers: first ? { location: redirect } : {}, closed: true });
        request.emit("close");
      },
    });
  });
  const request = { url: "https://huggingface.co/source", most: 10, why: "model.manage-local", headers: { range: "bytes=4-", "x-extra": "omit" } };
  const run = () => desktopNetTransport(request, new AbortController().signal, true, true);
  for (redirect of ["http://hf.co/x", "https://other.example/x", "https://hf.co.invalid/x", "https://nothf.co/x", "https://hf.co:8443/x", "https://guest@hf.co/x"]) {
    requests.length = 0;
    await rejects(run(), { code: "failed", detail: { redirect: true } });
    equal(requests.length, 1);
  }
  for (redirect of ["https://huggingface.co/weights", "https://cas-bridge.xethub.hf.co/blob"]) {
    const response = await run();
    equal(response.status, 206);
    equal(requests.at(-1)?.url, redirect);
    equal(requests.at(-1)?.headers.range, "bytes=4-");
    if (redirect.includes("xethub")) ok(!requests.at(-1)?.headers["x-extra"]);
  }
});
