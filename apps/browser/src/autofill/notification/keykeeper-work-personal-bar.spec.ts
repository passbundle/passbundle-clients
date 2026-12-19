// Keykeeper: the save prompt with a work account and a personal account
// (DESIGN.md, "Work and personal"): Save straight into the person's own
// folder, and the offer to save in the other account (bar.ts).
import { render } from "lit";

import { NotificationContainer } from "../content/components/notification/container";
import { KeykeeperNudgeRow } from "../content/components/notification/keykeeper-nudge";
import { postWindowMessage } from "../spec/testing-utils";

jest.mock("lit", () => ({ render: jest.fn() }));
jest.mock("@lit-labs/signals", () => ({
  signal: jest.fn((testValue) => ({ get: (): typeof testValue => testValue, set: jest.fn() })),
}));
jest.mock("../content/components/notification/container", () => ({
  NotificationContainer: jest.fn(() => "prompt"),
}));
jest.mock("../content/components/notification/confirmation/container", () => ({
  NotificationConfirmationContainer: jest.fn(() => "confirmation"),
}));
jest.mock("../content/components/notification/keykeeper-nudge", () => ({
  KeykeeperNudgeRow: jest.fn(() => "nudge"),
}));

describe("the save prompt with a work account and a personal account", () => {
  const parentOrigin = "https://shop.example.test";
  let sent: Array<Record<string, unknown>>;

  beforeEach(() => {
    Object.defineProperty(globalThis, "location", {
      value: { search: `?parentOrigin=${encodeURIComponent(parentOrigin)}` },
      writable: true,
      configurable: true,
    });
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    require("./bar");
    sent = [];
    jest
      .mocked(chrome.runtime.sendMessage)
      .mockImplementation((message: unknown, respond?: (response: unknown) => void) => {
        sent.push(message as Record<string, unknown>);
        respond?.([]);
      });
    globalThis.dispatchEvent(new Event("load"));
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  const openPrompt = async (initData: Record<string, unknown>) => {
    postWindowMessage(
      {
        command: "initNotificationBar",
        initData: { type: "add", isVaultLocked: false, ...initData },
      },
      parentOrigin,
      globalThis.parent,
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
  };
  const lastPrompt = () => jest.mocked(NotificationContainer).mock.calls.at(-1)?.[0] as any;
  const click = () => ({ preventDefault: jest.fn() }) as unknown as Event;

  it("saves straight into the person's own folder, without the editor", async () => {
    await openPrompt({ removeIndividualVault: true, keykeeper: { ownFolder: true } });
    lastPrompt().handleSaveAction(click());
    expect(sent.find((m) => m.command === "bgSaveCipher")).toEqual(
      expect.objectContaining({ command: "bgSaveCipher", edit: false }),
    );
    expect(sent.find((m) => m.command === "bgOpenAddEditVaultItemPopout")).toBeUndefined();
  });

  it("opens the editor, as upstream does, while the person has no folder of their own yet", async () => {
    await openPrompt({ removeIndividualVault: true, keykeeper: {} });
    lastPrompt().handleSaveAction(click());
    expect(sent.find((m) => m.command === "bgSaveCipher")).toEqual(
      expect.objectContaining({ edit: true }),
    );
  });

  it("offers the other account under the question, with its email", async () => {
    await openPrompt({ keykeeper: { nudge: { to: "work", email: "ana@harbor-dental.example" } } });
    expect(lastPrompt().keykeeperNudge).toBe("nudge");
    expect(jest.mocked(KeykeeperNudgeRow).mock.calls.at(-1)?.[0]).toEqual(
      expect.objectContaining({ email: "ana@harbor-dental.example", isLoading: false }),
    );
  });

  it("offers nothing without an offer", async () => {
    await openPrompt({ keykeeper: {} });
    expect(lastPrompt().keykeeperNudge).toBeUndefined();
  });

  it("saves in the other account in the background on Save in ..., and says it's saving", async () => {
    await openPrompt({ keykeeper: { nudge: { to: "personal", email: "ana.lopez@gmail.com" } } });
    const row = jest.mocked(KeykeeperNudgeRow).mock.calls.at(-1)?.[0];
    row?.handleSave(click());
    expect(sent.at(-1)).toEqual({ command: "bgKeykeeperSaveInOtherAccount" });
    expect(jest.mocked(KeykeeperNudgeRow).mock.calls.at(-1)?.[0].isLoading).toBe(true);
  });

  it("puts the offer away on No, says so to the background, and keeps the prompt", async () => {
    await openPrompt({ keykeeper: { nudge: { to: "work", email: "ana@harbor-dental.example" } } });
    const row = jest.mocked(KeykeeperNudgeRow).mock.calls.at(-1)?.[0];
    row?.handleNo(click());
    expect(sent.at(-1)).toEqual({ command: "bgKeykeeperNudgeNo" });
    expect(lastPrompt().keykeeperNudge).toBeUndefined();
    expect(jest.mocked(render).mock.calls.at(-1)?.[0]).toBe("prompt");
  });

  it("says where a login saved in the other account went", async () => {
    await openPrompt({ keykeeper: { nudge: { to: "work", email: "ana@harbor-dental.example" } } });
    jest.mocked(chrome.i18n.getMessage).mockImplementation((key: string) => key);
    postWindowMessage(
      {
        command: "saveCipherAttemptCompleted",
        data: { itemName: "shop.example.test", keykeeperSavedIn: "work" },
      },
      parentOrigin,
      globalThis.parent,
    );
    expect(document.title).toContain("keykeeperSavedInWork");
  });
});
