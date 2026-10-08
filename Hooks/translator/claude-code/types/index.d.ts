// The mod's $.state contract: one display-only Chinese answer per drawn reply
// row, keyed only by its stored message id (`row:<uuid>`), never by shared text.
export type LocalTranslationAnswer = { translated: string }

declare module 'claude-code' {
  interface PluginState {
    'local-translation': { answers: StateFamily<LocalTranslationAnswer> }
  }
}
