"use strict";

const FLASH_MS = 1800, CHANGE_MS = 6000;
const FLASH = "orbit-reveal-flash", CHANGE = "orbit-change-flash";
const FLASH_DURATION_PROPERTY = "--orbit-reveal-ms", FLASH_TIMER_PROPERTY = "__orbitRevealTimer", FLASH_LAYER = "flash";

const ensureFlashStyle = doc => (doc && typeof doc.createElement === "function" ? require("../ui/kit-styles").ensureKitStyles(doc, FLASH_LAYER) : null);

function flashElement(element, { flashMs = FLASH_MS, scroll = true, block = "center", className = FLASH } = {}) {
  if (!element?.classList) return false;
  ensureFlashStyle(element.ownerDocument);
  if (scroll) { try { element.scrollIntoView?.({ block, behavior: "auto" }); } catch {} }
  element.classList.remove(className);
  void element.offsetWidth;
  element.style?.setProperty?.(FLASH_DURATION_PROPERTY, `${flashMs}ms`);
  element.classList.add(className);
  clearTimeout(element[FLASH_TIMER_PROPERTY]);
  element[FLASH_TIMER_PROPERTY] = setTimeout(() => {
    element.classList.remove(className);
    element.style?.removeProperty?.(FLASH_DURATION_PROPERTY);
  }, flashMs);
  return true;
}

module.exports = {
  FLASH_MS, CHANGE_MS, FLASH, CHANGE, FLASH_LAYER,
  FLASH_DURATION_PROPERTY, FLASH_TIMER_PROPERTY, ensureFlashStyle, flashElement,
};
