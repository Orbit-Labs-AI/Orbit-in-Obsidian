import assert from "node:assert/strict";
import { isPidAlive, openOrbitApp } from "./app.ts";
import { verifyLoadedOrbit } from "./install-reopen.app.check.ts";

const shownLanguage = () => document.documentElement.lang;

const session = await openOrbitApp({ name: "orbit-crash", deadlineMs: 60_000 });
try {
  const first = await session.launch({ enableOrbit: true });
  verifyLoadedOrbit(await session.inspectOrbit(), session.build.manifest);
  await session.host.eval(() => localStorage.setItem("language", "zh"));
  await session.keepStored("language");

  const killed = await session.crash();
  assert.equal(killed.gone, true, "the killed Obsidian must be gone");
  assert.equal(isPidAlive(first.pid), false, "the killed process must not live on");

  const second = await session.launch();
  assert.equal(second.enableMode, "startup", "Orbit must come back without being enabled again");
  assert.notEqual(second.pid, first.pid, "Obsidian must run in a new process");
  verifyLoadedOrbit(await session.inspectOrbit(), session.build.manifest);
  assert.equal(await session.host.eval(shownLanguage), "zh", "the language set before the kill must hold");
  console.log(JSON.stringify({ ok: true, obsidian: second.userAgent, build: session.build.gitRef, killed }));
} finally {
  const { dirGone, allPidsGone } = await session.close();
  assert.ok(dirGone && allPidsGone, "Obsidian and its profile must be gone after the check");
}
