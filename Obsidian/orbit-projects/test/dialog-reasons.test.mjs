import assert from "node:assert/strict";
import test from "node:test";
import { callArguments, javaScriptOf } from "../../orbit-collab-core/test/helpers/source-walk.mjs";
import { createFakeGitHub, pullRequest } from "./helpers/fake-github.mjs";
import { obsidianState } from "./helpers/mock-env.mjs";
import { answer, repo } from "./helpers/project-session.mjs";
import { BINDINGS, click, createViewEnv, menus } from "./helpers/view-env.mjs";

async function view(t, language, options) {
  const before = obsidianState.language;
  obsidianState.language = language;
  t.after(() => { obsidianState.language = before; });
  const h = await createViewEnv(options);
  t.after(() => h.close());
  return h;
}

const status = modal => modal.contentEl.querySelector(".orbit-ui-dialog-status").textContent;

for (const language of ["en", "zh-CN"]) {
  const en = language === "en";
  for (const [reason, logins, expected] of [
    ["an unknown login", "bob alcie", en ? "GitHub user not found: alcie; no review requests were sent." : "未找到该 GitHub 用户：alcie，这次没有发送审阅请求。"],
    ["the reviewer limit", Array.from({ length: 16 }, (_, i) => "user" + i).join(" "), en ? "Choose at most 15 reviewers; no requests were sent." : "一次最多选择 15 位审阅者，这次没有发送审阅请求。"],
  ]) {
    test(`Request review explains ${reason} without sending any requests (${language})`, async t => {
      const fake = createFakeGitHub({ repos: { [repo]: { pulls: [pullRequest(repo, 1, { requested: ["alice"] })] } } });
      const request = fake.request;
      let mutations = 0;
      fake.request = async q => {
        const query = q.url.endsWith("/graphql") && JSON.parse(q.body).query;
        if (query && query.includes("requestReviews(")) mutations++;
        if (!query || !query.includes("issueOrPullRequest(")) return request(q);
        return answer({
          data: { viewer: { login: "alice" }, repository: { issueOrPullRequest: { id: "pr1", __typename: "PullRequest" } }, u0: { id: "bob" }, u1: null },
          errors: [{ type: "NOT_FOUND", path: ["u1"] }],
        });
      };
      const h = await view(t, language, { fake });
      h.view.openItem(1);
      await h.settle();
      click(h.env, h.view.bodyEl.querySelector('[data-action="item-actions"]'));
      menus.at(-1).items.find(item => item.title === (en ? "Request review" : "请求审阅")).run();
      const modal = obsidianState.openModals.at(-1), input = modal.contentEl.querySelector("input");
      t.after(() => modal.close());
      input.value = logins;
      input.dispatchEvent(h.env.event("input"));
      modal.contentEl.querySelector('[data-action="apply"]').click();
      await h.settle();
      assert.equal(status(modal), expected);
      assert.equal(mutations, 0);
    });
  }

  for (const when of ["before opening", "during Save", "when reloading after Save"]) {
    test(`Bind folder names the invalid project found ${when} (${language})`, async t => {
      const invalid = { schema: 1, projects: { Website: BINDINGS.projects.demo } };
      const h = await view(t, language, { maintainer: true, bindings: when === "before opening" ? invalid : BINDINGS });
      const path = h.plugin.bindingsPath();
      const modal = h.plugin.openBindModal({ folder: "Projects/New", repo: "o/new" });
      t.after(() => modal.close());
      const damage = () => h.app._files.set(path, JSON.stringify(invalid));
      if (when === "during Save") damage();
      if (when === "when reloading after Save") h.app.vault.on("modify", damage);
      modal.contentEl.querySelector('[data-action="save"]').click();
      await h.settle();
      assert.match(status(modal), en ? /Project id "Website" must be/ : /项目标识“Website”须为/);
      assert.equal(h.app._files.get(path), JSON.stringify(invalid));
      if (when !== "during Save") {
        const result = await h.plugin.agentRequest({ operation: "projects.list" });
        assert.equal(result.problem, status(modal));
      }
    });
  }
}

test("Projects dialog actions never throw an interpolated translation as an unmarked Error", () => {
  const sites = [];
  for (const module of ["actions", "bindings", "detail-view", "plugin", "publish", "settings"]) {
    const model = javaScriptOf(`orbit-projects/src/${module}.js`);
    model.tokens.forEach((token, i) => {
      if (token.value !== "throw" || model.tokens.slice(i + 1, i + 6).map(t => t.value).join(" ") !== "new Error ( t (") return;
      if (callArguments(model, i + 5).length > 1) sites.push(`${module}:${model.lineOf(i)}`);
    });
  }
  assert.deepEqual(sites, [], "Use memberError for messages with member-visible variables");
});
