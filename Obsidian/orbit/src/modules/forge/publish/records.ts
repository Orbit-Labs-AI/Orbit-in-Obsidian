import { fileRegister, pagePrivacy, type FileKey, type FileRegister } from "../../../contracts/document.ts";
import { listPublished, publications, recordPublication, type PublicationKey, type Ticked } from "../../../contracts/forge-publish.ts";
import { projects } from "../../../contracts/project.ts";
import { digest, files, type Context, type Eye, type Look, type Of, type Rec, type Write } from "../../../kernel/index.ts";
import { outgo, type Ways } from "../../../shared/outgoing.ts";
import { allows } from "../display.ts";

export type PublicationRow = Rec<typeof publications>;

export const publicationKeyOf = (file: FileKey, host: string, repo: string, as: "pull" | "issue", number: number): PublicationKey =>
  `publication:${digest(JSON.stringify([file, host.toLowerCase(), repo.toLowerCase(), as, number]))}` as PublicationKey;

export function baseTitle(path: string): string {
  const leaf = path.split("/").pop() ?? path;
  return leaf.replace(/\.md$/i, "").slice(0, 300) || "Note";
}

export function getFileRegister(ctx: Context): FileRegister | undefined {
  let found: FileRegister | undefined;
  const stop = ctx.items(fileRegister, items => { found = items[0]?.code; });
  stop();
  return found;
}

export function resolvePath(row: PublicationRow, fileReg: FileRegister | undefined, eye: Look, ctx: Context): string | null {
  if (row.file && fileReg) {
    const info = fileReg.about(row.file, eye);
    if (info.is === "here") return info.path;
    if (info.is === "deleted") return null;
  }
  if (ctx.has(files)) return ctx.use(files).get(row.path) ? row.path : null;
  return row.path;
}

export function noteDigest(raw: string, ticked?: Ticked, extra?: { readonly along?: Ways["along"]; readonly embed?: Ways["embed"] }): string {
  const keep = ticked?.keep?.length ? new Set(ticked.keep) : undefined;
  const alongNames = ticked?.along?.length ? new Set(ticked.along.map(p => (p.split("/").pop() ?? p).toLowerCase())) : undefined;
  const defaultAlong: Ways["along"] | undefined = alongNames
    ? ref => {
      const leaf = (ref.target.split("/").pop() ?? ref.target).toLowerCase();
      return alongNames.has(leaf) ? "assets/" + (ref.target.split("/").pop() ?? ref.target) : null;
    }
    : undefined;
  const cleaned = outgo(raw, {
    ...(keep && { keep }),
    ...(extra?.along ? { along: extra.along } : defaultAlong ? { along: defaultAlong } : {}),
    ...(extra?.embed && { embed: extra.embed }),
  });
  return digest(cleaned.text);
}

export function findPrior(
  eye: Look,
  file: FileKey | undefined,
  path: string,
  fileReg: FileRegister | undefined,
  ctx: Context,
  host?: string | null,
) {
  let prior: PublicationRow | undefined;
  let sameAs: { readonly publication: PublicationKey; readonly as: "pull" | "issue"; readonly number: number } | null = null;
  const wantHost = host?.trim().toLowerCase() ?? "";
  const all = [...eye.all(publications)].sort((a, b) => Date.parse(String(b.$.last.at)) - Date.parse(String(a.$.last.at)));
  for (const row of all) {
    if (host !== undefined && (!wantHost || row.host.toLowerCase() !== wantHost)) continue;
    if (file && row.file && (row.file === file || (fileReg && fileReg.same(row.file, file, eye)))) {
      prior ??= row;
      continue;
    }
    if (!sameAs && row.path === path && (!file || row.file !== file)) {
      const current = resolvePath(row, fileReg, eye, ctx);
      if (current === null) sameAs = { publication: row.publication, as: row.as, number: row.number };
    }
  }
  return { prior, sameAs };
}

export const recordPublicationWrite: Write<Of<typeof recordPublication.input>, Of<typeof recordPublication.output>, never> = (tx, input) => {
  const publication = publicationKeyOf(input.file, input.host, input.repository, input.as, input.number);
  const existing = tx.get(publications, publication);
  if (existing) {
    tx.change(publications, publication, {
      file: input.file,
      path: input.path,
      ...(input.ticked !== undefined && { ticked: input.ticked }),
      login: input.login,
      sum: input.sum,
      oldSum: undefined,
    });
  } else {
    tx.create(publications, {
      file: input.file,
      path: input.path,
      host: input.host,
      repository: input.repository,
      as: input.as,
      number: input.number,
      ...(input.to !== undefined && { to: input.to }),
      ...(input.ticked !== undefined && { ticked: input.ticked }),
      login: input.login,
      sum: input.sum,
    }, { key: publication });
  }
  return { publication };
};

export async function listPublishedNotes(ctx: Context, input: Of<typeof listPublished.input>, eye: Eye): Promise<Of<typeof listPublished.output>> {
  const fileReg = getFileRegister(ctx);
  const project = input.project ? eye.get(projects, input.project) : undefined;
  const rows = [...eye.all(publications)]
    .filter(row => !project || (!project.archived && allows(project.repositories, row.repository)))
    .sort((a, b) => Date.parse(String(b.$.last.at)) - Date.parse(String(a.$.last.at)))
    .slice(0, 2_000);
  const store = ctx.has(files) ? ctx.use(files) : undefined;
  const published: Of<typeof listPublished.output>["published"][number][] = [];
  for (const row of rows) {
    const currentPath = resolvePath(row, fileReg, eye, ctx);
    let changed: "no" | "yes" | "unknown" = "unknown";
    const hidden = (p: string) => {
      if (/^Orbit-Ob\//i.test(p.replace(/\\/g, "/").replace(/^\/+/, ""))) return true;
      const priv = fileReg ? fileReg.privacy(p, eye) : pagePrivacy(ctx.workspace, p);
      return priv === "private" || priv === "unknown";
    };
    if (row.sum && currentPath && store && !hidden(currentPath)) {
      try {
        const raw = await store.read(currentPath);
        changed = hidden(currentPath) ? "unknown" : noteDigest(raw, row.ticked ?? undefined) === row.sum ? "no" : "yes";
      } catch {
        changed = "unknown";
      }
    }
    const at = typeof row.$.last.at === "string" && row.$.last.at ? row.$.last.at : new Date(Number(row.$.last.at) || 0).toISOString();
    published.push({
      publication: row.publication,
      path: currentPath,
      title: baseTitle(currentPath ?? row.path),
      host: row.host,
      repository: row.repository,
      as: row.as,
      number: row.number,
      ...(typeof row.to === "string" && { to: row.to }),
      changed,
      at,
    });
  }
  return { published };
}
