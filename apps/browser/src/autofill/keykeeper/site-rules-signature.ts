// Keykeeper: a site rules feed's signature (DESIGN.md in the meta repo, "Fill
// rules for everyone", "Shipping: a signed feed", and "Quantum-safe
// encryption", "Signatures"): ML-DSA-87 and ECDSA P-384 together
// (composite-signature.ts), both halves checking, over the manifest's exact
// bytes with the ctx "PassBundle site rules v2", in `manifest.json.csig`.
//
// - An operator's own feed is signed with the key its server names
//   (SITE_RULES_FEED_KEY), a composite public key.
// - PassBundle's is signed with a signing key the manifest names in
//   `passbundle.signingKey`: `{key, start, end, signature}`, the signature
//   being a root's over the key, its start, and its end (ctx "PassBundle
//   signing key v1"), with a root built into the extension
//   (site-rules-keys.ts). The key counts only while the device's clock and the
//   feed's `issued` are both within its dates, start and end included, and a
//   root never signs a feed itself. That block is the one part of a manifest
//   read before the manifest's signature checks out, and only once the root's
//   signature over it has.

import {
  checkCertificate,
  checkComposite,
  COMPOSITE_PUBLIC_KEY_LENGTH,
  compositePublicKey,
  compositeSignatureBytes,
  MAX_COMPOSITE_SIGNATURE_FILE,
  parseSigningTime,
  SIGNATURE_CONTEXTS,
} from "./composite-signature";

/** The manifest's signature, beside it. */
export const SIGNATURE_FILE = "manifest.json.csig";

/** The most a signature file may be. */
export const MAX_SIGNATURE_FILE = MAX_COMPOSITE_SIGNATURE_FILE;

/** Whose signature a feed must have: its operator's key, or a signing key one of PassBundle's roots certified. */
export type FeedTrust =
  { kind: "operator"; key: string } | { kind: "passbundle"; roots: readonly string[] };

/** A key as an operator's server names it (a composite public key in base64), if it's one. */
export function operatorKey(text: unknown): string | null {
  return typeof text === "string" && compositePublicKey(text) != null ? text : null;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value != null && !Array.isArray(value);

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((byte, i) => byte === b[i]);
}

/** The manifest's `passbundle` object, without trusting anything in it yet. */
function passbundleOf(manifest: Uint8Array): Record<string, unknown> | null {
  try {
    const raw: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(manifest));
    return isObject(raw) && isObject(raw.passbundle) ? raw.passbundle : null;
  } catch {
    return null;
  }
}

/**
 * The signing key the manifest's `passbundle.signingKey` names, with its
 * dates (seconds since 1970), if one of `roots` certified it and `now` (ms)
 * is within them; never a root itself.
 */
async function certifiedSigningKey(
  manifest: Uint8Array,
  roots: readonly string[],
  now: number,
  subtle: SubtleCrypto,
): Promise<{ key: Uint8Array; from: number; to: number } | null> {
  const block = passbundleOf(manifest)?.signingKey;
  if (!isObject(block) || typeof block.start !== "string" || typeof block.end !== "string") {
    return null;
  }
  const key = typeof block.key === "string" ? compositePublicKey(block.key) : null;
  const signature =
    typeof block.signature === "string" ? compositeSignatureBytes(block.signature) : null;
  if (key == null || key.length !== COMPOSITE_PUBLIC_KEY_LENGTH || signature == null) {
    return null;
  }
  const at = Math.floor(now / 1000);
  for (const text of roots) {
    const root = compositePublicKey(text);
    if (root == null || sameBytes(root, key)) {
      continue;
    }
    if (
      (await checkCertificate(root, key, block.start, block.end, signature, at, subtle)) == null
    ) {
      return { key, from: parseSigningTime(block.start), to: parseSigningTime(block.end) };
    }
  }
  return null;
}

/**
 * Whether a feed's manifest (its exact bytes) is signed as `trust` asks, at
 * `now` (ms since 1970), with `signatureFile` the manifest.json.csig file.
 */
export async function feedSignatureChecks(
  manifest: Uint8Array,
  signatureFile: string,
  trust: FeedTrust,
  now: number,
  subtle: SubtleCrypto = globalThis.crypto.subtle,
): Promise<boolean> {
  const signature = compositeSignatureBytes(signatureFile);
  if (signature == null) {
    return false;
  }
  if (trust.kind === "operator") {
    const key = compositePublicKey(trust.key);
    return (
      key != null &&
      (await checkComposite(key, SIGNATURE_CONTEXTS.siteRules, manifest, signature, subtle)) == null
    );
  }
  const signing = await certifiedSigningKey(manifest, trust.roots, now, subtle);
  if (
    signing == null ||
    (await checkComposite(
      signing.key,
      SIGNATURE_CONTEXTS.siteRules,
      manifest,
      signature,
      subtle,
    )) != null
  ) {
    return false;
  }
  // Signed: when it says it was issued, the signing key was in its dates too.
  const issued = passbundleOf(manifest)?.issued;
  const issuedAt = typeof issued === "string" ? parseSigningTime(issued) : null;
  return issuedAt != null && issuedAt >= signing.from && issuedAt <= signing.to;
}
