import { mock } from "jest-mock-extended";

import { ApiService } from "../../abstractions/api.service";
import { translate } from "../../billing/keykeeper/plan-messages.spec-util";

import {
  checkSignupCode,
  codeCheckFrom,
  codeCheckSentenceKey,
  forgetSignupCode,
  keykeeperCodeOutcomeFrom,
  rememberSignupCode,
  signupCodeFor,
} from "./signup-code";

describe("an invite or referral code at sign-up", () => {
  describe("checking it", () => {
    it("asks the server, not signed in, and counts nothing", async () => {
      const api = mock<ApiService>();
      api.send.mockResolvedValue({ kind: "perk", perk: "families", code: "FAMILY" });

      await expect(checkSignupCode(api, "family")).resolves.toEqual({
        kind: "perk",
        perk: "families",
        code: "FAMILY",
      });
      expect(api.send).toHaveBeenCalledWith(
        "POST",
        "/keykeeper/codes/check",
        { code: "family" },
        false,
        true,
      );
    });

    it.each([
      [
        { kind: "perk", perk: "premium", code: "FOUNDERS" },
        "This code gives you Premium, free for life.",
      ],
      [
        { kind: "perk", perk: "families", code: "FAMILY" },
        "This code gives you Families, free for life.",
      ],
      [{ kind: "perk", perk: "priceLock", code: "LOCKED" }, "This code locks your price for life."],
      [{ kind: "referral", code: "ABCD2345" }, "We'll note who referred you."],
    ])("says what %j gives", (answer, sentence) => {
      const check = codeCheckFrom(answer);
      expect(check).not.toBeNull();
      expect(translate(codeCheckSentenceKey(check!))).toBe(sentence);
    });

    it.each([
      ["nothing", null],
      ["a string", "perk"],
      ["a kind it doesn't know", { kind: "gift", code: "X" }],
      ["a perk it doesn't know", { kind: "perk", perk: "platinum", code: "X" }],
    ])("doesn't understand %s", (_name, answer) => {
      expect(codeCheckFrom(answer)).toBeNull();
    });
  });

  describe("the server's answer at the last step", () => {
    it("reads a code that was used", () => {
      expect(keykeeperCodeOutcomeFrom({ keykeeperCode: { applied: true, kind: "perk" } })).toEqual({
        applied: true,
        kind: "perk",
      });
      expect(
        keykeeperCodeOutcomeFrom({ keykeeperCode: { applied: true, kind: "referral" } }),
      ).toEqual({ applied: true, kind: "referral" });
    });

    it("reads a code that couldn't be used, and why", () => {
      expect(
        keykeeperCodeOutcomeFrom({
          object: "register",
          keykeeperCode: { applied: false, message: "That code has been used up." },
        }),
      ).toEqual({ applied: false, message: "That code has been used up." });
      expect(keykeeperCodeOutcomeFrom({ keykeeperCode: { applied: false } })).toEqual({
        applied: false,
        message: null,
      });
    });

    it.each([
      ["no answer", undefined],
      ["an answer that says nothing about a code", { object: "register" }],
      ["an answer it doesn't understand", { keykeeperCode: { applied: "no" } }],
    ])("says nothing for %s", (_name, answer) => {
      expect(keykeeperCodeOutcomeFrom(answer)).toBeUndefined();
    });
  });

  describe("keeping it for the last step", () => {
    beforeEach(() => {
      localStorage.clear();
    });

    it("keeps it for the address it was given with, in any tab", () => {
      rememberSignupCode("Ana@Example.com ", "FAMILY");

      expect(signupCodeFor("ana@example.com")).toBe("FAMILY");
      expect(signupCodeFor("ANA@EXAMPLE.COM")).toBe("FAMILY");
      expect(signupCodeFor("ben@example.com")).toBeNull();
      expect(signupCodeFor(undefined)).toBeNull();
    });

    it("forgets a code taken out of the field", () => {
      rememberSignupCode("ana@example.com", "FAMILY");
      rememberSignupCode("ana@example.com", null);

      expect(signupCodeFor("ana@example.com")).toBeNull();
    });

    it("forgets it once the account is made", () => {
      rememberSignupCode("ana@example.com", "ABCD2345");
      forgetSignupCode();

      expect(signupCodeFor("ana@example.com")).toBeNull();
    });

    it("finds nothing in what it can't read", () => {
      localStorage.setItem("keykeeper.signupCode", "{not json");

      expect(signupCodeFor("ana@example.com")).toBeNull();
    });
  });
});
