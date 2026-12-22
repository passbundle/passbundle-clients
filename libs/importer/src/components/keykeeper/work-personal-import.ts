// Keykeeper: an import into a work account that "Remove individual vault"
// binds sorts each login before anything is saved (DESIGN.md, "Work and
// personal", "Imports sort before saving"): work ones to the person's own
// folder, personal ones to their personal account when it's signed in and
// unlocked on this device (otherwise they're counted and left where they
// were), and unsure ones to one short review first. This is what decides and
// what the screens say; sorted-import.ts saves it.

import { CollectionView } from "@bitwarden/common/admin-console/models/collections";
import {
  isWeakScore,
  passwordScore,
  reusedPasswords,
  StrengthScorer,
} from "@bitwarden/common/dirt/keykeeper/password-health";
import { CipherType } from "@bitwarden/common/vault/enums";
import {
  PersonalSide,
  reviewStart,
  sortLogin,
  websiteHost,
  WorkSide,
} from "@bitwarden/common/vault/keykeeper/work-or-personal";
import { isOwnFolder } from "@bitwarden/common/vault/keykeeper/work-personal-accounts";
import { CipherView } from "@bitwarden/common/vault/models/view/cipher.view";

import { ImportResult } from "../../models/import-result";

/**
 * Whether the import page offers this shared folder: one the person manages, as upstream has it,
 * or their own folder, which they can add to but don't manage. Without it, the page was closed to
 * everyone an organization keeps out of Personal who manages no folder.
 */
export function mayImportInto(folder: CollectionView): boolean {
  return folder.manage || isOwnFolder(folder);
}

/** Where one item goes. */
export type Destination = "work" | "personal" | "skip";

/** An unsure login, as the review lists it. */
export type ReviewRow = {
  /** Its place in the parsed import. */
  index: number;
  /** The site, or the item's name when it has no website. */
  site: string;
  username: string;
  /** Where the review starts it (reviewStart). */
  start: Destination;
};

/** The import, sorted, by each item's place in it. */
export type ImportSplit = {
  work: number[];
  personal: number[];
  review: ReviewRow[];
};

function urisOf(cipher: CipherView): string[] {
  return (cipher.login?.uris ?? []).map((u) => u.uri ?? "").filter((u) => u !== "");
}

/** The site a login is for, as the review shows it: its first website's host, or its name. */
export function siteName(cipher: CipherView): string {
  for (const uri of urisOf(cipher)) {
    const host = websiteHost(uri);
    if (host != null) {
      return host;
    }
  }
  return (cipher.name ?? "").trim();
}

/**
 * Sorts each item of an import. Logins go by the classifier; anything else
 * (a note, a card) has nothing to go by, so the review asks, as the apps do:
 * the organization's admins see what goes to Work.
 */
export function splitImport(
  ciphers: CipherView[],
  work: WorkSide,
  personal: PersonalSide | null,
): ImportSplit {
  const split: ImportSplit = { work: [], personal: [], review: [] };
  ciphers.forEach((cipher, index) => {
    if (cipher.type !== CipherType.Login) {
      split.review.push({ index, site: siteName(cipher), username: "", start: "skip" });
      return;
    }
    const sorting = sortLogin(
      { username: cipher.login?.username, uris: urisOf(cipher) },
      work,
      personal,
    );
    if (sorting.answer === "work") {
      split.work.push(index);
    } else if (sorting.answer === "personal") {
      split.personal.push(index);
    } else {
      split.review.push({
        index,
        site: siteName(cipher),
        username: (cipher.login?.username ?? "").trim(),
        start: reviewStart(sorting),
      });
    }
  });
  return split;
}

/** The import once the review is answered: each row's choice, in the review's order. */
export function decide(
  split: ImportSplit,
  choices: readonly Destination[],
): { work: number[]; personal: number[]; skipped: number } {
  const work = [...split.work];
  const personal = [...split.personal];
  let skipped = 0;
  split.review.forEach((row, i) => {
    const choice = choices[i] ?? "skip";
    if (choice === "work") {
      work.push(row.index);
    } else if (choice === "personal") {
      personal.push(row.index);
    } else {
      skipped++;
    }
  });
  const byPlace = (a: number, b: number) => a - b;
  return { work: work.sort(byPlace), personal: personal.sort(byPlace), skipped };
}

/**
 * The part of an import with only these items, in the import's order, with
 * the folders and shared folders they're in (renumbered), and nothing else.
 */
export function pickItems(parsed: ImportResult, indexes: readonly number[]): ImportResult {
  const result = new ImportResult();
  result.success = parsed.success;
  result.errorMessage = parsed.errorMessage;
  const newIndex = new Map<number, number>();
  for (const index of indexes) {
    const cipher = parsed.ciphers[index];
    if (cipher == null || newIndex.has(index)) {
      continue;
    }
    newIndex.set(index, result.ciphers.push(cipher) - 1);
  }
  const folderIndex = new Map<number, number>();
  for (const [cipher, folder] of parsed.folderRelationships ?? []) {
    const c = newIndex.get(cipher);
    if (c == null || parsed.folders[folder] == null) {
      continue;
    }
    if (!folderIndex.has(folder)) {
      folderIndex.set(folder, result.folders.push(parsed.folders[folder]) - 1);
    }
    result.folderRelationships.push([c, folderIndex.get(folder)!]);
  }
  const collectionIndex = new Map<number, number>();
  for (const [cipher, collection] of parsed.collectionRelationships ?? []) {
    const c = newIndex.get(cipher);
    if (c == null || parsed.collections[collection] == null) {
      continue;
    }
    if (!collectionIndex.has(collection)) {
      collectionIndex.set(collection, result.collections.push(parsed.collections[collection]) - 1);
    }
    result.collectionRelationships.push([c, collectionIndex.get(collection)!]);
  }
  return result;
}

/** How many of what went in have weak passwords, and how many are reused within where they went. */
export function weakAndReused(
  groups: readonly CipherView[][],
  score: StrengthScorer | null,
): { weak: number | null; reused: number } {
  const logins = (ciphers: CipherView[]) =>
    ciphers.filter(
      (c) => c.type === CipherType.Login && c.login?.password != null && c.login.password !== "",
    );
  let weak = 0;
  let reused = 0;
  for (const group of groups) {
    const checked = logins(group);
    reused += reusedPasswords(checked).length;
    if (score != null) {
      weak += checked.filter((c) => isWeakScore(passwordScore(c, score))).length;
    }
  }
  return { weak: score == null ? null : weak, reused };
}

/** Where the import came from, for where the logins it didn't bring in still are. */
export type SortedSource = { browser: string } | { file: true };

/** What a sorted import did, for its last screen. */
export type SortedOutcome = {
  organizationName: string;
  source: SortedSource;
  /** Went to the person's own folder. */
  work: number;
  /** Of those, how many have a different password from a login they already had. */
  differs: number;
  /** Went to the personal account. */
  personal: number;
  personalEmail: string | null;
  /** Personal ones with no personal account to put them in. */
  notImported: number;
  /** Skipped on the review. */
  skipped: number;
  /** Already there (same site, username, and password), or twice in the file. */
  alreadyThere: number;
  /** No password: nothing to sign in with. */
  empty: number;
  weak: number | null;
  reused: number;
};

/** The last screen, as many lines as apply, in DESIGN.md's words. */
export function outcomeLines(o: SortedOutcome): string[] {
  const lines: string[] = [];
  if (o.work > 0) {
    lines.push(`${o.work} went to My items in ${o.organizationName}.`);
  }
  if (o.differs > 0) {
    lines.push(
      o.differs === 1
        ? "1 differs from a login you already have: compare it in My items."
        : `${o.differs} differ from a login you already have: compare them in My items.`,
    );
  }
  if (o.personal > 0) {
    lines.push(
      `${o.personal} went to your personal account${o.personalEmail ? ` (${o.personalEmail})` : ""}.`,
    );
  }
  if (o.notImported > 0) {
    const where = "browser" in o.source ? `in ${o.source.browser}` : "in the file";
    lines.push(
      (o.notImported === 1
        ? `1 personal login wasn't imported. It's still ${where}.`
        : `${o.notImported} personal logins weren't imported. They're still ${where}.`) +
        " To bring them in, sign in to your personal account in the PassBundle app or the browser extension and import again.",
    );
  }
  if (o.skipped > 0) {
    lines.push(o.skipped === 1 ? "1 was skipped." : `${o.skipped} were skipped.`);
  }
  if (o.alreadyThere > 0) {
    lines.push(
      o.alreadyThere === 1 ? "1 was already there." : `${o.alreadyThere} were already there.`,
    );
  }
  if (o.empty > 0) {
    lines.push(
      o.empty === 1
        ? "1 had no password and was skipped."
        : `${o.empty} had no password and were skipped.`,
    );
  }
  const weak = o.weak ?? 0;
  if (weak > 0 && o.reused > 0) {
    lines.push(
      `${weak} ${weak === 1 ? "has a weak password" : "have weak passwords"} and ${o.reused} ${o.reused === 1 ? "is" : "are"} reused. Health lists them.`,
    );
  } else if (weak > 0) {
    lines.push(
      `${weak} ${weak === 1 ? "has a weak password" : "have weak passwords"}. Health lists them.`,
    );
  } else if (o.reused > 0) {
    lines.push(`${o.reused} ${o.reused === 1 ? "is" : "are"} reused. Health lists them.`);
  }
  if (lines.length === 0) {
    lines.push("Nothing new came in.");
  }
  return lines;
}

/** Before anything is read, when the person's own folder isn't made yet. */
export function notReadyText(organizationName: string): string {
  return `Your folder in ${organizationName} isn't ready yet. It's made the next time an owner or admin has PassBundle open. Try again later.`;
}

/**
 * Before an import PassBundle can't sort, because its importer saves the items
 * itself as it reads them (KeePass's .kdbx, 1Password's own sign-in): where
 * everything goes, who sees it, and how to sort it instead.
 */
export function unsortedText(organizationName: string): string {
  return `PassBundle can't sort this kind of import into work and personal. Everything in it goes to My items in ${organizationName}, where ${organizationName}'s owners and admins can see it. To sort it first, export a CSV file from the other password manager and import that instead.`;
}

/** Before Import, when the personal account is signed in here but locked. */
export function unlockText(email: string): string {
  return `Unlock ${email} to bring your personal logins in too.`;
}

/** The review's title and what it says. */
export const REVIEW_TITLE = "Work or personal?";
export const REVIEW_INTRO =
  "PassBundle couldn't tell where these go. Check each one, then choose Import.";
