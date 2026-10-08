export function modeValue(arg, current) {
  if (!arg || arg === "toggle") return !current;
  if (arg === "on") return true;
  if (arg === "off") return false;
  throw new Error("Use on, off, toggle, or status");
}
export { featureSummary as modeSummary } from "./features.mjs";
