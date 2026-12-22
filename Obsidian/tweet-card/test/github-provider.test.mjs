import assert from "node:assert/strict";
import test from "node:test";
import { cards, startCards } from "./cards.mjs";

test("disconnected Projects falls back to the public GitHub API and suggests a connection on 403 or 404", async (t) => {
  const { app, network, source } = cards(t);
  const { resolve, githubProvider } = source("registry");
  const base = "https://api.github.com/repos/";
  const repo = "Orbit-Labs-AI/orbit-tools";
  network.route("GET", base + repo, { json: {
    full_name: repo,
    description: "Orbit Obsidian plugins",
    stargazers_count: 42,
    forks_count: 3,
    language: "JavaScript",
    updated_at: "2026-11-14T10:00:00Z",
    owner: { login: "Orbit-Labs-AI", avatar_url: "https://avatars.githubusercontent.com/u/1?v=4" },
    html_url: "https://github.com/Orbit-Labs-AI/orbit-tools",
  } });
  network.route("GET", base + "private-org/secret-repo", { status: 404, json: { message: "Not Found" } });
  network.route("GET", base + "rate/limited", { status: 403, json: { message: "API rate limit exceeded" } });
  network.route("GET", base + "err/repo", { status: 500, json: { message: "Server Error" } });
  const ref = resolve("https://github.com/Orbit-Labs-AI/orbit-tools", true);
  assert.ok(ref);
  const pub = await githubProvider.fetch(ref, { app });
  assert.equal(pub.state, "ok");
  assert.equal(pub.data.repo, repo);
  assert.equal(pub.data.stars, 42);
  assert.deepEqual(network.calls.map(call => call.url), [base + repo]);

  app.plugins.plugins["orbit-projects"] = { api: { lookup: () => null, connected: () => false, fetchCard: async () => null } };
  const fallback = await githubProvider.fetch(ref, { app });
  assert.equal(fallback.state, "ok");
  assert.equal(fallback.data.repo, repo);
  const secret = resolve("https://github.com/private-org/secret-repo", true);
  assert.equal((await githubProvider.fetch(secret, { app })).state, "connect");
  const limit = resolve("https://github.com/rate/limited", true);
  assert.equal((await githubProvider.fetch(limit, { app })).state, "connect");

  delete app.plugins.plugins["orbit-projects"];
  await assert.rejects(githubProvider.fetch(limit, { app }), /HTTP 403/);
  const error = resolve("https://github.com/err/repo", true);
  await assert.rejects(githubProvider.fetch(error, { app }), /HTTP 500/);
});

test("connected Projects forwards force, preserves the author and distinguishes a mismatch from a deletion", async (t) => {
  const calls = [];
  const api = {
    connected: () => true,
    lookup: () => null,
    fetchCard: async (url, opts) => {
      calls.push({ url, opts });
      if (url.endsWith("/issues/9")) return { state: "gone", status: 404 };
      if (url.endsWith("/issues/8")) return { state: "mismatch" };
      return { repo: "Orbit-Labs-AI/orbit-tools", kind: "issue", number: 7, title: "Fix cards", state: "open", author: "alice" };
    },
  };
  const { source, network, app } = cards(t, { plugins: { "orbit-projects": { api } } });
  const { resolve, githubProvider } = source("registry");
  network.route("GET", () => true, { json: { full_name: "fallback/repo", description: "Public fallback", owner: { login: "fallback" } } });
  const issue = number => resolve("https://github.com/Orbit-Labs-AI/orbit-tools/issues/" + number, true);
  const ok = await githubProvider.fetch(issue(7), { app, force: true });
  assert.equal(ok.state, "ok");
  assert.equal(ok.data.author, "alice");
  assert.deepEqual(calls[0].opts, { force: true, status: true });
  assert.equal((await githubProvider.fetch(issue(9), { app })).state, "gone");
  assert.equal(network.calls.length, 0);
  network.route("GET", "https://api.github.com/repos/Orbit-Labs-AI/orbit-tools/issues/8", { json: {
    title: "Public Issue 8",
    number: 8,
    state: "open",
    user: { login: "bob", avatar_url: "https://avatars.githubusercontent.com/u/3?v=4" },
    html_url: "https://github.com/Orbit-Labs-AI/orbit-tools/issues/8",
  } });
  const mismatch = await githubProvider.fetch(issue(8), { app });
  assert.equal(mismatch.state, "ok");
  assert.equal(mismatch.data.title, "Public Issue 8");
  assert.equal(mismatch.data.author, "bob");
});

test("merged pull requests show as merged and only a connection change clears GitHub failures", async (t) => {
  const api = {
    fetchCard: async () => null,
    lookup: () => ({
      kind: "pull", repo: "Orbit-Labs-AI/orbit-tools", number: 42,
      title: "Optimize notify & cards", state: "closed", merged: true, author: "alice",
      updatedAt: "2026-11-14T12:00:00Z",
    }),
  };
  const { app, plugin, source, clock, workspace } = await startCards(t, { plugins: { "orbit-projects": { api } } });
  const { githubProvider, resolve } = source("registry");
  const ref = resolve("https://github.com/Orbit-Labs-AI/orbit-tools/pull/42", true);
  assert.ok(ref);
  const local = githubProvider.local(ref, app);
  assert.ok(local);
  assert.equal(local.state, "ok");
  assert.equal(local.data.state, "merged");
  const fetched = clock.now();
  plugin.store.failures.set(ref.id, { state: "connect", at: fetched });
  plugin.store.failures.set("x:123", { state: "error", at: fetched });
  plugin.store.entries.set(ref.id, { state: "ok", data: { v: 1, kind: "pr", repo: "Orbit-Labs-AI/orbit-tools", number: 42, title: "Old", state: "open" }, fetched });
  workspace.trigger("orbit-projects:changed");
  workspace.trigger("orbit-projects:changed", { reason: "lists", keys: [] });
  assert.ok(plugin.store.failures.has(ref.id));
  assert.equal(plugin.store.entries.get(ref.id).fetched, fetched);
  workspace.trigger("orbit-projects:changed", { reason: "connection" });
  assert.ok(!plugin.store.failures.has(ref.id));
  assert.ok(plugin.store.failures.has("x:123"));
  assert.equal(plugin.store.entries.get(ref.id).fetched, fetched, "a connection change re-renders, it does not reset the cache");
});
