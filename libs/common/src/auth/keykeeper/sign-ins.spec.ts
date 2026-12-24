import { mock } from "jest-mock-extended";

import { ApiService } from "../../abstractions/api.service";

import {
  keykeeperParseSignInHistory,
  keykeeperSignedInDevices,
  keykeeperSignInHistory,
  keykeeperSignInHowWords,
  keykeeperSignInRowWords,
  keykeeperSignOutDevice,
} from "./sign-ins";

const WORDS: Record<string, string> = {
  keykeeperSignInHowPassword: "with your master password",
  keykeeperSignInHowSso: "with single sign-on",
  keykeeperSignInHowDevice: "approved from another device",
  keykeeperSignInHowApiKey: "with an API key",
  keykeeperSignInHowRecovery: "by getting back in",
  keykeeperRecoveryUnknownDevice: "An unknown device",
};
const t = (key: string, ...args: string[]) =>
  key === "keykeeperSignInHistoryWhen" ? `${args[0]} at ${args[1]}` : (WORDS[key] ?? key);

describe("the devices signed in now", () => {
  it("reads them by the identifier the Devices page knows them by", async () => {
    const api = mock<ApiService>();
    api.send.mockResolvedValue({
      signedIn: [
        { deviceIdentifier: "5f0e1d2c-3b4a-4958-8675-647382910abc", thisDevice: true },
        { deviceIdentifier: "lost-phone", thisDevice: false },
        { deviceIdentifier: "" },
        { device: "no identifier" },
      ],
      data: [{ deviceIdentifier: "only-in-the-history" }],
    });
    const ids = await keykeeperSignedInDevices(api);
    expect([...ids]).toEqual(["5f0e1d2c-3b4a-4958-8675-647382910abc", "lost-phone"]);
    expect(api.send).toHaveBeenCalledWith("GET", "/keykeeper/sign-ins", null, true, true);
  });

  it("is none from a server that doesn't list them", async () => {
    const api = mock<ApiService>();
    api.send.mockResolvedValue({ data: [] });
    expect((await keykeeperSignedInDevices(api)).size).toBe(0);
  });

  it("signs one out by its identifier", async () => {
    const api = mock<ApiService>();
    api.send.mockResolvedValue({ signedOut: "An app on Android" });
    await keykeeperSignOutDevice(api, "lost-phone");
    expect(api.send).toHaveBeenCalledWith(
      "POST",
      "/keykeeper/sign-ins/lost-phone/sign-out",
      null,
      true,
      true,
    );
  });
});

// Keykeeper: Settings, Security, "Sign-in history" (DESIGN.md, "Sign-in history
// and 'This wasn't me'").
describe("the sign-in history", () => {
  const ANSWER = {
    signedIn: [
      {
        deviceIdentifier: "5f0e1d2c-3b4a-4958-8675-647382910abc",
        device: "Web vault in Firefox",
        deviceType: 10,
        signedIn: "2026-10-01T08:00:00.000000Z",
        lastUsed: "2026-12-22T10:00:00.000000Z",
        thisDevice: true,
        canSignOut: true,
        object: "keykeeperSignedInDevice",
      },
      { device: "no identifier", canSignOut: true },
    ],
    data: [
      {
        id: "older",
        date: "2026-12-15T10:41:00.000000Z",
        device: "Web vault in Firefox",
        deviceType: 10,
        deviceIdentifier: "5f0e1d2c-3b4a-4958-8675-647382910abc",
        thisDevice: true,
        canSignOut: true,
        how: "password",
        ipAddress: "203.0.113.7",
        location: "Berlin, Germany",
        object: "keykeeperSignIn",
      },
      {
        id: "newer",
        date: "2026-12-22T09:59:00.000000Z",
        device: "CLI on Linux",
        deviceType: 25,
        deviceIdentifier: "c0ffee00-cli",
        thisDevice: false,
        canSignOut: true,
        how: "api-key",
        ipAddress: "127.0.0.1",
        location: null,
        object: "keykeeperSignIn",
      },
      { id: "no date", date: "yesterday" },
      { id: "out", date: "2026-12-01T00:00:00.000000Z", canSignOut: true, ipAddress: "" },
    ],
    keptDays: 90,
    locationSource: { name: "DB-IP", url: "https://db-ip.com" },
    object: "list",
  };

  it("reads both lists, newest sign-in first, and asks with the session", async () => {
    const api = mock<ApiService>();
    api.send.mockResolvedValue(ANSWER);

    const history = await keykeeperSignInHistory(api);

    expect(api.send).toHaveBeenCalledWith("GET", "/keykeeper/sign-ins", null, true, true);
    expect(history.signedIn).toEqual([
      {
        deviceIdentifier: "5f0e1d2c-3b4a-4958-8675-647382910abc",
        device: "Web vault in Firefox",
        deviceType: 10,
        signedIn: "2026-10-01T08:00:00.000000Z",
        lastUsed: "2026-12-22T10:00:00.000000Z",
        thisDevice: true,
        canSignOut: true,
      },
    ]);
    expect(history.data.map((row) => row.id)).toEqual(["newer", "older", "out"]);
    expect(history.data[0]).toMatchObject({
      how: "api-key",
      ipAddress: "127.0.0.1",
      location: null,
    });
    // An empty address is none, and a row without an identifier can't be signed out.
    expect(history.data[2]).toMatchObject({ ipAddress: null, canSignOut: false });
    expect(history.keptDays).toBe(90);
    expect(history.locationSource).toEqual({ name: "DB-IP", url: "https://db-ip.com" });
  });

  it("is empty for an answer that isn't one", () => {
    expect(keykeeperParseSignInHistory(null)).toEqual({
      signedIn: [],
      data: [],
      keptDays: null,
      locationSource: null,
    });
    expect(keykeeperParseSignInHistory({ keptDays: -1, locationSource: { url: "x" } })).toEqual({
      signedIn: [],
      data: [],
      keptDays: null,
      locationSource: null,
    });
  });

  it.each([
    ["password", "with your master password"],
    ["sso", "with single sign-on"],
    ["device", "approved from another device"],
    ["api-key", "with an API key"],
    ["recovery", "by getting back in"],
  ])("says how a sign-in was made: %s is %s", (how, words) => {
    expect(keykeeperSignInHowWords(how, t)).toBe(words);
  });

  it("says nothing for a how it doesn't know", () => {
    expect(keykeeperSignInHowWords("telepathy", t)).toBeNull();
    expect(keykeeperSignInHowWords("toString", t)).toBeNull();
    expect(keykeeperSignInHowWords(null, t)).toBeNull();
  });

  it("writes a row in the design's form: device, place, address, when, how", () => {
    expect(
      keykeeperSignInRowWords(
        {
          device: "Web vault in Firefox",
          location: "Berlin, Germany",
          ipAddress: "203.0.113.7",
          date: "2026-12-15T10:41:00.000000Z",
          how: "password",
        },
        t,
        "en-GB",
        "UTC",
      ),
    ).toBe(
      "Web vault in Firefox, Berlin, Germany (203.0.113.7), 15 December at 10:41, with your master password",
    );
  });

  it("puts the address after the device when there's no place, and leaves out what isn't known", () => {
    expect(
      keykeeperSignInRowWords(
        {
          device: "CLI on Linux",
          location: null,
          ipAddress: "127.0.0.1",
          date: "2026-12-22T09:59:00.000000Z",
          how: "api-key",
        },
        t,
        "en-GB",
        "UTC",
      ),
    ).toBe("CLI on Linux (127.0.0.1), 22 December at 9:59, with an API key");
    expect(
      keykeeperSignInRowWords(
        { device: null, location: null, ipAddress: null, date: "2026-12-22T09:59:00Z", how: null },
        t,
        "en-GB",
        "UTC",
      ),
    ).toBe("An unknown device, 22 December at 9:59");
  });
});
