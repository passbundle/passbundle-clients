import { firstValueFrom } from "rxjs";

import {
  FakeStateProvider,
  mockAccountInfoWith,
  mockAccountServiceWith,
} from "@bitwarden/common/spec";
import { UserId } from "@bitwarden/common/types/guid";

import {
  KEYKEEPER_TWO_STEP_CHECKUP_NOT_NOW_AT,
  KEYKEEPER_TWO_STEP_CHECKUP_NOT_NOW_MS,
  KeykeeperTwoStepCheckup,
  parseTwoStepCheckup,
} from "./two-step-checkup";

const USER_ID = "00000000-0000-0000-0000-000000000003" as UserId;
const NOW = Date.UTC(2026, 11, 22, 10, 0, 0);

describe("the second step's check-up", () => {
  let stateProvider: FakeStateProvider;
  let accounts: ReturnType<typeof mockAccountServiceWith>;
  let send: jest.Mock;
  let now: number;

  function checkup(answer: unknown = { due: true, providers: [0, 7] }) {
    send = jest.fn(async (method: string) => {
      if (method === "GET") {
        return answer;
      }
      return null;
    });
    return new KeykeeperTwoStepCheckup(
      { send },
      { stateProvider, accountService: accounts, now: () => now },
    );
  }

  beforeEach(() => {
    now = NOW;
    accounts = mockAccountServiceWith(USER_ID, { email: "ana@example.test" });
    stateProvider = new FakeStateProvider(accounts);
  });

  it("shows when the server says it's due, with the methods it can check", async () => {
    await expect(checkup().load()).resolves.toEqual({ providers: [0, 7] });
    expect(send).toHaveBeenCalledWith("GET", "/keykeeper/two-step-checkup", null, true, true);
  });

  it.each([
    ["not due", { due: false, providers: [0] }],
    ["due without a method it can check", { due: true, providers: [] }],
    ["due with only methods it can't check", { due: true, providers: [1, 2] }],
    ["an answer it can't read", "nope"],
  ])("doesn't show when %s", async (_, answer) => {
    await expect(checkup(answer).load()).resolves.toBeNull();
  });

  it("doesn't show when the server can't be asked", async () => {
    const failing = new KeykeeperTwoStepCheckup(
      { send: jest.fn().mockRejectedValue(new Error("offline")) },
      { stateProvider, accountService: accounts },
    );
    await expect(failing.load()).resolves.toBeNull();
    await expect(new KeykeeperTwoStepCheckup(null).load()).resolves.toBeNull();
  });

  it("Not now hides it on this device for a day, then it asks again", async () => {
    const shown = checkup();
    await shown.notNow();
    expect(
      await firstValueFrom(
        stateProvider.getUser(USER_ID, KEYKEEPER_TWO_STEP_CHECKUP_NOT_NOW_AT).state$,
      ),
    ).toBe(NOW);

    now = NOW + KEYKEEPER_TWO_STEP_CHECKUP_NOT_NOW_MS - 1;
    await expect(checkup().load()).resolves.toBeNull();

    now = NOW + KEYKEEPER_TWO_STEP_CHECKUP_NOT_NOW_MS;
    await expect(checkup().load()).resolves.toEqual({ providers: [0, 7] });
  });

  it("keeps Not now per account", async () => {
    await checkup().notNow();
    const other = "00000000-0000-0000-0000-000000000004" as UserId;
    accounts.activeAccountSubject.next({
      id: other,
      ...mockAccountInfoWith({ email: "ben@example.test", name: "Ben" }),
    });
    await expect(checkup().load()).resolves.toEqual({ providers: [0, 7] });
  });

  it.each([
    [true, { works: true, object: "keykeeperTwoStepCheckup" }],
    [false, { works: false, object: "keykeeperTwoStepCheckup" }],
  ])("Check it says whether it works (%s)", async (works, answer) => {
    const sending = jest.fn(async () => answer);
    const shown = new KeykeeperTwoStepCheckup({ send: sending });
    await expect(shown.check(0, "123456")).resolves.toBe(works);
    expect(sending).toHaveBeenCalledWith(
      "POST",
      "/keykeeper/two-step-checkup",
      { twoFactorProvider: 0, twoFactorToken: "123456" },
      true,
      true,
    );
  });

  it("passes on a refusal, and an answer that doesn't say", async () => {
    const tooMany = new Error("Too many requests");
    await expect(
      new KeykeeperTwoStepCheckup({ send: jest.fn().mockRejectedValue(tooMany) }).check(0, "1"),
    ).rejects.toBe(tooMany);
    await expect(
      new KeykeeperTwoStepCheckup({ send: jest.fn(async () => ({})) }).check(0, "1"),
    ).rejects.toThrow("The server didn't say whether it works.");
  });

  it("asks for a key once without its answer, and gives back the challenge the server sent", async () => {
    const asked = { TwoFactorProviders2: { "7": { challenge: "abc" } } };
    const sending = jest.fn().mockRejectedValue(asked);
    await expect(new KeykeeperTwoStepCheckup({ send: sending }).keyChallenge()).resolves.toBe(
      asked,
    );
    expect(sending).toHaveBeenCalledWith(
      "POST",
      "/keykeeper/two-step-checkup",
      { twoFactorProvider: 7 },
      true,
      true,
    );
    await expect(
      new KeykeeperTwoStepCheckup({ send: jest.fn(async () => ({})) }).keyChallenge(),
    ).rejects.toThrow("The server didn't ask for the key.");
  });

  it("reads only the methods it can check, once each", () => {
    expect(parseTwoStepCheckup({ due: true, providers: [7, 0, 7, 3, 1, "0"] })).toEqual({
      due: true,
      providers: [7, 0, 3],
    });
  });
});
