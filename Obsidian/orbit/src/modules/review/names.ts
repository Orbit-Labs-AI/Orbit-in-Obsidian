import { identityReads, type IdentityReads } from "../../contracts/identity.ts";
import type { Context, Name } from "../../kernel/index.ts";
import { authorLabel, nameAuthor } from "../../shared/author.ts";

/** What people and agents are called in everything that a review shows. */
export class Names {
  readonly #context: Context;
  #identity: IdentityReads | undefined;
  constructor(context: Context) {
    this.#context = context;
    context.defer(context.items(identityReads, ([first]) => {
      this.#identity = first?.code;
      if (first && !first.code) void first.load().then(code => { if (!context.signal.aborted) this.#identity = code; }, () => {});
    }));
  }
  of(person: string, agent?: string | null): Name {
    const { me, workspace, device } = this.#context;
    const [zh, en] = authorLabel(nameAuthor({ person, ...agent && { agent } }, { me, workspace: workspace.kind, device, identity: this.#identity, nameOf: id => this.#context.nameOf(id) }));
    return { zh, en };
  }
}
