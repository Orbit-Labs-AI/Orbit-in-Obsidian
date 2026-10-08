// The mod's $.state contract. Display-only translations are keyed only by the
// stored message id of the row that shows them (`row:<uuid>`), never by shared text.
// A Chinese answer drawn under a reply row:
export type TranslatorAnswer = { translated: string }
// The Chinese original drawn under the English prompt the model received:
export type TranslatorPrompt = { original: string; translated: string }
// Per session (`session:<id>`), so that a copy of the module reloaded mid-session
// picks up where the old copy left off:
// a translated prompt whose stored row has not appeared yet (typed mid-turn),
export type TranslatorWaiting = { text: string; original: string; translated: string; requestId: string }
// the last reply row stored in the current turn (cleared when a turn starts),
export type TranslatorReply = { uuid: string; text: string }
// the last answer taken for translation, so that it is translated once,
export type TranslatorHandled = { turnId: string; answer: string }
// and session settings kept in memory only (TRANSLATOR_NO_PERSIST=1).
export type TranslatorModes = { [setting: string]: boolean | string }

declare module 'claude-code' {
  interface PluginState {
    'translator': {
      answers: StateFamily<TranslatorAnswer>;
      prompts: StateFamily<TranslatorPrompt>;
      waiting: StateFamily<TranslatorWaiting[]>;
      reply: StateFamily<TranslatorReply>;
      handled: StateFamily<TranslatorHandled>;
      memory: StateFamily<TranslatorModes>;
    }
  }
}
