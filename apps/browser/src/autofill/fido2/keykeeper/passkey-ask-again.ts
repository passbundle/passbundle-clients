// Keykeeper: whether the extension asks the person again before signing in with a passkey for a
// relying party ID (DESIGN.md, "Passkeys", "Asking again before a passkey sign-in (D38)", in the
// meta repo): the person's own setting, their chosen sites decrypted here with their account's
// key, or any organization they're a confirmed member of. The stricter wins
// (`@bitwarden/common/admin-console/keykeeper/passkey-ask-again`). The authenticator asks this
// once the vault is unlocked, so the account's key is there.

import { firstValueFrom } from "rxjs";

import { OrganizationService } from "@bitwarden/common/admin-console/abstractions/organization/organization.service.abstraction";
import { OrganizationUserStatusType } from "@bitwarden/common/admin-console/enums";
import {
  asksAgain,
  KEYKEEPER_OWN_PASSKEY_ASK_AGAIN,
  ownPasskeyAskAgainFrom,
  ownPasskeyAskAgainOpened,
  PASSKEY_ASK_AGAIN_OFF,
} from "@bitwarden/common/admin-console/keykeeper/passkey-ask-again";
import { StateProvider } from "@bitwarden/common/platform/state";
import { UserId } from "@bitwarden/common/types/guid";
import { KeyService } from "@bitwarden/key-management";
// eslint-disable-next-line no-restricted-imports
import { EncryptService, EncString } from "@bitwarden/legacy-crypto";

/**
 * The authenticator's `askAgain`: whether a sign-in with a passkey for `rpId`, from `userId`'s
 * vault, asks the person first. A person's chosen sites that can't be decrypted ask on every
 * site (ownPasskeyAskAgainOpened).
 */
export function passkeyAskAgain(
  stateProvider: StateProvider,
  organizationService: OrganizationService,
  keyService: KeyService,
  encryptService: EncryptService,
): (userId: UserId, rpId: string) => Promise<boolean> {
  return async (userId, rpId) => {
    const own = ownPasskeyAskAgainFrom(
      await firstValueFrom(stateProvider.getUser(userId, KEYKEEPER_OWN_PASSKEY_ASK_AGAIN).state$),
    );
    let decrypted: string | null = null;
    if (own.mode === "chosenSites" && own.encryptedSites != null) {
      try {
        const key = await firstValueFrom(keyService.userKey$(userId));
        decrypted =
          key == null
            ? null
            : await encryptService.decryptString(new EncString(own.encryptedSites), key);
      } catch {
        decrypted = null;
      }
    }
    const orgs = (await firstValueFrom(organizationService.organizations$(userId))) ?? [];
    return asksAgain(
      ownPasskeyAskAgainOpened(own, decrypted),
      orgs.map((o) => ({
        id: o.id,
        name: o.name,
        member: o.status === OrganizationUserStatusType.Confirmed && o.enabled,
        setting: o.keykeeperPasskeyAskAgain ?? PASSKEY_ASK_AGAIN_OFF,
      })),
      rpId,
    );
  };
}
