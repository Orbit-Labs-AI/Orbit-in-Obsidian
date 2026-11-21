import { before, describe, it } from "node:test";
import assert from "node:assert/strict";

import { RENDER_BUDGET_OWNERS, assertWithinBudget, probeRender, readBudget, renderMetrics } from "./helpers/budgets.mjs";
import { DASHBOARD_RANGE_DAYS, INBOX_ROWS_PER_SECTION, TEAMHUB_BOARD_SCALE, TEAMHUB_MEMBER_LOGINS } from "./helpers/teamhub-fixtures.mjs";

const probes = new Map();

before(async () => {
  const measured = await Promise.all(Object.keys(RENDER_BUDGET_OWNERS).map(async surface => [surface, await probeRender(surface)]));
  for (const [surface, result] of measured) probes.set(surface, result);
});

function checkSurface(context, surface, step) {
  const owner = RENDER_BUDGET_OWNERS[surface];
  const budget = readBudget(owner);
  const measured = renderMetrics(surface, probes.get(surface));
  assertWithinBudget(context, owner, { render: { [surface]: { [step]: measured[step] } } }, { render: { [surface]: { [step]: budget.render?.[surface]?.[step] } } }, budget.targets);
}

describe(`Board on its test fixture with ${TEAMHUB_BOARD_SCALE.tasks} tasks, ${TEAMHUB_BOARD_SCALE.decisions} decisions, ${TEAMHUB_BOARD_SCALE.ballots} ballots and ${TEAMHUB_BOARD_SCALE.comments} comments`, () => {
  it("opening a Board tab creates no more elements, layout reads and threads synchronously than its budget", context => {
    checkSurface(context, "board", "open");
  });
  it("switching to scope All creates no more elements, layout reads and threads synchronously than its budget", context => {
    assert.equal(probes.get("board").scopeAll.rows > 0, true, "scope All drew no task rows");
    checkSurface(context, "board", "scopeAll");
  });
  it("a refresh that changes nothing creates no more elements, layout reads, threads or thread refreshes than its budget", context => {
    checkSurface(context, "board", "unchangedRefresh");
  });
});

describe(`Notify inbox with ${INBOX_ROWS_PER_SECTION} unread rows in each of its four Activity panes for ${TEAMHUB_MEMBER_LOGINS.length} members`, () => {
  it("opening the inbox creates no more elements, layout reads and rows in its first task than its budget", context => {
    const open = probes.get("inbox").open;
    assert.equal(open.settled, true, "the inbox never finished its first render");
    assert.equal(open.drawnRows > 0, true, "the inbox drew no rows");
    checkSurface(context, "inbox", "open");
  });
  it("an epoch whose rows did not change builds no more rows and elements than its budget", context => {
    assert.equal(probes.get("inbox").unchangedEpoch.settled, true, "the inbox render after the epoch never finished");
    checkSurface(context, "inbox", "unchangedEpoch");
  });
});

describe(`statistics dashboard with ${DASHBOARD_RANGE_DAYS} days of ${TEAMHUB_MEMBER_LOGINS.length} members`, () => {
  it("opening the dashboard creates no more elements and layout reads, and draws no more tiles before its first yield, than its budget", context => {
    assert.equal(probes.get("dashboard").open.tiles > 0, true, "the dashboard drew no tiles");
    checkSurface(context, "dashboard", "open");
  });
  it("a refresh with the same statistics creates no more elements and layout reads than its budget", context => {
    checkSurface(context, "dashboard", "unchangedRefresh");
  });
});

describe("kit constructors", () => {
  it("segmented(), toolbar(), dataTable() and the chart constructors read layout no more often while they build than their budget", context => {
    const kit = probes.get("kit");
    for (const [name, entry] of Object.entries(kit)) assert.equal(entry.error, null, `kit ${name} failed to build: ${entry.error}`);
    const budget = readBudget(RENDER_BUDGET_OWNERS.kit);
    assertWithinBudget(context, RENDER_BUDGET_OWNERS.kit, { render: { kit: renderMetrics("kit", kit) } }, { render: { kit: budget.render?.kit } }, budget.targets);
  });
});
