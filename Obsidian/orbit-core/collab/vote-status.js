"use strict";

const { t } = require("../runtime/i18n");
const { HELD_VOTE_TEXT, voteWakeAt } = require("./decisions-tally");

function voteStatus(vote) {
  if (!vote) return { state: "unavailable", label: "Unavailable", tone: "gray" };
  if (vote.conflicted) return { state: "unavailable", label: "Conflict", tone: "red" };
  if (vote.phase === "draft") return { state: "draft", label: "Draft", tone: "gray" };
  if (vote.phase !== "voting") return { state: "closed", label: "Closed", tone: "green" };
  return vote.counting ? { state: "counting", label: "Counting", tone: "orange" } : { state: "open", label: "Voting", tone: "accent" };
}

function heldNote(vote) {
  if (!(vote?.tally?.held > 0) || vote.conflicted || vote.phase === "draft" || (vote.phase === "closed" && vote.outcome)) return null;
  return { text: t(HELD_VOTE_TEXT), tone: "orange" };
}

function voteNote(vote, { name = () => "", time, date }) {
  if (!vote || vote.conflicted) return null;
  const { phase, waiting, result } = vote;
  let text = "";
  if (phase === "voting" && vote.counting) text = heldNote(vote) ? "" : t("Result at {time}", { time: time(new Date(voteWakeAt(vote)).toISOString()) });
  else if (phase === "voting" && vote.extensions > 0) {
    text = t(vote.unanswered === "quorum" ? "Too few voters by the deadline, extended to {date}" : "No votes by the deadline, extended to {date}", { date: date(vote.deadline) });
  } else if (phase === "ended" && waiting === "tiebreak") text = t("Tied, waiting for {name}", { name: name() });
  else if (phase === "ended" && waiting === "owner") {
    text = t(result?.other ? "Other leads, waiting for the owner" : result?.empty ? "No votes by the deadline" : "Too few voters by the deadline");
  }
  return text ? { text, tone: "orange" } : null;
}

module.exports = { voteStatus, voteNote, heldNote };
