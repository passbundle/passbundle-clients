import { firstValueFrom } from "rxjs";

import { FakeStateProvider, mockAccountServiceWith } from "@bitwarden/common/spec";
import { UserId } from "@bitwarden/common/types/guid";

import { TwoStepNudgeKind } from "./msp-types";
import {
  KEYKEEPER_SECOND_STEP_SKIP_WAIT_MS,
  KEYKEEPER_SECOND_STEP_SKIPPED_AT,
  KeykeeperTwoStepNudge,
  rememberSecondStepSkip,
  TWO_STEP_NUDGE,
} from "./two-step-nudge";

// KeykeeperMspRequests.twoStepNudge answers null when the server can't be
// asked (msp-requests.spec.ts), so these stand-ins only say which nudge.
const requests = (nudge: TwoStepNudgeKind | null) => ({
  twoStepNudge: jest.fn(async () => nudge),
  dismissTwoStepNudge: jest.fn(async () => {}),
});

const USER_ID = "00000000-0000-0000-0000-000000000001" as UserId;

describe("the nudges about two-step login", () => {
  it("shows when the server says so, and Not now hides it and tells the server", async () => {
    const server = requests("setUp");
    const nudge = new KeykeeperTwoStepNudge(server);
    expect(nudge.show).toBe(false);
    expect(await nudge.load()).toBe("setUp");
    expect(nudge.show).toBe(true);
    expect(nudge.nudge).toBe("setUp");
    await nudge.notNow();
    expect(nudge.show).toBe(false);
    expect(nudge.nudge).toBeNull();
    expect(server.dismissTwoStepNudge).toHaveBeenCalledTimes(1);
  });

  it("shows the nudge to a stronger method for email codes alone, and Not now hides it the same way", async () => {
    const server = requests("stronger");
    const nudge = new KeykeeperTwoStepNudge(server);
    expect(await nudge.load()).toBe("stronger");
    expect(nudge.show).toBe(true);
    await nudge.notNow();
    expect(nudge.nudge).toBeNull();
    expect(server.dismissTwoStepNudge).toHaveBeenCalledTimes(1);
  });

  it("doesn't show when the server says no", async () => {
    const nudge = new KeykeeperTwoStepNudge(requests(null));
    expect(await nudge.load()).toBeNull();
    expect(nudge.show).toBe(false);
  });

  it("still hides it when the dismissal can't be saved", async () => {
    const server = requests("setUp");
    server.dismissTwoStepNudge.mockRejectedValueOnce(new Error("offline"));
    const nudge = new KeykeeperTwoStepNudge(server);
    await nudge.load();
    await expect(nudge.notNow()).resolves.toBeUndefined();
    expect(nudge.show).toBe(false);
  });

  it("says each nudge in its own words", () => {
    expect(TWO_STEP_NUDGE.words.setUp.text).toBe(
      "Your password is all that protects your account. Add a second step, such as an authenticator app, so a stolen password isn't enough.",
    );
    expect(TWO_STEP_NUDGE.words.stronger.text).toBe(
      "Codes by email are only as safe as your email account. An authenticator app or a security key is safer.",
    );
  });

  describe("a week after skipping at sign-up", () => {
    function makeSkipSetup(
      serverNudge: TwoStepNudgeKind | null,
      serverConfig: { sendsEmail: boolean; newDeviceCheck: boolean } = {
        sendsEmail: true,
        newDeviceCheck: true,
      },
      nowFn: () => number = () => 1_000_000_000,
    ) {
      const accounts = mockAccountServiceWith(USER_ID, { email: "ana@example.test" });
      const stateProvider = new FakeStateProvider(accounts);
      const server = requests(serverNudge);
      const apiService = { send: jest.fn(async () => ({ keykeeper: serverConfig })) };
      const nudge = new KeykeeperTwoStepNudge(server, {
        stateProvider,
        accountService: accounts,
        apiService,
        now: nowFn,
      });
      return { nudge, server, stateProvider, apiService };
    }

    it("shows the usual nudge, not the line, before 7 days have passed", async () => {
      let currentNow = 10_000;
      const { nudge, stateProvider } = makeSkipSetup(
        "setUp",
        { sendsEmail: true, newDeviceCheck: true },
        () => currentNow,
      );
      await rememberSecondStepSkip(stateProvider, USER_ID, 10_000);

      currentNow = 10_000 + KEYKEEPER_SECOND_STEP_SKIP_WAIT_MS - 1;
      expect(await nudge.load()).toBe("setUp");
      expect(nudge.text).toBe(TWO_STEP_NUDGE.words.setUp.text);
    });

    it("shows the usual nudge again once the week after the first week is over, and forgets the skip", async () => {
      let currentNow = 10_000;
      const { nudge, stateProvider } = makeSkipSetup(
        "setUp",
        { sendsEmail: true, newDeviceCheck: true },
        () => currentNow,
      );
      await rememberSecondStepSkip(stateProvider, USER_ID, 10_000);

      currentNow = 10_000 + 2 * KEYKEEPER_SECOND_STEP_SKIP_WAIT_MS;
      expect(await nudge.load()).toBe("setUp");
      expect(
        await firstValueFrom(
          stateProvider.getUser(USER_ID, KEYKEEPER_SECOND_STEP_SKIPPED_AT).state$,
        ),
      ).toBeNull();
    });

    it("shows each of the three reminder lines from 7 days after skipping", async () => {
      const skippedAt = 10_000;
      const sevenDaysLater = skippedAt + KEYKEEPER_SECOND_STEP_SKIP_WAIT_MS;

      const withEmail = makeSkipSetup(
        "setUp",
        { sendsEmail: true, newDeviceCheck: true },
        () => sevenDaysLater,
      );
      await rememberSecondStepSkip(withEmail.stateProvider, USER_ID, skippedAt);
      expect(await withEmail.nudge.load()).toBe("skippedWeek");
      expect(withEmail.nudge.text).toBe(
        "Without a second step, your master password and a check by email are enough to sign in on a new device.",
      );

      const checkOff = makeSkipSetup(
        "setUp",
        { sendsEmail: true, newDeviceCheck: false },
        () => sevenDaysLater,
      );
      await rememberSecondStepSkip(checkOff.stateProvider, USER_ID, skippedAt);
      expect(await checkOff.nudge.load()).toBe("skippedWeek");
      expect(checkOff.nudge.text).toBe(
        "Without a second step, your master password alone is enough to sign in on a new device.",
      );

      const noEmail = makeSkipSetup(
        "setUp",
        { sendsEmail: false, newDeviceCheck: true },
        () => sevenDaysLater,
      );
      await rememberSecondStepSkip(noEmail.stateProvider, USER_ID, skippedAt);
      expect(await noEmail.nudge.load()).toBe("skippedWeek");
      expect(noEmail.nudge.text).toBe(
        "Without a second step, your master password alone can be enough to sign in on a new device.",
      );
    });

    it("Not now forgets the skip on this device without dismissing the server nudge, so the usual nudge goes on after it", async () => {
      const skippedAt = 10_000;
      const sevenDaysLater = skippedAt + KEYKEEPER_SECOND_STEP_SKIP_WAIT_MS;
      const { nudge, server, stateProvider } = makeSkipSetup(
        "setUp",
        { sendsEmail: true, newDeviceCheck: true },
        () => sevenDaysLater,
      );
      await rememberSecondStepSkip(stateProvider, USER_ID, skippedAt);

      expect(await nudge.load()).toBe("skippedWeek");
      await nudge.notNow();

      expect(nudge.show).toBe(false);
      expect(server.dismissTwoStepNudge).not.toHaveBeenCalled();
      expect(
        await firstValueFrom(
          stateProvider.getUser(USER_ID, KEYKEEPER_SECOND_STEP_SKIPPED_AT).state$,
        ),
      ).toBeNull();

      // Next vault open shows the usual nudge as before.
      expect(await nudge.load()).toBe("setUp");
      expect(nudge.text).toBe(TWO_STEP_NUDGE.words.setUp.text);
      await nudge.notNow();
      expect(server.dismissTwoStepNudge).toHaveBeenCalledTimes(1);
    });

    it("shows nothing once two-step login is on", async () => {
      const skippedAt = 10_000;
      const sevenDaysLater = skippedAt + KEYKEEPER_SECOND_STEP_SKIP_WAIT_MS;
      const { nudge, stateProvider } = makeSkipSetup(
        null,
        { sendsEmail: true, newDeviceCheck: true },
        () => sevenDaysLater,
      );
      await rememberSecondStepSkip(stateProvider, USER_ID, skippedAt);

      expect(await nudge.load()).toBeNull();
      expect(nudge.show).toBe(false);
    });
  });
});
