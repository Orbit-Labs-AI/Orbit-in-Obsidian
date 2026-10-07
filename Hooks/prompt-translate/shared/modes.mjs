export function modeValue(arg, current) {
  if (!arg || arg === "toggle") return !current;
  if (arg === "on") return true;
  if (arg === "off") return false;
  throw new Error("Use on, off, toggle, or status");
}
export function modeSummary(config) {
  return `Translation: input ${config.enabled ? "ON" : "OFF (original)"} · language instruction ${config.appendLanguageInstruction ? "ON" : "OFF"} · output ${config.outputEnabled ? "ON" : "OFF"}`;
}
