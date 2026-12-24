import { NgModule } from "@angular/core";
import { RouterModule, Routes } from "@angular/router";

import { DeviceManagementComponent } from "@bitwarden/angular/auth/device-management/device-management.component";

import { SessionTimeoutComponent } from "../../../key-management/session-timeout/session-timeout.component";
import { KeykeeperGettingBackInComponent } from "../../../keykeeper/getting-back-in/getting-back-in.component";
import { KeykeeperOwnPasskeyAskAgainComponent } from "../../../keykeeper/passkeys/own-passkey-ask-again.component";
import { KeykeeperSignInHistoryComponent } from "../../../keykeeper/sign-in-history/sign-in-history.component";
import { TwoFactorSetupComponent } from "../two-factor/two-factor-setup.component";

import { PasswordSettingsComponent } from "./password-settings/password-settings.component";
import { SecurityKeysComponent } from "./security-keys.component";
import { SecurityComponent } from "./security.component";

const routes: Routes = [
  {
    path: "",
    component: SecurityComponent,
    data: { titleId: "security" },
    children: [
      { path: "", pathMatch: "full", redirectTo: "session-timeout" },
      {
        path: "session-timeout",
        component: SessionTimeoutComponent,
        data: { titleId: "sessionTimeoutHeader" },
      },
      {
        path: "password",
        component: PasswordSettingsComponent,
        data: { titleId: "masterPassword" },
      },
      {
        path: "two-factor",
        component: TwoFactorSetupComponent,
        data: { titleId: "twoStepLogin" },
      },
      {
        path: "security-keys",
        component: SecurityKeysComponent,
        data: { titleId: "keys" },
      },
      {
        path: "device-management",
        component: DeviceManagementComponent,
        data: { titleId: "devices" },
      },
      // Keykeeper: asking again before a passkey sign-in (DESIGN.md, "Asking again before a
      // passkey sign-in (D38)").
      {
        path: "passkeys",
        component: KeykeeperOwnPasskeyAskAgainComponent,
        data: { titleId: "keykeeperPasskeysTab" },
      },
      // Keykeeper: how the person gets back in: recovery code, waits, and Strict
      // (DESIGN.md, "The recovery code (D47.1)", "Waits", "Strict: no way back (D54)").
      {
        path: "getting-back-in",
        component: KeykeeperGettingBackInComponent,
        data: { titleId: "keykeeperGettingBackIn" },
      },
      // Keykeeper: the devices signed in now and the sign-ins of the last 90 days,
      // with "Sign out this device" (DESIGN.md, "Sign-in history and 'This wasn't
      // me'"). The recovery notices link here.
      {
        path: "sign-in-history",
        component: KeykeeperSignInHistoryComponent,
        data: { titleId: "keykeeperSignInHistory" },
      },
    ],
  },
];

@NgModule({
  imports: [RouterModule.forChild(routes)],
  exports: [RouterModule],
})
export class SecurityRoutingModule {}
