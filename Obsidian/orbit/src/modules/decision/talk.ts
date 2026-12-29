import { ownerOf } from "./poll.ts";
import { talkAbout } from "../../contracts/comment-items.ts";
import { decisions } from "../../contracts/decision.ts";

export const talk = talkAbout(decisions, (row, { by }) => {
  return {
    is: "open", private: row.$.private,
    resolveAll: !by.agent && ownerOf(row) === by.person,
  };
});
