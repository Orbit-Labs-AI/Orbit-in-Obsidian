import { it } from "node:test";

import { ANOTHER_PROGRAM, besideAnotherWriter, WRITERS } from "./helpers/lifecycle-step-cases.mjs";

for (const [title, writer] of Object.entries({ ...WRITERS, "another program that writes": ANOTHER_PROGRAM })) {
  it("archiving a page and " + title + ", in every order: what was written stays in the vault, and only the confirmed text moves", () => besideAnotherWriter("archive", writer));
}
