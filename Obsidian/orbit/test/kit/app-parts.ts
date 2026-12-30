const PICTURE_ENVS = ["ORBIT_APP_PICTURES", "ORBIT_GATE_OUT", "ORBIT_SHOTS", "ORBIT_SHOTS_DIR"] as const;

type Options = { argv?: readonly string[]; env?: NodeJS.ProcessEnv };

export function appCheckArgs(appParts?: undefined, options?: Options): { part: undefined; shots: string | undefined };
export function appCheckArgs<const P extends readonly string[]>(appParts: P, options?: Options): { part: P[number]; shots: string | undefined };
export function appCheckArgs(appParts?: readonly string[], options: Options = {}): { part: string | undefined; shots: string | undefined } {
  const argv = options.argv ?? process.argv.slice(2);
  const env = options.env ?? process.env;
  let pictures: string | undefined;
  for (const key of PICTURE_ENVS) {
    if (env[key]) {
      pictures = env[key];
      break;
    }
  }
  if (!appParts?.length) {
    if (argv.length > 1) throw new Error(`Unexpected arguments after folder for pictures: ${argv.slice(1).join(" ")}. Usage: node <check> [folder for pictures]`);
    return { part: undefined, shots: argv[0] || pictures };
  }
  const part = argv[0] || appParts[0]!;
  if (!appParts.includes(part)) {
    throw new Error(`Unknown scenario "${part}". Known scenarios: ${appParts.join(", ")}. Usage: node <check> [${appParts.join("|")}] [folder for pictures]`);
  }
  if (argv.length > 2) {
    throw new Error(`Unexpected arguments after folder for pictures: ${argv.slice(2).join(" ")}. Usage: node <check> [${appParts.join("|")}] [folder for pictures]`);
  }
  return { part, shots: argv[1] || pictures };
}
