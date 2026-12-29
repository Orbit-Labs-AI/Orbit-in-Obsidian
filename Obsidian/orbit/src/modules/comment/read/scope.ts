import type { Comment, CommentRead, ItemRule } from "../../../contracts/comment.ts";
import type { IdentityReads } from "../../../contracts/identity.ts";
import type { Context, Eye, Stamp } from "../../../kernel/index.ts";
import { authorLabel, authorOf, nameAuthor, type AuthorIdentity } from "../../../shared/author.ts";
import { authorPerson, creditFor, myIdsFor, type CommentIdentity } from "../rules.ts";

export interface Writer {
  readonly name: string;
  readonly person: string | null;
  readonly agent: string | null;
}

export interface AuthorTools {
  readonly me: string;
  readonly workspace: "solo" | "team";
  readonly device: string | null;
  readonly identity: AuthorIdentity | null;
  readonly personOf: (stamp: Stamp) => string | null;
  readonly say: Context["say"];
  readonly nameOf: (id: string) => string;
}

export interface AuthorEnv {
  readonly context: Context;
  readonly identityOption?: CommentIdentity | undefined;
}

export class PrivateGate {
  readonly #eye: Eye;
  readonly #me: string;
  readonly listScope: "shared" | undefined;
  #allowed: boolean | undefined;

  constructor(eye: Eye, me: string, forceSharedList = false) {
    this.#eye = eye;
    this.#me = me;
    this.listScope = forceSharedList || eye.by.person !== me ? "shared" : undefined;
  }

  check(): boolean {
    return this.#allowed ??= this.#eye.by.person === this.#me && this.#eye.readPrivate();
  }

  canRead(row: { readonly $: { readonly private: boolean } } | undefined): boolean {
    return Boolean(row && (!row.$.private || this.check()));
  }

  #baseLook() {
    const eye = this.#eye;
    return {
      get: ((of, key) => {
        const row = eye.get(of, key);
        return this.canRead(row) ? row : undefined;
      }) as CommentRead["get"],
      all: (function* (this: PrivateGate, of, requested) {
        for (const row of eye.all(of, requested ?? this.listScope)) {
          if (this.canRead(row)) yield row;
        }
      }).bind(this) as CommentRead["all"],
      wrote: ((of, key, field, member) => {
        const row = eye.get(of, key);
        if (row?.$.private && !this.check()) return null;
        return eye.wrote(of, key, field, member);
      }) as CommentRead["wrote"],
    };
  }

  look(includeDeleted: boolean): CommentRead {
    const eye = this.#eye;
    return {
      ...this.#baseLook(),
      deletedOf: (function* (this: PrivateGate, of) {
        if (!includeDeleted) return;
        for (const row of eye.deletedOf(of)) {
          if (this.canRead(row)) yield row;
        }
      }).bind(this) as CommentRead["deletedOf"],
    };
  }

  itemLook(): Parameters<ItemRule["of"]>[1] {
    const eye = this.#eye;
    return {
      by: eye.by,
      ...this.#baseLook(),
      fate: (of, key) => {
        const row = eye.get(of, key);
        if (row?.$.private && !this.check()) return "unknown";
        return eye.fate(of, key);
      },
    };
  }
}

export function sliceSafe(text: string, max: number): string {
  if (text.length <= max) return text;
  const end = max > 0 && /[\uD800-\uDBFF]/.test(text[max - 1] ?? "") && /[\uDC00-\uDFFF]/.test(text[max] ?? "") ? max - 1 : max;
  return text.slice(0, end);
}

export function noteNameOf(path: string): string {
  const file = path.split("/").at(-1) ?? path;
  return file.endsWith(".md") ? file.slice(0, -3) : file;
}

export function normalizePath(path: string): string {
  return path.replaceAll("\\", "/").replace(/^\/+/, "");
}

export function samePath(a: string, b: string): boolean {
  const left = normalizePath(a), right = normalizePath(b);
  return left === right || left.normalize("NFC") === right.normalize("NFC");
}

export function commentStateOf(row: Comment): "here" | "unreadable" | "on-its-way" {
  if (row.$.open.some(issue => issue.is === "unreadable" && (issue.field === "said" || issue.field.startsWith("said/")))) {
    return "unreadable";
  }
  if (row.$.open.some(issue => issue.is === "incomplete") && !row.said.text) {
    return "on-its-way";
  }
  return "here";
}

function toAuthorIdentity(reads: IdentityReads | undefined, fallback: CommentIdentity | undefined): AuthorIdentity | null {
  if (reads) return reads;
  if (!fallback?.byline) return null;
  return {
    byline: wrote => {
      const found = fallback.byline!(wrote);
      const sure = "sure" in found && typeof found.sure === "string"
        ? found.sure as ReturnType<IdentityReads["byline"]>["sure"]
        : (found.you || found.person !== null ? "known" : "open");
      return { ...found, sure };
    },
    ...(fallback.mine ? { mine: () => fallback.mine!() } : {}),
  };
}

function foreignIdentity(reads: IdentityReads, caller: string): AuthorIdentity {
  const ownerCalled = reads.here()?.called?.trim() ?? "";
  return {
    byline: wrote => {
      const line = reads.byline(wrote);
      const isCaller = line.person === caller;
      const name = line.you && !isCaller ? ownerCalled : line.name;
      return {
        ...line,
        name,
        you: !wrote.by?.agent && isCaller,
        ...(line.agent ? { agent: { ...line.agent, mine: isCaller } } : {}),
      };
    },
    places: () => reads.places(),
  };
}

export function authorToolsFor(eye: Eye, env: AuthorEnv, reads: IdentityReads | undefined): AuthorTools {
  const sameOwner = eye.by.person === env.context.me;
  const device = sameOwner ? env.context.device : null;
  const fallback = env.identityOption;
  const identity = sameOwner ? toAuthorIdentity(reads, fallback) : (reads ? foreignIdentity(reads, eye.by.person) : null);
  const credit = creditFor(eye.by, device, reads ?? fallback);
  return {
    me: eye.by.person,
    workspace: env.context.workspace.kind,
    device,
    identity,
    personOf: stamp => identity ? identity.byline(stamp).person : authorPerson(stamp, credit),
    say: env.context.say.bind(env.context),
    nameOf: id => eye.nameOf(id),
  };
}

export function writerOf(stamp: Stamp | null | undefined, tools: AuthorTools): Writer | null {
  const raw = authorOf(stamp);
  if (!raw || !stamp) return null;
  const named = nameAuthor(stamp, {
    me: tools.me,
    workspace: tools.workspace,
    device: tools.device,
    identity: tools.identity,
    nameOf: tools.nameOf,
  });
  const words = authorLabel(named);
  const label = sliceSafe(tools.say({ zh: words[0], en: words[1] }), 300);
  const resolvedPerson = tools.personOf(stamp);
  return {
    name: label,
    person: resolvedPerson ? sliceSafe(resolvedPerson, 80) : null,
    agent: raw.agent?.id ? sliceSafe(raw.agent.id, 80) : null,
  };
}

export function participantIdsFor(
  eye: Eye,
  env: AuthorEnv,
  reads: IdentityReads | undefined,
): ReadonlySet<string> {
  const sameOwner = eye.by.person === env.context.me;
  const extra = sameOwner ? reads?.mine() ?? env.identityOption?.mine?.() : undefined;
  return myIdsFor(eye.by, extra);
}
