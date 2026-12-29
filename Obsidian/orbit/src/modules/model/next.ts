import type { AccountKey } from "../../contracts/auth.ts";
import { choosing, reading, type Blocked, type listAccounts } from "../../contracts/model.ts";
import type { Of } from "../../kernel/index.ts";

type Payer = Of<typeof listAccounts.output>["accounts"][number];

/** The dialog with the next question, so that connecting, choosing and agreeing are one way and not three visits to the settings. */
export const dialogFor = (blocked: Blocked | null) => blocked?.why === "no-choice" ? choosing : blocked?.why === "consent" ? reading : null;

/** Where only one account could pay, choosing the model chooses it too, as long as its terms are still to be read: they name it before anything is sent. Among several, and where he agreed long ago, the person chooses. */
export const onlyPayer = (blocked: Blocked | null, provider: string, accounts: readonly Payer[], agreed: (account: AccountKey) => boolean): AccountKey | null => {
  const [one, another] = blocked?.why === "which-account" || blocked?.why === "account-gone" ? accounts.filter(one => one.provider === provider) : [];
  return one && !another && !agreed(one.account) ? one.account : null;
};
