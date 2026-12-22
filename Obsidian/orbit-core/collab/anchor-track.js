"use strict";

const { finish, versionSteps } = require("./version-map");
const { placeSteps, watchBroken, levelOf, bare, passageKey } = require("./passage-place");

const TRACK_RULES = Object.freeze({
  C1: "Edits outside the passage shift it.",
  C2: "Edits inside the passage keep it: it goes where its characters go.",
  C3: "A followed structure grows or shrinks with its block.",
  C4: "A passage that moved is followed to the one place that proves to be it.",
  C5: "A renamed or moved note is followed through renames.",
  C6: "A text block changing among paragraph, list item and quote stays followed.",
  C7: "A rewritten text selection widens to its enclosing block.",
  E1: "The passage was removed, replaced without a partner, or stands in several equal places.",
  E2: "The structure was broken; its lines remain watched.",
  E3: "The note was deleted.",
  E4: "History is unreadable; matcher fallback applies.",
  R1: "After an end, one place is certain again when compared with the last certain version.",
  R2: "A broken structure is repaired around its watched lines.",
  R3: "A deleted note returns with its last followed text in one place.",
});
const TRAIL_MAX = 200;

function startState({ base, kind, mode }) {
  const text = String(base?.text ?? ""), from = Math.max(0, base?.from ?? 0), to = Math.min(text.length, base?.to ?? 0), quote = text.slice(from, to), id = base?.id ?? "";
  return {
    mode: mode === "structure" ? "structure" : "text", kind, from, to, state: "unchanged",
    ended: null, watch: null, widened: false, original: quote, last: { text: quote, version: id }, version: id, trail: [],
  };
}

const sameOriginal = (s, passage) => (s.originalKey ? passageKey(passage) === s.originalKey : passage === s.original || bare(passage) === bare(s.original));

function createTracker({ base, certain = null, kind = "paragraph", mode = "text", resume = null } = {}) {
  const s = resume ? { ...resume, trail: [...(resume.trail || [])] } : startState({ base, kind, mode });
  let text = resume && base?.text === null ? null : String(base?.text ?? ""), sure = s.ended ? certain?.text ?? null : text;
  const note = (id, rule, extra = {}) => { s.trail.push({ version: id, rule, ...extra }); if (s.trail.length > TRAIL_MAX) s.trail.splice(0, s.trail.length - TRAIL_MAX); };
  const choice = () => ({ kind: s.mode === "structure" ? s.kind : null, titled: s.widened });
  const end = (id, rule, reason, watch = null) => {
    if (s.ended && (s.ended.rule !== "E2" || rule === "E2")) return;
    if (!s.ended) s.last = { text: text.slice(s.from, s.to), version: s.version };
    s.ended = { rule, version: id, reason }; s.state = "ended"; s.watch = watch; note(id, rule, { reason });
  };
  const take = (id, rule, { from, to, kind: as }) => { Object.assign(s, { from, to, ended: null, watch: null, state: "followed" }, as ? { kind: as } : {}); note(id, rule); };
  function* step(map, id) {
    const place = yield* placeSteps(map, s, choice());
    if (place.reason === "broken") return end(id, "E2", "broken", s.kind === "heading" ? { ...place.watch, level: levelOf(map.before, s) } : place.watch);
    if (!place.certain) return end(id, "E1", place.reason);
    if (place.rule === "C7") { note(id, "C7", { selection: text.slice(s.from, s.to).slice(0, 200) }); s.mode = "structure"; s.widened = true; }
    if (place.kind && place.kind !== place.sought) note(id, "C6");
    if (place.rule !== "C1" && place.rule !== "C7") note(id, place.rule);
    s.from = place.from; s.to = place.to; if (place.kind) s.kind = place.kind;
  }
  function* watch(map, id) {
    const seen = yield* watchBroken(map, s.watch, choice());
    if (!seen) return end(id, "E1", "removed");
    if (!seen.place) { s.watch = seen.watch; return; }
    if (seen.place.kind !== s.kind) note(id, "C6");
    take(id, "R2", seen.place);
  }
  function* recover(after, id) {
    const place = sure === null ? null : yield* placeSteps(yield* versionSteps(sure, after), s, choice());
    if (place?.certain && (place.same || s.ended.reason === "ambiguous")) take(id, s.ended.rule === "E3" ? "R3" : "R1", place);
  }
  function* advance({ id = "", text: after = null }) {
    if (after === null) end(id, "E3", "deleted");
    else if (s.ended && s.ended.rule !== "E2") yield* recover(after, id);
    else {
      const map = yield* versionSteps(text, after);
      if (map.gaps.length) yield* (s.ended ? watch : step)(map, id);
    }
    text = after; s.version = id;
    if (!s.ended) sure = after;
  }
  return {
    advance,
    take(version) { finish(advance(version)); },
    result() {
      const passage = text === null ? "" : text.slice(s.from, s.to), checkpoint = { ...s, trail: s.trail.slice(-TRAIL_MAX) };
      if (s.ended) return {
        state: "ended", rule: s.ended.rule, reason: s.ended.reason, endedAt: s.ended.version, from: null, to: null,
        kind: s.kind, widened: s.widened, last: s.last, changed: true, trail: s.trail, version: s.version, checkpoint,
      };
      const unchanged = sameOriginal(s, passage), state = unchanged ? "unchanged" : "followed", last = { text: passage, version: s.version };
      return {
        state, rule: s.trail.length ? s.trail[s.trail.length - 1].rule : "C1", reason: "", endedAt: null, from: s.from, to: s.to,
        kind: s.kind, widened: s.widened, last, changed: !unchanged, trail: s.trail, version: s.version, checkpoint: { ...checkpoint, state, last },
      };
    },
  };
}

function trackAnchor({ versions = [], ...start } = {}) {
  const tracker = createTracker(start);
  for (const version of versions) tracker.take(version);
  return tracker.result();
}

module.exports = { TRACK_RULES, createTracker, trackAnchor, passageKey };
