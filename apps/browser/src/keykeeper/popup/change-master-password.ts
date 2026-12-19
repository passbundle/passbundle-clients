// Keykeeper: where "Change it" goes when the popup says the master password is
// in a list of leaked passwords (DESIGN.md, "Master password rules (D47.3)"):
// the extension's own page for it where that page is on, as the account
// security settings' "Change master password" does, and else the web vault's,
// in a new tab.
import { Injector } from "@angular/core";
import { Router } from "@angular/router";
import { firstValueFrom } from "rxjs";

import { FeatureFlag } from "@bitwarden/common/enums/feature-flag.enum";
import { ConfigService } from "@bitwarden/common/platform/abstractions/config/config.service";
import { EnvironmentService } from "@bitwarden/common/platform/abstractions/environment.service";

import { AuthExtensionRoute } from "../../auth/popup/constants/auth-extension-route.constant";
import { BrowserApi } from "../../platform/browser/browser-api";

/** Opens the page that changes the master password. */
export async function keykeeperChangeMasterPassword(injector: Injector): Promise<void> {
  const ownPage = await injector
    .get(ConfigService)
    .getFeatureFlag(FeatureFlag.PM32413_MultiClientPasswordManagement);
  if (ownPage) {
    await injector.get(Router).navigate(["/" + AuthExtensionRoute.SettingsPassword]);
    return;
  }
  const environment = await firstValueFrom(injector.get(EnvironmentService).environment$);
  await BrowserApi.createNewTab(`${environment.getWebVaultUrl()}/#/settings/security/password`);
}
