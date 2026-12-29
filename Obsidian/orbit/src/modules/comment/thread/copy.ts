import { toast } from "../../../ui/index.ts";
import { words } from "../window/words.ts";
import type { PartOf } from "./part.ts";

export const copyPart: PartOf = ({ host, ground }) => ({
  acts(one) {
    return [{
      id: "copy",
      icon: "copy",
      label: words.copy,
      onPress: () => {
        void host.home.win.peek().navigator.clipboard?.writeText(one.said.text).catch(() => {});
        toast(ground, { key: "comment-copy:" + one.comment, text: words.copied });
      },
    }];
  },
});
