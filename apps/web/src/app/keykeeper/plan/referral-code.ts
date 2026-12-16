// Keykeeper: a referral code on the Plan page (DESIGN.md, "Perks, referral
// codes and the price lock", "Referral codes"). Every paying account and
// organization has one, made the first time its Plan page asks
// (`GET /api/keykeeper/referral-code`, with `organization` or `msp` as
// `GET /api/keykeeper/plan`), and only whoever manages the plan is told it:
// everyone else gets 404. A referral code only records who brought whom.
import { AuthRoute } from "@bitwarden/angular/auth/constants";
import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { PlanWhose } from "@bitwarden/common/billing/keykeeper/plan-words";

import { whoseFields } from "./plan-api";

/** A plan's referral code, and the share of what a referred customer pays. */
export type KeykeeperReferralCode = { code: string; sharePercent: number };

/** Letters and digits, as perk codes and referral codes are made. */
const CODE = /^[A-Za-z0-9]{3,32}$/;

/** The server's answer, or null for no code (a plan that isn't paying) or one this code doesn't understand. */
export function referralCodeFrom(answer: unknown): KeykeeperReferralCode | null {
  if (answer == null || typeof answer !== "object") {
    return null;
  }
  const { code, sharePercent } = answer as { code?: unknown; sharePercent?: unknown };
  if (typeof code !== "string" || !CODE.test(code)) {
    return null;
  }
  return {
    code,
    sharePercent:
      typeof sharePercent === "number" && Number.isFinite(sharePercent) && sharePercent > 0
        ? sharePercent
        : 0,
  };
}

/** The plan's referral code, for whoever manages it. Throws the server's 404 for anyone else. */
export async function referralCode(
  apiService: ApiService,
  whose: PlanWhose,
): Promise<KeykeeperReferralCode | null> {
  const query = new URLSearchParams(whoseFields(whose) as Record<string, string>).toString();
  const answer: unknown = await apiService.send(
    "GET",
    `/keykeeper/referral-code${query === "" ? "" : `?${query}`}`,
    null,
    true,
    true,
  );
  return referralCodeFrom(answer);
}

/**
 * The web vault's sign-up page with the code filled in, at the vault's own
 * address: "https://vault.example.com/#/signup?code=ABCD2345".
 */
export function referralLink(vaultAddress: string, code: string): string {
  const base = vaultAddress.split("#")[0];
  return `${base}#/${AuthRoute.SignUp}?code=${encodeURIComponent(code)}`;
}
