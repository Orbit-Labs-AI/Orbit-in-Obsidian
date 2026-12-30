import { identityReads } from "../../contracts/identity.ts";
import { maintainers } from "../../contracts/maintainers.ts";
import { getDestination, projects, repository, type Destination, type Project, type connectProject } from "../../contracts/project.ts";
import { Refusal, type Context, type Look, type Of, type Tx } from "../../kernel/index.ts";
import { cleaned } from "../../shared/home.ts";
import { watchPoint } from "../../shared/points.ts";
import { recordProof } from "../../shared/record-proof.ts";
import type { bindings } from "./folders.ts";

type Edits = Readonly<Record<string, string | null>>;
const lower = (repo: string) => repo.toLowerCase();
export const targetFolder = (value: string) => value.length <= 1_000 && !/[\\\x00-\x1f\x7f]/.test(value)
  && value.split("/").every(part => part && part.trim() === part && !part.startsWith("."));
export const validBranch = (value: string) => value.length <= 250 && value !== "@" && !value.startsWith("-") && !value.endsWith(".")
  && !/[\x00-\x20\x7f~^:?*[\]\\]|\.\.|@\{/.test(value) && value.split("/").every(part => part && !part.startsWith(".") && !part.endsWith(".lock"));

export function changeDestinations(tx: Tx, row: Project, branches?: Edits, targets?: Edits) {
  const known = new Set(row.repositories.map(lower));
  function checked(values: Edits = {}, valid: (value: string) => boolean) {
    const result: Record<string, string | null> = {};
    for (const [name, value] of Object.entries(values)) {
      const repo = lower(name);
      if (!known.has(repo) || Object.hasOwn(result, repo)) throw new Refusal("invalid", {
        zh: "请为项目中的每个仓库只填写一次。", en: "Name each repository only once and use one that belongs to the project.",
      });
      if (value !== null && !valid(value)) throw new Refusal("invalid", valid === targetFolder
        ? { zh: "请输入相对路径，不包含隐藏文件夹、点或上级目录。", en: "Use a relative folder path without hidden folders, . or .." }
        : { zh: "请输入有效的 Git 分支名。", en: "Enter a valid Git branch name." });
      result[repo] = value;
    }
    return result;
  }
  tx.change(projects, row.key, { branches: checked(branches, validBranch), targets: checked(targets, targetFolder) });
}

export function removedDestinations(row: Project, patch: NonNullable<Of<typeof connectProject.input>["set"]>["repositories"]) {
  if (!patch?.remove?.length) return;
  const added = new Set(patch.add?.map(lower));
  const gone = patch.remove.map(lower).filter(repo => !added.has(repo) && (row.branches[repo] !== undefined || row.targets[repo] !== undefined));
  if (!gone.length) return;
  const clear = Object.fromEntries(gone.map(repo => [repo, null]));
  return { branches: clear, targets: clear };
}

const refuse = (code: string) => new Refusal(code, getDestination.refuses![code]!);

export function destinations(context: Context, folders: ReturnType<typeof bindings>) {
  const team = context.workspace.kind === "team", roster = team ? watchPoint(context, maintainers) : null, identity = team ? watchPoint(context, identityReads) : null;
  return ({ path, repository: requested }: Of<typeof getDestination.input>, eye: Look): Destination => {
    const here = cleaned(path), why = folders.forbidden(here, eye);
    if (why) throw refuse(why);
    const register = folders.register.now;
    if (!register || register.privacy(here, eye) !== "shared") throw refuse("private");
    const { home, folder, rivals, also } = folders.home(here, eye, true);
    if (rivals.length || !home && also.length) throw refuse("unconfirmed");
    const row = home && eye.get(projects, home);
    if (!row || row.archived || row.$.private) throw refuse("no-destination");
    const repo = requested === undefined ? row.repositories[0] : row.repositories.find(name => lower(name) === lower(requested));
    if (!repo || !repository(repo)) throw refuse("no-destination");
    const key = lower(repo), branch = row.branches[key] ?? null, target = row.targets[key] ?? null;
    if (branch !== null && !validBranch(branch) || target !== null && !targetFolder(target)) throw refuse("unconfirmed");
    const claims = folder === null ? register.keysOf(here, eye).filter(file => row.files.includes(file))
      : Object.keys(row.folders).filter(id => row.folders[id] === folder);
    const claim = folder === null ? "files" : "folders";
    if (row.$.open.some(issue => {
      if (!("field" in issue)) return true;
      const { field } = issue;
      return field === "archived" || field === claim || claims.some(id => field === claim + "/" + id)
        || field === "repositories" || field === "repositories/" + key
        || requested === undefined && (field === "$order/repositories" || field.startsWith("repositories/"))
        || field === "branches" || field === "branches/" + key || field === "targets" || field === "targets/" + key;
    })) throw refuse("unconfirmed");
    if (team) {
      const confirmed = (field: "repositories" | "folders" | "branches" | "targets" | "files", member: string, optional = false) => {
        const stamp = eye.wrote(projects, row.key, field, member);
        if (!stamp) return optional;
        const checked = recordProof(stamp, { workspace: "team", identity: identity?.now });
        return checked.state === "proven" && checked.signer !== null && checked.person !== null
          && roster?.now?.maintains(checked.person) === true;
      };
      if (!claims.length || !claims.every(id => confirmed(claim, id))
        || !confirmed("repositories", key) || !confirmed("branches", key, branch === null) || !confirmed("targets", key, target === null)) {
        throw refuse("unconfirmed");
      }
    }
    return { project: row.key, repository: repo, branch, path: target === null ? null : target + "/" + here.split("/").at(-1)! };
  };
}
