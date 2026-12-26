// Keykeeper: an account recovery's steps as the server answers them, and the
// sentence a page shows when one is refused (DESIGN.md, "The recovery code
// (D47.1)", "Using it").

import { mock } from "jest-mock-extended";

import { ApiService } from "../../abstractions/api.service";
import { ErrorResponse } from "../../models/response/error.response";
import { PLAIN_ERRORS } from "../../platform/keykeeper/plain-errors";

import {
  keykeeperParseRecoveryStage,
  keykeeperParseServerDate,
  keykeeperRecoveryEnded,
  keykeeperRecoveryErrorText,
  keykeeperRecoveryRequestStatus,
} from "./recovery-request";

const ID = "6f1c2a9e-1b2c-4d5e-8f90-1234567890ab";
const TOKEN = "Qm9vYmFyYmF6cXV4cXV1eHF1dXhxdXV4cXV1eHF1dXg";

describe("keykeeperParseRecoveryStage", () => {
  it("reads the second-step stage and whether the lost second step may be offered", () => {
    expect(keykeeperParseRecoveryStage({ stage: "second-step", lostSecondStep: true })).toEqual({
      stage: "second-step",
      lostSecondStep: true,
    });
    expect(keykeeperParseRecoveryStage({ stage: "second-step", lostSecondStep: false })).toEqual({
      stage: "second-step",
      lostSecondStep: false,
    });
    expect(keykeeperParseRecoveryStage({ stage: "second-step" })).toEqual({
      stage: "second-step",
      lostSecondStep: false,
    });
  });

  it("reads the email stage", () => {
    expect(
      keykeeperParseRecoveryStage({
        id: ID,
        token: TOKEN,
        kind: "code",
        stage: "email",
        emailTo: "an**@example.test",
        expiresAt: "2026-12-22T10:51:00.000000Z",
      }),
    ).toEqual({
      stage: "email",
      id: ID,
      token: TOKEN,
      kind: "code",
      emailTo: "an**@example.test",
      expiresAt: "2026-12-22T10:51:00.000000Z",
    });
  });

  it("reads the waiting stage, with its token only when no email stage came first", () => {
    const waiting = {
      id: ID,
      kind: "second-step",
      stage: "waiting",
      startedAt: "2026-12-22T10:42:00.000000Z",
      endsAt: "2026-12-29T10:42:00.000000Z",
      endsTwoStep: true,
    };
    expect(keykeeperParseRecoveryStage(waiting)).toEqual({ ...waiting, token: null });
    expect(keykeeperParseRecoveryStage({ ...waiting, token: TOKEN })).toEqual({
      ...waiting,
      token: TOKEN,
    });
  });

  it.each([
    ["no answer", null],
    ["not an object", "email"],
    ["a stage it doesn't know", { stage: "released", id: ID }],
    ["an email stage without a token", { stage: "email", id: ID, kind: "code" }],
    [
      "an email stage with a token of the wrong form",
      { stage: "email", id: ID, kind: "code", token: "short" },
    ],
    ["a wait without an end", { stage: "waiting", id: ID, kind: "code" }],
    ["a wait whose end isn't a date", { stage: "waiting", id: ID, kind: "code", endsAt: "soon" }],
  ])("refuses %s", (_, raw) => {
    expect(keykeeperParseRecoveryStage(raw)).toBeNull();
  });
});

describe("keykeeperParseServerDate", () => {
  it("reads the server's microseconds", () => {
    expect(keykeeperParseServerDate("2026-12-25T10:41:00.123456Z")).toBe(
      Date.UTC(2026, 11, 25, 10, 41, 0, 123),
    );
  });

  it("is null for anything else", () => {
    expect(keykeeperParseServerDate("")).toBeNull();
    expect(keykeeperParseServerDate("tomorrow")).toBeNull();
    expect(keykeeperParseServerDate(5)).toBeNull();
  });
});

describe("keykeeperRecoveryRequestStatus", () => {
  it("asks with the request's token and no session", async () => {
    const api = mock<ApiService>();
    api.send.mockResolvedValue({
      id: ID,
      kind: "code",
      stage: "canceled",
      startedAt: "2026-12-22T10:42:00.000000Z",
      endsAt: "2026-12-25T10:42:00.000000Z",
      message: "This was canceled from one of your devices or your email.",
      serverDate: "2026-12-23T08:00:00.000000Z",
      object: "keykeeperRecoveryStatus",
    });

    const status = await keykeeperRecoveryRequestStatus(api, ID, TOKEN);

    expect(api.send).toHaveBeenCalledWith(
      "POST",
      `/keykeeper/recovery/requests/${ID}/status`,
      { token: TOKEN },
      false,
      true,
    );
    expect(status).toEqual({
      id: ID,
      kind: "code",
      stage: "canceled",
      startedAt: "2026-12-22T10:42:00.000000Z",
      endsAt: "2026-12-25T10:42:00.000000Z",
      message: "This was canceled from one of your devices or your email.",
      serverDate: "2026-12-23T08:00:00.000000Z",
      endsTwoStep: null,
    });
    expect(keykeeperRecoveryEnded(status)).toBe(true);
  });

  it.each([
    ["true", true, true],
    ["false", false, false],
    ["anything else", "yes", null],
  ])("reads whether two-step login goes off at the end: %s", async (_, said, expected) => {
    const api = mock<ApiService>();
    api.send.mockResolvedValue({ id: ID, kind: "code", stage: "waiting", endsTwoStep: said });

    expect((await keykeeperRecoveryRequestStatus(api, ID, TOKEN)).endsTwoStep).toBe(expected);
  });

  it("says an open request hasn't ended", () => {
    for (const stage of ["email", "second-step", "waiting", "released"]) {
      expect(
        keykeeperRecoveryEnded({
          id: ID,
          kind: "code",
          stage,
          startedAt: null,
          endsAt: null,
          message: null,
          serverDate: null,
        }),
      ).toBe(false);
    }
  });
});

describe("keykeeperRecoveryErrorText", () => {
  const refusal = (message: string, status = 400) =>
    new ErrorResponse(
      {
        message,
        validationErrors: { "": [message] },
        errorModel: { message, object: "error" },
        error: "",
        error_description: "",
        object: "error",
      },
      status,
      true,
    );

  it("says the server's own sentence", () => {
    expect(keykeeperRecoveryErrorText(refusal("That recovery code isn't right."))).toBe(
      "That recovery code isn't right.",
    );
  });

  it("keeps a 429's own sentence", () => {
    expect(
      keykeeperRecoveryErrorText(refusal("Too many wrong second steps. Try again tomorrow.", 429)),
    ).toBe("Too many wrong second steps. Try again tomorrow.");
  });

  it("says ours for a 429 without a sentence", () => {
    expect(keykeeperRecoveryErrorText(new ErrorResponse(null, 429, true))).toBe(
      PLAIN_ERRORS.tooMany,
    );
  });

  it("says a wrong authenticator code in plain words, without the server's time and address", () => {
    const text = keykeeperRecoveryErrorText(
      refusal("Invalid TOTP code! Server time: 2026-12-22 10:41:00 UTC IP: 10.0.0.1"),
    );

    expect(text).toMatch(/^That code didn't work\./);
    expect(text).not.toContain("10.0.0.1");
  });
});
