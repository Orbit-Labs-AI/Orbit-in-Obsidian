import { comments, reactTo } from "../../../contracts/comment.ts";
import { isCreditedTo } from "../../../shared/record-credit.ts";
import { asWritten, h, Icon, popover, sentence } from "../../../ui/index.ts";
import { reactionsOf } from "../read/match.ts";
import { myIdsFor, resolveIdentity } from "../rules.ts";
import { words } from "../window/words.ts";
import type { PartOf } from "./part.ts";

export const reactionPart: PartOf = at => ({
  reactions(row) {
    const { stay } = at;
    const solo = stay.workspace.kind === "solo" || row.$.private;
    const mine = myIdsFor(stay.by, at.credit.value.mine);
    const identity = resolveIdentity(at.around.identity);
    const names = new Map<string, string>();
    const seen = reactionsOf(row, solo, mine, person => {
      const stamp = stay.wrote(comments, row.comment, "reactions", person);
      if (!stamp || !isCreditedTo(stamp, { person }, { workspace: stay.workspace.kind, private: row.$.private, identity })) return false;
      if (!solo) names.set(person, at.author(stamp).name);
      return true;
    });
    return (["like", "dislike"] as const).flatMap(is => {
      const chosen = seen.filter(mark => mark.is === is);
      const pressed = chosen.some(mark => mine.has(mark.person));
      const closed = at.closed.value;
      if (closed && !chosen.length) return [];
      return [{
        id: is, label: words[is], mark: h(Icon, { name: is === "like" ? "thumbs-up" : "thumbs-down" }),
        mine: pressed,
        ...!solo && chosen.length > 0 && {
          count: chosen.length,
          title: chosen.map(mark => names.get(mark.person)).join(at.host.language.value === "zh" ? "、" : ", "),
        },
        ...!closed && { onToggle: () => at.attempt(() => stay.call(reactTo,
          { comment: row.comment, reaction: pressed ? null : is }, { expect: row.$.revision })) },
      }];
    });
  },
  notes(_row, reactions) {
    const named = reactions.flatMap(({ label, title }) => label && title ? [{ label, title }] : []);
    return named.length ? [{
      id: "who-reacted", words: words.reacted, icon: "users",
      onPress: popover({ title: words.reacted, draw: () => named.map(r =>
        sentence(["{kind}：{who}", "{kind}: {who}"], { kind: r.label, who: asWritten(r.title) })) }),
    }] : [];
  },
});
