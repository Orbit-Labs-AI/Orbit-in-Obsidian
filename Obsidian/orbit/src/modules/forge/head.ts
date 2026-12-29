import { repository } from "../../contracts/project.ts";
import { surroundings } from "../../contracts/services.ts";
import type { Context, Eye } from "../../kernel/index.ts";
import type { Session } from "./session.ts";

const SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i;

export async function readHead(context: Context, session: Session, input: { repository: string; branch: string }, eye: Eye): Promise<{ head: string | null }> {
  const form = context.has(surroundings) ? context.use(surroundings).form : "computer";
  if (form !== "computer" || eye.by.person !== context.me || !repository(input.repository)) return { head: null };
  const parts = input.branch.split("/");
  if (!input.branch || input.branch.length > 255 || parts.some(part => !part || part === "." || part === "..")) return { head: null };
  const identity = session.account;
  if (!identity) return { head: null };
  const repoPath = input.repository.toLowerCase().split("/").map(encodeURIComponent).join("/");
  const refPath = parts.map(encodeURIComponent).join("/");
  try {
    const line = await session.lineOf(identity);
    if (eye.signal.aborted || session.account?.connection !== identity.connection) return { head: null };
    const reply = await line.get(`/repos/${repoPath}/git/ref/heads/${refPath}`, eye.signal, true);
    if (reply.is !== "done" || session.account?.connection !== identity.connection) return { head: null };
    const body = reply.data && typeof reply.data === "object" ? reply.data as Record<string, unknown> : {};
    const target = body.object && typeof body.object === "object" ? body.object as Record<string, unknown> : {};
    const sha = typeof target.sha === "string" ? target.sha.toLowerCase() : "";
    return { head: SHA.test(sha) ? sha : null };
  } catch (error) {
    if (context.signal.aborted || eye.signal.aborted) throw error;
    return { head: null };
  }
}
