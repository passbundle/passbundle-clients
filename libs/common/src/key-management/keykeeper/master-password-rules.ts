// Keykeeper: the master password rules for an account (DESIGN.md, "Master
// password rules (D47.3)"). Every screen that sets or changes an account's
// master password uses them, through upstream's input password component
// (libs/auth/src/angular/input-password): signing up, changing it, setting a
// first one, a legacy contact's takeover, and an admin's account recovery.
// The apps' core has the same rules (passbundle-apps, core/src/password_rules.rs).
// Both check the examples in master-password-rules-v1.vectors.json, a copy of
// the meta repo's docs/vectors/master-password-rules-v1.json, whose "about"
// says each rule; tier 1 checks the copy is the same file.
//
// Leaked passwords need the network, so they're checked apart from these, by
// the input password component through AuditService, and asked again at the
// next unlock when the service couldn't be reached (master-password-recheck.ts).

import * as zxcvbnModule from "zxcvbn";

import { EFFLongWordList } from "../../platform/misc/wordlist";

/** The fewest characters a master password has: code points, in NFC. */
export const MASTER_PASSWORD_FEWEST = 15;
/** The most characters a master password has. */
export const MASTER_PASSWORD_MOST = 256;
/** The part of the email before its @ counts once it has this many characters. */
const LOCAL_PART_FEWEST = 4;
/** The word a master password can't have in it. */
const WORD = "passbundle";
/** The least zxcvbn score a master password has. */
const LEAST_SCORE = 4;
/** zxcvbn reads only this many characters, as the core's zxcvbn does. */
const ZXCVBN_READS = 100;
/** Taken out of the password and the email before they're compared. */
const SEPARATORS = /[ \-._]/g;
/** Where an email or a name is split into the parts zxcvbn is given. */
const NOT_A_LETTER_OR_DIGIT = /[^\p{Alphabetic}\p{N}]/u;
/** A part has at least this many characters. */
const PART_FEWEST = 3;
/** A code point Unicode hasn't assigned, noncharacters included. */
const UNASSIGNED = /\p{Cn}/u;
/** How many words a suggestion has. */
const SUGGESTION_WORDS = 6;

/** Why a master password can't be set: only the first that's true is said. */
export type MasterPasswordProblem =
  "notText" | "unassigned" | "short" | "long" | "email" | "word" | "guessable";

/** What the check knows of the account: its email and name, where the screen has them. */
export type MasterPasswordAccount = {
  email?: string | null;
  name?: string | null;
};

/** The words for each problem, and for a leaked password (brand/messages.en.json). */
export const MASTER_PASSWORD_MESSAGE_KEYS: Record<MasterPasswordProblem | "leaked", string> = {
  notText: "keykeeperMasterPasswordNotText",
  unassigned: "keykeeperMasterPasswordUnassigned",
  short: "keykeeperMasterPasswordShort",
  long: "keykeeperMasterPasswordLong",
  email: "keykeeperMasterPasswordEmail",
  word: "keykeeperMasterPasswordWord",
  guessable: "keykeeperMasterPasswordGuessable",
  leaked: "keykeeperMasterPasswordLeaked",
};

/** zxcvbn's score, 0 to 4, for a password and its user inputs. */
export type MasterPasswordScore = (password: string, userInputs: string[]) => number;

/**
 * zxcvbn's own function. The package is CommonJS, so where a build or a test
 * compiles this import with interop (webpack, this library's jest) the
 * function is the module's `default`, and where it compiles it without (the
 * Angular libraries' jest) it's the module itself.
 */
const zxcvbn = ((zxcvbnModule as unknown as { default?: unknown }).default ??
  zxcvbnModule) as unknown as (password: string, userInputs?: string[]) => { score: number };

const zxcvbnScore: MasterPasswordScore = (password, userInputs) =>
  zxcvbn(password, userInputs).score;

/**
 * Whether the text is broken: an unpaired surrogate, U+0000, or U+FFFD (what
 * broken text becomes once it's been through UTF-8), as for a local vault.
 */
function isBroken(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const unit = text.charCodeAt(i);
    if (unit === 0 || unit === 0xfffd) {
      return true;
    }
    if (unit >= 0xd800 && unit <= 0xdbff) {
      const next = i + 1 < text.length ? text.charCodeAt(i + 1) : 0;
      if (next >= 0xdc00 && next <= 0xdfff) {
        i++;
        continue;
      }
      return true;
    }
    if (unit >= 0xdc00 && unit <= 0xdfff) {
      return true;
    }
  }
  return false;
}

/** In lowercase, with spaces, hyphens, dots, and underscores taken out. */
function compared(text: string): string {
  return text.toLowerCase().replace(SEPARATORS, "");
}

/** The email as it's compared: trimmed, in lowercase. */
function emailOf(account: MasterPasswordAccount): string {
  return (account.email ?? "").trim().toLowerCase();
}

/** The runs of letters and digits of 3 characters or more. */
function partsOf(text: string): string[] {
  return text.split(NOT_A_LETTER_OR_DIGIT).filter((part) => Array.from(part).length >= PART_FEWEST);
}

/** How many characters a master password has: code points, in NFC. */
export function masterPasswordCharacters(password: string): number {
  return Array.from(password.normalize("NFC")).length;
}

/**
 * zxcvbn's user inputs for an account, in this order, each once: the email,
 * its parts, the word, the name, and its parts.
 */
export function masterPasswordUserInputs(account: MasterPasswordAccount): string[] {
  const inputs: string[] = [];
  const add = (text: string) => {
    if (text !== "" && !inputs.includes(text)) {
      inputs.push(text);
    }
  };
  const email = emailOf(account);
  if (email !== "") {
    add(email);
    partsOf(email).forEach(add);
  }
  add(WORD);
  const name = (account.name ?? "").trim().toLowerCase();
  if (name !== "") {
    add(name);
    partsOf(name).forEach(add);
  }
  return inputs;
}

/**
 * The first reason a master password can't be set for this account, or null
 * when it can (leaked passwords aside). `score` is zxcvbn's, for the tests.
 */
export function masterPasswordProblem(
  password: string,
  account: MasterPasswordAccount,
  score: MasterPasswordScore = zxcvbnScore,
): MasterPasswordProblem | null {
  if (isBroken(password)) {
    return "notText";
  }
  if (UNASSIGNED.test(password)) {
    return "unassigned";
  }
  const nfc = password.normalize("NFC");
  const characters = Array.from(nfc);
  if (characters.length < MASTER_PASSWORD_FEWEST) {
    return "short";
  }
  if (characters.length > MASTER_PASSWORD_MOST) {
    return "long";
  }
  const typed = compared(nfc);
  const email = emailOf(account);
  if (email !== "") {
    // An email of separators alone compares as nothing, which every
    // password contains: it's no rule then.
    const whole = compared(email);
    if (whole !== "" && typed.includes(whole)) {
      return "email";
    }
    const at = email.indexOf("@");
    const localPart = compared(at >= 0 ? email.slice(0, at) : email);
    if (Array.from(localPart).length >= LOCAL_PART_FEWEST && typed.includes(localPart)) {
      return "email";
    }
  }
  if (typed.includes(WORD)) {
    return "word";
  }
  const read = characters.slice(0, ZXCVBN_READS).join("");
  if (score(read, masterPasswordUserInputs(account)) < LEAST_SCORE) {
    return "guessable";
  }
  return null;
}

/** A random number below `below`, from 32 random bits, each number as likely. */
export type MasterPasswordRandom = () => number;

const cryptoRandom: MasterPasswordRandom = () =>
  globalThis.crypto.getRandomValues(new Uint32Array(1))[0];

function randomBelow(below: number, random: MasterPasswordRandom): number {
  // The largest multiple of `below` that 32 bits hold: anything at or above
  // it is drawn again, so no number is likelier than another.
  const limit = Math.floor(0x1_0000_0000 / below) * below;
  for (;;) {
    const value = random();
    if (value < limit) {
      return value % below;
    }
  }
}

/**
 * What an organization's master password policy asks for, as far as a
 * suggestion can give it (`MasterPasswordPolicyOptions`'s own names).
 */
export type MasterPasswordSuggestionPolicy = {
  minLength?: number;
  requireUpper?: boolean;
  requireNumbers?: boolean;
  requireSpecial?: boolean;
};

/** How many suggestions are made before giving up (none is likely to be turned down). */
const SUGGESTION_TRIES = 100;
/** Words picked for one suggestion, at most, to reach a policy's minimum. */
const SUGGESTION_PICKS = 200;

/** The symbols an organization's policy counts (DefaultPolicyService). */
const POLICY_SYMBOLS = "!@#$%^&*";

/**
 * A master password to suggest ("Suggest one"): six random words from EFF's
 * long list (77.5 bits), in lowercase, between hyphens, as local vaults'
 * suggestions are made. An organization's policy gets what it asks for on
 * top: each word capitalized, a digit and a symbol at the end, and more
 * words for a longer minimum. One these rules wouldn't take for this account
 * (none is likely) is made again; null after `SUGGESTION_TRIES`, so it
 * always comes back. `random` gives 32 random bits, for the tests.
 */
export function suggestMasterPassword(
  account: MasterPasswordAccount,
  random: MasterPasswordRandom = cryptoRandom,
  policy: MasterPasswordSuggestionPolicy | null = null,
): string | null {
  const word = () => EFFLongWordList[randomBelow(EFFLongWordList.length, random)];
  const least = policy?.minLength ?? 0;
  if (least > MASTER_PASSWORD_MOST) {
    // Longer than any master password can be: none fits.
    return null;
  }
  for (let tries = 0; tries < SUGGESTION_TRIES; tries++) {
    const words: string[] = [];
    for (let i = 0; i < SUGGESTION_WORDS; i++) {
      words.push(word());
    }
    const shaped = () => {
      const written = policy?.requireUpper
        ? words.map((w) => w.charAt(0).toUpperCase() + w.slice(1))
        : words;
      let end = "";
      if (policy?.requireNumbers) {
        end += String(randomBelow(10, random));
      }
      if (policy?.requireSpecial) {
        end += POLICY_SYMBOLS[randomBelow(POLICY_SYMBOLS.length, random)];
      }
      return written.join("-") + end;
    };
    let suggested = shaped();
    // Words added until it's as long as the policy asks; one that would make
    // it longer than a master password can be is put back for another.
    for (let picks = 0; suggested.length < least && picks < SUGGESTION_PICKS; picks++) {
      words.push(word());
      suggested = shaped();
      if (masterPasswordCharacters(suggested) > MASTER_PASSWORD_MOST) {
        words.pop();
        suggested = shaped();
      }
    }
    if (suggested.length >= least && masterPasswordProblem(suggested, account) == null) {
      return suggested;
    }
  }
  return null;
}
