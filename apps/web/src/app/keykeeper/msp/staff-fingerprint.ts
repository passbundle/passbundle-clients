// Keykeeper: each staff member's fingerprint phrase on the MSP console's
// Staff list (DESIGN.md, "Key fingerprints"). Staff get each client's key when
// an MSP admin's console confirms them, wrapped to the quantum-safe public key
// the server gives for them. The phrase is upstream's, made here from that key and
// the person's account id, the same words their own Settings, My account
// shows from the key their device holds, so someone who compares the two can
// tell whether the server handed out a key of its own. Showing it changes
// nothing about who is confirmed, or when.

import { hybridFingerprintPhrase, hybridPublicKeyFromBase64 } from "@bitwarden/key-management";

/**
 * A staff member as the server lists them, with the quantum-safe public key it
 * holds for them, which organizations' keys are wrapped to (DESIGN.md,
 * "Quantum-safe encryption").
 */
export type StaffKey = { userId: string; keykeeperKemPublicKey?: string | null };

/**
 * A staff member's phrase: upstream's computation over their hybrid public key
 * and account id, 8 words (DESIGN.md, Q8), joined by hyphens as account
 * settings show it; or null when the server gives no such key for them (an
 * account with no keys yet) or one that isn't one.
 */
export async function staffPhrase(person: StaffKey): Promise<string | null> {
  if (person.keykeeperKemPublicKey == null || person.keykeeperKemPublicKey === "") {
    return null;
  }
  try {
    const words = await hybridFingerprintPhrase(
      person.userId,
      hybridPublicKeyFromBase64(person.keykeeperKemPublicKey),
    );
    return words.length > 0 ? words.join("-") : null;
  } catch {
    return null;
  }
}

/** Every staff member's phrase, by account id; those without one are left out. */
export async function staffPhrases(staff: StaffKey[]): Promise<Map<string, string>> {
  const phrases = new Map<string, string>();
  for (const person of staff) {
    const phrase = await staffPhrase(person);
    if (phrase != null) {
      phrases.set(person.userId, phrase);
    }
  }
  return phrases;
}

/**
 * What to compare, and how: the person reads their own phrase to whoever is
 * looking at the Staff list. Someone looking at their own row can check it
 * themselves.
 */
export function compareLine(
  person: { name: string | null; email: string },
  isYou: boolean,
): string {
  if (isYou) {
    return "Yours. Your Settings, My account shows the same phrase. If it's different, the key this server gives out for you isn't yours: tell your MSP's other admins.";
  }
  const who = person.name?.trim() || person.email;
  return `Ask ${who} to read the phrase in Settings, My account. If it's different, remove them from your staff: the key this server gave out for them isn't theirs.`;
}
