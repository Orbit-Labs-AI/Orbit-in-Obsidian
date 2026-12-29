import { copyPart } from "./copy.ts";
import type { CommentPart, PartOf, ThreadGround } from "./part.ts";
import { removePart } from "./remove.ts";

export const commentParts: readonly PartOf[] = [
  copyPart,
  removePart,
];

export const partsOf = (ground: ThreadGround): readonly CommentPart[] =>
  commentParts.map(part => part(ground));
