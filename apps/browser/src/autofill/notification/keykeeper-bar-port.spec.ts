import { isNotificationBarPage, notificationBarInitData } from "./keykeeper-bar-port";

describe("isNotificationBarPage", () => {
  beforeEach(() => {
    chrome.runtime.getURL = jest.fn((path: string) => `chrome-extension://id/${path}`);
  });

  it("takes the bar page under the extension's ID or a per-session one", () => {
    expect(isNotificationBarPage("chrome-extension://id/notification/bar.html")).toBe(true);
    expect(isNotificationBarPage("chrome-extension://a1b2c3/notification/bar.html?x=1")).toBe(true);
  });

  it("refuses a web page, another extension page, or no address", () => {
    expect(isNotificationBarPage("https://site.example.test/notification/bar.html")).toBe(false);
    expect(isNotificationBarPage("chrome-extension://id/popup/index.html")).toBe(false);
    expect(isNotificationBarPage("chrome-extension://id/overlay/menu.html")).toBe(false);
    expect(isNotificationBarPage("not an address")).toBe(false);
    expect(isNotificationBarPage(undefined)).toBe(false);
  });
});

describe("notificationBarInitData", () => {
  it("gives the bar what the background asked its tab to show", () => {
    expect(
      notificationBarInitData({
        type: "add",
        typeData: {
          isVaultLocked: true,
          theme: "dark",
          removeIndividualVault: false,
          launchTimestamp: 5,
          showAnimations: false,
        },
        params: { username: "someone" },
        isConfirmation: true,
        confirmationData: { cipherId: "cipher-1", itemName: "Item" },
      }),
    ).toEqual({
      type: "add",
      isVaultLocked: true,
      theme: "dark",
      removeIndividualVault: false,
      importType: undefined,
      launchTimestamp: 5,
      showAnimations: false,
      params: { username: "someone" },
      isConfirmation: true,
      confirmationData: { cipherId: "cipher-1", itemName: "Item" },
    });
  });

  it("passes on anything else the background added, without letting it change the rest", () => {
    const initData = notificationBarInitData({
      type: "change",
      typeData: { isVaultLocked: false, extra: { offer: "other account" }, type: "add" },
    });

    expect(initData).toMatchObject({
      type: "change",
      isVaultLocked: false,
      extra: { offer: "other account" },
    });
  });
});
