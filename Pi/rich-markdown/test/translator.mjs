import { pathToFileURL } from 'node:url';
import { resolveTranslatorCard } from '../scripts/host-discovery.mjs';

const path = resolveTranslatorCard();
export const { createTranslationCard } = await import(pathToFileURL(path).href);
if (typeof createTranslationCard !== 'function') {
  throw new Error(`Translator card at ${path} must export createTranslationCard. Check PI_TRANSLATOR_CARD_PATH.`);
}
