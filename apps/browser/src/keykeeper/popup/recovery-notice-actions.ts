// Keykeeper: where the extension's popup sends someone from a recovery notice
// or after canceling a waiting request (DESIGN.md, "Notices and Cancel",
// "After a Cancel, the fix for what it shows", "Release and Cancel"). Only
// while the account the notice was about is still the unlocked one shown.

import { Injector } from "@angular/core";
import { Router } from "@angular/router";
import { firstValueFrom } from "rxjs";

import {
  KeykeeperRecoveryNoticesActions,
  KeykeeperRecoveryNoticesService,
} from "@bitwarden/angular/auth/keykeeper/recovery-notices/recovery-notices.service";
import { FeatureFlag } from "@bitwarden/common/enums/feature-flag.enum";
import { ConfigService } from "@bitwarden/common/platform/abstractions/config/config.service";
import { EnvironmentService } from "@bitwarden/common/platform/abstractions/environment.service";
import { UserId } from "@bitwarden/common/types/guid";

import { AuthExtensionRoute } from "../../auth/popup/constants/auth-extension-route.constant";
import { BrowserApi } from "../../platform/browser/browser-api";

async function openWebVaultRoute(
  injector: Injector,
  userId: UserId,
  hashPath: string,
): Promise<void> {
  const notices = injector.get(KeykeeperRecoveryNoticesService);
  const environment = await firstValueFrom(injector.get(EnvironmentService).environment$);
  if (await notices.stillShown(userId)) {
    await BrowserApi.createNewTab(`${environment.getWebVaultUrl()}/#${hashPath}`);
  }
}

export function keykeeperExtensionRecoveryNoticeActions(
  injector: Injector,
): KeykeeperRecoveryNoticesActions {
  return {
    makeNewRecoveryCode: (userId) =>
      openWebVaultRoute(injector, userId, "/settings/security/getting-back-in"),
    changeMasterPassword: async (userId) => {
      const notices = injector.get(KeykeeperRecoveryNoticesService);
      const ownPage = await injector
        .get(ConfigService)
        .getFeatureFlag(FeatureFlag.PM32413_MultiClientPasswordManagement);
      if (ownPage) {
        if (await notices.stillShown(userId)) {
          await injector.get(Router).navigate(["/" + AuthExtensionRoute.SettingsPassword]);
        }
        return;
      }
      await openWebVaultRoute(injector, userId, "/settings/security/password");
    },
    openSignInHistory: (userId) =>
      openWebVaultRoute(injector, userId, "/settings/security/sign-in-history"),
    changeEncryptionKey: (userId) =>
      openWebVaultRoute(injector, userId, "/settings/security/security-keys"),
  };
}
