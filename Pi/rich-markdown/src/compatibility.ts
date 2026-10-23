// Private Markdown/editor hooks are audited for these exact host releases only.
// Do not replace this allowlist with a semver range without testing each host.
export const SUPPORTED_PI_VERSIONS: readonly string[] = ['1.3.0', '1.4.0'];
export const PI_VERSION = '1.4.0';
export const PI_COMPATIBILITY = SUPPORTED_PI_VERSIONS.join(' or ');

export function supportsPi(version: string): boolean {
  return SUPPORTED_PI_VERSIONS.includes(version);
}
