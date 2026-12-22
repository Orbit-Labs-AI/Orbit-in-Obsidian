import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { answer, projectSession } from "./helpers/project-session.mjs";

const PAGE = "Docs/计划 A.md", TARGET = "docs/human/zh-CN/计划 A.md";
const blob = text => createHash("sha1").update(text).digest("hex");

function repository() {
  const refs = new Map([["main", "base"]]), commits = new Map([["base", { files: new Map(), parent: "", path: "" }]]), pulls = [];
  const pull = p => ({ ...p, user: { login: "alice" }, html_url: "https://github.com/o/r/pull/" + p.number, head: { ref: p.head, sha: refs.get(p.head), repo: { full_name: "o/r" } } });
  const refOf = name => refs.has(name) ? answer({ object: { sha: refs.get(name) } }) : answer({}, 404);
  function put(path, { branch, content, sha }) {
    const parent = refs.get(branch), files = new Map(commits.get(parent).files), old = files.get(path);
    if ((old === undefined ? undefined : blob(old)) !== sha) return answer({}, 409);
    files.set(path, Buffer.from(content, "base64").toString("utf8"));
    const id = "commit-" + commits.size;
    commits.set(id, { files, parent, path });
    refs.set(branch, id);
    return answer({ commit: { sha: id } }, 201);
  }
  function get(path, ref) {
    const text = commits.get(refs.get(ref) || ref)?.files.get(path);
    return text === undefined ? answer({}, 404) : answer({ sha: blob(text), encoding: "base64", content: Buffer.from(text).toString("base64") });
  }
  function create({ ref, sha }) {
    const name = ref.replace("refs/heads/", "");
    if (refs.has(name)) return answer({}, 422);
    refs.set(name, sha);
    return answer({}, 201);
  }
  function open({ head, title }) {
    if (pulls.some(p => p.head === head)) return answer({}, 422);
    pulls.push({ number: pulls.length + 1, state: "open", head, title });
    return answer(pull(pulls.at(-1)), 201);
  }
  function respond({ method, path, url, body }) {
    const [, area, rest = ""] = /^\/repos\/o\/r(?:\/(git\/matching-refs\/heads|git\/ref\/heads|git\/refs|contents|commits|pulls)\/?(.*))?$/.exec(decodeURIComponent(path));
    const commit = area === "commits" && commits.get(rest);
    const head = url.searchParams.get("head")?.replace("o:", "");
    switch (method + " " + (area || "")) {
      case "GET ": return answer({ default_branch: "main" });
      case "GET git/matching-refs/heads": return answer([...refs.keys()].filter(name => name.startsWith(rest)).map(name => ({ ref: "refs/heads/" + name })));
      case "GET git/ref/heads": return refOf(rest);
      case "POST git/refs": return create(body);
      case "GET contents": return get(rest, url.searchParams.get("ref"));
      case "PUT contents": return put(rest, body);
      case "GET commits": return answer({ author: { login: "alice" }, parents: [{ sha: commit.parent }], files: [{ filename: commit.path }] });
      case "GET pulls": return answer(pulls.filter(p => !head || p.head === head).map(pull));
      case "POST pulls": return open(body);
    }
    throw new Error("Unexpected request: " + method + " " + path);
  }
  return { refs, pulls, respond, textAt: name => commits.get(refs.get(name))?.files.get(TARGET) };
}

async function publication(t, lost = 0, effect = "") {
  const github = repository();
  let sent = 0;
  const h = await projectSession(t, call => {
    const drop = ++sent === lost;
    if (drop && effect === "before") throw new Error("ECONNRESET");
    const result = github.respond(call);
    if (drop) throw new Error("ECONNRESET");
    return result;
  });
  h.app._files.set(PAGE, "---\ntitle: 计划\n---\n正文\r\n");
  h.plugin.identity = () => ({ version: 1, reviews: { check: async () => ({ state: "none" }) }, access: { can: () => ({ ok: true }) } });
  h.plugin.checkBinding = async () => {};
  const file = h.app.vault.getAbstractFileByPath(PAGE);
  return { github, requests: () => sent, run: confirmRestart => h.load("publish").publishPage(h.plugin, file, { target: TARGET, confirmRestart }) };
}

test("a publication that loses any one request, before or after GitHub acted on it, ends with one pull request and the whole page", async t => {
  const clean = await publication(t);
  await clean.run();
  for (const effect of ["before", "after"]) {
    for (let lost = 1; lost <= clean.requests(); lost++) {
      const step = effect + " request " + lost, h = await publication(t, lost, effect);
      const result = await h.run().catch(() => h.run()).catch(() => h.run(async () => true));
      assert.equal(h.github.pulls.length, 1, step);
      assert.equal(h.github.textAt(result.branch), "---\ntitle: 计划\n---\n\n正文\n", step);
      assert.equal(h.github.refs.get("main"), "base", step);
    }
  }
});
