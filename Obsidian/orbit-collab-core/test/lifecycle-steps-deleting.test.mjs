import { it } from "node:test";

import { ANOTHER_PROGRAM, besideAnotherWriter, WRITERS } from "./helpers/lifecycle-step-cases.mjs";

for (const [title, writer] of Object.entries(WRITERS)) {
  it("deleting a page and " + title + ", in every order: what was written stays in the vault, and only the confirmed text goes", () => besideAnotherWriter("delete", writer));
}

it("what another program writes in the instant before the trash goes to the trash with the file, and is never gone", () => besideAnotherWriter("delete", ANOTHER_PROGRAM, { mayGoToTrash: true }));
