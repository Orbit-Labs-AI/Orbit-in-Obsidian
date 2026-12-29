import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const app = process.env.ORBIT_E2E_OBSIDIAN_APP || "/Applications/Obsidian.app";
const OBSIDIAN_ASAR = join(app, "Contents/Resources/obsidian.asar");
const OBSIDIAN_PLIST = join(app, "Contents/Info.plist");

function readAppJsFromAsar(asarPath: string): string {
  const buf = readFileSync(asarPath);
  const headerSize = buf.readUInt32LE(4);
  const jsonLen = buf.readUInt32LE(12);
  const header = JSON.parse(buf.subarray(16, 16 + jsonLen).toString("utf8")) as {
    files: Record<string, { offset?: string; size?: number }>;
  };
  const entry = header.files["app.js"];
  assert.ok(entry && typeof entry.offset === "string" && typeof entry.size === "number", "obsidian.asar must contain app.js");
  const dataOffset = 8 + headerSize;
  const start = dataOffset + Number(entry.offset);
  return buf.subarray(start, start + entry.size).toString("utf8");
}

test("Obsidian 1.16.2 still has the observed Sync shapes, including the retired capabilities", { tags: ["obsidian-sync.adapter"] }, t => {
  if (!existsSync(OBSIDIAN_ASAR)) {
    t.skip(`Obsidian.app is not installed at ${app}`);
    return;
  }
  const plist = existsSync(OBSIDIAN_PLIST) ? readFileSync(OBSIDIAN_PLIST, "utf8") : "";
  assert.ok(plist.includes("1.16.2"), "recheck private Sync API signatures on each new release");

  const appJs = readAppJsFromAsar(OBSIDIAN_ASAR);
  assert.ok(appJs.length > 1_000_000, "app.js extracted read-only in memory");

  const syncClassStart = appJs.indexOf("this.serverFiles=Object.create(null)");
  assert.ok(syncClassStart > 0, "Sync plugin class found in Obsidian app.js");
  const syncWindow = appJs.slice(Math.max(0, syncClassStart - 15_000), Math.min(appJs.length, syncClassStart + 55_000));

  const signatures = {
    syncPlugin: ['this.id="sync"', "this.defaultOn=!0"],
    syncVault: ["getRemoteVaultId(){return this.vaultId}"],
    syncStatus: ["getStatus(){return this.initialized?this.vaultId?", 'this.setStatus("Fully synced")', "this.ready=!0,this.initial&&(this.initial=!1)"],
    syncEvents: ['this.trigger("status-change")', 'this.trigger("new-log")'],
    syncFiles: ["this.localFiles=Object.create(null);this.serverFiles=Object.create(null);this.newServerFiles=[]",
      "this.logSkip(`File too large to sync", "n.push(r),this.requestSync()}canSyncPa", "L||(n[k]=y),a.splice(v,1)"],
    syncServer: ["this.ready=!1;this.server=null", 'Object.hasOwn(k,"perFileMax")', "!Number.isInteger(E)||isNaN(E)||E<0"],
    syncFilter: ["_allowSyncFile(t,e)", "this.allowTypes=new Set(BR)"],
    syncTypeToggle: ["setSyncType(e,i){"],
    syncOpenSettings: ["openSettings(){this.app.setting.openTabById(this.id)}"],
    syncPause: ["setPause(e){", "e.pause=this.pause"],
    syncRequest: ["async requestSync(){"],
    syncConflictAction: ['this.conflictAction="merge"'],
    syncLog: ['logMerge(e,i,r=!1){this.logTags(e,"merge",i,r)}'],
    syncHistory: ["getHistory(", "getContentForVersion(e){return(await this.getServer()).pull(e)}", "decrypt(n)),n}return null})}async push", "async restoreVersion(e,i)"],
    syncUsernames: ["async getUsernames(){"],
  };
  for (const [name, group] of Object.entries(signatures)) {
    for (const sig of group) assert.ok(syncWindow.includes(sig) || appJs.includes(sig), name + ": " + sig);
  }
});
