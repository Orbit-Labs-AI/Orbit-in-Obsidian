import { enoughApprovals, type Enough, type ReviewTeam } from "../../contracts/review.ts";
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
}

export type Roster = () => readonly Member[] | undefined;

export class Reviewers {
  readonly #context: Context;
  readonly #members: Roster;
  constructor(context: Context, members: Roster) {
    this.#context = context;
    this.#members = members;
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
    if (!members) return { ...teamOf(held), enough: this.enough(undefined, held.enough) };
    const map = new Map(members.flatMap(one => [one.key, ...one.ids].map(id => [id, one] as const)));
    const left = (id: string) => map.get(id)?.left ?? true;
    const team = teamOf(held, left);
    const asker = team.asker && left(team.asker) ? members.find(one => !one.left && one.maintains)?.key ?? null : team.asker;
    return { ...team, author: team.asker, asker, enough: this.enough(undefined, held.enough) };
  }
}
