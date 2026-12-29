import { copyLink } from "../../../contracts/detail.ts";
import { toast } from "../../../ui/index.ts";
import { words } from "../window/words.ts";
import type { PartOf } from "./part.ts";

export const copyPart: PartOf = ({ stay, host, ground, thread, pressed, attempt }) => ({
  acts(one) {
    const link = { item: thread.value.on, at: `comments/${one.comment}` };
    return [
      ...!link.item.startsWith("file:") && stay.may(copyLink, link).yes ? [{
        id: "copy-link",
        icon: "link",
        label: words.copyLink,
        onPress: ({ event }: { readonly event: unknown }) => { void attempt(() => stay.call(copyLink, link, { press: pressed(event) })); },
      }] : [],
      {
        id: "copy",
        icon: "copy",
        label: words.copy,
        onPress: () => {
          void host.home.win.peek().navigator.clipboard?.writeText(one.said.text).catch(() => {});
          toast(ground, { key: "comment-copy:" + one.comment, text: words.copied });
        },
      },
    ];
  },
});
