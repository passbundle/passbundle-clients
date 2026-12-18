import { Injectable } from "@angular/core";

import { ChangeVerification } from "@bitwarden/admin-console/common";
import { ApiService } from "@bitwarden/common/abstractions/api.service";
import {
  orgPasskeyAskAgainFrom,
  OwnPasskeyAskAgain,
  ownPasskeyAskAgainFrom,
  PasskeyAskAgain,
  PasskeyAskAgainMode,
} from "@bitwarden/common/admin-console/keykeeper/passkey-ask-again";

/** An organization's setting as its Settings page has it, with its MSP's word on it. */
export type OrgPasskeyAskAgainView = PasskeyAskAgain & {
  msp: { id: string; name: string } | null;
  requiredByMsp: boolean;
};

function orgView(answer: unknown): OrgPasskeyAskAgainView {
  const a = (answer ?? {}) as {
    msp?: { id: string; name: string } | null;
    requiredByMsp?: unknown;
  };
  return {
    ...orgPasskeyAskAgainFrom(answer),
    msp: a.msp ?? null,
    requiredByMsp: a.requiredByMsp === true,
  };
}

/**
 * Keykeeper: asking again before a passkey sign-in (DESIGN.md, "Asking again before a passkey
 * sign-in (D38)"): the person's own setting and an organization's. Each change carries the
 * person's proof (ChangeVerification, "Confirming sensitive changes").
 */
@Injectable({ providedIn: "root" })
export class KeykeeperPasskeyAskAgainApiService {
  constructor(private readonly apiService: ApiService) {}

  /** The person's own, their chosen sites encrypted with their account's key. */
  async getOwn(): Promise<OwnPasskeyAskAgain> {
    return ownPasskeyAskAgainFrom(
      await this.apiService.send("GET", "/keykeeper/accounts/passkey-ask-again", null, true, true),
    );
  }

  /** Changes the person's own; `encryptedSites` only with "chosenSites". */
  async setOwn(
    mode: PasskeyAskAgainMode,
    encryptedSites: string | null,
    verification: ChangeVerification,
  ): Promise<OwnPasskeyAskAgain> {
    return ownPasskeyAskAgainFrom(
      await this.apiService.send(
        "PUT",
        "/keykeeper/accounts/passkey-ask-again",
        { mode, encryptedSites, ...verification },
        true,
        true,
      ),
    );
  }

  /**
   * An organization's, for its owners and admins (and its MSP's admins); anyone else gets "not
   * found".
   */
  async getOrg(orgId: string): Promise<OrgPasskeyAskAgainView> {
    return orgView(
      await this.apiService.send(
        "GET",
        `/keykeeper/organizations/${orgId}/passkey-ask-again`,
        null,
        true,
        true,
      ),
    );
  }

  /** Changes an organization's; `sites` only with "chosenSites". */
  async setOrg(
    orgId: string,
    mode: PasskeyAskAgainMode,
    sites: string[],
    verification: ChangeVerification,
  ): Promise<OrgPasskeyAskAgainView> {
    return orgView(
      await this.apiService.send(
        "PUT",
        `/keykeeper/organizations/${orgId}/passkey-ask-again`,
        { mode, sites, ...verification },
        true,
        true,
      ),
    );
  }
}
