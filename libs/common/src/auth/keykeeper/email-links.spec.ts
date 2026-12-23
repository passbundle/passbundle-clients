// Keykeeper: what the email links' pages send, with no session, and only in a
// request's body (DESIGN.md, "Notices and Cancel", "Cancel", and "Sign-in
// history and 'This wasn't me'").

import { mock } from "jest-mock-extended";

import { ApiService } from "../../abstractions/api.service";

import {
  keykeeperCancelByEmail,
  keykeeperEmailLinkToken,
  keykeeperNotMe,
  keykeeperNotMeAbout,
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
});
