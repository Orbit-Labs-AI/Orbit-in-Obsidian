"use strict";

const { textOf } = require("../../orbit-core/storage/open-editor");
const { joinValues } = require("./merge");

const given = new WeakMap();

function undoSteps(canvas) {
  canvas?.requestPushHistory?.run?.();
  const { data, current } = canvas?.history || {};
  return Array.isArray(data) ? { data: [...data], current } : null;
}

function takeInWriting({ canvas }) {
  for (const { isEditing, text, child } of canvas?.nodes?.values?.() || []) if (isEditing && typeof text === "string") child?.requestSave?.run?.();
}

function showInCanvas(view, text) {
  const { canvas } = view, shown = textOf(view), last = given.get(view);
  if (shown === text) return true;
  if (canvas?.isDragging || (last?.text === text && last.shown === shown)) return false;
  const steps = undoSteps(canvas), before = canvas?.data;
  try { view.setViewData(text, false); } catch {}
  given.set(view, { text, shown: textOf(view) });
  if (steps) {
    Object.assign(canvas.history, { ...steps, data: steps.data.map(step => joinValues(before, canvas.data, step)) });
    canvas.updateHistoryUI?.();
  }
  return textOf(view) === text;
}

module.exports = { showInCanvas, takeInWriting };
