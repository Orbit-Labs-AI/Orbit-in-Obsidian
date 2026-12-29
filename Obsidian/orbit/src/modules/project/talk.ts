import { talkAbout } from "../../contracts/comment-items.ts";
import { projects } from "../../contracts/project.ts";

export const talk = talkAbout(projects, (row, { by }) => {
  return {
    is: "open", private: row.$.private,
    resolveAll: !by.agent && (row.lead === by.person),
  };
});
