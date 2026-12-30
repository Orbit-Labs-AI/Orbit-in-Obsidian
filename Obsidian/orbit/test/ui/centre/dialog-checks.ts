import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import * as ts from "typescript/ast";
import { API } from "typescript/sync";
import { discoverApps } from "../../../scripts/apps.ts";

type Check = readonly [file: string, name: string | null, sources: readonly string[]];
const checks: readonly Check[] = [
  ["test/modules/access/window.app.check.ts", null,
    ["contract:access.window"]],
  ["test/modules/guard/versions.app.check.ts", "solo",
    ["contract:guard.copy-browser"]],
  ["test/modules/guard/found-team.app.check.ts", "en",
    ["contract:guard.begin-team-dialog"]],
  ["test/modules/guard/found-ui.test.ts", "the founding dialog shows every Git state, blocks until it is ready and sends the wish",
    ["contract:guard.found-team-dialog"]],
  ["test/modules/guard/team-ui.test.ts", "a verified maintainer reviews the exact team plugin build before approving or removing it",
    ["contract:guard.plugin-build-dialog"]],
  ["test/modules/guard/team-ui.test.ts", "paths use a personal press, handover denies peers, and signing keys come only from the offered list",
    ["contract:guard.hand-over-dialog", "contract:guard.paths-dialog", "contract:guard.signers-dialog"]],
  ["test/modules/mention/convert.app.check.ts", null,
    ["contract:mention.convert-dialog"]],
  ["test/modules/review/people.test.ts", "the ask dialog leaves out me on new or reopen and the asker when updating a running review",
    ["contract:review.ask"]],
  ["test/modules/model/page.app.check.ts", "first",
    ["contract:auth.connect", "contract:auth.rename", "contract:model.pick", "contract:model.terms"]],
  ["test/modules/auth/auth.test.ts", "closing the key dialog while a check runs asks nothing once the keychain kept the key, and still asks for unsent, refused, unkept or newer keys",
    ["contract:auth.new-key"]],
  ["test/ui/danger-focus.test.ts", "every dialog in the codebase with a red button never focuses it on open, and immediate Enter or Space deletes nothing",
    ["contract:auth.remove", "contract:lifecycle.finds", "contract:split.pane-manager"]],
  ["test/modules/search/local.test.ts", "Stop in the local search dialog aborts the pending download and discards it without reporting a problem",
    ["contract:model.local-search"]],
  ["test/modules/model/page.app.check.ts", "looks-en",
    ["contract:model.month"]],
  ["test/modules/forge/connection.test.ts", "declining a different verified account discards its ticket and returns to token entry",
    ["contract:forge.connect"]],
  ["test/modules/agent/swarm.test.ts", "only explicitly admitted local parts run; retries, refusal and nested cost yield one answer",
    ["contract:agent.swarm"]],
  ["test/modules/card/settings.test.ts", "cardLook reflects all 14 look and X settings live, and config.setting-rows provides explain",
    ["contract:card.look"]],
  ["test/modules/cite/cite.app.check.ts", null,
    ["contract:cite.reference"]],
  ["test/modules/compose/move.app.check.ts", null,
    ["contract:compose.original"]],
  ["test/modules/flow/pi-dialog.test.ts", "flow automation dialog refuses a Pi sign-in with one bilingual sentence and blocks Turn on",
    ["contract:flow.automation-dialog"]],
  ["test/modules/genui/hand.app.check.ts", null,
    ["contract:genui.edit"]],
  ["test/modules/lifecycle/menu.app.check.ts", null,
    ["contract:lifecycle.restore-dialog"]],
  ["test/modules/mention/note-box.test.ts", "drawAskBox submits a deliberate question with chosen answer place without editing the note",
    ["contract:mention.ask-box"]],
  ["test/modules/sync/conflict/card.test.ts", "a copy whose name has braces still shows the text differences and chooses the matching second device",
    ["contract:sync.conflicts-dialog"]],
  ["test/modules/system/health/records.app.check.ts", null,
    ["contract:system.device-report", "contract:system.problems"]],
  ["test/modules/system/build/version.app.check.ts", null,
    ["contract:system.version"]],
  ["test/modules/task/wire.test.ts", "task wire loads and opens the passages dialog",
    ["contract:task.passages-dialog"]],
  ["test/modules/telemetry/usage.app.check.ts", null,
    ["contract:telemetry.messages"]],
  ["test/modules/tool/settings.app.check.ts", null,
    ["contract:tool.connect"]],
  ["test/modules/tool/question.app.check.ts", null,
    ["contract:tool.plan"]],
  ["test/modules/transfer/takeover.app.check.ts", null,
    ["contract:transfer.move", "openDialog:src/modules/transfer/dialog.ts#layer"]],
  ["test/modules/message/team.app.check.ts", null,
    ["contract:notify.followed", "openDialog:src/modules/message/item.ts#requestReplies"]],
  ["test/modules/identity/recovery.app.check.ts", null,
    ["openDialog:src/main.ts#openPrompt"]],
  ["test/modules/config/tab.test.ts", "firstStart closes its dialog and does not invoke finishStart after stay.signal aborts (ui-78)",
    ["openDialog:src/modules/config/start.ts#firstStart"]],
  ["test/modules/alphaino/shelf.app.check.ts", null,
    ["openDialog:src/modules/alphaino/page/rename.ts#renaming"]],
  ["test/modules/board/page.test.ts", "several chosen from the menu of a row change in one act: hidden ones stay out, a refused one is named in one language and stays chosen, one Undo takes the rest back",
    ["openDialog:src/modules/board/view/chosen.ts#runBatch"]],
  ["test/modules/board/views.page.test.ts", "solo: save by Enter (with real press), switch, dirty strip reset & keep with Undo, rename by Enter, delete at once with Undo, zero team words",
    ["openDialog:src/modules/board/view/views.ts#naming"]],
  ["test/modules/diagram/diagram.app.check.ts", null,
    ["openDialog:src/modules/diagram/full-view.ts#layer"]],
  ["test/modules/forge/item.test.ts", "merge confirmation names the enterprise host and an account change supersedes the conflict warning",
    ["openDialog:src/modules/forge/item/merge.ts#openMergeDialog"]],
  ["test/modules/forge/publish.test.ts", "publish window keeps its folds when a property, a file and an embedded note can be ticked",
    ["openDialog:src/modules/forge/publish/window.ts#openPublishWindow"]],
  ["test/modules/forge/view.test.ts", "the new issue dialog mounts a WritingField title and sends formatted text",
    ["openDialog:src/modules/forge/view.ts#openNewIssueDialog"]],
  ["test/modules/logs/logs.page.test.ts", "a report holds nothing that names or quotes anybody until it is ticked, and is copied as it was read",
    ["openDialog:src/modules/logs/page/report-dialog.ts#layer"]],
  ["test/modules/memory/page.test.ts", "memory edits show the exact entries or subject before committing the change",
    ["openDialog:src/modules/memory/page/actions.ts#merge", "openDialog:src/modules/memory/page/actions.ts#rename", "openDialog:src/modules/memory/page/actions.ts#replace"]],
  ["test/modules/memory/page.test.ts", "browsing memories filters by changed sources, ended entries and what agents remembered, and narrows to a subject of one's own",
    ["openDialog:src/modules/memory/page/index.ts#subjectsMenu"]],
  ["test/modules/memory/memory.app.check.ts", "en",
    ["openDialog:src/modules/memory/ways/remember.ts#show"]],
  ["test/modules/review/panes.test.ts", "the day ends the line at 1100 and stands first under the name at 360, and only what waits for me is said",
    ["openDialog:src/modules/review/panes.ts#show"]],
];

function testNames(api: API, file: string, path: string) {
  const lease = api.createSourceFile(file, readFileSync(path, "utf8"));
  const names = new Set<string>();
  try {
    const visit = (node: ts.Node) => {
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && ["test", "it"].includes(node.expression.text)) {
        const title = node.arguments[0];
        if (title && ts.isStringLiteralLikeNode(title)) names.add(title.text);
      }
      node.forEachChild(visit);
    };
    visit(lease.sourceFile);
  } finally {
    lease.dispose();
  }
  return names;
}

export function delegatedDialogs(entries: readonly Check[] = checks) {
  const root = fileURLToPath(new URL("../../../", import.meta.url));
  const apps = discoverApps(root);
  const api = new API(), titles = new Map<string, Set<string>>(), covered = new Map<string, string>();
  try {
    for (const [file, name, sources] of entries) {
      const label = name ? `${file}#${name}` : file;
      if (file.endsWith(".test.ts") && !titles.has(file)) titles.set(file, testNames(api, file, join(root, file)));
      const found = titles.has(file) ? name && titles.get(file)!.has(name) : apps.some(one => one.file === file && one.part === name);
      if (!found) throw new Error(`Unknown dialog check ${label} for ${sources.join(", ")}`);
      for (const source of sources) {
        if (covered.has(source)) throw new Error(`Repeated dialog source ${source}`);
        covered.set(source, label);
      }
    }
  } finally {
    api.close();
  }
  return covered;
}
