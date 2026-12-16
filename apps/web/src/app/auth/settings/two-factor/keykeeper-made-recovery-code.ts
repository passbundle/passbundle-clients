import { lastValueFrom } from "rxjs";

import { TwoFactorRecoverResponse } from "@bitwarden/common/auth/two-factor/response/two-factor-recover.response";
import { DialogService } from "@bitwarden/components";

import { TwoFactorRecoveryComponent } from "./two-factor-recovery.component";

/**
 * Keykeeper: the two-step recovery code that turning on the first two-step
 * login method made. The server keeps only its hash, so the answer to that
 * request is the one time it's shown: this opens the recovery code dialog
 * with it, and setting up the method goes on once the dialog is closed. An
 * answer without one (the account had a code already) opens nothing. See
 * DESIGN.md, "Two-step login at sign-up", in the meta repo.
 */
export async function showMadeRecoveryCode(
  dialogService: DialogService,
  code: string | null | undefined,
): Promise<void> {
  if (!code) {
    return;
  }
  const dialog = TwoFactorRecoveryComponent.open(dialogService, {
    data: { response: { response: new TwoFactorRecoverResponse({ code }) } },
  });
  await lastValueFrom(dialog.closed);
}
