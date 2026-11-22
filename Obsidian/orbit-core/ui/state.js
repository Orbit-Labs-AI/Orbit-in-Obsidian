"use strict";

const freshState = () => ({
  groupSerial: 0,
  pickerSerial: 0,
  widgetSerial: 0,
  chartSerial: 0,
  popover: null,
  datePicker: null,
});
const detachedState = freshState();

function uiState(doc) {
  const target = doc || globalThis.activeDocument || globalThis.document;
  if (!target || typeof target !== "object") return detachedState;
  if (!target.__orbitUiState || typeof target.__orbitUiState !== "object") {
    target.__orbitUiState = freshState();
  } else {
    target.__orbitUiState.groupSerial ??= 0;
    target.__orbitUiState.pickerSerial ??= 0;
    target.__orbitUiState.widgetSerial ??= 0;
    target.__orbitUiState.chartSerial ??= 0;
  }
  return target.__orbitUiState;
}

module.exports = { uiState };
