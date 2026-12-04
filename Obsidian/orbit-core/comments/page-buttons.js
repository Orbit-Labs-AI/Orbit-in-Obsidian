"use strict";

const BUTTON_BAND_PX = 24;

function buttonsShown({ mode = "", folded = false, handedOff = false } = {}) {
  return mode === "compact" || Boolean(folded) || Boolean(handedOff);
}

function nearButtons(point, rects, band = BUTTON_BAND_PX) {
  if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return false;
  return (rects || []).some(rect => Boolean(rect) && rect.width > 0 && rect.height > 0
    && point.x >= rect.left - band && point.x <= rect.right + band && point.y >= rect.top - band && point.y <= rect.bottom + band);
}

function edgeUnfolds({ foldable = true, handedOff = false, gliding = false, nearButtons: near = false } = {}) {
  return Boolean(foldable) && !handedOff && !gliding && !near;
}

function commentsButtonAction({ mode = "", commentable = true, handedOff = false } = {}) {
  return mode === "compact" || commentable === false || handedOff ? "sidebar" : "margin";
}

module.exports = { BUTTON_BAND_PX, buttonsShown, nearButtons, edgeUnfolds, commentsButtonAction };
