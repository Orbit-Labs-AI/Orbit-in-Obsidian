import { act, type Step } from "../../contracts/detail.ts";
import { pagePrivacy, registeredFiles, type FileRegister } from "../../contracts/document.ts";
import { limits, type Found, type WaitingSource } from "../../contracts/inbox.ts";
import { approveReview, evaluateReview, reviewKeyOf, reviewStates, reviews, versionOf, type Review, type ReviewKey } from "../../contracts/review.ts";
import { files, type Context, type Eye } from "../../kernel/index.ts";
import { canonicalFileKey, evaluateMerged, mergeReviews, noteTitle } from "./state.ts";

const clip = (raw: string, most: number): string => {
  const clean = raw.replace(/\s+/g, " ").trim();
  const chars = Array.from(clean);
  return chars.length > most ? chars.slice(0, most - 1).join("") + "…" : clean;
};

export function waitingReviews(context: Context, getRegister: () => Promise<FileRegister | undefined>): WaitingSource {
  return {
    async read(look: Eye) {
      const register = await getRegister();
      const vault = context.use(files);
      for (const _ of look.all(registeredFiles)) break;
      const grouped = new Map<string, Review[]>();
      for (const row of look.all(reviews)) {
        const canonical = row.file ? canonicalFileKey(register, row.file) : row.review;
        const bucket = grouped.get(canonical);
        if (bucket) bucket.push(row); else grouped.set(canonical, [row]);
      }
      const solo = context.workspace.kind === "solo";
      const entries: Found[] = [];
      for (const group of grouped.values()) {
        const fileKey = group[0]!.file ? canonicalFileKey(register, group[0]!.file) : null;
        if (!fileKey) continue;
        const preferred = reviewKeyOf(fileKey);
        group.sort((a, b) => a.review === preferred ? -1 : b.review === preferred ? 1 : a.review.localeCompare(b.review));
        const merged = mergeReviews(group)!;
        const about = register?.about(fileKey);
        if (about?.is !== "here") continue;
        const path = about.path;
        const baseEv = evaluateMerged(merged, null);
        let currentVersion: string | null = null;
        if (baseEv.approvedVersion || baseEv.others.length > 0) {
          const info = vault.get(path);
          if (info && !info.folder) currentVersion = versionOf(await vault.read(path));
        }
        const ev = currentVersion ? evaluateMerged(merged, currentVersion) : baseEv;
        if (!ev.waiting) continue;
        const key = merged.primary.review;
        const req = ev.latestRequest;
        const line = ev.state === "changed" ? context.say(reviewStates.changed) : ev.note ? clip(ev.note, limits.line) : null;
        entries.push({
          entry: `review/${key}`,
          round: ev.state === "changed" ? `${ev.round}:${currentVersion ?? ""}` : `${ev.round}:${req?.id ?? ev.state}`,
          kind: "review",
          item: key,
          title: clip(noteTitle(path, key), limits.title),
          line,
          where: clip(path, limits.title),
          since: ev.since,
          due: null,
          from: req && (req.agent || !solo) ? { person: req.by, agent: req.agent } : null,
          revision: merged.primary.$.revision,
          private: Boolean(merged.primary.$.private) || (about.private !== undefined ? about.private : pagePrivacy(context.workspace, path) !== "shared"),
        });
      }
      return { entries };
    },
    steps(one, stay): readonly Step[] {
      const key = one.item as ReviewKey;
      const row = stay.get(reviews, key);
      if (!row) return [];
      const ev = evaluateReview(row, null);
      if (ev.holding) return [];
      return [{
        id: "approve",
        icon: "check",
        name: approveReview.name,
        after: { zh: "已通过当前版本", en: "Approved this version" },
        item: { key, title: one.title, revision: row.$.revision },
        act: () => act(approveReview, { review: key }, []),
      }];
    },
  };
}
