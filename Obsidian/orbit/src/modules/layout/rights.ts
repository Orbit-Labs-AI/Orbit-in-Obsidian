import { recordAccess, type MayChange } from "../../contracts/access.ts";
import { madeBy } from "../../shared/held.ts";
import type { startupConfig, tabHandoff, teamTemplate } from "../../contracts/layout.ts";

export const personStartupKey = (personId: string) => `person:${personId}`;
export const handoffKey = (personId: string, deviceId: string) => `${personId}--${deviceId}`;

export const mayChangeStartup: MayChange<typeof startupConfig> = (change, by) =>
  recordAccess(change.key === "team" ? by.maintains : change.key === personStartupKey(by.person));

export const mayChangeHandoff: MayChange<typeof tabHandoff> = (change, by) => {
  const row = change.is === "create" ? change.set : change.before;
  return recordAccess(change.key === handoffKey(by.person, by.device) && row.person === by.person && row.device === by.device
    && (change.is === "create" || madeBy(change.before.$.made, by) && change.before.$.made.device === by.device)
    && (change.is !== "change" || change.field !== "person" && change.field !== "device" || change.new === change.old));
};

export const mayChangeTemplate: MayChange<typeof teamTemplate> = (change, by) =>
  recordAccess(by.maintains && (change.is === "create" ? change.set.publishedBy === by.person
    : change.is !== "change" || change.field !== "publishedBy" || change.new === by.person));
