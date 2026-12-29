import type { App } from "obsidian";
import type { Origin, Pages } from "../../kernel/index.ts";

export interface LinkMove {
  readonly from: string;
  readonly to: string;
  readonly folder?: boolean;
}

export interface LinkPosition {
  readonly start: { readonly offset: number };
  readonly end: { readonly offset: number };
}

export interface TextLinkReference {
  readonly original: string;
  readonly link?: string;
  readonly position: LinkPosition;
}

export interface PropertyLinkReference {
  readonly key: string;
  readonly original: string;
  readonly link?: string;
}

export type LinkReference = TextLinkReference | PropertyLinkReference;

export interface LinkUpdate {
  readonly reference: LinkReference;
  readonly change: string;
}

export type LinkUpdateMap = ReadonlyMap<string, readonly LinkUpdate[]>;

export type UnrepairedLinkReason = "changed" | "missing-card" | "clash" | "excluded" | "aborted" | "failed";

export interface UnrepairedLink {
  readonly path: string;
  readonly original: string;
  readonly reason: UnrepairedLinkReason;
  readonly key?: string;
  readonly card?: string;
  readonly error?: unknown;
}

export interface RepairedLink {
  readonly n?: number;
  readonly key?: string;
  readonly card?: string;
  readonly before: string;
  readonly after: string;
}

export interface RepairedNote {
  readonly path: string;
  readonly links: readonly RepairedLink[];
}

export interface UpdateLinksResult {
  readonly changed: readonly RepairedNote[];
  readonly unrepaired: readonly UnrepairedLink[];
  readonly skipped: readonly string[];
  readonly failed: readonly { readonly path: string; readonly error: unknown }[];
}

export interface LinkUpdateError extends Error {
  readonly code: "LINKS_NOT_UPDATED";
  readonly paths: readonly string[];
}

export interface ApplyLinkUpdatesOptions {
  readonly pages?: Pages | (() => Pages | undefined) | undefined;
  readonly origin?: Origin | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly notify?: boolean | undefined;
  readonly throwOnFail?: boolean | undefined;
  readonly onWarn?: ((event: string, data: Record<string, unknown>) => void) | undefined;
}

export interface UpdateLinksOptions {
  readonly notes?: readonly string[] | ReadonlySet<string> | undefined;
  readonly pages?: Pages | (() => Pages | undefined) | undefined;
  readonly origin?: Origin | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly notify?: boolean | undefined;
  readonly onWarn?: ((event: string, data: Record<string, unknown>) => void) | undefined;
}

export interface LinkGuardOptions {
  readonly pages?: Pages | (() => Pages | undefined) | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly onWarn?: ((event: string, data: Record<string, unknown>) => void) | undefined;
}

export async function applyLinkUpdates(
  _app: App,
  _updates: LinkUpdateMap,
  _options?: ApplyLinkUpdatesOptions,
): Promise<UpdateLinksResult> {
  return { changed: [], unrepaired: [], skipped: [], failed: [] };
}

export async function updateLinks(
  _app: App,
  _moves: readonly LinkMove[],
  _options?: UpdateLinksOptions,
): Promise<UpdateLinksResult> {
  return { changed: [], unrepaired: [], skipped: [], failed: [] };
}

export function installLinkGuard(_app: App, _options?: LinkGuardOptions): () => void {
  return () => {};
}
