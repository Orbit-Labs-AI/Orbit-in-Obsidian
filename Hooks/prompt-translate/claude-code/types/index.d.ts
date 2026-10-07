// The mod's $.state contract: one display-only Chinese answer per drawn reply
// row, by the row's id (`row:<uuid>`) or its text's hash (`text:<len>:<hash>`).
export type LocalTranslationAnswer = { translated: string }

declare module 'claude-code' {
  interface PluginState {
    'local-translation': { answers: StateFamily<LocalTranslationAnswer> }
  }
}
