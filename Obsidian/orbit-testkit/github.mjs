import { createNetwork } from "./network.mjs";

const problem = (status, message) => ({ status, json: { message } });
const missing = () => problem(404, "Not Found");
const conflict = () => problem(409, "File changed");
const encoded = text => Buffer.from(text).toString("base64");

export function createGitHub({ network = createNetwork(), repo = "example/notes", branch = "main", files = {}, login = "member" } = {}) {
  let serial = 0;
  const id = () => (++serial).toString(16).padStart(40, "0");
  const blobs = new Map();
  const blob = text => {
    if (!blobs.has(text)) blobs.set(text, { sha: id(), encoding: "base64", content: encoded(text), size: Buffer.byteLength(text) });
    return blobs.get(text);
  };
  const commits = new Map(), refs = new Map(), pulls = [];
  function record(name, tree, message) {
    const sha = id();
    const parents = refs.has(name) ? [{ sha: refs.get(name) }] : [];
    commits.set(sha, { tree, data: { sha, parents, commit: { message } } });
    refs.set(name, sha);
    return sha;
  }
  record(branch, new Map(Object.entries(files).map(([path, text]) => [path, blob(text)])), "initial");
  const ref = name => ({ ref: "refs/heads/" + name, object: { type: "commit", sha: refs.get(name) } });
  const head = name => ({ ref: name, sha: refs.get(name), repo: { full_name: repo } });

  function handle({ method, url, body, headers }) {
    const route = decodeURIComponent(url.pathname);
    if (route === "/user" && method === "GET") return { json: { login } };
    const root = "/repos/" + repo;
    if (route === root && method === "GET") return { json: { full_name: repo, default_branch: branch } };
    if (!route.startsWith(root + "/")) return missing();
    const path = route.slice(root.length + 1);
    const data = body.length ? JSON.parse(body.toString()) : {};
    const selected = data.branch ?? url.searchParams.get("ref") ?? branch;
    const commit = commits.get(refs.get(selected) ?? selected);
    if (path.startsWith("git/ref/heads/") && method === "GET") {
      const name = path.slice("git/ref/heads/".length);
      return refs.has(name) ? { json: ref(name) } : missing();
    }
    if (path === "git/refs" && method === "POST") {
      const name = data.ref?.match(/^refs\/heads\/(.+)$/)?.[1];
      if (!name || refs.has(name) || !commits.has(data.sha)) return problem(422, "Invalid ref");
      refs.set(name, data.sha);
      return { status: 201, json: ref(name) };
    }
    if (path.startsWith("git/refs/heads/") && method === "DELETE") {
      const name = path.slice("git/refs/heads/".length);
      if (name === branch || !refs.delete(name)) return problem(422, "Invalid ref");
      return { status: 204 };
    }
    if (path.startsWith("commits/") && method === "GET") {
      const name = path.slice("commits/".length);
      const found = commits.get(refs.get(name) ?? name);
      return found ? { json: found.data } : missing();
    }
    if (path.startsWith("contents/") && commit) {
      const file = path.slice("contents/".length);
      const previous = commit.tree.get(file);
      if (method === "GET" && previous) {
        const etag = '"' + previous.sha + '"';
        if (headers["if-none-match"] === etag) return { status: 304, headers: { etag } };
        return { headers: { etag }, json: { ...previous, type: "file", path: file } };
      }
      if (method === "PUT" && refs.has(selected)) {
        if (previous?.sha !== data.sha) return conflict();
        if (!data.message || typeof data.content !== "string") return problem(422, "Missing content or message");
        const tree = new Map(commit.tree);
        const content = blob(Buffer.from(data.content, "base64").toString());
        tree.set(file, content);
        const sha = record(selected, tree, data.message);
        return { status: previous ? 200 : 201, json: { content: { ...content, path: file }, commit: commits.get(sha).data } };
      }
    }
    if (path === "pulls" && method === "POST") {
      if (!refs.has(data.head) || !refs.has(data.base) || data.head === data.base) return problem(422, "Invalid pull");
      const number = pulls.length + 1;
      const pull = { ...data, number, state: "open", user: { login }, head: head(data.head), base: head(data.base), html_url: "https://github.com/" + repo + "/pull/" + number };
      pulls.push(pull);
      return { status: 201, json: pull };
    }
    if (path === "pulls" && method === "GET") {
      const wanted = url.searchParams.get("head")?.split(":").pop();
      return { json: pulls.filter(item => !wanted || item.head.ref === wanted).map(item => ({ ...item, head: head(item.head.ref) })) };
    }
    return missing();
  }
  const dispose = network.route("*", url => url.origin === "https://api.github.com", handle);
  return { network, repo, head: (name = branch) => refs.get(name), dispose };
}
