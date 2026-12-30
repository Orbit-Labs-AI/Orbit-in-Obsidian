import { comments, reactTo, type Comment } from "../../../contracts/comment.ts";
import { isCreditedTo } from "../../../shared/record-credit.ts";
import { asWritten, h, Icon, popover, sentence } from "../../../ui/index.ts";
import { reactionsOf } from "../read/match.ts";
import { myIdsFor, resolveIdentity } from "../rules.ts";
import { words } from "../window/words.ts";
import type { PartOf } from "./part.ts";

const kinds = [{ is: "like", icon: "thumbs-up" }, { is: "dislike", icon: "thumbs-down" }] as const;

/** What somebody has given stands as a sign beside who and when; what nobody has given yet is one of the entry's acts. */
export const reactionPart: PartOf = at => {
  const seenOn = (row: Comment) => {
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
    return kinds.map(({ is, icon }) => {
      const chosen = seen.filter(mark => mark.is === is), pressed = chosen.some(mark => mine.has(mark.person));
      return {
        is, icon, count: chosen.length, pressed,
        who: solo ? null : chosen.map(mark => names.get(mark.person)).join(at.host.language.value === "zh" ? "、" : ", "),
        toggle: () => at.attempt(() => stay.call(reactTo,
          { comment: row.comment, reaction: pressed ? null : is }, { expect: row.$.revision })),
      };
    });
  };
  return {
    reactions: row => seenOn(row).filter(({ count }) => count > 0).map(({ is, icon, count, pressed, who, toggle }) => ({
      id: is, label: words[is], mark: h(Icon, { name: icon }), mine: pressed,
      ...who !== null && { count, title: who },
      ...!at.closed.value && { onToggle: toggle },
    })),
    acts(row) {
      const seen = seenOn(row), named = seen.flatMap(({ is, count, who }) => count && who ? [{ kind: words[is], who }] : []);
      return [
        ...at.closed.value ? [] : seen.filter(({ count }) => !count).map(({ is, icon, toggle }) => ({ id: is, icon, label: words[is], onPress: toggle })),
        ...named.length ? [{
          id: "who-reacted", icon: "users", label: words.reacted,
          onPress: popover({ title: words.reacted, draw: () => named.map(({ kind, who }) =>
            sentence(["{kind}：{who}", "{kind}: {who}"], { kind, who: asWritten(who) })) }),
        }] : [],
      ];
    },
  };
};
