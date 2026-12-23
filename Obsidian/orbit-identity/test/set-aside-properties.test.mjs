import { test } from "node:test";
import assert from "node:assert/strict";

import { createObsidian } from "../../orbit-testkit/obsidian.mjs";

test("a page whose properties cannot be read says so, whatever words stand in the damaged line or in the name of the file", async t => {
  const host = createObsidian();
  await host.start();
  t.after(() => host.dispose());
  const { source } = host.sandbox();
  source("orbit-identity/src/plugin.js");
  source("orbit-core/runtime/i18n.js").configureI18n(() => "en");
  const { setAsideReason } = source("orbit-collab-core/set-aside.js");
  for (const title of ["Plan", "JSON", "Duplicate", "CSV delimiter", "due date", "1 MiB"]) {
    const message = `Nested mappings are not allowed in compact mappings at line 1, column 8:\n\ntitle: ${title}: next week\n       ^\n`;
    assert.equal(setAsideReason({ stage: "parse", message }), "The properties at the top of the note cannot be read.", title);
    assert.equal(setAsideReason({ stage: "parse", message: `EACCES: permission denied, open '/vault/${title}.md'` }), "The note could not be read from the disk of this device.", title);
  }
});
