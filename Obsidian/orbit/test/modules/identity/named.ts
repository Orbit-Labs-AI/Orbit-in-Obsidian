import { identityReads, type IdentityReads, type LocalAgent } from "../../../src/contracts/identity.ts"
import { contract, give, implement, type Module } from "../../../src/kernel/index.ts"

/** The people and agents of a test by their names, in place of the module that knows who is who. `when` lets it come later. */
export function named(names: ReadonlyMap<string, string>, me: string, when: () => Promise<unknown> = async () => {}, local: readonly LocalAgent[] = []): Module {
  const of = contract({ id: "identity", name: { zh: "身份", en: "Identity" }, points: [identityReads], gives: [give(identityReads, { id: "identity.reads", feature: "identity.me", data: {} })] })
  const author: IdentityReads["author"] = ({ by }) => by?.person ?? null
  const byline: IdentityReads["byline"] = ({ by }) => {
    const person = by?.person ?? null, you = person === me && !by?.agent
    return { you, name: person === me ? "" : names.get(person ?? "") ?? "", person, agent: by?.agent ? { name: names.get(by.agent.id) ?? "", model: null, mine: person === me } : null, sure: "known" }
  }
  return { of, load: async () => { await when(); return { default: implement(of, () => ({ gives: { "identity.reads": { author, byline, mine: () => [me], localAgents: () => local } as unknown as IdentityReads } })) } } }
}
