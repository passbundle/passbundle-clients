// Keykeeper: the save prompt's offer to save a login in the person's other
// account (DESIGN.md, "Work and personal", "Nudges both ways"). Only with a
// work account and a personal account both signed in on this device; saving
// into the personal account a login that looks like work offers Work, and the
// other way round. Never blocks the prompt's own Save. "No" is remembered for
// the site on this device, and nothing about any of it is sent anywhere.
//
// Saving there needs the other account's keys, so the offer is made only
// while that account is unlocked too.

import { firstValueFrom } from "rxjs";

import {
  GlobalStateProvider,
  KEYKEEPER_WORK_PERSONAL_DISK,
  KeyDefinition,
} from "@bitwarden/common/platform/state";
import { UserId } from "@bitwarden/common/types/guid";
import { nudgeSite, workOrPersonal } from "@bitwarden/common/vault/keykeeper/work-or-personal";
import {
  KeykeeperWorkPersonalAccounts,
  WorkPersonalAccount,
} from "@bitwarden/common/vault/keykeeper/work-personal-accounts";

/** The sites where the person said "No" to the offer, on this device. */
export const NUDGE_NO_SITES = new KeyDefinition<string[]>(
  KEYKEEPER_WORK_PERSONAL_DISK,
  "nudgeNoSites",
  {
    deserializer: (value) =>
      Array.isArray(value) ? value.filter((s): s is string => typeof s === "string") : [],
  },
);

/** At most this many sites are kept; the oldest go first. */
const MAX_NO_SITES = 500;

/** The offer the background makes for a login on a site, with the account it saves into. */
export type NudgeOffer = {
  to: "work" | "personal";
  account: WorkPersonalAccount;
  site: string;
};

export class KeykeeperWorkPersonalNudges {
  constructor(
    private readonly accounts: KeykeeperWorkPersonalAccounts,
    private readonly globalStateProvider: GlobalStateProvider,
  ) {}

  /**
   * The offer for a login being saved into the active account, or null: no
   * other account of the other kind signed in and unlocked, a site the person
   * said "No" for, or a login that doesn't look like it belongs there.
   */
  async offer(
    activeUserId: UserId,
    login: { username?: string | null; uri?: string | null },
  ): Promise<NudgeOffer | null> {
    const uris = login.uri ? [login.uri] : [];
    const site = nudgeSite({ uris });
    if (site == null || (await this.noSites()).includes(site)) {
      return null;
    }
    const all = await this.accounts.accounts();
    const active = all.find((a) => a.userId === activeUserId);
    if (active == null) {
      return null;
    }
    const to = active.kind === "work" ? "personal" : "work";
    const other = all.find((a) => a.userId !== activeUserId && a.kind === to && a.unlocked);
    if (other == null) {
      return null;
    }
    const workId = to === "work" ? other.userId : active.userId;
    const personalId = to === "personal" ? other.userId : active.userId;
    const [work, personal] = await Promise.all([
      this.accounts.workSide(workId),
      this.accounts.personalSide(personalId),
    ]);
    const answer = workOrPersonal({ username: login.username, uris }, work, personal);
    return answer === to ? { to, account: other, site } : null;
  }

  /** "No": this site never offers again on this device, either way. */
  async rememberNo(site: string): Promise<void> {
    await this.globalStateProvider.get(NUDGE_NO_SITES).update((sites) => {
      const kept = (sites ?? []).filter((s) => s !== site);
      kept.push(site);
      return kept.slice(-MAX_NO_SITES);
    });
  }

  private async noSites(): Promise<string[]> {
    return (await firstValueFrom(this.globalStateProvider.get(NUDGE_NO_SITES).state$)) ?? [];
  }
}
