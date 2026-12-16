// Keykeeper: composite ML-DSA-87 and ECDSA P-384 signatures (RFC 10073,
// id-MLDSA87-ECDSA-P384-SHA512) on the command-line tool's releases
// (DESIGN.md in the meta repo, "Quantum-safe encryption", "Signatures"). A
// signature is taken only when both halves check, so it holds while either
// ML-DSA-87 or P-384 does. Node's own crypto (OpenSSL) checks both: the
// packed tool carries Node 24.20, and ML-DSA with a context is Node 24.8's.
//
// As RFC 10073 has it, with M the manifest's exact bytes and ctx the use's
// string, so a signature made for another use never passes for this one:
//
//   M'         = Prefix || Label || len(ctx) (1 byte) || ctx || SHA-512(M)
//   signature  = ML-DSA-87's over M', with Label as its context (4,627 bytes),
//                then ECDSA P-384's over M' with SHA-384 (DER, at most 104 bytes)
//   public key = ML-DSA-87's (2,592 bytes), then the P-384 point, uncompressed (97 bytes)
//
// `manifest.json.csig` holds the signature's standard base64. The test
// vectors are the meta repo's docs/vectors/signed-releases-v2.json (this
// folder's copy is checked against it in tier 1), made by Go and checked by
// Node there too.

import { createHash, createPublicKey, KeyObject, verify, VerifyKeyObjectInput } from "crypto";

export const COMPOSITE_PREFIX = "CompositeAlgorithmSignatures2025";
export const COMPOSITE_LABEL = "COMPSIG-MLDSA87-ECDSA-P384-SHA512";

/** Each use's ctx (DESIGN.md, "Signatures", "What's signed"). */
export const SIGNATURE_CONTEXTS = Object.freeze({
  desktop: "PassBundle desktop release v2",
  agent: "PassBundle agent release v2",
  cli: "PassBundle CLI release v2",
  siteRules: "PassBundle site rules v2",
  signingKey: "PassBundle signing key v1",
});

export const COMPOSITE_PUBLIC_KEY_LENGTH = 2689;
const MLDSA_PUBLIC_KEY_LENGTH = 2592;
const MLDSA_SIGNATURE_LENGTH = 4627;
const MAX_ECDSA_SIGNATURE_LENGTH = 104;
/** The most a .csig file may be: the longest signature's base64 is 6,308 characters. */
export const MAX_SIGNATURE_FILE = 8 * 1024;

// SubjectPublicKeyInfo headers for a raw ML-DSA-87 key (OID
// 2.16.840.1.101.3.4.3.19) and a raw P-384 point.
const MLDSA_SPKI = Buffer.from("30820a32300b060960864801650304031303820a2100", "hex");
const P384_SPKI = Buffer.from("3076301006072a8648ce3d020106052b81040022036200", "hex");

/** Why a signature isn't taken: not one ("form"), or which half doesn't check. */
export type CompositeRefusal = "form" | "mldsa" | "ecdsa" | "both";

/** A composite public key, ready to check signatures. */
export type CompositeKey = { readonly mlDsa: KeyObject; readonly ecdsa: KeyObject };

const STRICT_BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

/** Strict standard base64 (padded, nothing set past the end), or null. */
function strictBase64(text: string): Buffer | null {
  if (!STRICT_BASE64.test(text)) {
    return null;
  }
  const bytes = Buffer.from(text, "base64");
  return bytes.toString("base64") === text ? bytes : null;
}

/** A key as brand.json lists it (standard base64 of 2,689 bytes), or null for anything else. */
export function compositeKey(base64: string): CompositeKey | null {
  const bytes = typeof base64 === "string" ? strictBase64(base64) : null;
  if (bytes == null || bytes.length !== COMPOSITE_PUBLIC_KEY_LENGTH) {
    return null;
  }
  const point = bytes.subarray(MLDSA_PUBLIC_KEY_LENGTH);
  if (point[0] !== 0x04) {
    return null;
  }
  try {
    return {
      mlDsa: createPublicKey({
        key: Buffer.concat([MLDSA_SPKI, bytes.subarray(0, MLDSA_PUBLIC_KEY_LENGTH)]),
        format: "der",
        type: "spki",
      }),
      ecdsa: createPublicKey({
        key: Buffer.concat([P384_SPKI, point]),
        format: "der",
        type: "spki",
      }),
    };
  } catch {
    // A point that isn't on the curve.
    return null;
  }
}

/** RFC 10073's message representative for `message` signed with `ctx`. */
export function mPrime(ctx: string, message: Uint8Array): Buffer {
  const ctxBytes = Buffer.from(ctx, "utf8");
  if (ctxBytes.length > 255) {
    throw new RangeError("a ctx is at most 255 bytes");
  }
  return Buffer.concat([
    Buffer.from(COMPOSITE_PREFIX + COMPOSITE_LABEL, "utf8"),
    Buffer.from([ctxBytes.length]),
    ctxBytes,
    createHash("sha512").update(message).digest(),
  ]);
}

/**
 * A .csig file's signature: strict standard base64 with ASCII white space
 * around it allowed, as the desktop updater reads its files; null for
 * anything else, or a file larger than MAX_SIGNATURE_FILE.
 */
export function signatureFromFile(file: string): Buffer | null {
  if (typeof file !== "string" || file.length > MAX_SIGNATURE_FILE) {
    return null;
  }
  return strictBase64(file.replace(/^[\t\n\f\r ]+|[\t\n\f\r ]+$/g, ""));
}

/** Whether `der` is exactly a DER ECDSA-Sig-Value: minimal lengths and integers, nothing after. */
export function isStrictDer(der: Uint8Array): boolean {
  let at = 0;
  const length = (): number => {
    const first = der[at++];
    if (first === undefined) {
      return -1;
    }
    if (first < 0x80) {
      return first;
    }
    const long = der[at++];
    return first === 0x81 && long !== undefined && long >= 0x80 ? long : -1;
  };
  if (der[at++] !== 0x30) {
    return false;
  }
  const total = length();
  if (total < 0 || at + total !== der.length) {
    return false;
  }
  for (let i = 0; i < 2; i++) {
    if (der[at++] !== 0x02) {
      return false;
    }
    const l = length();
    if (l <= 0 || at + l > der.length) {
      return false;
    }
    // Positive, and no zero byte it doesn't need.
    if (der[at] & 0x80 || (l > 1 && der[at] === 0 && !(der[at + 1] & 0x80))) {
      return false;
    }
    at += l;
  }
  return at === der.length;
}

/**
 * Whether `signature` is `key`'s over `message` for `ctx`: null when both
 * halves check, else why not. Both are always checked, so the answer says
 * which failed.
 */
export function checkComposite(
  key: CompositeKey,
  ctx: string,
  message: Uint8Array,
  signature: Uint8Array,
): CompositeRefusal | null {
  if (
    signature.length <= MLDSA_SIGNATURE_LENGTH ||
    signature.length > MLDSA_SIGNATURE_LENGTH + MAX_ECDSA_SIGNATURE_LENGTH
  ) {
    return "form";
  }
  const der = signature.subarray(MLDSA_SIGNATURE_LENGTH);
  if (!isStrictDer(der)) {
    return "form";
  }
  const m = mPrime(ctx, message);
  // @types/node doesn't list `context` yet (Node 24.8 added it for ML-DSA).
  const mlDsa: VerifyKeyObjectInput & { context: Buffer } = {
    key: key.mlDsa,
    context: Buffer.from(COMPOSITE_LABEL, "utf8"),
  };
  const mlChecks = attempt(() =>
    verify(null, m, mlDsa, signature.subarray(0, MLDSA_SIGNATURE_LENGTH)),
  );
  const ecChecks = attempt(() => verify("sha384", m, { key: key.ecdsa, dsaEncoding: "der" }, der));
  if (mlChecks || ecChecks) {
    return null;
  }
  return !mlChecks && !ecChecks ? "both" : !mlChecks ? "mldsa" : "ecdsa";
}

/** checkComposite for a .csig file's contents. */
export function checkCompositeFile(
  key: CompositeKey,
  ctx: string,
  message: Uint8Array,
  file: string,
): CompositeRefusal | null {
  const signature = signatureFromFile(file);
  return signature == null ? "form" : checkComposite(key, ctx, message, signature);
}

function attempt(check: () => boolean): boolean {
  try {
    return check();
  } catch {
    return false;
  }
}
