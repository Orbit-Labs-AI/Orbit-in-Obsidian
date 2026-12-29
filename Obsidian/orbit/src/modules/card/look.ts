import { align, cardWidth, colorScheme, dateFormat, density, mediaHeight, xCommunityNotes, xCounts, xCoverSensitive, xMedia, xPlayHere, xPreviews, xQuotes, xReplyTo } from "../../contracts/card.ts";
import type { Watch } from "../../kernel/index.ts";
import type { CardLook } from "./parts.ts";

export const lookSettings = [density, cardWidth, mediaHeight, align, colorScheme, dateFormat, xMedia, xPlayHere, xCoverSensitive, xQuotes, xPreviews, xCommunityNotes, xReplyTo, xCounts] as const;

export function cardLook(stay: Pick<Watch, "setting">): CardLook {
  return {
    density: stay.setting(density), width: stay.setting(cardWidth), mediaHeight: stay.setting(mediaHeight),
    align: stay.setting(align), colorScheme: stay.setting(colorScheme), dateFormat: stay.setting(dateFormat),
    x: {
      media: stay.setting(xMedia), playHere: stay.setting(xPlayHere), coverSensitive: stay.setting(xCoverSensitive),
      quotes: stay.setting(xQuotes), previews: stay.setting(xPreviews), communityNotes: stay.setting(xCommunityNotes),
      replyTo: stay.setting(xReplyTo), counts: stay.setting(xCounts),
    },
  };
}
