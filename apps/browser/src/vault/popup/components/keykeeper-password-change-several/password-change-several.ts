// Keykeeper: what "Change several" picks and says (DESIGN.md, "Assisted
// password change", "Change several"): the logins each source offers, only
// those the person may change; how many are ticked at first, at most 50; what
// the confirm screen counts; and how the report groups and totals a batch.
// Pure, so it's tested on its own (password-change-several.spec.ts).

import {
  checksPassword,
  isWeakScore,
  passwordScore,
  reusedPasswords,
  StrengthScorer,
} from "@bitwarden/common/dirt/keykeeper/password-health";
import { changeOutlook } from "@bitwarden/common/tools/keykeeper/password-change-asks";
import {
  mayChangePassword,
  passwordChangeWebsite,
} from "@bitwarden/common/vault/keykeeper/password-change";
import { CipherView } from "@bitwarden/common/vault/models/view/cipher.view";

import {
  BATCH_MAX,
  BatchResult,
  BatchState,
} from "../../../../autofill/keykeeper/password-change/password-change-messages";

/** Where the logins to change come from. There's no "everything". */
export type SeveralSource = "weak" | "reused" | "exposed" | "folder" | "pick" | "handed";

/** A place to pick a folder's logins from: a personal folder, a shared folder, or an owner's items. */
export type SeveralPlace = {
  kind: "personal" | "folder" | "organization" | "sharedFolder";
  folderId?: string | null;
  collectionId?: string;
  organizationId?: string;
};

/** The logins the person may change on their sites (rule 6, with each organization's setting), in order. */
export function changeable(
  ciphers: CipherView[],
  allows: (organizationId: string) => boolean,
): CipherView[] {
  return ciphers.filter((c) => mayChangePassword(c, allows));
}

/** Weak passwords, by Health's rules. */
export function weakOnes(ciphers: CipherView[], score: StrengthScorer): CipherView[] {
  return ciphers.filter((c) => checksPassword(c, true) && isWeakScore(passwordScore(c, score)));
}

/** Reused passwords, by Health's rules. */
export function reusedOnes(ciphers: CipherView[]): CipherView[] {
  return reusedPasswords(ciphers.filter((c) => checksPassword(c, true)));
}

/** Exposed passwords, by the breach check's answers (seen at least once). */
export function exposedOnes(
  ciphers: CipherView[],
  exposed: ReadonlyMap<string, number | null>,
): CipherView[] {
  return ciphers.filter(
    (c) => checksPassword(c, true) && (exposed.get(c.login.password) ?? 0) > 0,
  );
}

/** The logins in one place. */
export function inPlace(ciphers: CipherView[], place: SeveralPlace): CipherView[] {
  return ciphers.filter((c) => {
    switch (place.kind) {
      case "personal":
        return c.organizationId == null;
      case "folder":
        return c.organizationId == null && (c.folderId ?? null) === (place.folderId ?? null);
      case "organization":
        return c.organizationId === place.organizationId;
      case "sharedFolder":
        return (c.collectionIds ?? []).includes(place.collectionId ?? "");
    }
  });
}

/** What's ticked once a source is picked: its first 50 logins. Nothing before a source is picked. */
export function firstTicked(offered: CipherView[]): Set<string> {
  return new Set(offered.slice(0, BATCH_MAX).map((c) => c.id));
}

/** A login's site, as the confirm screen names it. */
export function siteOf(cipher: CipherView): string {
  const website = passwordChangeWebsite(cipher.login?.uris);
  try {
    return website == null ? "" : new URL(website).host;
  } catch {
    return "";
  }
}

export type ConfirmCounts = {
  total: number;
  /** Each different site, in order. */
  sites: string[];
  /** With an authenticator key: likely to go through on their own. */
  onTheirOwn: number;
  /** Probably need the person: a site known to send a code, without a key, or one that changes by email link. */
  needYou: number;
  unknown: number;
};

/** What the confirm screen counts, from what's on the device. */
export function confirmCounts(ciphers: CipherView[]): ConfirmCounts {
  const counts: ConfirmCounts = { total: ciphers.length, sites: [], onTheirOwn: 0, needYou: 0, unknown: 0 };
  for (const cipher of ciphers) {
    const site = siteOf(cipher);
    if (site !== "" && !counts.sites.includes(site)) {
      counts.sites.push(site);
    }
    const outlook = changeOutlook(site, !!cipher.login?.totp);
    if (outlook === "onItsOwn") {
      counts.onTheirOwn++;
    } else if (outlook === "needsYou") {
      counts.needYou++;
    } else {
      counts.unknown++;
    }
  }
  return counts;
}

/** The report's results, in the order it lists them. */
export const REPORT_ORDER: BatchResult[] = [
  "waiting",
  "running",
  "changed",
  "refused",
  "unsure",
  "blocked",
  "skipped",
];

/** Each result's heading on the report (messages' keys). */
export const REPORT_WORDS: Record<BatchResult, string> = {
  waiting: "keykeeperChangeSeveralWaiting",
  running: "keykeeperChangeResultRunning",
  changed: "keykeeperChangeResultChanged",
  refused: "keykeeperChangeResultRefused",
  unsure: "keykeeperChangeResultUnsure",
  blocked: "keykeeperChangeSeveralBlocked",
  skipped: "keykeeperChangeSeveralSkipped",
};

/** How many logins have each result. */
export function totals(rows: BatchState["rows"]): Record<BatchResult, number> {
  const counts = Object.fromEntries(REPORT_ORDER.map((r) => [r, 0])) as Record<BatchResult, number>;
  for (const row of rows) {
    if (row.result != null) {
      counts[row.result]++;
    }
  }
  return counts;
}

/** The logins waiting for the person, grouped by what they have to do there, in the order first seen. */
export function groupWaiting(rows: BatchState["rows"]): { need: string; ids: string[] }[] {
  const groups: { need: string; ids: string[] }[] = [];
  for (const row of rows) {
    if (row.result !== "waiting") {
      continue;
    }
    const need = row.reason ?? "keykeeperChangeSeveralNeedFinish";
    const group = groups.find((g) => g.need === need);
    if (group == null) {
      groups.push({ need, ids: [row.cipherId] });
    } else {
      group.ids.push(row.cipherId);
    }
  }
  return groups;
}
