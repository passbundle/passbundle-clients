import { mock } from "jest-mock-extended";

import * as brandMessages from "../../../../../brand/messages.en.json";
import { ApiService } from "../../abstractions/api.service";
import { UserId } from "../../types/guid";

import {
  KEYKEEPER_EMAIL_STOPPED_TEXT,
  keykeeperAfterCancelWords,
  keykeeperCancelRecoveryRequest,
  keykeeperClearRememberedRecovered,
  keykeeperEmailStoppedFrom,
  keykeeperEndedRecoveryWords,
  keykeeperListWaitingRecoveries,
  keykeeperParseRecovered,
  keykeeperParseWaitingRecoveryList,
  keykeeperRecoveredSignInWords,
  keykeeperRememberOwnRecovery,
  keykeeperRememberRecovered,
  keykeeperTakeOwnRecoveries,
  keykeeperTakeRecovered,
  KeykeeperWaitingRecoveryRequest,
  keykeeperWaitingRecoveryWords,
} from "./recovery-waiting";

type BrandEntry = { message: string; placeholders?: Record<string, { content: string }> };
const MESSAGES = brandMessages as unknown as Record<string, BrandEntry>;

function translate(key: string, ...args: string[]): string {
  const entry = MESSAGES[key];
  if (!entry) {
    return key;
  }
  let text = entry.message;
  for (const [name, placeholder] of Object.entries(entry.placeholders ?? {})) {
    const index = Number(placeholder.content.replace("$", "")) - 1;
    text = text.replace(new RegExp(`\\$${name.toUpperCase()}\\$`, "g"), args[index] ?? "");
  }
  return text;
}

function makeWaitingRequest(
  overrides: Partial<KeykeeperWaitingRecoveryRequest> = {},
): KeykeeperWaitingRecoveryRequest {
  return {
    id: "req-1",
    kind: "code",
    stage: "waiting",
    device: "Web vault in Firefox",
    deviceType: 10,
    deviceIdentifier: null,
    thisDevice: false,
    ipAddress: "203.0.113.7",
    location: "Berlin, Germany",
    startedAt: "2026-12-22T10:42:00.000000Z",
    endsAt: "2026-12-25T10:42:00.000000Z",
    approved: false,
    endsTwoStep: false,
    organization: null,
    mayCancel: true,
    ...overrides,
  };
}

describe("Keykeeper recovery waiting and notices", () => {
  afterEach(() => {
    keykeeperClearRememberedRecovered();
  });

  describe("API requests and parsing", () => {
    it("reads GET /keykeeper/recovery/waiting and sorts recent items by at (newest first)", async () => {
      const api = mock<ApiService>();
      api.send.mockResolvedValue({
        data: [
          {
            id: "6f1c",
            kind: "pin-reset",
            stage: "waiting",
            device: "An app on Android",
            deviceType: 0,
            deviceIdentifier: "android-dev-1",
            thisDevice: false,
            ipAddress: "203.0.113.7",
            location: "Berlin, Germany",
            startedAt: "2026-12-22T10:42:00.000000Z",
            endsAt: "2026-12-25T10:42:00.000000Z",
            approved: false,
            endsTwoStep: true,
            organization: null,
            mayCancel: true,
          },
        ],
        recent: [
          {
            id: "older",
            kind: "code",
            what: "canceled",
            at: "2026-12-20T09:00:00.000000Z",
            device: "An app on Android",
            ipAddress: "203.0.113.9",
            location: null,
            canceledBy: { by: "device", device: "Web vault in Firefox" },
            afterRelease: true,
          },
          {
            id: "newer",
            kind: "code",
            what: "finished",
            at: "2026-12-21T14:30:00.000000Z",
            device: "CLI on Linux",
            ipAddress: "203.0.113.10",
            location: "Munich, Germany",
            canceledBy: null,
            afterRelease: false,
          },
        ],
        notice: KEYKEEPER_EMAIL_STOPPED_TEXT,
        locationSource: { name: "IP Geolocation by DB-IP", url: "https://db-ip.com" },
        serverDate: "2026-12-22T11:00:00.000000Z",
      });

      const list = await keykeeperListWaitingRecoveries(api);

      expect(api.send).toHaveBeenCalledWith("GET", "/keykeeper/recovery/waiting", null, true, true);
      expect(list.data).toHaveLength(1);
      expect(list.data[0].deviceIdentifier).toBe("android-dev-1");
      expect(list.data[0].endsTwoStep).toBe(true);
      expect(list.recent.map((r) => r.id)).toEqual(["newer", "older"]);
      expect(list.notice).toBe(KEYKEEPER_EMAIL_STOPPED_TEXT);
      expect(list.locationSource).toEqual({
        name: "IP Geolocation by DB-IP",
        url: "https://db-ip.com",
      });
    });

    it("sends POST /keykeeper/recovery/requests/<id>/cancel and reads afterRelease", async () => {
      const api = mock<ApiService>();
      api.send.mockResolvedValue({
        canceled: true,
        id: "6f1c/test",
        kind: "code",
        device: "Web vault in Firefox",
        afterRelease: true,
        object: "keykeeperRecoveryCanceled",
      });

      const canceled = await keykeeperCancelRecoveryRequest(api, "6f1c/test");

      expect(api.send).toHaveBeenCalledWith(
        "POST",
        "/keykeeper/recovery/requests/6f1c%2Ftest/cancel",
        null,
        true,
        true,
      );
      expect(canceled).toEqual({
        canceled: true,
        id: "6f1c/test",
        kind: "code",
        device: "Web vault in Firefox",
        deviceIdentifier: null,
        afterRelease: true,
      });
    });

    it("parses PascalCase KeykeeperRecovered from sign-in answers and rejects incomplete objects", () => {
      expect(
        keykeeperParseRecovered({
          Id: "rec-99",
          Kind: "pin-reset",
          Device: "An app on Android",
          DeviceIdentifier: "dev-android",
          At: "2026-12-25T10:45:00.000000Z",
        }),
      ).toEqual({
        id: "rec-99",
        kind: "pin-reset",
        device: "An app on Android",
        deviceIdentifier: "dev-android",
        at: "2026-12-25T10:45:00.000000Z",
        mayAnswer: true,
      });
      expect(keykeeperParseRecovered(null)).toBeNull();
      expect(keykeeperParseRecovered({ Id: "rec-99", At: "not-a-date" })).toBeNull();
    });

    it("reads keykeeperEmailStopped as either a server sentence or true", () => {
      expect(keykeeperEmailStoppedFrom("Custom stopped line.")).toBe("Custom stopped line.");
      expect(keykeeperEmailStoppedFrom(true)).toBe(KEYKEEPER_EMAIL_STOPPED_TEXT);
      expect(keykeeperEmailStoppedFrom(false)).toBeNull();
      expect(keykeeperEmailStoppedFrom(null)).toBeNull();
      expect(keykeeperParseWaitingRecoveryList(null).data).toEqual([]);
    });
  });

  describe("words for each waiting kind", () => {
    it("formats code, second-step, and pin-reset with endsTwoStep, released, and unknown device", () => {
      const codeWords = keykeeperWaitingRecoveryWords(
        makeWaitingRequest({ kind: "code", device: null }),
        translate,
        "en-GB",
        "UTC",
      );
      expect(codeWords.title).toBe("Someone is getting back into your account");
      expect(codeWords.lead).toBe(
        "Someone is getting back into your account with your recovery code.",
      );
      expect(codeWords.device).toBe("An unknown device");
      expect(codeWords.whenEnds).toBe("It opens on 25 December at 10:42.");
      expect(codeWords.endsTwoStep).toBeNull();
      expect(codeWords.cancelLabel).toBe("Cancel it");

      const secondStepWords = keykeeperWaitingRecoveryWords(
        makeWaitingRequest({
          kind: "second-step",
          endsTwoStep: true,
        }),
        translate,
        "en-US",
        "UTC",
      );
      expect(secondStepWords.lead).toBe(
        "Someone is getting back into your account after losing their second step.",
      );
      expect(secondStepWords.endsTwoStep).toBe("When it ends, two-step login is turned off.");

      const pinResetReleased = keykeeperWaitingRecoveryWords(
        makeWaitingRequest({
          kind: "pin-reset",
          stage: "released",
          device: "An app on Android",
        }),
        translate,
        "en-US",
        "UTC",
      );
      expect(pinResetReleased.lead).toBe(
        "Someone is getting back into your account from an unlocked app on An app on Android.",
      );
      expect(pinResetReleased.whenEnds).toBe(
        "It was opened on this device's request; finishing is still possible until you cancel.",
      );
    });

    it("formats strict-off, passkey-only-off, delete, and an organization policy's request", () => {
      const strictOff = keykeeperWaitingRecoveryWords(
        makeWaitingRequest({
          kind: "strict-off",
          endsAt: "2026-12-29T10:41:00.000000Z",
        }),
        translate,
        "en-GB",
        "UTC",
      );
      expect(strictOff.lead).toBe(
        "Strict turns off on 29 December at 10:41. If that wasn't you, cancel it.",
      );
      expect(strictOff.whenEnds).toBeNull();
      expect(strictOff.cancelLabel).toBe("Cancel it");

      const passkeyOnlyOff = keykeeperWaitingRecoveryWords(
        makeWaitingRequest({
          kind: "passkey-only-off",
          endsAt: "2026-12-29T10:41:00.000000Z",
        }),
        translate,
        "en-GB",
        "UTC",
      );
      expect(passkeyOnlyOff.lead).toBe(
        "Only a passkey or security key turns off on 29 December at 10:41. If that wasn't you, cancel it.",
      );

      const policyOff = keykeeperWaitingRecoveryWords(
        makeWaitingRequest({
          kind: "strict-off",
          device: null,
          endsAt: "2026-12-29T10:41:00.000000Z",
          organization: "Acme Dental",
          mayCancel: false,
        }),
        translate,
        "en-GB",
        "UTC",
      );
      expect(policyOff.lead).toBe("Strict turns off on 29 December at 10:41.");
      expect(policyOff.device).toBeNull();
      expect(policyOff.policyNote).toBe(
        "Your organization's policy started this, so it can't be canceled.",
      );
      expect(policyOff.cancelLabel).toBeNull();

      const del = keykeeperWaitingRecoveryWords(
        makeWaitingRequest({
          kind: "delete",
          device: null,
          endsAt: "2026-12-22T10:41:00.000000Z",
        }),
        translate,
        "en-GB",
        "UTC",
      );
      expect(del.lead).toBe(
        "Your account will be deleted on 22 December at 10:41, after a request by email link.",
      );
      expect(del.device).toBeNull();
      expect(del.whenEnds).toBeNull();
      expect(del.cancelLabel).toBe("Keep my account");
    });

    it.each([
      [
        ["Harbor Print Co"],
        "You're the only owner of Harbor Print Co, so your account won't be deleted unless you first make someone else an owner or delete Harbor Print Co. If you do that before 22 December at 10:41, it will be deleted then.",
      ],
      [
        ["Delgado Family", "Harbor Print Co"],
        "You're the only owner of Delgado Family and Harbor Print Co, so your account won't be deleted unless you first make someone else an owner of each or delete them. If you do that before 22 December at 10:41, it will be deleted then.",
      ],
    ])("doesn't say an organization's only owner will be deleted: %j", async (names, said) => {
      const api = mock<ApiService>();
      api.send.mockResolvedValue({
        data: [
          {
            id: "req-1",
            kind: "delete",
            endsAt: "2026-12-22T10:41:00.000000Z",
            onlyOwnerOf: names,
          },
        ],
      });
      const [request] = (await keykeeperListWaitingRecoveries(api)).data;
      const words = keykeeperWaitingRecoveryWords(request, translate, "en-GB", "UTC");
      expect(words.lead).toBe(said);
      expect(words.cancelLabel).toBe("Keep my account");
    });
  });

  describe("after-cancel fixes and recent words", () => {
    it("offers the fix for code, second-step, and pin-reset, and key change ticked after release", () => {
      expect(
        keykeeperAfterCancelWords(
          { kind: "code", device: "Web vault in Firefox", afterRelease: false },
          translate,
        ),
      ).toMatchObject({
        fixSentence: "Someone has your recovery code. Make a new one.",
        fixAction: "make-code",
        fixButtonLabel: "Make a new recovery code",
        afterReleaseSentence: null,
        rotateKeyDefault: false,
      });

      expect(
        keykeeperAfterCancelWords(
          { kind: "second-step", device: "Web vault in Firefox", afterRelease: false },
          translate,
        ),
      ).toMatchObject({
        fixSentence: "Someone knows your master password. Change it.",
        fixAction: "change-password",
        fixButtonLabel: "Change master password",
        rotateKeyDefault: false,
      });

      expect(
        keykeeperAfterCancelWords(
          { kind: "pin-reset", device: "An app on Android", afterRelease: true },
          translate,
        ),
      ).toMatchObject({
        fixSentence: "Someone has An app on Android unlocked. Sign it out.",
        fixAction: "sign-out-device",
        fixButtonLabel: "Sign out An app on Android",
        afterReleaseSentence:
          "It was canceled after that device received your vault's key. Change your encryption key to lock it out.",
        rotateKeyDefault: true,
      });
    });

    // Review RW-R6: DESIGN.md, "After a Cancel, the fix for what it shows":
    // "... or a delete by the emailed link, 'Someone may have your email.
    // Change its password and turn on its own two-step login.'"
    it("offers the email fix after a canceled delete, with nothing to press", () => {
      const words = keykeeperAfterCancelWords(
        { kind: "delete", device: null, afterRelease: false },
        translate,
      );

      expect(words).not.toBeNull();
      expect(words?.fixSentence).toBe(
        "Someone may have your email. Change its password and turn on its own two-step login.",
      );
      expect(words?.fixAction).toBeNull();
      expect(words?.fixButtonLabel).toBeNull();
      expect(words?.afterReleaseSentence).toBeNull();
    });

    it("offers the sign-in history, not This wasn't me, for a recovery the account's sessions ended after", () => {
      const [ended] = keykeeperParseWaitingRecoveryList({
        recent: [
          {
            id: "r3",
            kind: "code",
            what: "finished",
            at: "2026-12-25T10:45:00.000000Z",
            device: "Web vault in Firefox",
            mayAnswer: false,
          },
        ],
      }).recent;
      expect(ended.mayAnswer).toBe(false);
      expect(keykeeperEndedRecoveryWords(ended, translate, "en-GB", "UTC")).toEqual({
        sentence: "Your account was recovered on Web vault in Firefox at 10:45 on 25 December.",
        action: "sign-in-history",
        actionLabel: "This wasn't me",
        historyLabel: null,
      });

      const recovered = keykeeperParseRecovered({
        Id: "rec-99",
        Kind: "code",
        Device: "Web vault in Firefox",
        At: "2026-12-25T10:45:00.000000Z",
        MayAnswer: false,
      });
      expect(recovered?.mayAnswer).toBe(false);
      expect(keykeeperRecoveredSignInWords(recovered!, translate, "en-GB", "UTC").action).toBe(
        "sign-in-history",
      );

      // Until then, and from a server that doesn't say, This wasn't me answers it.
      const [answerable] = keykeeperParseWaitingRecoveryList({
        recent: [{ id: "r4", kind: "code", what: "finished", at: "2026-12-25T10:45:00.000000Z" }],
      }).recent;
      expect(keykeeperEndedRecoveryWords(answerable, translate, "en-GB", "UTC")?.action).toBe(
        "not-me",
      );
      const told = keykeeperParseRecovered({ Id: "rec-98", At: "2026-12-25T10:45:00.000000Z" });
      expect(keykeeperRecoveredSignInWords(told!, translate, "en-GB", "UTC").action).toBe("not-me");
    });

    it("formats canceled, finished, wrong-second-step, not-deleted, and KeykeeperRecovered sentences", () => {
      expect(
        keykeeperEndedRecoveryWords(
          {
            id: "r1",
            kind: "code",
            what: "canceled",
            at: "2026-12-21T09:00:00.000000Z",
            device: "An app on Android",
            deviceIdentifier: null,
            thisDevice: false,
            ipAddress: null,
            location: null,
            canceledBy: { by: "device", device: "Web vault in Firefox" },
            afterRelease: false,
          },
          translate,
          "en-GB",
          "UTC",
        )?.sentence,
      ).toBe(
        "A request to get into your account from An app on Android was canceled by Web vault in Firefox.",
      );

      expect(
        keykeeperEndedRecoveryWords(
          {
            id: "r2",
            kind: "delete",
            what: "canceled",
            at: "2026-12-21T09:00:00.000000Z",
            device: null,
            deviceIdentifier: null,
            thisDevice: false,
            ipAddress: null,
            location: null,
            canceledBy: { by: "email", device: null },
            afterRelease: false,
          },
          translate,
          "en-GB",
          "UTC",
        )?.sentence,
      ).toBe("A request to delete your account was canceled by an email link.");

      expect(
        keykeeperEndedRecoveryWords(
          {
            id: "r5",
            kind: "second-step",
            what: "canceled",
            at: "2026-12-21T09:00:00.000000Z",
            device: "Web vault in Firefox",
            deviceIdentifier: null,
            thisDevice: false,
            ipAddress: null,
            location: null,
            canceledBy: { by: "two-step-reset", device: null },
            afterRelease: false,
          },
          translate,
          "en-GB",
          "UTC",
        )?.sentence,
      ).toBe(
        "A request to get into your account from Web vault in Firefox was canceled when an admin reset your two-step login.",
      );

      const finished = keykeeperEndedRecoveryWords(
        {
          id: "r3",
          kind: "code",
          what: "finished",
          at: "2026-12-25T10:45:00.000000Z",
          device: "Web vault in Firefox",
          deviceIdentifier: null,
          thisDevice: false,
          ipAddress: null,
          location: null,
          canceledBy: null,
          afterRelease: false,
        },
        translate,
        "en-GB",
        "UTC",
      );
      // A recovery another device finished: "This wasn't me" answers it from
      // here, with the sign-in history beside it.
      expect(finished).toEqual({
        sentence: "Your account was recovered on Web vault in Firefox at 10:45 on 25 December.",
        action: "not-me",
        actionLabel: "This wasn't me",
        historyLabel: "Sign-in history",
      });

      const wrongSecond = keykeeperEndedRecoveryWords(
        {
          id: "r4",
          kind: "code",
          what: "wrong-second-step",
          at: "2026-12-25T10:45:00.000000Z",
          device: "CLI on Linux",
          deviceIdentifier: null,
          thisDevice: false,
          ipAddress: null,
          location: null,
          canceledBy: null,
          afterRelease: false,
        },
        translate,
        "en-GB",
        "UTC",
      );
      expect(wrongSecond).toEqual({
        sentence:
          "Your recovery code was used on CLI on Linux at 10:45 on 25 December, but the second step after it was wrong. If that wasn't you, someone has your recovery code: make a new one.",
        action: "make-code",
        actionLabel: "Make a new recovery code",
        historyLabel: null,
      });

      expect(
        keykeeperEndedRecoveryWords(
          {
            id: "r5",
            kind: "delete",
            what: "not-deleted",
            at: "2026-12-25T10:45:00.000000Z",
            device: null,
            deviceIdentifier: null,
            thisDevice: false,
            ipAddress: null,
            location: null,
            canceledBy: null,
            afterRelease: false,
          },
          translate,
        ),
      ).toEqual({
        sentence: "Your account wasn't deleted, because you're an organization's only owner.",
        action: null,
        actionLabel: null,
        historyLabel: null,
      });

      expect(
        keykeeperRecoveredSignInWords(
          {
            id: "rec-1",
            kind: "code",
            device: "Web vault in Firefox",
            deviceIdentifier: "other-dev",
            at: "2026-12-25T10:45:00.000000Z",
          },
          translate,
          "en-GB",
          "UTC",
        ),
      ).toEqual({
        sentence: "Your account was recovered on Web vault in Firefox at 10:45 on 25 December.",
        action: "not-me",
        actionLabel: "This wasn't me",
        historyLabel: "Sign-in history",
      });
    });

    it("offers This wasn't me from here only for a recovery, the kinds the server answers", () => {
      for (const kind of ["code", "second-step", "helper", "pin-reset"]) {
        expect(
          keykeeperRecoveredSignInWords(
            { id: "rec", kind, device: "CLI on Linux", deviceIdentifier: null, at: "" },
            translate,
          ).action,
        ).toBe("not-me");
      }
      const strictOff = keykeeperRecoveredSignInWords(
        { id: "rec", kind: "strict-off", device: null, deviceIdentifier: null, at: "" },
        translate,
      );
      expect(strictOff.action).toBe("sign-in-history");
      expect(strictOff.historyLabel).toBeNull();
    });

    it("remembers and takes in-memory sign-in recoveries per user", () => {
      const userId = "user-1" as UserId;
      const recovered = {
        id: "rec-1",
        kind: "code",
        device: "Web vault in Firefox",
        deviceIdentifier: "dev-2",
        at: "2026-12-25T10:45:00.000000Z",
      };
      keykeeperRememberRecovered(userId, recovered);
      keykeeperRememberOwnRecovery(userId, "own-1");

      expect(keykeeperTakeRecovered(userId)).toEqual(recovered);
      expect(keykeeperTakeRecovered(userId)).toBeNull();
      expect(keykeeperTakeOwnRecoveries(userId)).toEqual(["own-1"]);
      expect(keykeeperTakeOwnRecoveries(userId)).toEqual([]);
    });
  });
});
