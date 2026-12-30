import { getHead } from "../../contracts/forge-act.ts";
import { backupsPage, gitModule } from "../../contracts/git.ts";
import { implement } from "../../kernel/index.ts";
import { screens, toast } from "../../ui/index.ts";
import { gitCatalogue } from "./catalogue.ts";
import { backupSummaryLines, page } from "./page.ts";
import { gitReceipts } from "./receipts.ts";
import { gitRuntime } from "./runtime.ts";
import { gitSetup } from "./setup.ts";

export default implement(gitModule, context => {
  const runtime = gitRuntime(context, getHead);
  const setup = gitSetup(context);
  const receipts = gitReceipts(context);
  const catalogue = gitCatalogue(context);
  return {
    operations: {
      ...runtime,
      ...setup,
      ...receipts,
      ...catalogue,
      async openBackups(_, { by }) {
        const ui = context.use(screens);
        const open = () => ui.open(backupsPage);
        if (!by.agent) {
          await open();
          return { shown: "here" };
        }
        toast(ui.here, {
          key: "git.open",
          text: ["Agent 想打开 Git 备份页", "Your agent wants to show you Git backups"],
          action: { label: ["打开", "Open"], onPress: open },
          lasting: true,
          arrives: true,
        });
        return { shown: "offered" };
      },
    },
    gives: {
      "git.boot": null,
      "git.backups": page,
      "git.summary": backupSummaryLines,
    },
  };
});
