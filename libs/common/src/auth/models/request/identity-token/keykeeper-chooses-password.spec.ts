// Keykeeper: which apps say they ask someone whose organization recovered
// their account to choose their own master password (DESIGN.md, "Someone
// recovered chooses their own"). The server lets nobody else sign in with one
// they were given, so an app that doesn't ask must never say it does.

import { ClientType, DeviceType } from "../../../../enums";

import { DeviceRequest } from "./device.request";
import { PasswordTokenRequest } from "./password-token.request";
import { SsoTokenRequest } from "./sso-token.request";
import { TokenTwoFactorRequest } from "./token-two-factor.request";
import { UserApiTokenRequest } from "./user-api-token.request";

const device = {
  type: DeviceType.FirefoxBrowser,
  identifier: "c0ffee00-1234-4abc-9def-001122334455",
  name: "firefox",
} as DeviceRequest;

describe("the token request's keykeeperChoosesPassword", () => {
  const requests: [string, (client: ClientType) => any][] = [
    [
      "a master password",
      (client) =>
        new PasswordTokenRequest(
          "ana@x.test",
          "hash",
          new TokenTwoFactorRequest(),
          device,
        ).toIdentityToken(client),
    ],
    [
      "single sign-on",
      (client) =>
        new SsoTokenRequest(
          "code",
          "verifier",
          "https://vault.x.test/sso-connector.html",
          new TokenTwoFactorRequest(),
          device,
        ).toIdentityToken(client),
    ],
  ];

  it.each(requests)("is said by the web vault and the extension, with %s", (_, form) => {
    expect(form(ClientType.Web).keykeeperChoosesPassword).toBe("1");
    expect(form(ClientType.Browser).keykeeperChoosesPassword).toBe("1");
  });

  it.each(requests)("is never said by an app that doesn't ask, with %s", (_, form) => {
    for (const client of [ClientType.Cli, ClientType.Desktop]) {
      expect(form(client)).not.toHaveProperty("keykeeperChoosesPassword");
    }
  });

  it("is never said with an API key", () => {
    const form = new UserApiTokenRequest(
      "user.ana",
      "secret",
      new TokenTwoFactorRequest(),
      device,
    ).toIdentityToken();

    expect(form).not.toHaveProperty("keykeeperChoosesPassword");
  });
});
