import { talkAbout } from "../../contracts/comment-items.ts";
import { reviews } from "../../contracts/review.ts";

export const talk = talkAbout(reviews, (row, { by }) => {
  return {
    is: "open", private: row.$.private,
    resolveAll: !by.agent && (row.$.made.by?.person === by.person),
  };
});
