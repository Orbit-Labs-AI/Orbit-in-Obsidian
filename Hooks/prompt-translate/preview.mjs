// Display-only sanitization. Persisted prompt strings are never altered.
export function displayText(text) {
  return String(text ?? "").replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, "�");
}

export function formatPreview({ original, translated, error, direction, reused, submitted }) {
  const output = direction === "output";
  return [
    output ? "[Output translation — display only]" : error ? "[Prompt not sent — translation unavailable]" : `[Prompt translation — ${reused ? "reused from history" : "automatic"}]`,
    "",
    output ? "Original answer:" : "Original prompt:",
    displayText(original),
    "",
    error ? "Translation error:" : output ? "Chinese translation (not sent to model):" : "English translation:",
    displayText(error || translated),
    ...(submitted && submitted !== translated ? ["", "Actual submitted prompt:", displayText(submitted)] : []),
  ].join("\n");
}
