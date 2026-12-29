import { act, openItem, type Step } from "../../contracts/detail.ts";
import { pagePrivacy } from "../../contracts/document.ts";
import { limits, type Found, type WaitingSource } from "../../contracts/inbox.ts";
import { archiveFolder, inArchive } from "../../contracts/lifecycle.ts";
import { approveReview, openReview, reviews, type ReviewKey } from "../../contracts/review.ts";
import { digest, type Context, type Day, type Eye } from "../../kernel/index.ts";
import { addDays, localDay } from "../../shared/day.ts";
import { beginningOf } from "../../shared/due.ts";
import { fill } from "../../ui/words.ts";
import type { Names } from "./names.ts";
import { standingOf, type ReviewNow, type Reviews } from "./read.ts";
import { shownHere } from "./state.ts";
import { offeredOf, type Offering } from "./steps.ts";
import { toldOf, type Looker, type Told } from "./told.ts";

const FIVE_MINUTES = 5 * 60 * 1_000;

const clip = (raw: string, most: number): string => {
  const chars = Array.from(raw.replace(/\s+/g, " ").trim());
  return chars.length > most ? chars.slice(0, most - 1).join("") + "…" : chars.join("");
};

const settleWords = { zh: "选择由谁审阅", en: "Choose who reviews it" };

interface ListedRow { readonly version: string; readonly offering: Offering }

const said = (context: Context, told: Told | null): string | null => {
  if (!told) return null;
  const [zh, en] = fill([told.words.zh, told.words.en], told.with);
  return context.say({ zh, en });
};

const withNote = (told: string | null, note: string): string | null => told && note.trim() ? `${told} ${note}` : told;

/** Whoever gave the review back in this round and has not been asked again since. */
function givenBackBy(one: ReviewNow): readonly string[] {
  const last = new Map<string, (typeof one.held.requests)[number]>();
  for (const request of one.held.requests) {
    if (request.kind !== "give-back" || request.round !== one.round) continue;
    const before = last.get(request.by);
    if (!before || request.at >= before.at) last.set(request.by, request);
  }
  return [...last.values()].filter(request => !one.held.asked.includes(request.by)).map(request => request.id).sort();
}

export function waitingReviews(context: Context, reads: Reviews, names: Names): WaitingSource {
  const listed = new Map<ReviewKey, ListedRow>(), paths = new Map<ReviewKey, string>();
  const lookerOf = (me: string, solo: boolean): Looker => ({
    me, solo, today: localDay(context.now()) as Day, nameOf: person => names.of(person), agentOf: (person, agent) => names.of(person, agent),
  });
  const offeringOf = (one: ReviewNow): Offering => ({
    state: one.state, can: one.can, turn: one.turn, enough: one.enough, people: standingOf(one).people, review: one.review, currentVersion: one.version,
  });
  return {
    async read(look: Eye) {
      const { solo } = reads, me = look.by.person, now = context.now(), today = localDay(now) as Day, looker = lookerOf(me, solo);
      const local = !look.by.agent && me === context.me, archive = context.setting(archiveFolder), entries: Found[] = [];
      const register = await reads.register();
      if (local) listed.clear();
      paths.clear();
      let next = Infinity;
      const later = (at: number) => { if (at > now) next = Math.min(next, at); };
      for (const one of await reads.all(look)) {
        if (one.fileState !== "here" || !one.path || !one.version) continue;
        const about = register?.about(one.file, look);
        if (inArchive(one.path, archive)) continue;
        const row = look.get(reviews, one.review);
        const filePrivate = about && about.is !== "unknown" && about.private !== undefined ? about.private : pagePrivacy(context.workspace, one.path) !== "shared";
        const isPrivate = !row || Boolean(row.$.private) || filePrivate;
        const { review, round, state, turn, people, due, version } = one, standing: Parameters<typeof toldOf>[0] = {
          state, people: standingOf(one).people, turn, askedBy: one.askedBy, due, approvedVersion: one.approvedVersion, reason: one.reason,
        };
        paths.set(review, one.path);
        if (local) listed.set(review, { version, offering: offeringOf(one) });
        const push = (kind: Found["kind"], entryRound: string, line: string | null, from: Found["from"]) => {
          entries.push({
            entry: `review/${review}`, round: entryRound, kind, item: review, title: clip(one.title, limits.title), line: line && clip(line, limits.line),
            where: clip(one.path!, limits.title), since: one.since, due, from,
            revision: one.revision.length <= 1_600 ? one.revision : null, private: isPrivate,
          });
        };
        const fromAsker = one.askedBy && (!solo || one.askedBy.agent) ? { person: one.askedBy.person, agent: one.askedBy.agent } : null;
        if (due) later(Date.parse(beginningOf(addDays(today, 1))));
        const askedMe = solo || (turn.includes(me) && people.some(p => p.person === me && (p.is === "waiting" || p.is === "changed")));
        const nobodyLeft = !turn.some(p => people.some(q => q.person === p && q.is !== "left"));
        const backs = givenBackBy(one);
        if (state === "sent-back") {
          if (solo || turn.includes(me)) {
            const sender = people.find(p => p.is === "sent-back")?.person ?? null;
            push("revise", `${round}:revise:${one.holding?.id ?? one.latestRequest?.id ?? ""}`, said(context, toldOf(standing, looker)),
              !solo && sender ? { person: sender, agent: null } : null);
          }
        } else if (state === "waiting" || state === "revised") {
          if (askedMe) push("review", `${round}:ask:${digest(JSON.stringify([...one.held.asked].sort()))}`, withNote(said(context, toldOf(standing, looker)), one.note), fromAsker);
          else if (!solo && ((one.askedBy?.person === me && (nobodyLeft || backs.length > 0)) || (nobodyLeft && turn.includes(me)))) {
            push("settle", `${round}:settle:${digest(JSON.stringify(backs.length ? backs : ["nobody"]))}`, context.say(settleWords), fromAsker);
          }
        } else if (state === "changed") {
          const changedAt = about?.is === "here" && about.file.changed > 0 ? about.file.changed : now, at = changedAt + FIVE_MINUTES;
          if (now < at) later(at);
          else if (solo || turn.includes(me)) push("review", `${round}:lapsed:${one.holding?.id ?? "approval"}`, said(context, toldOf(standing, looker)), fromAsker);
        }
      }
      return { entries, next: Number.isFinite(next) ? new Date(next).toISOString() : null };
    },
    opens(one) {
      const path = paths.get(one.item as ReviewKey);
      return path && !one.private ? act(openReview, { path }, []) : act(openItem, { item: one.item }, []);
    },
    steps({ item, title }, stay): readonly Step[] {
      const key = item as ReviewKey, row = stay.get(reviews, key), listedRow = listed.get(key);
      if (!row || !listedRow || !row.file || stay.by.agent || stay.by.person !== context.me || !stay.may(approveReview).yes) return [];
      if (!shownHere(stay, row.file, listedRow.version)) return [];
      const { steps } = offeredOf(listedRow.offering, { key, title, revision: row.$.revision }, lookerOf(stay.me, stay.workspace.kind === "solo"), by => stay.may(by).yes);
      return steps.filter(step => step.id === "approve");
    },
  };
}
