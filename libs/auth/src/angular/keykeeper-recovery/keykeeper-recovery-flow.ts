// Keykeeper: where an account recovery's pages go after each answer from the
// token endpoint (DESIGN.md, "The recovery code (D47.1)", "Using it", and "A
// lost second step (D47.4)"): the second step on upstream's two-step screen,
// then the code by email, then the wait; or, on a password sign-in's lost
// second step, a sign-in (an account without two-step login, or the end of
// the wait).

import { Router } from "@angular/router";
import { firstValueFrom } from "rxjs";

import { LoginSuccessHandlerService } from "@bitwarden/auth/common";
import { AuthResult } from "@bitwarden/common/auth/models/domain/auth-result";
import { ClientType } from "@bitwarden/common/enums";
import { EnvironmentService } from "@bitwarden/common/platform/abstractions/environment.service";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { PlatformUtilsService } from "@bitwarden/common/platform/abstractions/platform-utils.service";
// This import has been flagged as unallowed for this class. It may be involved in a circular dependency loop.
// eslint-disable-next-line no-restricted-imports
import { DialogService } from "@bitwarden/components";

import { keykeeperStartTwoStepSetup } from "../two-step/keykeeper-two-step-setup";

import { KEYKEEPER_RECOVERY_ROUTES, KeykeeperRecoveryService } from "./keykeeper-recovery.service";

/**
 * Goes on to the page for a step of a recovery: the two-step screen, the
 * code by email, or the wait. False when the result isn't a step (a sign-in).
 */
export async function keykeeperRecoveryNext(
  result: AuthResult,
  deps: { recovery: KeykeeperRecoveryService; router: Router },
): Promise<boolean> {
  const stage = result.keykeeperRecovery;
  if (stage == null) {
    return false;
  }
  await deps.recovery.record(stage);
  if (stage.stage === "second-step" || result.requiresTwoFactor) {
    await deps.router.navigate(["/2fa"]);
  } else if (stage.stage === "email") {
    await deps.router.navigate([KEYKEEPER_RECOVERY_ROUTES.emailCode]);
  } else {
    await deps.router.navigate([KEYKEEPER_RECOVERY_ROUTES.waiting]);
  }
  return true;
}

export type KeykeeperRecoverySignInDeps = {
  recovery: KeykeeperRecoveryService;
  router: Router;
  loginSuccessHandlerService: LoginSuccessHandlerService;
  i18nService: I18nService;
  dialogService: DialogService;
  platformUtilsService: PlatformUtilsService;
  environmentService: EnvironmentService;
};

/**
 * Finishes a sign-in on a lost second step's path as the sign-in page would:
 * the request is done, so it's forgotten; a role that requires two-step login
 * gets its setup first; then the vault.
 */
export async function keykeeperRecoveryFinishSignIn(
  result: AuthResult,
  deps: KeykeeperRecoverySignInDeps,
): Promise<void> {
  if (result.requiresTwoFactor) {
    await deps.router.navigate(["/2fa"]);
    return;
  }
  if (result.requiresDeviceVerification) {
    await deps.router.navigate(["/device-verification"]);
    return;
  }
  await deps.recovery.forget();
  const clientType = deps.platformUtilsService.getClientType();
  if (
    await keykeeperStartTwoStepSetup(result, {
      router: deps.router,
      i18nService: deps.i18nService,
      dialogService: deps.dialogService,
      platformUtilsService: deps.platformUtilsService,
      clientType,
      webVaultUrl: async () =>
        (await firstValueFrom(deps.environmentService.environment$)).getWebVaultUrl(),
    })
  ) {
    return;
  }
  await deps.loginSuccessHandlerService.run(result.userId, result.masterPassword);
  await deps.router.navigate([clientType === ClientType.Browser ? "/tabs/vault" : "/vault"]);
}
