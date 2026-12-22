// Keykeeper: "Sign in with a device" with quantum-safe keys (DESIGN.md in the
// meta repo, "Approving a sign-in from another device", "Quantum-safe
// requests"; "Quantum-safe encryption", piece 4). The device asking makes a
// hybrid key pair (MLKEM1024-P384) for its one request, in place of upstream's
// RSA-2048 pair; the approving device wraps the user key to it with the hybrid
// wrap, purpose 4 ("sign-in approval"), bound to the request's id and the
// account's email in lower case; the device asking opens it with its own key.
// No RSA anywhere: the server refuses an RSA request key and an RSA approval.
// The web vault and the extension (AuthRequestService and the sign-in page)
// and the command-line tool (`login --device`) go through here. Pinned by
// docs/vectors/device-approval-v2.json and device-signin-v2.json (copies
// beside this file), which Go's own HPKE checks in Tier 1.
import {
  HybridKeyPair,
  HybridPurpose,
  HybridRefusal,
  hybridPublicKeyFromBase64,
  wrapHybrid,
} from "@bitwarden/key-management";

/** What the approving side says for a request whose key isn't a quantum-safe one. */
export const NOT_A_QUANTUM_SAFE_REQUEST =
  "This sign-in request doesn't have a quantum-safe key, so nothing was sent. Deny it, then update the app that asked.";

/** What the asking side says for an approval whose key doesn't open here. */
export const NOT_AN_APPROVAL_THAT_OPENS =
  "The approval didn't carry a key that opens your vault. Send a new request, or use your master password.";

/**
 * A new key pair for one request: the public key (1,668 bytes) for
 * `publicKey`, and the private form (format 1, the KEM id, the 32-byte seed)
 * that the device asking keeps until the request ends, where upstream kept
 * its RSA private key.
 */
export async function newSignInRequestKey(): Promise<{
  publicKey: Uint8Array;
  privateKey: Uint8Array;
}> {
  const pair = await HybridKeyPair.generate();
  return { publicKey: pair.publicKey, privateKey: pair.privateForm() };
}

/**
 * The public key a request's kept private form makes: what the phrase is made
 * from when the page comes back to a request, never the key the server sends.
 */
export async function signInRequestPublicKey(privateKey: Uint8Array): Promise<Uint8Array> {
  return (await HybridKeyPair.fromPrivateForm(privateKey)).publicKey;
}

/** The context an approval is bound to: the request's id, and the account's email in lower case. */
export function signInApprovalContext(requestId: string, email: string): string[] {
  return [requestId, email.trim().toLowerCase()];
}

/**
 * The user key (64 bytes) wrapped to a request's public key (base64, as the
 * server lists it): purpose 4, for that request and the account's email. A key
 * that isn't a hybrid key whose two halves are keys (an RSA key included) is
 * refused, with nothing wrapped.
 */
export async function wrapUserKeyForSignInRequest(
  publicKey: string,
  requestId: string,
  email: string,
  userKey: Uint8Array,
): Promise<string> {
  try {
    return await wrapHybrid(
      hybridPublicKeyFromBase64(publicKey),
      HybridPurpose.SignInApproval,
      signInApprovalContext(requestId, email),
      userKey,
    );
  } catch (e) {
    if (e instanceof HybridRefusal) {
      throw new Error(NOT_A_QUANTUM_SAFE_REQUEST);
    }
    throw e;
  }
}

/**
 * The user key from an approval's `key`: the hybrid wrap, opened with the
 * request's own key (its public key made from its own seed) as purpose 4, for
 * this request's id and the email it asked with, 64 bytes. Anything else, an
 * RSA wrap included, is refused with NOT_AN_APPROVAL_THAT_OPENS.
 */
export async function openSignInApproval(
  privateKey: Uint8Array,
  key: string,
  requestId: string,
  email: string,
): Promise<Uint8Array> {
  try {
    const pair = await HybridKeyPair.fromPrivateForm(privateKey);
    return await pair.open(
      key,
      HybridPurpose.SignInApproval,
      signInApprovalContext(requestId, email),
    );
  } catch {
    throw new Error(NOT_AN_APPROVAL_THAT_OPENS);
  }
}
