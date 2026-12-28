import type { Act, Keys } from "../../../../src/kernel/index.ts";

const bytes = (text: string): Uint8Array<ArrayBuffer> => new TextEncoder().encode(text);
const base64 = (data: ArrayBuffer): string => new Uint8Array(data).toBase64({ alphabet: "base64url", omitPadding: true });
const decode = (text: string) => Uint8Array.fromBase64(text, { alphabet: "base64url" });

export interface KeyPair { readonly id: string; readonly open: string; readonly secret: CryptoKey }
export async function newKeys(): Promise<KeyPair> {
  const pair = await crypto.subtle.generateKey("Ed25519", false, ["sign", "verify"]) as CryptoKeyPair;
  const open = base64(await crypto.subtle.exportKey("raw", pair.publicKey));
  return { id: open, open, secret: pair.privateKey };
}

export type Vouched = (key: string, act: Act) => { readonly open: string } | undefined;
export const keysOf = (own: KeyPair, vouched: Vouched): Keys => ({
  id: own.id,
  sign: async text => base64(await crypto.subtle.sign("Ed25519", own.secret, bytes(text))),
  async check(text, seal, act) {
    const known = vouched(seal.seal, act);
    if (!known) return false;
    const key = await crypto.subtle.importKey("raw", decode(known.open), "Ed25519", false, ["verify"]);
    return crypto.subtle.verify("Ed25519", key, decode(seal.sig), bytes(text));
  },
});
