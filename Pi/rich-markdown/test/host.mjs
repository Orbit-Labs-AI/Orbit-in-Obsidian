import { pathToFileURL } from 'node:url';
import { discoverHost } from '../scripts/host-discovery.mjs';

const { sdkPath, tuiPath } = discoverHost();
export const sdkFile = relative => new URL(relative, pathToFileURL(sdkPath));
export const tui = await import(pathToFileURL(tuiPath).href);
export const sdk = await import(pathToFileURL(sdkPath).href);
// Pass the loaded host version to guards; never spoof the previously supported version.
export const piVersion = sdk.VERSION;
const identity = text => text;
export const plainTheme = Object.fromEntries([
  'heading', 'link', 'linkUrl', 'code', 'codeBlock', 'codeBlockBorder', 'quote',
  'quoteBorder', 'hr', 'listBullet', 'bold', 'italic', 'strikethrough', 'underline',
].map(key => [key, identity]));
export const styledTheme = {
  ...plainTheme,
  heading: text => `\x1b[34m${text}\x1b[39m`,
  bold: text => `\x1b[1m${text}\x1b[22m`,
  codeBlockBorder: text => `\x1b[2m${text}\x1b[22m`,
  highlightCode: code => code.split('\n').map(line => `\x1b[32m${line}\x1b[39m`),
};
