import { h, openDialog, TextField, type Host } from "../../../src/ui/index.ts";

export const modules = [];
Object.assign(window, { openWordDialog(host: Host) {
  openDialog(host.home, host.life, {
    key: "proof:account", title: ["修改名字", "Rename"], start: { name: "Lin" },
    draw: form => h(TextField, { label: ["名字", "Name"], value: form.fields.name }),
  });
} });
