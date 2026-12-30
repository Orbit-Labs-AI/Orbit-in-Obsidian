import { copyPart } from "./copy.ts";
import { editPart } from "./edit.ts";
import type { CommentPart, PartGround, PartOf } from "./part.ts";
import { reactionPart } from "./reaction.ts";
import { removePart } from "./remove.ts";

const commentParts: readonly PartOf[] = [copyPart, editPart, reactionPart, removePart];

export const partsOf = (ground: PartGround): readonly CommentPart[] =>
  commentParts.map(part => part(ground));
