import { openSettings } from "../../contracts/config.ts";
import { beginTeam } from "../../contracts/guard-team.ts";
import { update as updateIdentity } from "../../contracts/identity.ts";
import { join as joinTeam } from "../../contracts/identity-team.ts";
import { gitCarries } from "../../contracts/sync.ts";
import { updateSettings, type Orbit } from "../../kernel/index.ts";
import { random } from "./device.ts";
import type { Local } from "./local.ts";

export const PENDING_FOUND_KEY = "guard/pending-found";
export const FOUND_TICKET_TTL = 5 * 60_000;

export interface PendingFoundTicket {
  readonly called: string;
  readonly folder: string;
  readonly enableGitSync: boolean;
}

interface StoredFoundTicket extends PendingFoundTicket {
  readonly token: string;
  readonly at: number;
}

export interface FoundTicketStore {
  token: string | null;
}

export function createFoundTicketStore(): FoundTicketStore {
  return { token: null };
}

export async function saveFoundTicket(
  local: Local,
  store: FoundTicketStore,
  ticket: PendingFoundTicket & { readonly now: number },
): Promise<void> {
  const token = random(32);
  const stored: StoredFoundTicket = {
    token,
    at: ticket.now,
    called: ticket.called,
    folder: ticket.folder,
    enableGitSync: ticket.enableGitSync,
  };
  store.token = token;
  await local.write(new Map([[PENDING_FOUND_KEY, stored]]));
}

export async function duringFounding(set: (on: boolean) => void, work: () => Promise<void>): Promise<void> {
  set(true);
  try { await work(); }
  catch (error) { set(false); throw error; }
}

export async function clearFoundTicket(local: Local, store: FoundTicketStore): Promise<void> {
  store.token = null;
  await local.write(new Map(), [PENDING_FOUND_KEY]);
}

function validStored(value: unknown): value is StoredFoundTicket {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return typeof record.token === "string"
    && record.token.length >= 16
    && typeof record.at === "number"
    && Number.isFinite(record.at)
    && typeof record.called === "string"
    && typeof record.folder === "string"
    && typeof record.enableGitSync === "boolean";
}

export async function consumeFoundTicket(
  local: Local,
  store: FoundTicketStore,
  now: number,
): Promise<PendingFoundTicket | null> {
  const expected = store.token;
  store.token = null;
  const saved = (await local.read([PENDING_FOUND_KEY])).get(PENDING_FOUND_KEY);
  if (saved !== undefined) await local.write(new Map(), [PENDING_FOUND_KEY]);
  if (!expected || !validStored(saved) || saved.token !== expected) return null;
  const age = now - saved.at;
  if (age < 0 || age > FOUND_TICKET_TTL) return null;
  return {
    called: saved.called,
    folder: saved.folder,
    enableGitSync: saved.enableGitSync,
  };
}

export async function completePendingFound(
  orbit: Orbit,
  ticket: PendingFoundTicket,
  signal?: AbortSignal,
): Promise<{ gitSyncEnabled: boolean; named: boolean; began: boolean }> {
  let gitSyncEnabled = false, named = false, began = false;
  const run = async (fn: () => PromiseLike<unknown>) => {
    if (signal?.aborted) return false;
    try { await fn(); return true; }
    catch { return false; }
  };
  if (ticket.enableGitSync) {
    gitSyncEnabled = await run(() => orbit.me.call(
      updateSettings,
      { for: "device", set: { [gitCarries.id]: true } },
      { press: orbit.press(), ...(signal && { signal }) },
    ));
  }
  await run(() => orbit.still());
  began = await run(() => orbit.me.call(
    beginTeam,
    { folder: ticket.folder },
    { press: orbit.press(), ...(signal && { signal }) },
  ));
  const called = ticket.called.trim().slice(0, 80);
  if (called) {
    const updated = await run(() => orbit.me.call(
      updateIdentity,
      { called },
      { press: orbit.press(), ...(signal && { signal }) },
    ));
    const joined = await run(() => orbit.me.call(
      joinTeam,
      { name: called },
      { press: orbit.press(), ...(signal && { signal }) },
    ));
    named = updated || joined;
  }
  await run(() => orbit.me.call(openSettings, { page: "team" }, signal ? { signal } : undefined));
  return { gitSyncEnabled, named, began };
}
