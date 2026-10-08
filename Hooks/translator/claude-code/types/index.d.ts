// The mod's $.state contract: display-only translations keyed only by the stored
// message id of the row that shows them (`row:<uuid>`), never by shared text.
// A Chinese answer drawn under a reply row:
export type TranslatorAnswer = { translated: string }
// The Chinese original drawn under the English prompt the model received:
export type TranslatorPrompt = { original: string; translated: string }

declare module 'claude-code' {
  interface PluginState {
    'translator': { answers: StateFamily<TranslatorAnswer>; prompts: StateFamily<TranslatorPrompt> }
  }
}
