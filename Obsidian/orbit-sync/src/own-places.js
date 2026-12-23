"use strict";

const { OwnPlaces } = require("../../orbit-core/collab/own-places");

function placesWithoutIdentity(plugin) {
  let folder = null;
  return new OwnPlaces({
    ready: async () => { folder = await plugin.configSync.privateFolder(); },
    folder: () => folder,
    ignored: async paths => {
      const { cwd, binary } = plugin.engine.git;
      return require("../../orbit-core/node/git-ignores").ignoredAmong(cwd, paths, { binary });
    },
  });
}

function syncPlaces(plugin) {
  const alone = placesWithoutIdentity(plugin);
  return () => plugin.identity()?.places || alone;
}

async function sharedNames(places, paths) {
  try { await places.learn(paths); } catch { return []; }
  return paths.filter(path => !places.has(path));
}

module.exports = { syncPlaces, sharedNames };
