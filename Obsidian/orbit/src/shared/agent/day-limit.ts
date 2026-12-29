import { localDay } from "../day.ts";

interface Received {
  readonly from?: { readonly person: string } | null;
  readonly $: { readonly made: { readonly at?: string } };
}

export function remoteOnDay(rows: Iterable<Received>, me: string, day: string): number {
  let received = 0;
  for (const row of rows) if (row.from && row.from.person !== me && (!row.$.made.at || localDay(Date.parse(row.$.made.at)) === day)) received++;
  return received;
}

export function overDayLimit(rows: Iterable<Received>, me: string, from: string | null | undefined, day: string, limit: number): boolean {
  return !!from && from !== me && remoteOnDay(rows, me, day) >= limit;
}
