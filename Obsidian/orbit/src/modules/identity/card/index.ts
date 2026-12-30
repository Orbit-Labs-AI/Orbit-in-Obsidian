import { cardDialog, cardLines, type CardLine, type CardLineData, type CardOf, type CardShown, type IdentityReads, type PersonId } from "../../../contracts/identity.ts";
import { Refusal, type By, type Context, type Eye, type Item } from "../../../kernel/index.ts";
import { nameAuthor } from "../../../shared/author.ts";
import { fill, screens, toast, type Words } from "../../../ui/index.ts";
import { why, writtenOn, type Around } from "./why.ts";
import { W } from "./words.ts";

export type VerifiedRole = "administrator" | "maintainer" | null;

export function cardOperations(
  context: Context,
  reads: IdentityReads,
  around: (eye: Eye) => Around,
  roleOf: (ids: readonly PersonId[]) => VerifiedRole = () => null,
) {
  let lines: readonly Item<CardLineData, CardLine>[] = [];
  context.defer(context.items(cardLines, now => { lines = now; }));
  const say = ([zh, en]: Words): string => context.say({ zh, en });
  const named = ({ person, agent, model, device, old }: CardOf) => nameAuthor(
    { person, ...(agent ? { agent } : {}), ...(model ? { model } : {}), ...(device ? { device } : {}), ...(old ? { device: device ?? null, old: { from: old } } : {}) },
    { me: context.me, workspace: context.workspace.kind, device: context.device, identity: reads },
  );

  async function getCard(of: CardOf, eye: Eye): Promise<CardShown> {
    const there = around(eye), { row, card } = writtenOn(of, there), { kind, name, behalf, model } = named(of), agent = of.agent ?? null;
    const own = reads.mine(), mine = !of.old && (own.includes(of.person) || row?.whose === there.me.person);
    const whose = mine ? W.mineAgent : behalf ? fill(W.hisAgent, { who: say(behalf) }) : card ? W.agentElsewhere : null;
    const entry = there.team ? (there.member?.(of.person) ?? null) : null;
    const person = !agent && entry?.stands === "confirmed" ? entry.key : of.person;
    const asked = { person, name: say(name), ids: mine ? own : [person], agent }, missing: CardShown["missing"][number][] = [];
    const found = await Promise.all((of.old ? [] : lines).map(async source => {
      try {
        const line = await (source.code ?? await source.load()).line(asked, eye);
        return line && { id: source.id, says: context.say(line.says), opens: source.data.opens.id, input: line.input };
      } catch (error) {
        eye.signal.throwIfAborted();
        missing.push({ source: source.id, why: error instanceof Refusal ? context.say(error.says) : String(error) });
        return null;
      }
    }));
    const confirmed = there.team && !of.old && (mine || row?.answer === "yes" || entry?.stands === "confirmed");
    const roleIds = entry ? entry.ids : mine ? own : row?.whose ? [row.whose] : [of.person];
    const role = !agent && confirmed ? roleOf(roleIds) : null;
    const roleSays = role === "administrator" ? say(W.administrator) : role === "maintainer" ? say(W.maintainer) : null;
    return {
      name: asked.name,
      kind,
      says: agent && whose ? say(fill(model ? W.agentWithModel : W.agentSays, { agent: say(whose), model: model ?? "" })) : roleSays,
      lines: found.filter(line => line !== null),
      missing,
      because: why(of, there).map(say),
      source: row?.source ?? card?.key ?? null,
    };
  }

  return {
    getCard,
    async openCard(of: CardOf, { by }: { readonly by: By }): Promise<{ shown: "here" | "offered" }> {
      const ui = context.use(screens), open = () => ui.open(cardDialog, of);
      if (!by.agent) { await open(); return { shown: "here" }; }
      toast(ui.here, { key: "identity.open-card", text: fill(W.offered, { name: say(named(of).name) }), action: { label: W.show, onPress: open }, lasting: true, arrives: true });
      return { shown: "offered" };
    },
  };
}
