import test from "node:test";
import assert from "node:assert/strict";
import { pullRequest } from "./helpers/fake-github.mjs";
import { createViewEnv, identityApi, shownRows } from "./helpers/view-env.mjs";

test("a team vault known only by its layout 1 team file sends and writes nothing before Identity names the member, then works without a restart", async t => {
  const h = await createViewEnv({
    repos: { "o/r": { pulls: [pullRequest("o/r", 5, { author: "alice", requested: ["alice"] })] } },
    identity: false, files: { "Agent/collaboration/team.json": "{}", "Projects/Demo/A.md": "Text\n" },
  });
  t.after(() => h.close());
  const p = h.plugin, bindings = h.app._files.get("Tools/obsidian/projects.json");
  p.start();
  await h.settle();
  assert.equal(p.connected(), false);
  await assert.rejects(p.connect({ source: "token", token: "ghp_token_of_bob" }));
  await assert.rejects(p.publishPage("Projects/Demo/A.md", { target: "docs/A.md" }));
  await assert.rejects(p.agentRequest({ operation: "projects.set", projects: {} }));
  await h.view.revalidate().catch(() => null);
  assert.equal(h.fake.log.length, 0);
  assert.equal(h.app._files.get("Tools/obsidian/projects.json"), bindings);
  h.app.plugins.plugins["orbit-identity"] = { api: identityApi(h.identity) };
  p.onIdentityChanged();
  await h.settle();
  await h.view.revalidate();
  await h.settle();
  assert.equal(shownRows(h.view).length, 1);
  assert.equal(p.collab.reviewRows().length, 1);
});
