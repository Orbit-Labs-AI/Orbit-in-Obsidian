import { enoughApprovals, type Enough, type ReviewSeat, type ReviewTeam } from "../../contracts/review.ts";
import type { Context, Day } from "../../kernel/index.ts";
import { parse } from "../../shared/markdown/parser.ts";
import { readYaml } from "../../shared/markdown/yaml.ts";
import { localDay } from "../../shared/day.ts";
import { teamOf, type Held } from "./rights.ts";
import { refuse } from "./state.ts";

export interface Member {
  readonly key: string;
  readonly name: string;
  readonly ids: readonly string[];
  readonly also: readonly string[];
  readonly left: boolean;
  readonly maintains?: boolean;
  readonly groups?: readonly string[];
}

export type Roster = () => readonly Member[] | undefined;
export interface ReviewGroup { readonly key: string; readonly name: string; readonly members: readonly string[] }
export interface ReviewExtras {
  readonly groups?: () => readonly ReviewGroup[] | undefined;
  readonly maintains?: (person: string) => boolean | null | undefined;
}

export class Reviewers {
  readonly #context: Context;
  readonly #members: Roster;
  readonly #extras: ReviewExtras;
  constructor(context: Context, members: Roster, extras: ReviewExtras = {}) {
    this.#context = context;
    this.#members = members;
    this.#extras = extras;
  }
  groups(): readonly ReviewGroup[] | undefined {
    const given = this.#extras.groups?.();
    if (given) return given;
    const members = this.#members();
    if (members === undefined) return undefined;
    const keys = [...new Set(members.flatMap(one => one.groups ?? []))];
    return keys.map(key => ({ key, name: key, members: members.filter(one => one.groups?.includes(key)).map(one => one.key) }));
  }
  group(id: string): ReviewGroup | undefined {
    return this.groups()?.find(one => one.key === id);
  }
  qualified(seat: ReviewSeat): readonly string[] {
    const members = this.#members();
    if (members === undefined) return [];
    const result = new Set<string>();
    for (const id of seat.people) {
      const found = members.find(one => one.key === id || one.ids.includes(id));
      if (found && !found.left) result.add(found.key);
    }
    const group = seat.group ? this.group(seat.group) : undefined;
    if (group) for (const one of group.members) { const found = members.find(member => member.key === one || member.ids.includes(one)); if (found && !found.left) result.add(found.key); }
    if (seat.maintainers) for (const one of members) if (!one.left && (one.maintains === true || this.#extras.maintains?.(one.key) === true)) result.add(one.key);
    return [...result];
  }
  maintains(person: string): boolean {
    return person === this.#context.me && this.#context.role() === "maintainer";
  }
  get minimum(): Enough { return this.#context.setting(enoughApprovals); }
  enough(wanted: Enough | undefined, previous?: Enough): Enough {
    if (this.minimum === "every") {
      if (wanted === "one") refuse("too-loose");
      return "every";
    }
    return wanted ?? previous ?? "one";
  }
  day(wanted: Day | null | undefined, previous: Day | null): Day | null {
    if (wanted && wanted !== previous && wanted < localDay(this.#context.now())) refuse("past-due");
    return wanted === undefined ? previous : wanted;
  }
  people(ids: readonly string[]): string[] {
    if (!ids.length) return [];
    const members = this.#members();
    if (!members) refuse("members-unavailable");
    return [...new Set(ids.map(id => {
      const found = members.find(one => one.key === id || one.ids.includes(id));
      if (!found || found.left) refuse("unknown-person");
      return found.key;
    }))];
  }
  suggested(raw: string): readonly string[] {
    const head = parse(raw).properties;
    if (!head) return [];
    const result = readYaml(raw.slice(head.body.from, head.body.to));
    if (!result.ok) return [];
    const reviewer = result.values.Reviewer;
    const names = Array.isArray(reviewer) ? reviewer : [reviewer];
    const members = this.#members();
    if (!members) return [];
    const found = new Set<string>();
    const key = (name: string) => name.normalize("NFC").trim().replace(/^@/, "").toLowerCase();
    for (const name of names) {
      if (typeof name !== "string") continue;
      const link = /^\[\[([^|#\]]+)(?:[|#][^\]]*)?\]\]$/.exec(name.trim());
      const wanted = key(link ? link[1]!.split("/").at(-1)!.replace(/\.md$/i, "") : name);
      if (!wanted) continue;
      const matches = members.filter(one => !one.left && [one.key, one.name, ...one.ids, ...one.also].some(id => key(id) === wanted));
      if (matches.length === 1) found.add(matches[0]!.key);
    }
    return [...found];
  }

  team(held: Held): ReviewTeam {
    const members = this.#members();
    if (!members) return { ...teamOf(held), enough: this.enough(undefined, held.enough), qualified: () => [] };
    const map = new Map(members.flatMap(one => [one.key, ...one.ids].map(id => [id, one] as const)));
    const left = (id: string) => map.get(id)?.left ?? true;
    const team = teamOf(held, left);
    const asker = team.asker && left(team.asker) ? members.find(one => !one.left && one.maintains)?.key ?? null : team.asker;
    return { ...team, author: team.asker, asker, enough: this.enough(undefined, held.enough), qualified: seat => this.qualified(seat) };
  }
}
