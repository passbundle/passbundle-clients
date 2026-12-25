// Keykeeper: the recovery code's grant and a password sign-in's lost second
// step send exactly the form fields the server reads at each step (DESIGN.md,
// "The recovery code (D47.1)", "Using it", and "A lost second step (D47.4)").

import { ClientType, DeviceType } from "../../../../enums";
import { TwoFactorProviderType } from "../../../enums/two-factor-provider-type";

import { DeviceRequest } from "./device.request";
import { KeykeeperRecoveryCodeTokenRequest } from "./keykeeper-recovery-code-token.request";
import { PasswordTokenRequest } from "./password-token.request";
import { TokenTwoFactorRequest } from "./token-two-factor.request";

const PROOF = "q1Wn0yX4fE7bD3kLm9pR2tV6zA8cH5jN0sU3wY7bQ1o=";
const TOKEN = "Qm9vYmFyYmF6cXV4cXV1eHF1dXhxdXV4cXV1eHF1dXg";
const ID = "6f1c2a9e-1b2c-4d5e-8f90-1234567890ab";

const device = Object.assign(Object.create(DeviceRequest.prototype), {
  type: DeviceType.FirefoxBrowser,
  name: "firefox",
  identifier: "c0ffee00-1234-4abc-9def-001122334455",
  pushToken: null,
}) as DeviceRequest;

const deviceFields = {
  deviceType: DeviceType.FirefoxBrowser,
  deviceIdentifier: "c0ffee00-1234-4abc-9def-001122334455",
  deviceName: "firefox",
};

describe("KeykeeperRecoveryCodeTokenRequest", () => {
  const request = () =>
    new KeykeeperRecoveryCodeTokenRequest("ana@x.test", PROOF, undefined, device);

  it("sends the first step: the email, the proof, and the device, nothing else", () => {
    expect(request().toIdentityToken(ClientType.Web)).toEqual({
      grant_type: "keykeeper_recovery_code",
      ...deviceFields,
      username: "ana@x.test",
      keykeeperRecoveryProof: PROOF,
    });
  });

  it("sends the first step again with the second step on the retry", () => {
    const retry = request();
    retry.setTwoFactor(
      new TokenTwoFactorRequest(TwoFactorProviderType.Authenticator, "123456", true),
    );

    expect(retry.toIdentityToken(ClientType.Web)).toEqual({
      grant_type: "keykeeper_recovery_code",
      ...deviceFields,
      username: "ana@x.test",
      keykeeperRecoveryProof: PROOF,
      twoFactorProvider: TwoFactorProviderType.Authenticator,
      twoFactorToken: "123456",
    });
  });

  it('sends "I lost my second step too" as the first step with keykeeperLostSecondStep=start', () => {
    const lost = request();
    lost.keykeeperLostSecondStep = "start";

    expect(lost.toIdentityToken(ClientType.Web)).toEqual({
      grant_type: "keykeeper_recovery_code",
      ...deviceFields,
      username: "ana@x.test",
      keykeeperRecoveryProof: PROOF,
      keykeeperLostSecondStep: "start",
    });
  });

  it("sends the email code with the request's id and token instead of the email", () => {
    const code = request();
    code.keykeeperRecoveryId = ID;
    code.keykeeperRecoveryToken = TOKEN;
    code.keykeeperRecoveryEmailCode = "12345678";

    expect(code.toIdentityToken(ClientType.Web)).toEqual({
      grant_type: "keykeeper_recovery_code",
      ...deviceFields,
      keykeeperRecoveryProof: PROOF,
      keykeeperRecoveryId: ID,
      keykeeperRecoveryToken: TOKEN,
      keykeeperRecoveryEmailCode: "12345678",
    });
  });

  it("asks for another code by leaving the code out", () => {
    const another = request();
    another.keykeeperRecoveryId = ID;
    another.keykeeperRecoveryToken = TOKEN;
    another.keykeeperRecoveryEmailCode = "";

    expect(another.toIdentityToken(ClientType.Web)).not.toHaveProperty(
      "keykeeperRecoveryEmailCode",
    );
  });

  it("comes back after the wait with the id, the token, and the proof", () => {
    const back = new KeykeeperRecoveryCodeTokenRequest("ana@x.test", PROOF, undefined, device);
    back.keykeeperRecoveryId = ID;
    back.keykeeperRecoveryToken = TOKEN;

    expect(back.toIdentityToken(ClientType.Web)).toEqual({
      grant_type: "keykeeper_recovery_code",
      ...deviceFields,
      keykeeperRecoveryProof: PROOF,
      keykeeperRecoveryId: ID,
      keykeeperRecoveryToken: TOKEN,
    });
  });

  it("sends no scope, client id, or remember-me", () => {
    const retry = request();
    retry.setTwoFactor(new TokenTwoFactorRequest(TwoFactorProviderType.WebAuthn, "{}", true));
    const form = retry.toIdentityToken(ClientType.Browser);

    expect(form).not.toHaveProperty("scope");
    expect(form).not.toHaveProperty("client_id");
    expect(form).not.toHaveProperty("twoFactorRemember");
  });

  it("comes back from the login's data as it was", () => {
    const original = request();
    original.setTwoFactor(new TokenTwoFactorRequest(TwoFactorProviderType.WebAuthn, "{}", false));
    original.keykeeperRecoveryId = ID;
    original.keykeeperRecoveryToken = TOKEN;

    const restored = KeykeeperRecoveryCodeTokenRequest.fromJSON(
      JSON.parse(JSON.stringify(original)),
    );

    expect(restored).toBeInstanceOf(KeykeeperRecoveryCodeTokenRequest);
    expect(restored.toIdentityToken(ClientType.Web)).toEqual(
      original.toIdentityToken(ClientType.Web),
    );
  });
});

describe("PasswordTokenRequest, a lost second step", () => {
  const request = () =>
    new PasswordTokenRequest("ana@x.test", "HASH", new TokenTwoFactorRequest(), device);

  it("starts with keykeeperLostSecondStep=start on the password grant", () => {
    const start = request();
    start.keykeeperLostSecondStep = "start";

    expect(start.toIdentityToken(ClientType.Web)).toEqual({
      scope: "api offline_access",
      client_id: ClientType.Web,
      keykeeperChoosesPassword: "1",
      grant_type: "password",
      username: "ana@x.test",
      password: "HASH",
      ...deviceFields,
      keykeeperLostSecondStep: "start",
    });
  });

  it("sends the email code with the password, the id, and the token", () => {
    const code = request();
    code.keykeeperRecoveryId = ID;
    code.keykeeperRecoveryToken = TOKEN;
    code.keykeeperRecoveryEmailCode = "87654321";

    expect(code.toIdentityToken(ClientType.Web)).toMatchObject({
      grant_type: "password",
      username: "ana@x.test",
      password: "HASH",
      keykeeperRecoveryId: ID,
      keykeeperRecoveryToken: TOKEN,
      keykeeperRecoveryEmailCode: "87654321",
    });
    expect(code.toIdentityToken(ClientType.Web)).not.toHaveProperty("keykeeperLostSecondStep");
  });

  it("sends none of them on an ordinary sign-in", () => {
    const form = request().toIdentityToken(ClientType.Web);

    // Only what every sign-in says (keykeeper-chooses-password.spec.ts).
    expect(Object.keys(form).filter((key) => key.startsWith("keykeeper"))).toEqual([
      "keykeeperChoosesPassword",
    ]);
  });
});
