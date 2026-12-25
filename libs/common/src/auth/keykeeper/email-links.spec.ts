// Keykeeper: what the email links' pages send, with no session, and only in a
// request's body (DESIGN.md, "Notices and Cancel", "Cancel", and "Sign-in
// history and 'This wasn't me'").

import { mock } from "jest-mock-extended";

import { ApiService } from "../../abstractions/api.service";

import {
  keykeeperCancelByEmail,
  keykeeperCancelLinkAbout,
  keykeeperDeleteByEmailLink,
  keykeeperEmailLinkToken,
  keykeeperNotMe,
  keykeeperNotMeAbout,
  KeykeeperNotMeDone,
  keykeeperNotMeDoneWords,
  keykeeperRecoveredNotMe,
  keykeeperSignOutByEmail,
} from "./email-links";

const TOKEN = "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_AbCdE";

describe("the email links", () => {
  it("takes only a whole token from the link", () => {
    expect(TOKEN).toHaveLength(43);
    expect(keykeeperEmailLinkToken(TOKEN)).toBe(TOKEN);
    expect(keykeeperEmailLinkToken(TOKEN.slice(0, 20))).toBeNull();
    expect(keykeeperEmailLinkToken(TOKEN + "x")).toBeNull();
    expect(keykeeperEmailLinkToken(TOKEN.slice(0, 42) + "=")).toBeNull();
    expect(keykeeperEmailLinkToken("")).toBeNull();
    expect(keykeeperEmailLinkToken(null)).toBeNull();
    expect(keykeeperEmailLinkToken(undefined)).toBeNull();
  });

  it("cancels by the token in the body, without a session", async () => {
    const api = mock<ApiService>();
    api.send.mockResolvedValue({
      canceled: true,
      id: "req-1",
      kind: "code",
      device: "An app on Android",
      afterRelease: true,
      object: "keykeeperRecoveryCanceled",
    });

    expect(await keykeeperCancelByEmail(api, TOKEN)).toEqual({
      kind: "code",
      device: "An app on Android",
      afterRelease: true,
    });
    expect(api.send).toHaveBeenCalledWith(
      "POST",
      "/keykeeper/recovery/cancel-by-email",
      { token: TOKEN },
      false,
      true,
    );
  });

  it("signs out the device that canceled, by the token in the body", async () => {
    const api = mock<ApiService>();
    api.send.mockResolvedValue({
      signedOut: "Web vault in Firefox",
      object: "keykeeperDeviceSignedOut",
    });

    expect(await keykeeperSignOutByEmail(api, TOKEN)).toBe("Web vault in Firefox");
    expect(api.send).toHaveBeenCalledWith(
      "POST",
      "/keykeeper/recovery/sign-out-by-email",
      { token: TOKEN },
      false,
      true,
    );
  });

  it("reads what a not-me link is about", async () => {
    const api = mock<ApiService>();
    api.send.mockResolvedValue({
      device: "Web vault in Firefox",
      at: "2026-12-22T10:41:00.000000Z",
      how: "password",
      ipAddress: "203.0.113.7",
      location: "Berlin, Germany",
      locationSource: { name: "DB-IP", url: "https://db-ip.com" },
      newPasswordSet: false,
      object: "keykeeperNotMeLink",
    });

    expect(await keykeeperNotMeAbout(api, TOKEN)).toEqual({
      device: "Web vault in Firefox",
      at: "2026-12-22T10:41:00.000000Z",
      how: "password",
      ipAddress: "203.0.113.7",
      location: "Berlin, Germany",
      locationSource: { name: "DB-IP", url: "https://db-ip.com" },
      newPasswordSet: false,
    });
    expect(api.send).toHaveBeenCalledWith(
      "POST",
      "/keykeeper/not-me/about",
      { token: TOKEN },
      false,
      true,
    );
  });

  it("reads a reset's not-me link: no how, a new password set", async () => {
    const api = mock<ApiService>();
    api.send.mockResolvedValue({
      device: "An app on Android",
      at: "not a date",
      how: null,
      ipAddress: "",
      location: null,
      locationSource: null,
      newPasswordSet: true,
    });

    expect(await keykeeperNotMeAbout(api, TOKEN)).toEqual({
      device: "An app on Android",
      at: null,
      how: null,
      ipAddress: null,
      location: null,
      locationSource: null,
      newPasswordSet: true,
    });
  });

  it("uses a not-me link by the token in the body", async () => {
    const api = mock<ApiService>();
    api.send.mockResolvedValue({
      signedOut: "Web vault in Firefox",
      mustChangePassword: true,
      newPasswordSet: false,
      object: "keykeeperNotMe",
    });

    expect(await keykeeperNotMe(api, TOKEN)).toEqual({
      signedOut: "Web vault in Firefox",
      mustChangePassword: true,
      newPasswordSet: false,
    });
    expect(api.send).toHaveBeenCalledWith(
      "POST",
      "/keykeeper/not-me",
      { token: TOKEN },
      false,
      true,
    );
  });

  it("follows the emailed delete link without a session, and reads when the account is deleted", async () => {
    const api = mock<ApiService>();
    api.send.mockResolvedValue({
      endsAt: "2026-12-29T10:41:00.000000Z",
      object: "keykeeperDeleteRequest",
    });

    expect(await keykeeperDeleteByEmailLink(api, { userId: "u-1", token: "a.jwt.token" })).toEqual({
      endsAt: "2026-12-29T10:41:00.000000Z",
      onlyOwnerOf: [],
    });
    expect(api.send).toHaveBeenCalledWith(
      "POST",
      "/accounts/delete-recover-token",
      { userId: "u-1", token: "a.jwt.token" },
      false,
      true,
    );

    api.send.mockResolvedValue(null);
    expect(await keykeeperDeleteByEmailLink(api, { userId: "u-1", token: "t" })).toEqual({
      endsAt: null,
      onlyOwnerOf: [],
    });

    // An organization's only owner: the account stays.
    api.send.mockResolvedValue({
      endsAt: "2026-12-29T10:41:00.000000Z",
      onlyOwnerOf: ["Harbor Print Co", 7, ""],
    });
    expect(await keykeeperDeleteByEmailLink(api, { userId: "u-1", token: "t" })).toEqual({
      endsAt: "2026-12-29T10:41:00.000000Z",
      onlyOwnerOf: ["Harbor Print Co"],
    });
  });

  it("asks what a cancel link would cancel, by the token in the body, without a session", async () => {
    const api = mock<ApiService>();
    api.send.mockResolvedValue({
      kind: "delete",
      device: null,
      startedAt: "2026-12-22T10:41:00.000000Z",
      endsAt: "2026-12-29T10:41:00.000000Z",
      mayCancel: true,
      object: "keykeeperCancelLink",
    });

    expect(await keykeeperCancelLinkAbout(api, TOKEN)).toEqual({
      kind: "delete",
      device: null,
      startedAt: "2026-12-22T10:41:00.000000Z",
      endsAt: "2026-12-29T10:41:00.000000Z",
      mayCancel: true,
    });
    expect(api.send).toHaveBeenCalledWith(
      "POST",
      "/keykeeper/recovery/cancel-by-email/about",
      { token: TOKEN },
      false,
      true,
    );

    api.send.mockResolvedValue({ kind: "code", device: "CLI on Linux", endsAt: "soon" });
    expect(await keykeeperCancelLinkAbout(api, TOKEN)).toEqual({
      kind: "code",
      device: "CLI on Linux",
      startedAt: null,
      endsAt: null,
      mayCancel: true,
    });
  });

  it("learns when the link can't cancel what it names: an organization's policy started it", async () => {
    const api = mock<ApiService>();
    api.send.mockResolvedValue({
      kind: "strict-off",
      device: null,
      startedAt: "2026-12-22T10:41:00.000000Z",
      endsAt: "2026-12-29T10:41:00.000000Z",
      mayCancel: false,
      object: "keykeeperCancelLink",
    });

    expect((await keykeeperCancelLinkAbout(api, TOKEN)).mayCancel).toBe(false);
  });

  it("answers a recovery from a signed-in device with its session, by the request's id", async () => {
    const api = mock<ApiService>();
    api.send.mockResolvedValue({
      signedOut: "CLI on Linux",
      mustChangePassword: true,
      newPasswordSet: true,
      object: "keykeeperNotMe",
    });

    expect(await keykeeperRecoveredNotMe(api, "6f1c2a9e-1b2c-4d5e-8f90-1234567890ab")).toEqual({
      signedOut: "CLI on Linux",
      mustChangePassword: true,
      newPasswordSet: true,
    });
    expect(api.send).toHaveBeenCalledWith(
      "POST",
      "/keykeeper/recovered/6f1c2a9e-1b2c-4d5e-8f90-1234567890ab/not-me",
      null,
      true,
      true,
    );
  });

  it("keeps an id that isn't one inside its own path segment", async () => {
    const api = mock<ApiService>();
    api.send.mockResolvedValue({});

    await keykeeperRecoveredNotMe(api, "../sign-ins");

    expect(api.send.mock.calls[0][1]).toBe("/keykeeper/recovered/..%2Fsign-ins/not-me");
  });

  describe("what a done not-me says, the link's page and a signed-in device alike", () => {
    const t = (key: string, ...args: string[]) => `${key}(${args.join(",")})`;
    const done = (over: Partial<KeykeeperNotMeDone>): KeykeeperNotMeDone => ({
      signedOut: "CLI on Linux",
      mustChangePassword: false,
      newPasswordSet: false,
      ...over,
    });

    it("where that device set a new master password: get back in your own way, then change the key", () => {
      expect(keykeeperNotMeDoneWords(done({ newPasswordSet: true }), "x", t)).toEqual({
        sentence: "keykeeperNotMeSignedOutNewPassword(CLI on Linux)",
        changeKeyLater: true,
      });
      // What the link was about may say so when the answer doesn't.
      expect(keykeeperNotMeDoneWords(done({}), "x", t, true).changeKeyLater).toBe(true);
    });

    it("otherwise, that every device asks for a new master password", () => {
      expect(keykeeperNotMeDoneWords(done({ mustChangePassword: true }), "x", t)).toEqual({
        sentence: "keykeeperNotMeSignedOut(CLI on Linux)",
        changeKeyLater: false,
      });
    });

    it("for an account without a master password, only that the device was signed out", () => {
      expect(keykeeperNotMeDoneWords(done({ signedOut: null }), "the device", t)).toEqual({
        sentence: "keykeeperDeviceSignedOut(the device)",
        changeKeyLater: false,
      });
    });
  });
});
