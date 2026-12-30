import { watchPoint } from "../../shared/points.ts";
import { identityReads, type IdentityReads } from "../../contracts/identity.ts";
import type { Context, Name } from "../../kernel/index.ts";
import { authorLabel, nameAuthor } from "../../shared/author.ts";

/** What people and agents are called in everything that a review shows. */
export class Names {
  readonly #context: Context;
  #identity: IdentityReads | undefined;
  constructor(context: Context) {
    this.#context = context;
    watchPoint(context, identityReads, code => { this.#identity = code; });
  }
  of(person: string | null, agent?: string | null): Name {
    const { me, workspace, device } = this.#context;
    const input = person ? { person, ...agent && { agent } } : null;
    const [zh, en] = authorLabel(nameAuthor(input, { me, workspace: workspace.kind, device, identity: this.#identity, nameOf: id => this.#context.nameOf(id) }));
    return { zh, en };
  }
}
