import { compose } from "../../../orbit-testkit/compose.mjs";
import { obsidianSecretStorage } from "./device-storage.mjs";

export const BASE = "https://api.github.com";
export const PLUGIN_DIR = ".obsidian/plugins/orbit-projects";

export async function projectHost({ files, clock, language = "en", globals, builtins } = {}) {
  const host = await compose({ files, clock, globals, builtins, obsidian: { getLanguage: () => language } });
  host.app.secretStorage = obsidianSecretStorage();
  return host;
}

export function storeToken(app, auth, actor) {
  app.secretStorage.setSecret(auth.secretKeyFor(actor), JSON.stringify({ base: BASE, token: "ghp_token_of_" + actor }));
}
