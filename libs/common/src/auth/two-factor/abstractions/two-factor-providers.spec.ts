import { TwoFactorProviderType } from "../../enums/two-factor-provider-type";

import { TwoFactorProviders } from "./two-factor.service";

// Keykeeper: every way to sign in is free, a YubiKey's codes and a person's
// own Duo included (DESIGN.md, "Plans and billing", decision 1). The web
// vault's two-step login settings put a Premium badge on, and turn off Manage
// for, any method marked Premium.
describe("TwoFactorProviders", () => {
  it("marks no method as Premium", () => {
    for (const type of [
      TwoFactorProviderType.Authenticator,
      TwoFactorProviderType.Email,
      TwoFactorProviderType.WebAuthn,
      TwoFactorProviderType.Yubikey,
      TwoFactorProviderType.Duo,
      TwoFactorProviderType.OrganizationDuo,
    ]) {
      expect(TwoFactorProviders[type]?.premium).toBe(false);
    }
  });
});
