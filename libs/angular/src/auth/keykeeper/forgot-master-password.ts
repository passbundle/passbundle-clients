// Keykeeper: "Forgot your master password?" under the master password field
// on the sign-in page and the lock screen (DESIGN.md, "The recovery code
// (D47.1)", "Using it", step 1). The web vault opens its page with the email.
// The extension (and any app that isn't the web vault) opens the web vault's
// page in a new tab, and the recovery code's whole path runs there: the server
// ties a request to the device that started it, so it can't be handed over
// midway.

import { Router } from "@angular/router";
import { firstValueFrom } from "rxjs";

import { ClientType } from "@bitwarden/common/enums";
import { EnvironmentService } from "@bitwarden/common/platform/abstractions/environment.service";
import { MessagingService } from "@bitwarden/common/platform/abstractions/messaging.service";
import { PlatformUtilsService } from "@bitwarden/common/platform/abstractions/platform-utils.service";
import { UserId } from "@bitwarden/common/types/guid";

/** The page's route in the web vault. */
export const KEYKEEPER_FORGOT_MASTER_PASSWORD_ROUTE = "keykeeper-recovery";

export type KeykeeperForgotMasterPasswordDeps = {
  clientType: ClientType;
  router: Pick<Router, "navigate">;
  platformUtilsService: Pick<PlatformUtilsService, "launchUri">;
  environmentService: Pick<EnvironmentService, "environment$">;
};

/** The web vault's page for `email`, for opening from another app. */
export function keykeeperForgotMasterPasswordUrl(webVaultUrl: string, email: string): string {
  const address = email.trim();
  const query = address ? `?email=${encodeURIComponent(address)}` : "";
  return `${webVaultUrl.replace(/\/+$/, "")}/#/${KEYKEEPER_FORGOT_MASTER_PASSWORD_ROUTE}${query}`;
}

/** Opens "Forgot your master password?" for `email` (from the sign-in page). */
export async function keykeeperOpenForgotMasterPassword(
  email: string | null | undefined,
  deps: KeykeeperForgotMasterPasswordDeps,
): Promise<void> {
  const address = (email ?? "").trim();
  if (deps.clientType === ClientType.Web) {
    await deps.router.navigate([`/${KEYKEEPER_FORGOT_MASTER_PASSWORD_ROUTE}`], {
      queryParams: address ? { email: address } : {},
    });
    return;
  }
  const env = await firstValueFrom(deps.environmentService.environment$);
  deps.platformUtilsService.launchUri(
    keykeeperForgotMasterPasswordUrl(env.getWebVaultUrl(), address),
  );
}

/**
 * From the lock screen: signs the account out first, then opens the page
 * with its email. The web vault reloads itself once it has signed out, at
 * whatever address it's on, so it goes to the page first and signs out
 * without going anywhere else: the reload opens the page, signed out. The
 * other apps sign out as their "Log out" does, then open the web vault's page.
 */
export async function keykeeperForgotMasterPasswordFromLock(
  account: { id: UserId; email: string },
  deps: KeykeeperForgotMasterPasswordDeps & {
    messagingService: Pick<MessagingService, "send">;
    logOut: (userId: UserId) => Promise<unknown>;
  },
): Promise<void> {
  if (deps.clientType === ClientType.Web) {
    const opened = await deps.router.navigate([`/${KEYKEEPER_FORGOT_MASTER_PASSWORD_ROUTE}`], {
      queryParams: account.email ? { email: account.email } : {},
    });
    if (opened === false) {
      return;
    }
    deps.messagingService.send("logout", {
      userId: account.id,
      logoutReason: "userInitiated",
      redirect: false,
    });
    return;
  }
  await deps.logOut(account.id);
  await keykeeperOpenForgotMasterPassword(account.email, deps);
  await deps.router.navigate(["/"]);
}
