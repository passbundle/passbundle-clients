import {
  fetchKeykeeperSecondStepConfig,
  secondStepSkipConfirmText,
  secondStepWeekAfterText,
} from "./second-step-config";

describe("second-step server config and wording", () => {
  describe("fetchKeykeeperSecondStepConfig", () => {
    it("asks GET /config unauthenticated and reads sendsEmail and newDeviceCheck", async () => {
      const send = jest.fn(async () => ({
        keykeeper: { sendsEmail: false, newDeviceCheck: false },
      }));
      expect(await fetchKeykeeperSecondStepConfig({ send })).toEqual({
        sendsEmail: false,
        newDeviceCheck: false,
      });
      expect(send).toHaveBeenCalledWith("GET", "/config", null, false, true);
    });

    it("defaults both flags to true when GET /config fails or omits them", async () => {
      const failing = {
        send: jest.fn(async () => {
          throw new Error("offline");
        }),
      };
      expect(await fetchKeykeeperSecondStepConfig(failing)).toEqual({
        sendsEmail: true,
        newDeviceCheck: true,
      });
      expect(await fetchKeykeeperSecondStepConfig({ send: jest.fn(async () => ({})) })).toEqual({
        sendsEmail: true,
        newDeviceCheck: true,
      });
      expect(await fetchKeykeeperSecondStepConfig(null)).toEqual({
        sendsEmail: true,
        newDeviceCheck: true,
      });
    });
  });

  describe("secondStepSkipConfirmText", () => {
    it("returns the exact text for each of the four server configurations without naming helpers", () => {
      const bothOn = secondStepSkipConfirmText({
        sendsEmail: true,
        newDeviceCheck: true,
        strict: false,
      });
      expect(bothOn).toBe(
        "Without a second step, someone who gets your master password (from a fake sign-in page, say, or a password you reused somewhere) can sign in on a new device once they get past a check by email. If they also get into your email, your recovery code would get them into your vault after 3 days, unless you cancel it from one of your devices. You can add a second step any time in Settings.",
      );
      expect(bothOn).not.toMatch(/helper/i);

      const checkOff = secondStepSkipConfirmText({
        sendsEmail: true,
        newDeviceCheck: false,
        strict: false,
      });
      expect(checkOff).toBe(
        "Without a second step, someone who gets your master password (from a fake sign-in page, say, or a password you reused somewhere) can sign in on a new device with it alone. If they also get into your email, your recovery code would get them into your vault after 3 days, unless you cancel it from one of your devices. You can add a second step any time in Settings.",
      );
      expect(checkOff).not.toMatch(/helper/i);

      const withoutEmail = secondStepSkipConfirmText({
        sendsEmail: false,
        newDeviceCheck: true,
        strict: false,
      });
      expect(withoutEmail).toBe(
        "Without a second step, someone who gets your master password (from a fake sign-in page, say, or a password you reused somewhere) can sign in on a new device: at once if none of your devices can approve it, or after 24 hours if you don't answer. Your recovery code alone would get them into your vault after 3 days, unless you cancel it from one of your devices. You can add a second step any time in Settings.",
      );
      expect(withoutEmail).not.toMatch(/helper/i);

      const withoutEmailAndCheckOff = secondStepSkipConfirmText({
        sendsEmail: false,
        newDeviceCheck: false,
        strict: false,
      });
      expect(withoutEmailAndCheckOff).toBe(
        "Without a second step, someone who gets your master password (from a fake sign-in page, say, or a password you reused somewhere) can sign in on a new device with it alone. Your recovery code alone would get them into your vault after 3 days, unless you cancel it from one of your devices. You can add a second step any time in Settings.",
      );
      expect(withoutEmailAndCheckOff).not.toMatch(/helper/i);
    });

    it("leaves out the second sentence entirely when Strict was chosen", () => {
      expect(
        secondStepSkipConfirmText({ sendsEmail: true, newDeviceCheck: true, strict: true }),
      ).toBe(
        "Without a second step, someone who gets your master password (from a fake sign-in page, say, or a password you reused somewhere) can sign in on a new device once they get past a check by email. You can add a second step any time in Settings.",
      );

      expect(
        secondStepSkipConfirmText({ sendsEmail: false, newDeviceCheck: true, strict: true }),
      ).toBe(
        "Without a second step, someone who gets your master password (from a fake sign-in page, say, or a password you reused somewhere) can sign in on a new device: at once if none of your devices can approve it, or after 24 hours if you don't answer. You can add a second step any time in Settings.",
      );

      expect(
        secondStepSkipConfirmText({ sendsEmail: true, newDeviceCheck: false, strict: true }),
      ).toBe(
        "Without a second step, someone who gets your master password (from a fake sign-in page, say, or a password you reused somewhere) can sign in on a new device with it alone. You can add a second step any time in Settings.",
      );
    });
  });

  describe("secondStepWeekAfterText", () => {
    it("returns each of the three reminder lines for the server's settings", () => {
      expect(secondStepWeekAfterText({ sendsEmail: true, newDeviceCheck: true })).toBe(
        "Without a second step, your master password and a check by email are enough to sign in on a new device.",
      );
      expect(secondStepWeekAfterText({ sendsEmail: true, newDeviceCheck: false })).toBe(
        "Without a second step, your master password alone is enough to sign in on a new device.",
      );
      expect(secondStepWeekAfterText({ sendsEmail: false, newDeviceCheck: false })).toBe(
        "Without a second step, your master password alone is enough to sign in on a new device.",
      );
      expect(secondStepWeekAfterText({ sendsEmail: false, newDeviceCheck: true })).toBe(
        "Without a second step, your master password alone can be enough to sign in on a new device.",
      );
    });
  });
});
