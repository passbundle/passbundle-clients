import { mock } from "jest-mock-extended";
import { render } from "lit";

import { createPortSpyMock } from "../spec/autofill-mocks";
import { postWindowMessage, sendPortMessage } from "../spec/testing-utils";

import { NOTIFICATION_BAR_PORT } from "./keykeeper-bar-port";
import "./bar";

jest.mock("lit", () => ({ render: jest.fn() }));
jest.mock("@lit-labs/signals", () => ({
  signal: jest.fn((testValue) => ({ get: (): typeof testValue => testValue })),
}));
jest.mock("../content/components/notification/container", () => ({
  NotificationContainer: jest.fn(() => "prompt"),
}));

// Keykeeper: the bar talks only to the background, over its own port, and never to the page
// around it: upstream read the page's origin from the bar's address, told the page the bar had
// loaded (which showed the page the extension's address), and drew what the page's window
// messages said (keykeeper-bar-port.ts; DESIGN.md, "What a web page learns from the extension").
describe("NotificationBar talks only to the background", () => {
  const pageOrigin = "https://page.example.test";
  let port: chrome.runtime.Port;
  let parentPostMessage: jest.Mock;

  const initMessage = {
    command: "initNotificationBar",
    initData: { type: "add", isVaultLocked: true, removeIndividualVault: false },
  };

  beforeEach(() => {
    Object.defineProperty(globalThis, "location", {
      value: { search: `?parentOrigin=${encodeURIComponent(pageOrigin)}` },
      writable: true,
      configurable: true,
    });
    parentPostMessage = jest.fn();
    Object.defineProperty(globalThis, "parent", {
      value: mock<Window>({ postMessage: parentPostMessage }),
      writable: true,
      configurable: true,
    });
    port = createPortSpyMock(NOTIFICATION_BAR_PORT);
    jest.mocked(chrome.runtime.connect).mockReturnValue(port);
    globalThis.dispatchEvent(new Event("load"));
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it("opens its own port to the background when it loads", () => {
    expect(chrome.runtime.connect).toHaveBeenCalledWith({ name: NOTIFICATION_BAR_PORT });
  });

  it("never posts to the page around it, whatever its address says", () => {
    sendPortMessage(port, initMessage);

    expect(parentPostMessage).not.toHaveBeenCalled();
  });

  it("draws what the background sends over its port", () => {
    sendPortMessage(port, initMessage);

    expect(render).toHaveBeenCalled();
  });

  it.each([
    ["from the page, at the origin its address names", pageOrigin, () => globalThis.parent],
    ["from the page, at another origin", "https://elsewhere.test", () => globalThis.parent],
    ["from anywhere else", pageOrigin, () => mock<Window>()],
  ])("draws nothing a window message %s says", (_name, origin, source) => {
    postWindowMessage({ ...initMessage, parentOrigin: origin }, origin, source());
    postWindowMessage(
      { command: "saveCipherAttemptCompleted", data: { itemName: "Spoofed" } },
      origin,
      source(),
    );

    expect(render).not.toHaveBeenCalled();
    expect(parentPostMessage).not.toHaveBeenCalled();
  });

  it.each([[{}], [{ command: "unknownCommand" }], [null]])(
    "ignores a port message it has no use for: %p",
    (message) => {
      sendPortMessage(port, message);

      expect(render).not.toHaveBeenCalled();
    },
  );
});
