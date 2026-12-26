import { FormBuilder } from "@angular/forms";
import { mock } from "jest-mock-extended";

import { TwoFactorService } from "@bitwarden/common/auth/two-factor";
import { ErrorResponse } from "@bitwarden/common/models/response/error.response";
import { DialogRef, DialogService } from "@bitwarden/components";

import { TwoFactorSetupAuthenticatorComponent } from "./two-factor-setup-authenticator.component";

// Keykeeper: turning off the last method that counts is refused in the window,
// which stays open with the server's words; a later try that goes through
// isn't held back by the refusal before it (DESIGN.md, "Your last method stays
// while a rule covers you").
describe("TwoFactorSetupAuthenticatorComponent, Turn off", () => {
  const refusal =
    "Harbor Print Co. requires two-step login, so this can't be turned off yet. Add a passkey or a security key first. New phone? Scan the code above with it.";

  function turnedOn() {
    const twoFactorService = mock<TwoFactorService>();
    const dialogRef = mock<DialogRef>();
    const dialogService = mock<DialogService>();
    dialogService.openSimpleDialog.mockResolvedValue(true);
    const component = new TwoFactorSetupAuthenticatorComponent(
      { response: {} } as any,
      dialogRef,
      twoFactorService,
      mock(),
      mock(),
      new FormBuilder(),
      mock(),
      mock(),
      mock(),
      dialogService,
      mock(),
      mock(),
    ) as any;
    component.enabled = true;
    component.key = "KEY";
    component.userVerificationToken = "verified";
    return { component, twoFactorService, dialogRef };
  }

  it("keeps the window open with the server's words when it's refused", async () => {
    const { component, twoFactorService, dialogRef } = turnedOn();
    twoFactorService.deleteTwoFactorAuthenticator.mockRejectedValue(
      new ErrorResponse({ message: refusal }, 400),
    );

    await component.submit();

    expect(component.keykeeperRefused).toBe(refusal);
    expect(component.enabled).toBe(true);
    expect(dialogRef.close).not.toHaveBeenCalled();
  });

  it("closes once a later try goes through, with the refusal gone", async () => {
    const { component, twoFactorService, dialogRef } = turnedOn();
    twoFactorService.deleteTwoFactorAuthenticator
      .mockRejectedValueOnce(new ErrorResponse({ message: refusal }, 400))
      .mockResolvedValueOnce(undefined as any);

    await component.submit();
    expect(component.keykeeperRefused).toBe(refusal);

    await component.submit();
    expect(component.keykeeperRefused).toBeNull();
    expect(component.enabled).toBe(false);
    expect(dialogRef.close).toHaveBeenCalledWith(false);
  });
});
