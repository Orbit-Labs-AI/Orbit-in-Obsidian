import { normalizeVaultPath as normalizePath, noteTitle as noteNameOf } from "../../../shared/path.ts";
import type { ItemRule } from "../../../contracts/comment-items.ts";
import type { Comment, CommentRead } from "../../../contracts/comment.ts";
import type { IdentityReads, RecordProof } from "../../../contracts/identity.ts";
import type { Context, Eye, Look, Stamp } from "../../../kernel/index.ts";
import { authorLabel, authorOf, nameAuthor, type AuthorIdentity } from "../../../shared/author.ts";
import { creditsProof, proofOf as proofOfStamps } from "../../../shared/record-credit.ts";
import { proofNeedsSign } from "../../../shared/record-proof.ts";
import { authorPerson, commentAuthor, creditFor, myIdsFor, type CommentIdentity } from "../rules.ts";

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
  readonly proofOf: (stamps: Stamp | readonly (Stamp | null | undefined)[], privateRow?: boolean) => RecordProof | undefined;
  readonly say: Context["say"];
  readonly nameOf: (id: string) => string;
}

export interface AuthorEnv {
  readonly context: Context;
  readonly identityOption?: CommentIdentity | undefined;
}

export class PrivateGate {
  readonly #eye: Look;
  readonly #me: string;
  readonly listScope: "shared" | undefined;
  #allowed: boolean | undefined;

  constructor(eye: Look, me: string, forceSharedList = false) {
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

  #baseLook(): Pick<CommentRead, "get" | "all" | "wrote"> {
    const eye = this.#eye, gate = this;
    return {
      get: (of, key) => {
        const row = eye.get(of, key);
        return gate.canRead(row) ? row : undefined;
      },
      all: function* (of, requested) {
        for (const row of eye.all(of, requested ?? gate.listScope)) {
          if (gate.canRead(row)) yield row;
        }
      },
      wrote: (of, key, field, member) => {
        const row = eye.get(of, key);
        if (row?.$.private && !gate.check()) return null;
        return eye.wrote(of, key, field, member);
      },
    };
  }

  look(includeDeleted: boolean): CommentRead {
    const eye = this.#eye, gate = this;
    return {
      ...this.#baseLook(),
      deletedOf: function* (of) {
        if (!includeDeleted) return;
        for (const row of eye.deletedOf(of)) {
          if (gate.canRead(row)) yield row;
        }
      },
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

export { noteNameOf, normalizePath };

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
    ...(reads.proof ? { proof: wrote => reads.proof!(wrote) } : {}),
  };
}

export function authorToolsFor(eye: Eye, env: AuthorEnv, reads: IdentityReads | undefined): AuthorTools {
  const sameOwner = eye.by.person === env.context.me;
  const device = sameOwner ? env.context.device : null;
  const fallback = env.identityOption;
  const identity = sameOwner ? reads ?? commentAuthor(fallback) : (reads ? foreignIdentity(reads, eye.by.person) : null);
  const credit = creditFor(eye.by, device, reads ?? fallback);
  const proofOf = (stamps: Stamp | readonly (Stamp | null | undefined)[], privateRow?: boolean): RecordProof | undefined =>
    proofOfStamps(stamps, { workspace: env.context.workspace.kind, private: privateRow, identity });
  return {
    me: eye.by.person,
    workspace: env.context.workspace.kind,
    device,
    identity,
    personOf: stamp => identity ? identity.byline(stamp).person : authorPerson(stamp, credit),
    proofOf,
    say: env.context.say.bind(env.context),
    nameOf: id => eye.nameOf(id),
  };
}

export function writerOf(
  stamp: Stamp | null | undefined,
  tools: AuthorTools,
  more?: { readonly stamps?: readonly (Stamp | null | undefined)[]; readonly private?: boolean },
): Writer | null {
  const raw = authorOf(stamp);
  if (!raw || !stamp) return null;
  const proof = tools.proofOf([stamp, ...(more?.stamps ?? [])], more?.private);
  if (proofNeedsSign(proof)) {
    const neutral = nameAuthor(null, { me: tools.me, workspace: tools.workspace, device: tools.device, identity: tools.identity, nameOf: tools.nameOf });
    const words = authorLabel(neutral);
    return { name: sliceSafe(tools.say({ zh: words[0], en: words[1] }), 300), person: null, agent: null };
  }
  const named = nameAuthor(stamp, {
    me: tools.me,
    workspace: tools.workspace,
    device: tools.device,
    identity: tools.identity,
    nameOf: tools.nameOf,
  });
  const words = authorLabel(named);
  const label = sliceSafe(tools.say({ zh: words[0], en: words[1] }), 300);
  const resolvedPerson = proof && !creditsProof(proof) ? null : tools.personOf(stamp);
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
