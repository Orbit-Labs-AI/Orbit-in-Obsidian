"use strict";

const fresh = () => ({ groupSerial: 0, pickerSerial: 0, widgetSerial: 0, chartSerial: 0, popover: null, datePicker: null });
const detached = fresh();

function uiState(doc) {
  const target = doc || globalThis.activeDocument || globalThis.document;
  if (!target || typeof target !== "object") return detached;
  const state = typeof target.__orbitUiState === "object" && target.__orbitUiState ? target.__orbitUiState : (target.__orbitUiState = fresh());
  state.groupSerial ??= 0;
  state.pickerSerial ??= 0;
  state.widgetSerial ??= 0;
  state.chartSerial ??= 0;
  return state;
}

module.exports = { uiState };
