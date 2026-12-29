import { accessReads } from "../../../contracts/access.ts";
import { checkReview, reviewModule } from "../../../contracts/review.ts";
import { canRegisterPath, pagePrivacy, type FileKey, type FileRegister } from "../../../contracts/document.ts";
import { attempts, type Account } from "../../../contracts/forge-act.ts";
import { checkNote, type PublishPlan, type Stop, type Ticked } from "../../../contracts/forge-publish.ts";
import { projects, repository, type Project } from "../../../contracts/project.ts";
import { surroundings } from "../../../contracts/services.ts";
import { digest, files, Refusal, type Context, type Eye, type Files, type Of } from "../../../kernel/index.ts";
import { isWhole, listTaken, outgo, type FileRef, type NoteRef, type Ways } from "../../../shared/outgoing.ts";
import { allows } from "../display.ts";
import { object } from "../facts.ts";
import type { Line } from "../once.ts";
import type { Session } from "../session.ts";
import { baseTitle, findPrior, getFileRegister, noteDigest } from "./records.ts";

type CheckInput = Of<typeof checkNote.input>;
type RecordOf = Record<string, unknown>;

export interface PlannedFile {
  readonly to: string;
  readonly from: string;
  readonly bytes: number;
  readonly content: Uint8Array;
  readonly contentSha: string;
  readonly there: "nothing" | "the same" | "something else";
  readonly blob: string | null;
}

export interface BuiltPlan {
  readonly plan: PublishPlan;
  readonly files: readonly PlannedFile[];
  readonly contentSum: string;
  readonly treeSum: string;
  readonly legacyProperty: boolean;
}

const MAX_ISSUE_CHARS = 65_536;
const MAX_MEDIA_BYTES = 50_000_000;
const MAX_MOBILE_MEDIA_BYTES = 10_000_000;
const BRANCH_PREFIX = "docs/";

export function defaultTarget(text: string): string {
  return /[\u3400-\u9FFF]/.test(text) ? "docs/human/zh-CN/" : "docs/human/en-US/";
}

export function branchCandidates(name: string, date: Date): string[] {
  const slug = name.replace(/\.md$/i, "").normalize("NFKC").toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, 60).replace(/-+$/, "") || "page";
  const stamp = `${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, "0")}${String(date.getDate()).padStart(2, "0")}`;
  const first = `${BRANCH_PREFIX}${slug}-${stamp}`;
  return [first, ...Array.from({ length: 19 }, (_, i) => `${first}-${i + 2}`)];
}

function cleanPath(path: string): string {
  return path.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
}

function safeSegment(name: string): string {
  return name.replace(/[\\/:*?"<>|]/g, "-").trim() || "note.md";
}

function safeRepoPath(raw: string): string | null {
  const clean = cleanPath(raw);
  if (!clean || clean.length > 1_000 || /[\x00-\x1f\x7f]/.test(clean) || !/\.md$/i.test(clean)) return null;
  if (clean.split("/").some(part => !part || part === "." || part === "..")) return null;
  return clean;
}

function inReviewByFrontmatter(raw: string): boolean {
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(raw);
  if (!match) return false;
  const fm = match[1]!;
  return /^\s*(?:orbit_review_status|review_status)\s*:\s*["']?(?:waiting|pending|in-review|sent-back)["']?\s*$/im.test(fm);
}

function hasLegacyPublished(raw: string): boolean {
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(raw);
  return !!match && /^\s*orbit_published\s*:/m.test(match[1]!);
}

function isStaysHere(path: string, ctx: Context, eye: Eye, fileReg: FileRegister | undefined): boolean {
  const clean = cleanPath(path);
  if (!clean || !canRegisterPath(clean)) return true;
  if (/^(?:Archive|Private|Orbit-Ob)\//i.test(clean)) return true;
  const priv = fileReg ? fileReg.privacy(clean, eye) : pagePrivacy(ctx.workspace, clean);
  if (priv === "private") return true;
  if (priv === "unknown" && !ctx.has(files)) return true;
  return priv === "unknown" && ctx.workspace.kind === "team" && /^\./.test(clean);
}

async function readCheckedText(store: Files, path: string, ctx: Context, eye: Eye, fileReg: FileRegister | undefined): Promise<string | null> {
  if (isStaysHere(path, ctx, eye, fileReg)) return null;
  const info = store.get(path);
  if (!info || info.folder) return null;
  const text = await store.read(info.path);
  if (isStaysHere(info.path, ctx, eye, fileReg)) return null;
  return text;
}

async function readCheckedBytes(store: Files, path: string, ctx: Context, eye: Eye, fileReg: FileRegister | undefined): Promise<Uint8Array | null> {
  if (isStaysHere(path, ctx, eye, fileReg)) return null;
  const info = store.get(path);
  if (!info || info.folder) return null;
  const data = await store.bytes(info.path);
  if (isStaysHere(info.path, ctx, eye, fileReg)) return null;
  return data;
}

function resolveVaultNote(vault: Files, fromPath: string, note: string): string | null {
  const clean = cleanPath(note.replace(/\.md$/i, "")) + ".md";
  if (vault.get(clean)) return clean;
  const dir = fromPath.includes("/") ? fromPath.slice(0, fromPath.lastIndexOf("/") + 1) : "";
  if (dir && vault.get(dir + clean)) return dir + clean;
  const lower = clean.toLowerCase();
  for (const info of vault.all()) {
    if (!info.folder && (info.path.toLowerCase() === lower || info.path.toLowerCase().endsWith("/" + lower))) return info.path;
  }
  return null;
}

function resolveVaultAsset(vault: Files, fromPath: string, target: string): string | null {
  const clean = cleanPath(target);
  if (vault.get(clean)) return clean;
  const dir = fromPath.includes("/") ? fromPath.slice(0, fromPath.lastIndexOf("/") + 1) : "";
  if (dir && vault.get(dir + clean)) return dir + clean;
  const lower = clean.toLowerCase();
  for (const info of vault.all()) {
    if (!info.folder && (info.path.toLowerCase() === lower || info.path.toLowerCase().endsWith("/" + lower))) return info.path;
  }
  return null;
}

function findProjectForNote(eye: Eye, path: string, file: FileKey | undefined): Project | undefined {
  const clean = cleanPath(path);
  let best: Project | undefined, bestDepth = -1;
  for (const project of eye.all(projects)) {
    if (project.archived) continue;
    for (const folder of Object.values(project.folders)) {
      const f = cleanPath(folder);
      const matches = f === "" || clean === f || clean.startsWith(f + "/");
      const depth = f === "" ? 0 : f.split("/").length;
      if (matches && depth > bestDepth) { best = project; bestDepth = depth; }
    }
    if (file && project.files.includes(file) && bestDepth < 10_000) {
      best = project;
      bestDepth = 10_000;
    }
  }
  if (!best) {
    const all = [...eye.all(projects)].filter(p => !p.archived && p.repositories.length > 0);
    if (all.length === 1 && Object.keys(all[0]!.folders).length === 0) best = all[0];
  }
  return best;
}

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]!);
  return btoa(binary);
}

function decodeBase64(value: string): Uint8Array {
  const clean = value.replace(/\s+/g, "");
  const bin = atob(clean);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function inspectRemoteFile(line: Line, repo: string, to: string, ref: string, localBytes: Uint8Array, signal: AbortSignal) {
  const encoded = to.split("/").map(encodeURIComponent).join("/");
  const reply = await line.get(`/repos/${repo}/contents/${encoded}?ref=${encodeURIComponent(ref)}`, signal);
  if (reply.is === "refused" && reply.why === "missing") return { there: "nothing" as const, blob: null };
  if (reply.is !== "done" || typeof reply.data !== "object" || reply.data === null || Array.isArray(reply.data)) {
    return { there: "nothing" as const, blob: null };
  }
  const data = reply.data as RecordOf;
  const blob = typeof data.sha === "string" && data.sha ? data.sha.slice(0, 64) : null;
  if (typeof data.content === "string") {
    try {
      const remoteBytes = decodeBase64(data.content);
      const same = remoteBytes.length === localBytes.length && remoteBytes.every((b, i) => b === localBytes[i]);
      return { there: same ? "the same" as const : "something else" as const, blob };
    } catch {}
  }
  return { there: "something else" as const, blob };
}

function stripLeadingH1(text: string, heading: { readonly from: number; readonly to: number } | null): string {
  if (!heading) return text;
  const before = text.slice(0, heading.from).trimEnd();
  const after = text.slice(heading.to).replace(/^\r?\n+/, "");
  return before ? before + "\n\n" + after : after;
}

export async function makePlan(
  ctx: Context, session: Session, input: CheckInput, eye: Eye,
  options: { readonly forAgent?: boolean; readonly confirmedAccount?: Account } = {},
): Promise<BuiltPlan> {
  const fileReg = getFileRegister(ctx);
  const path = cleanPath(input.path);
  const store = ctx.has(files) ? ctx.use(files) : undefined;
  const stops: Stop[] = [];
  const pushStop = (s: Stop) => { if (!stops.includes(s)) stops.push(s); };

  const account = options.confirmedAccount ?? session.account ?? null;
  if (!account) pushStop("signed-out");

  const info = store?.get(path);
  const validNote = !!info && !info.folder && /\.md$/i.test(path);
  if (!validNote) pushStop("no-note");
  if (validNote && isStaysHere(path, ctx, eye, fileReg)) pushStop("stays-here");
  const permitted = (path: string) => {
    let allowed = false;
    ctx.items(accessReads, items => {
      allowed = items.find(item => item.module === "access")?.code?.may({ does: "edit", path }, eye.by).yes === true;
    })();
    return allowed;
  };
  const pending = async (path: string, content: string) => {
    if (ctx.workspace.kind !== "team") return false;
    if (inReviewByFrontmatter(content)) return true;
    if (!ctx.isOn(reviewModule)) return false;
    const { out } = await ctx.own.call(checkReview, { path });
    return out.exists && !out.approved && out.state !== "withdrawn";
  };
  if (eye.by.person !== ctx.me || validNote && !permitted(path)) pushStop("not-yours");

  const targetHost = account?.host ?? (session.host || null);
  const blockedEarly = stops.includes("stays-here") || stops.includes("no-note") || stops.includes("not-yours");
  const file: FileKey = (validNote && !blockedEarly && fileReg?.keyOf(path, eye)) || `file:${digest(path)}` as FileKey;
  const { prior, sameAs } = blockedEarly
    ? { prior: undefined, sameAs: null }
    : findPrior(eye, file, path, fileReg, ctx, targetHost);
  const hostPrior = prior && targetHost && prior.host.toLowerCase() === targetHost.toLowerCase() ? prior : undefined;
  const project = findProjectForNote(eye, path, file);
  const repositories = project ? [...project.repositories] : [];
  const chosenRepo = input.repository !== undefined
    ? (allows(repositories, input.repository) ? input.repository : null)
    : hostPrior?.repository && allows(repositories, hostPrior.repository)
      ? hostPrior.repository
      : repositories[0] ?? null;
  if (!project || !chosenRepo || !repository(chosenRepo)) pushStop("no-destination");

  const as = input.as ?? hostPrior?.as ?? "pull";
  let raw = "";
  if (validNote && !blockedEarly && store) {
    try {
      const checked = await readCheckedText(store, path, ctx, eye, fileReg);
      if (checked === null) pushStop("stays-here");
      raw = checked ?? "";
    } catch { pushStop("no-note"); }
  }
  const legacyProperty = hasLegacyPublished(raw);
  if (validNote && !stops.includes("stays-here") && !stops.includes("not-yours") && await pending(path, raw)) pushStop("in-review");

  const ticked: Ticked = {
    keep: [...(input.ticked?.keep ?? hostPrior?.ticked?.keep ?? [])],
    along: as === "issue" ? [] : [...(input.ticked?.along ?? hostPrior?.ticked?.along ?? [])],
    notes: [...(input.ticked?.notes ?? hostPrior?.ticked?.notes ?? [])],
  };

  const keepSet = new Set(ticked.keep);
  const alongSet = new Set(ticked.along.map(cleanPath));
  const embedSet = new Set(ticked.notes.map(cleanPath));

  const embedTexts = new Map<string, string>();
  const includedNotes: string[] = [];
  if (validNote && store) {
    const seenEmbeds = new Set<string>();
    for (const wanted of embedSet) {
      const resolved = resolveVaultNote(store, path, wanted);
      if (!resolved || seenEmbeds.has(resolved)) continue;
      seenEmbeds.add(resolved);
      if (isStaysHere(resolved, ctx, eye, fileReg)) {
        pushStop("stays-here");
        continue;
      }
      if (!permitted(resolved)) { pushStop("not-yours"); continue; }
      const text = await readCheckedText(store, resolved, ctx, eye, fileReg);
      if (text === null) { pushStop("stays-here"); continue; }
      if (await pending(resolved, text)) { pushStop("in-review"); continue; }
      embedTexts.set(resolved, text);
      includedNotes.push(resolved);
    }
  }

  const assetBuffers = new Map<string, { readonly path: string; readonly bytes: Uint8Array; readonly dest: string }>();
  let totalAssetBytes = 0;
  const repoKey = chosenRepo?.toLowerCase() ?? "";
  const targetDir = (project?.targets[repoKey] ? cleanPath(project.targets[repoKey]!) + "/" : "");
  const initialClean = outgo(raw, keepSet.size ? { keep: keepSet } : undefined);
  const dirPrefix = targetDir || defaultTarget(initialClean.text);
  const requestedTo = input.to !== undefined ? safeRepoPath(input.to) : undefined;
  if (as === "pull" && input.to !== undefined && !requestedTo) pushStop("no-destination");
  const priorTo = hostPrior?.to ? safeRepoPath(hostPrior.to) : null;
  const defaultTo = (requestedTo ?? priorTo ?? (dirPrefix + safeSegment(path.split("/").pop() ?? "note.md"))).slice(0, 1_000);
  const destDir = defaultTo.includes("/") ? defaultTo.slice(0, defaultTo.lastIndexOf("/") + 1) : "";

  const mediaCap = ctx.has(surroundings) && ctx.use(surroundings).form !== "computer" ? MAX_MOBILE_MEDIA_BYTES : MAX_MEDIA_BYTES;
  if (validNote && store && as === "pull") {
    for (const wanted of alongSet) {
      const resolved = resolveVaultAsset(store, path, wanted);
      if (!resolved) continue;
      if (isStaysHere(resolved, ctx, eye, fileReg)) {
        pushStop("stays-here");
        continue;
      }
      try {
        const bytes = await readCheckedBytes(store, resolved, ctx, eye, fileReg);
        if (bytes === null) { pushStop("stays-here"); continue; }
        if (totalAssetBytes + bytes.byteLength > mediaCap) continue;
        totalAssetBytes += bytes.byteLength;
        const assetDest = destDir + "assets/" + safeSegment(resolved.split("/").pop() ?? "file");
        assetBuffers.set(resolved, { path: resolved, bytes, dest: assetDest });
      } catch {}
    }
  }

  const ways: Ways = {
    ...(keepSet.size ? { keep: keepSet } : {}),
    along: (ref: FileRef) => {
      if (!store || as === "issue") return null;
      const resolved = resolveVaultAsset(store, path, ref.target);
      const entry = resolved ? assetBuffers.get(resolved) : undefined;
      return entry ? "assets/" + safeSegment(resolved!.split("/").pop() ?? "file") : null;
    },
    embed: (ref: NoteRef) => {
      if (!store) return null;
      const resolved = resolveVaultNote(store, path, ref.note);
      return resolved ? embedTexts.get(resolved) ?? null : null;
    },
  };

  const blockedPrivately = stops.includes("stays-here") || stops.includes("no-note") || stops.includes("not-yours");
  const outgoing = outgo(blockedPrivately ? "" : raw, ways);
  if (!isWhole(outgoing)) throw new Error("outgoing proof failed");

  const rawTitle = blockedPrivately ? "" : (input.title?.trim() || outgoing.heading?.words?.trim() || baseTitle(path));
  const titleOut = outgo(rawTitle);
  if (!isWhole(titleOut)) throw new Error("outgoing proof failed");
  const fallbackTitle = blockedPrivately ? "" : (outgo(baseTitle(path)).text.replace(/\s+/g, " ").trim() || "Note");
  const title = (titleOut.text.replace(/\s+/g, " ").trim() || fallbackTitle).slice(0, 256);

  const messageOut = outgo(blockedPrivately ? "" : (input.message ?? ""));
  if (!isWhole(messageOut)) throw new Error("outgoing proof failed");
  const message = messageOut.text.slice(0, 5_000);

  const bodyText = blockedPrivately ? "" : (as === "issue" ? stripLeadingH1(outgoing.text, outgoing.heading) : outgoing.text);
  if (!blockedPrivately && as === "issue" && bodyText.length > MAX_ISSUE_CHARS) pushStop("too-long");
  const contentSum = noteDigest(blockedPrivately ? "" : raw, ticked, { along: ways.along, embed: ways.embed });

  const encoder = new TextEncoder();
  const noteBytes = encoder.encode(bodyText);
  const plannedFiles: PlannedFile[] = [];
  if (validNote && !blockedPrivately) {
    plannedFiles.push({
      to: as === "pull" ? defaultTo : path,
      from: path,
      bytes: noteBytes.byteLength,
      content: noteBytes,
      contentSha: digest(toBase64(noteBytes)),
      there: "nothing",
      blob: null,
    });
    if (as === "pull") {
      for (const f of outgoing.files) {
        const resolved = store ? resolveVaultAsset(store, path, f.ref.target) : null;
        const buf = resolved ? assetBuffers.get(resolved) : undefined;
        if (!buf || plannedFiles.some(p => p.to === buf.dest)) continue;
        plannedFiles.push({
          to: buf.dest,
          from: buf.path,
          bytes: buf.bytes.byteLength,
          content: buf.bytes,
          contentSha: digest(toBase64(buf.bytes)),
          there: "nothing",
          blob: null,
        });
      }
    }
  }

  let base: string | null = project && repoKey && project.branches[repoKey] ? project.branches[repoKey]! : null;
  let branch: string | null = as === "pull" && !blockedPrivately ? branchCandidates(baseTitle(path), new Date(ctx.now()))[0]! : null;
  let pulls: PublishPlan["pulls"] = [];
  let into: PublishPlan["into"] = null;
  let remoteIssueFingerprint: string | null = null;
  const intoNumber = input.into ?? (hostPrior && hostPrior.as === as && chosenRepo && hostPrior.repository.toLowerCase() === chosenRepo.toLowerCase() ? hostPrior.number : undefined);

  if (!stops.length && account && chosenRepo && repository(chosenRepo)) {
    try {
      const line = await session.lineOf(account);
      const repoReply = await line.get(`/repos/${chosenRepo}`, eye.signal);
      if (repoReply.is === "done") {
        const infoObj = object(repoReply.data);
        const perms = infoObj.permissions && typeof infoObj.permissions === "object" ? infoObj.permissions as RecordOf : {};
        const writes = perms.push === true || perms.maintain === true || perms.admin === true;
        if (!writes) pushStop("read-only");
        if (!base && typeof infoObj.default_branch === "string" && infoObj.default_branch) base = infoObj.default_branch.slice(0, 255);
      } else if (repoReply.is === "refused" && (repoReply.why === "denied" || repoReply.why === "missing" || repoReply.why === "gone")) {
        pushStop("read-only");
      } else if (repoReply.is === "refused" && repoReply.why === "account") {
        pushStop("signed-out");
      }
      base ??= "main";

      if (as === "pull") {
        const pullsReply = await line.get(`/repos/${chosenRepo}/pulls?state=open&per_page=100`, eye.signal);
        if (pullsReply.is === "done" && Array.isArray(pullsReply.data)) {
          pulls = pullsReply.data.flatMap(entry => {
            if (typeof entry !== "object" || entry === null) return [];
            const p = entry as RecordOf;
            const author = p.user && typeof p.user === "object" ? String((p.user as RecordOf).login ?? "") : "";
            const ref = p.head && typeof p.head === "object" ? String((p.head as RecordOf).ref ?? "") : "";
            if (author.toLowerCase() !== account.login.toLowerCase() || !ref.startsWith(BRANCH_PREFIX)) return [];
            const num = typeof p.number === "number" ? p.number : 0;
            return num > 0 ? [{ number: num, title: String(p.title ?? "").slice(0, 1_024), branch: ref.slice(0, 255) }] : [];
          }).slice(0, 100);
        }
        if (intoNumber) {
          const prReply = await line.get(`/repos/${chosenRepo}/pulls/${intoNumber}`, eye.signal);
          if (prReply.is === "done") {
            const p = object(prReply.data);
            const merged = p.merged === true || !!p.merged_at;
            const prState = merged ? "merged" : p.state === "closed" ? "closed" : "open";
            const head = p.head && typeof p.head === "object" && typeof (p.head as RecordOf).sha === "string" ? String((p.head as RecordOf).sha) : null;
            const ref = p.head && typeof p.head === "object" && typeof (p.head as RecordOf).ref === "string" ? String((p.head as RecordOf).ref) : null;
            const prAuthor = p.user && typeof p.user === "object" ? String((p.user as RecordOf).login ?? "") : "";
            const ownPublishPull = prState === "open" && !!ref && ref.startsWith(BRANCH_PREFIX) && prAuthor.toLowerCase() === account.login.toLowerCase();
            into = { number: intoNumber, head, state: prState, changedThere: false };
            if (ownPublishPull) branch = ref!.slice(0, 255);
            else if (prState === "open") pushStop("read-only");
          } else if (prReply.is === "refused" && prReply.why === "gone") {
            into = { number: intoNumber, head: null, state: "gone", changedThere: false };
          }
        }
        const checkRef = (into?.state === "open" && branch) ? branch : base;
        for (let i = 0; i < plannedFiles.length; i++) {
          const f = plannedFiles[i]!;
          const remote = await inspectRemoteFile(line, chosenRepo, f.to, checkRef, f.content, eye.signal);
          plannedFiles[i] = { ...f, there: remote.there, blob: remote.blob };
        }
      } else if (intoNumber) {
        const issueReply = await line.get(`/repos/${chosenRepo}/issues/${intoNumber}`, eye.signal);
        if (issueReply.is === "done") {
          const row = object(issueReply.data);
          const remoteBody = typeof row.body === "string" ? row.body.replace(/\r\n?/g, "\n") : "";
          const remoteTitle = typeof row.title === "string" ? row.title : "";
          const remoteUpdated = typeof row.updated_at === "string" ? row.updated_at : "";
          const remoteState = row.state === "closed" ? "closed" : "open";
          remoteIssueFingerprint = digest(JSON.stringify({ title: remoteTitle, body: remoteBody, updated: remoteUpdated, state: remoteState }));
          const changedThere = Boolean(hostPrior?.sum && digest(remoteBody) !== hostPrior.sum);
          into = { number: intoNumber, head: null, state: remoteState, changedThere };
        } else if (issueReply.is === "refused" && issueReply.why === "gone") {
          into = { number: intoNumber, head: null, state: "gone", changedThere: false };
        }
      }
    } catch (err) {
      if (err instanceof Refusal && err.code === "account") pushStop("signed-out");
    }
  }

  const treeSum = digest(JSON.stringify({
    as, base, into: into?.number ?? null,
    files: plannedFiles.map(f => ({ to: f.to, sha: f.contentSha })),
  }));

  let left: PublishPlan["left"] = null;
  if (!blockedPrivately) {
    for (const row of eye.all(attempts)) {
      const m = row.mark && typeof row.mark === "object" && !Array.isArray(row.mark) ? row.mark as RecordOf : null;
      if (m?.kind === "publish" && m.file === file
        && (!chosenRepo || String(m.repository ?? "").toLowerCase() === chosenRepo.toLowerCase())
        && (!m.host || !account || String(m.host).toLowerCase() === account.host.toLowerCase())
        && (!m.login || !account || String(m.login).toLowerCase() === account.login.toLowerCase())) {
        left = {
          attempt: row.attempt,
          branch: typeof m.branch === "string" ? m.branch : null,
          number: typeof m.number === "number" ? m.number : null,
          sameWords: m.contentSum === contentSum && m.treeSum === treeSum,
        };
        break;
      }
    }
  }

  const takenByKind = new Map<string, string[]>();
  for (const src of [outgoing, titleOut, messageOut]) {
    for (const row of listTaken(src)) {
      const list = takenByKind.get(row.kind) ?? [];
      for (const item of row.what) list.push(item.slice(0, 300));
      takenByKind.set(row.kind, list);
    }
  }
  const taken = [...takenByKind].slice(0, 20).map(([kind, what]) => ({
    kind,
    what: what.slice(0, 500),
  }));
  const allAddresses = [...new Set([...outgoing.addresses, ...titleOut.addresses, ...messageOut.addresses])];

  const sum = digest(JSON.stringify({
    file, account, as, repository: chosenRepo, base, title, message, text: bodyText, ticked,
    files: plannedFiles.map(f => ({ to: f.to, bytes: f.bytes, sha: f.contentSha, there: f.there, blob: f.blob })),
    into: into ? { number: into.number, head: into.head, state: into.state, changedThere: into.changedThere } : null,
    remoteIssue: remoteIssueFingerprint,
  }));

  const plan: PublishPlan = {
    file,
    path,
    account,
    project: project?.key ?? null,
    repositories,
    as,
    repository: chosenRepo,
    base,
    branch,
    title,
    message,
    ticked,
    text: options.forAgent || blockedPrivately ? null : bodyText,
    taken,
    files: plannedFiles.map(({ to, from, bytes, there, blob }) => ({ to, from, bytes, there, blob })),
    addresses: allAddresses.slice(0, 1_000).map(a => a.slice(0, 2_000)),
    notes: blockedPrivately ? [] : includedNotes.slice(0, 100),
    into,
    pulls,
    sameAs,
    left,
    stops,
    sum,
  };

  return { plan, files: plannedFiles, contentSum, treeSum, legacyProperty };
}
