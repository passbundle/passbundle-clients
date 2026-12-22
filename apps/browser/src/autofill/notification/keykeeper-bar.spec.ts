// Keykeeper: what the save prompt shows after a save, when the background
// opened the prompt again just before it (bar.ts, keykeeperShown).
import { render } from "lit";

import { createPortSpyMock } from "../spec/autofill-mocks";
import { sendPortMessage } from "../spec/testing-utils";

import { NOTIFICATION_BAR_PORT } from "./keykeeper-bar-port";

jest.mock("lit", () => ({ render: jest.fn() }));
jest.mock("@lit-labs/signals", () => ({
  signal: jest.fn((testValue) => ({ get: (): typeof testValue => testValue })),
}));
jest.mock("../content/components/notification/container", () => ({
  NotificationContainer: jest.fn(() => "prompt"),
}));
jest.mock("../content/components/notification/confirmation/container", () => ({
  NotificationConfirmationContainer: jest.fn(() => "confirmation"),
}));

describe("the save prompt after a save", () => {
  /** The background's answers the prompt is waiting for, in the order it asked. */
  let unanswered: Array<() => void>;
  /** The bar's port to the background, which sends it what to show (keykeeper-bar-port.ts). */
  let port: chrome.runtime.Port;

  beforeEach(() => {
    port = createPortSpyMock(NOTIFICATION_BAR_PORT);
    jest.mocked(chrome.runtime.connect).mockReturnValue(port);
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    require("./bar");
    unanswered = [];
    jest
      .mocked(chrome.runtime.sendMessage)
      .mockImplementation((_message: unknown, respond?: (response: unknown) => void) => {
        if (respond) {
          unanswered.push(() => respond([]));
        }
      });
    globalThis.dispatchEvent(new Event("load"));
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  /** The background opens the save prompt, as it does again each time the tab changes. */
  const openPrompt = () =>
    sendPortMessage(port, {
      command: "initNotificationBar",
      initData: { type: "add", isVaultLocked: false, removeIndividualVault: false },
    });
  const saveDone = () =>
    sendPortMessage(port, {
      command: "saveCipherAttemptCompleted",
      data: { itemName: "saved.example.test" },
    });
  const backgroundAnswers = async () => {
    unanswered.splice(0).forEach((answer) => answer());
    await new Promise((resolve) => setTimeout(resolve, 0));
  };
  const shown = () => jest.mocked(render).mock.calls.at(-1)?.[0];

  it("keeps saying the login is saved when the prompt opened again before the save draws itself after it", async () => {
    openPrompt();
    await backgroundAnswers();
    expect(shown()).toBe("prompt");

    // The prompt is opened again (the tab's title or icon changed) as the
    // person clicks Save, and the save is back before the background has
    // answered the prompt's questions.
    openPrompt();
    saveDone();
    expect(shown()).toBe("confirmation");
    await backgroundAnswers();

    expect(shown()).toBe("confirmation");
  });

  it("shows a prompt opened after the save", async () => {
    openPrompt();
    await backgroundAnswers();
    saveDone();
    openPrompt();
    await backgroundAnswers();

    expect(shown()).toBe("prompt");
  });

  it("shows the prompt opened again with no save in between", async () => {
    openPrompt();
    await backgroundAnswers();
    openPrompt();
    await backgroundAnswers();

    expect(shown()).toBe("prompt");
    expect(jest.mocked(render).mock.calls).toHaveLength(2);
  });
});
