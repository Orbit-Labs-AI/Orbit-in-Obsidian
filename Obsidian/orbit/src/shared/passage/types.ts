export type FileKey = `file:${string}`;

export interface PassageSpan {
  readonly from: number;
  readonly to: number;
}

export interface PassageLocation<TBlock extends PassageBlock = PassageBlock> extends PassageSpan {
  readonly parent: TBlock | null;
  readonly index: number;
}

export interface PassageBlock {
  readonly kind: string;
  readonly children: readonly PassageBlock[];
  readonly level?: number;
}

export interface PassageTree<TBlock extends PassageBlock = PassageBlock> {
  readonly text: string;
  locate(block: TBlock): PassageLocation<TBlock>;
  blocks(from?: number, to?: number): Iterable<TBlock>;
}

export interface Spot<TBlock extends PassageBlock = PassageBlock> {
  readonly blocks: readonly [TBlock, ...TBlock[]];
  readonly section: boolean;
  readonly words: PassageSpan | null;
  readonly core?: PassageSpan;
}

export type How = "edits" | "id" | "text" | "neighbours";

export type Found<TBlock extends PassageBlock = PassageBlock> =
  | { readonly state: "same" | "changed"; readonly at: Spot<TBlock>; readonly by: How }
  | { readonly state: "unsure"; readonly candidates: readonly [Spot<TBlock>, ...Spot<TBlock>[]] }
  | { readonly state: "gone"; readonly near: TBlock | null };

export interface EditStep {
  mapPos(at: number, side?: number): number;
  readonly invertedDesc: EditStep;
}

export interface Moves {
  readonly steps: readonly EditStep[];
  span(span: PassageSpan): PassageSpan | null;
  back(span: PassageSpan): PassageSpan | null;
  instead(span: PassageSpan): PassageSpan | null;
  at(position: number, side: 1 | -1): number;
}

export interface PassageLocator<
  TBlock extends PassageBlock = PassageBlock,
  TTree extends PassageTree<TBlock> = PassageTree<TBlock>,
  TPlace extends string = string,
> {
  placeOf(tree: TTree, file: FileKey, spot: Spot<TBlock> | null): TPlace;
  find(tree: TTree, place: TPlace, isSource?: boolean): Found<TBlock>;
  follow(before: TTree, after: TTree, spot: Spot<TBlock>, moves: Moves | null): Found<TBlock>;
  spanOf(tree: TTree, spot: Spot<TBlock>): PassageSpan;
  spotOf(blocks: readonly TBlock[], section?: boolean, words?: PassageSpan | null): Spot<TBlock>;
}

export interface PassageDigest {
  short(text: string): string;
  full(text: string): string;
}

export interface PassagePorts<
  TBlock extends PassageBlock = PassageBlock,
  TTree extends PassageTree<TBlock> = PassageTree<TBlock>,
  TPlace extends string = string,
> extends PassageLocator<TBlock, TTree, TPlace> {
  readonly digest: PassageDigest;
}

export interface Evidence<TPlace extends string = string, TVersion extends string = string> {
  readonly version: TVersion;
  readonly place: TPlace;
  readonly around: TPlace | null;
  readonly span: PassageSpan | null;
  readonly words: string;
  readonly end: string;
  readonly length: number;
  readonly before: string;
  readonly after: string;
  readonly headings: readonly string[];
  readonly sum: string;
  readonly rest: string;
}

export interface Step<TPlace extends string = string, TVersion extends string = string> {
  readonly of: string;
  readonly version: TVersion;
  readonly place: TPlace;
  readonly around: TPlace | null;
  readonly span: PassageSpan | null;
  readonly blocks: string;
  readonly sure: boolean;
}

export interface Old {
  readonly text: string;
  readonly from: number;
  readonly to: number;
  readonly length: number;
  readonly quote: string;
  readonly before: string;
  readonly after: string;
}

export type Choice<TPlace extends string = string, TVersion extends string = string> =
  | { readonly is: "evidence"; readonly evidence: Evidence<TPlace, TVersion> }
  | { readonly is: "original" };

export interface Kept<TPlace extends string = string, TVersion extends string = string> {
  readonly read: Evidence<TPlace, TVersion> | null;
  readonly old: Old | null;
  readonly chosen: Evidence<TPlace, TVersion> | null;
  readonly others: readonly Choice<TPlace, TVersion>[];
  readonly step: Step<TPlace, TVersion> | null;
  readonly seen: Step<TPlace, TVersion> | null;
}

export type Standing<TBlock extends PassageBlock = PassageBlock> =
  | { readonly is: "here"; readonly at: Spot<TBlock> | null; readonly words: "same" | "changed"; readonly around: "same" | "changed"; readonly proven: boolean }
  | { readonly is: "rewritten"; readonly at: Spot<TBlock> }
  | { readonly is: "unsure"; readonly among: readonly Spot<TBlock>[]; readonly why: "alike" | "two-choices" | "disagree" }
  | { readonly is: "gone"; readonly near: TBlock | null };

export interface StandOptions {
  readonly sameFile?: (placeFile: FileKey) => boolean;
}

declare const provenTarget: unique symbol;

export interface Target<TPlace extends string = string, TVersion extends string = string> {
  readonly at: TPlace;
  readonly since: TVersion;
  readonly [provenTarget]: true;
}

export interface Wanted<TVersion extends string = string> {
  readonly file: FileKey;
  readonly from: TVersion;
  readonly to: TVersion;
  readonly most: number;
}

export interface VersionTree<TTree extends PassageTree = PassageTree, TVersion extends string = string> {
  readonly version: TVersion;
  readonly tree: TTree;
  readonly more: boolean;
}

export type HistoryAnswer<TTree extends PassageTree = PassageTree, TVersion extends string = string> =
  | { readonly is: "versions"; readonly texts: readonly VersionTree<TTree, TVersion>[] }
  | { readonly is: "no-source" | "not-here-yet" | "unreadable" };

export type AskHistory<TTree extends PassageTree = PassageTree, TVersion extends string = string> = (
  wanted: readonly Wanted<TVersion>[],
) => Promise<readonly HistoryAnswer<TTree, TVersion>[]>;

export interface TrailStart<TPlace extends string = string, TVersion extends string = string> {
  readonly key: string;
  readonly file: FileKey;
  readonly from: Pick<Evidence<TPlace, TVersion>, "place" | "around" | "version" | "span">;
  readonly to: TVersion;
}

export type TrailResult<TBlock extends PassageBlock = PassageBlock, TVersion extends string = string> =
  | { readonly is: "here"; readonly at: Spot<TBlock> }
  | { readonly is: "ended"; readonly last: TVersion; readonly lost: TVersion; readonly at?: Spot<TBlock> }
  | { readonly is: "no-source" | "not-here-yet" | "unreadable" };

export interface PassageEngine<
  TBlock extends PassageBlock = PassageBlock,
  TTree extends PassageTree<TBlock> = PassageTree<TBlock>,
  TPlace extends string = string,
> {
  nameOf<TVersion extends string>(evidence: Evidence<TPlace, TVersion>): string;
  evidenceOf<TVersion extends string>(tree: TTree, file: FileKey, spot: Spot<TBlock> | null, version: TVersion): Evidence<TPlace, TVersion>;
  stepOf<TVersion extends string>(tree: TTree, file: FileKey, version: TVersion, basis: Evidence<TPlace, TVersion>, spot: Spot<TBlock>, sure: boolean): Step<TPlace, TVersion>;
  spotAt(tree: TTree, span: PassageSpan): Spot<TBlock> | null;
  stand<TVersion extends string>(tree: TTree, version: TVersion, kept: Kept<TPlace, TVersion>, options?: StandOptions): Standing<TBlock>;
  targetOf<TVersion extends string>(tree: TTree, version: TVersion, file: FileKey, standing: Standing<TBlock>): Target<TPlace, TVersion> | null;
  trail<TVersion extends string>(starts: readonly TrailStart<TPlace, TVersion>[], ask: AskHistory<TTree, TVersion>): Promise<ReadonlyMap<string, TrailResult<TBlock, TVersion>>>;
  worthSharing<TVersion extends string>(tree: TTree, version: TVersion, kept: Kept<TPlace, TVersion>, options?: StandOptions): Step<TPlace, TVersion> | null;
}
