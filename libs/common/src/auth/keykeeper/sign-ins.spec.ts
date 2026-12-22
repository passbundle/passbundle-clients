import { mock } from "jest-mock-extended";

import { ApiService } from "../../abstractions/api.service";

import { keykeeperSignedInDevices, keykeeperSignOutDevice } from "./sign-ins";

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
