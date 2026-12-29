import { orbitFolder } from "../../../src/shared/orbit-root.ts";
import type { Hand } from "../../e2e/hand.ts";
import type { Seat } from "./seats.ts";

export const deliver = async (hand: Hand, seat: Seat) => {
  await hand.run(async (files, folder) => {
    const { vault } = (window as any).app;
    for (const [rel, body] of files) {
      const path = folder + rel, parts = path.split("/");
      for (let at = 1; at < parts.length; at += 1) { const folder = parts.slice(0, at).join("/"); if (!(await vault.adapter.exists(folder))) await vault.createFolder(folder); }
      const there = vault.getAbstractFileByPath(path);
      if (!there) await vault.create(path, body).catch(() => vault.adapter.write(path, body));
      else if ((await vault.read(there)).length < body.length) await vault.modify(there, body);
    }
    await (window as any).app.plugins.plugins.orbit.running.orbit.still();
  }, [...seat.disk.data.entries()], orbitFolder);
};
