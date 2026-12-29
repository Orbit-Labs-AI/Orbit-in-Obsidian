import { digest } from "../../../src/kernel/index.ts";
import { createNetController, elsewhereRefusal } from "../../../src/platform/services/net.ts";
import type { NetAnswer } from "../../../src/contracts/services.ts";

export const repo = "Orbit/Tools";
export const issue = (number = 1, pull = false) => ({
  number, node_id: "N" + number, title: "Item " + number, body: "Some text",
  state: "open", user: { login: "alice" }, updated_at: "2026-11-27T12:00:00Z",
  repository_url: "https://api.github.com/repos/" + repo, labels: [{ name: "docs" }],
  ...(pull ? { pull_request: { merged_at: null as string | null } } : {}),
});
export const comment = (id: number) => ({
  id, user: { login: "bob" }, body: "Message " + id, created_at: "2026-11-28T10:00:00Z",
});

export function response(status: number, payload: unknown = {}, headers: Record<string, string> = {}): NetAnswer {
  return { status, headers, out: (async function* () {
    if (status !== 304) yield new TextEncoder().encode(JSON.stringify(payload));
  })() };
}

export type Intercept = (url: URL, signal: AbortSignal, result: NetAnswer) => NetAnswer | Promise<NetAnswer> | undefined;

export class FakeGitHub {
  items = [issue()];
  comments = [comment(1)];
  reviews: (ReturnType<typeof comment> & { state: string; submitted_at?: string })[] = [];
  requests: { path: string; validator: string; user: string; follow: boolean }[] = [];
  online = true;
  remaining = 5000;
  linked304 = false;
  intercept?: Intercept;
  readonly controller = createNetController({
    signal: new AbortController().signal,
    isOnline: () => this.online,
    transport: async (request, signal, follow) => {
      const url = new URL(request.url), path = url.pathname;
      const headers = new Headers(request.headers), validator = headers.get("if-none-match") ?? "";
      const user = headers.get("authorization") === "Bearer synthetic-first-entry" ? "alice" : headers.get("authorization") === "Bearer synthetic-second-entry" ? "bob" : "";
      this.requests.push({ path: path + url.search, validator, user, follow });
      if (url.origin !== "https://api.github.com" || !user) return response(401);
      let value: unknown;
      if (path === "/user") value = { login: user };
      else if (path === "/graphql" && request.method === "POST") {
        const body = JSON.parse(String(request.body));
        if (!body.query.includes("statusCheckRollup") || body.query.includes("mutation")) return response(400);
        value = { data: { nodes: body.variables.ids.map((id: string) => ({ id, commits: { nodes: [{ commit: { statusCheckRollup: { state: "SUCCESS" } } }] } })) } };
      } else if (request.method && request.method !== "GET") return response(405);
      else if (path.endsWith("/comments")) value = this.comments;
      else if (path.endsWith("/reviews")) value = this.reviews;
      else if (path.endsWith("/issues")) value = this.items;
      else value = this.items.find(item => path.endsWith("/issues/" + item.number));
      const links: string[] = [];
      if (Array.isArray(value)) {
        const size = Number(url.searchParams.get("per_page") ?? 30), page = Number(url.searchParams.get("page") ?? 1);
        const last = Math.ceil(value.length / size);
        const link = (n: number, rel: string) => {
          const next = new URL(url);
          next.searchParams.set("page", String(n));
          links.push('<' + next.href + '>; rel="' + rel + '"');
        };
        if (page > 1) { link(1, "first"); link(page - 1, "prev"); }
        if (page < last) { link(page + 1, "next"); link(last, "last"); }
        value = value.slice((page - 1) * size, page * size);
      }
      const etag = 'W/"' + digest(JSON.stringify(value ?? null)) + '"';
      const unchanged = value !== undefined && validator.replace(/^W\//, "") === etag.slice(2);
      const status = unchanged ? 304 : this.remaining <= 0 ? 403 : value === undefined ? 404 : 200;
      if (!unchanged && this.remaining > 0) this.remaining--;
      const result = response(status, value, {
        etag, "x-ratelimit-remaining": String(this.remaining),
        ...(links.length && (!unchanged || this.linked304) ? { link: links.join(", ") } : {}),
      });
      const answer = await this.intercept?.(url, signal, result) ?? result;
      if (answer.status >= 300 && answer.status < 400 && answer.status !== 304 && !follow) throw elsewhereRefusal();
      return answer;
    },
  });
}
