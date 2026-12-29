import { act, type PartCode } from "../../../contracts/detail.ts";
import { mentionLinks, unlinkMention } from "../../../contracts/mention.ts";

export const mentionPart: PartCode = {
  rows(item, stay, show) {
    return stay.live(mentionLinks, { where: row => row.task === item }, rows => show(rows.map(row => ({
      key: row.link,
      title: row.words,
      ...row.person === stay.me && { remove: {
        name: unlinkMention.name, act: act(unlinkMention, { link: row.link }, [row.$.revision]),
      } },
    }))));
  },
};
