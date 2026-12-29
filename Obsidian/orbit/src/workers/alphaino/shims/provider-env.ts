export function getProviderEnvValue(name: string, env?: Readonly<Record<string, string | undefined>>): string | undefined {
  return env?.[name] || undefined;
}
