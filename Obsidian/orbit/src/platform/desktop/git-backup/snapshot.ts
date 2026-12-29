import type { Guard, Moving } from "../../../contracts/guard.ts";
import type { HeldWhy } from "../../../contracts/sync.ts";
import { commitTitle, Conversions, freezeBatch, ignoredPaths, pathIssue, reversions, shareIssue, Spellings, unchanged, type SourceFiles } from "../git-carrier/outgoing.ts";
import { Trouble } from "../git-carrier/trouble.ts";

interface Source extends SourceFiles {
  readonly guard: Guard;
}

interface Plan {
  readonly parent: string | null;
  readonly policy: string | null;
  readonly at: number;
  readonly paths?: readonly string[];
  readonly removed?: ReadonlyMap<string, string>;
}

async function baseline({ repo }: Source, { parent, policy }: Plan, signal: AbortSignal) {
  const tracked = new Map<string, string>(), links = new Set<string>();
  const rules: Map<string, string>[] = [], attributes: string[] = [];
  for (const tip of new Set([parent, policy])) {
    if (!tip) continue;
    const ignore = new Map<string, string>();
    let converts = false;
    for await (const { path, oid, mode } of repo.tree(tip, signal)) {
      if (tip === parent) tracked.set(path, oid);
      if (!mode.startsWith("100")) links.add(path);
      if (/(^|\/)\.gitignore$/.test(path)) ignore.set(path, oid);
      if (/(^|\/)\.gitattributes$/.test(path)) converts = true;
    }
    if (ignore.size) rules.push(ignore);
    if (converts) attributes.push(tip);
  }
  if (!rules.length) rules.push(new Map());
  return { tracked, links, rules, attributes };
}

function behindLink(path: string, links: ReadonlySet<string>) {
  for (let end = path.length; end > 0; end = path.lastIndexOf("/", end - 1)) if (links.has(path.slice(0, end))) return true;
  return false;
}

export async function snapshot(source: Source, plan: Plan, signal: AbortSignal) {
  const { repo, folder, guard } = source, generation = guard.generation;
  const current = () => source.guard === guard && guard.generation === generation;
  const { tracked, links, rules, attributes } = await baseline(source, plan, signal);
  try {
    await folder.look(folder.policy && plan.paths ? plan.paths : "all", signal, undefined, tracked);
    const spelling = new Spellings(), held = new Map(folder.blocked), policy = folder.policy;
    spelling.add(tracked.keys());
    spelling.add(folder.files.keys());
    const candidates = new Set([...folder.files.keys(), ...(plan.removed?.keys() ?? [])]);
    const paths: string[] = [];
    for (const path of candidates) {
      signal.throwIfAborted();
      const here = folder.files.get(path)?.oid, there = tracked.get(path);
      if (here === there) continue;
      const issue = spelling.conflicts(path) ? "name" : await pathIssue(folder, path, behindLink(path, links), true);
      if (issue) held.set(path, issue);
      else if (!here && plan.removed?.get(path) !== there) held.set(path, "unexpected");
      else paths.push(path);
    }
    const exclusions = await Promise.all(rules.map(rule => ignoredPaths(source, paths, rule, signal)));
    const conversions = new Conversions();
    for (const path of await conversions.inspect(repo, paths, attributes, signal)) held.set(path, "type-off");
    const edits = paths.filter(path => folder.files.has(path) && !held.has(path));
    const earlier = await reversions(source, plan.parent, edits, guard.limit, signal);
    const files = paths.filter(path => !held.has(path)).map((path): Moving => {
      const here = folder.files.get(path)?.oid, there = tracked.get(path);
      const ignored = exclusions.includes(null) ? null : exclusions.some(group => group?.has(path));
      return {
        path, ignored, tracked: !!there, gone: !here, version: here ?? there!,
        ...(!there && { created: true }), ...(earlier.has(path) && { earlier: true }),
      };
    });
    const checked = new Map(files.map(file => [file.path, file.gone ? undefined : file.version]));
    if (!current()) throw new Trouble("policy");
    for (const [path, why] of await guard.going(files, signal)) held.set(path, why);
    for (const file of files) {
      const issue = shareIssue(file.path, file.ignored, guard);
      if (issue && !held.has(file.path)) held.set(file.path, issue);
    }
    const allowed = paths.filter(path => !held.has(path)).sort();
    const { pages, offset } = await freezeBatch(source, conversions, allowed, 0, held, path => tracked.has(path), signal);
    const names = pages.map(page => page.path);
    const approve = async () => {
      if (!current() || await unchanged(folder, names, signal)) return false;
      return current() && policy === folder.policy &&
        names.every(path => checked.get(path) === folder.files.get(path)?.oid && guard.privacy(path, false) === "shared");
    };
    if (!await approve()) throw new Trouble("policy");
    return { pages, held, more: offset < allowed.length, message: commitTitle("backup", plan.at, names), approve };
  } finally {
    folder.release();
  }
}
