import type { PersonalReports } from "../../contracts/old-records.ts";

export const personalReports: PersonalReports = async device => {
  const id = device.entries("orbit-notify-device-id")["orbit-notify-device-id"];
  const paths = ["data.json"];
  if (typeof id === "string" && /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/.test(id)) paths.unshift("delivery/" + id + ".json");
  const files: { path: string; text: string | null }[] = [];
  for (const name of paths) {
    const path = "orbit-notify/" + name;
    try {
      const text = await device.file("orbit-notify", name);
      if (text !== null) files.push({ path, text });
    } catch {
      files.push({ path, text: null });
    }
  }
  return files;
};
