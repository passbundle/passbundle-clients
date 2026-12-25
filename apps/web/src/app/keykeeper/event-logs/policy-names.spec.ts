import { readFileSync } from "fs";
import { join } from "path";

import { PolicyType } from "@bitwarden/common/admin-console/enums";

import { ossPolicyEditRegister } from "../../admin-console/organizations/policies";

import { policyNameKey } from "./policy-names";

describe("policyNameKey", () => {
  const read = (path: string) =>
    JSON.parse(readFileSync(join(__dirname, path), "utf8").replace(/^\uFEFF/, ""));
  const messages: Record<string, { message: string }> = {
    ...read("../../../locales/en/messages.json"),
    ...read("../../../../../../brand/messages.en.json"),
  };

  it("names every policy a page here can change", () => {
    const types = [...ossPolicyEditRegister.map((p) => p.type), 1000, 1001, 1002, 1003, 1004, 1005];
    for (const type of types) {
      const key = policyNameKey(type);
      expect([type, key, messages[key!]?.message]).toEqual([
        type,
        expect.any(String),
        expect.stringMatching(/\w/),
      ]);
    }
  });

  it("uses the name its form shows", () => {
    expect(messages[policyNameKey(PolicyType.ResetPassword)!].message).toBe(
      messages["accountRecoveryPolicy"].message,
    );
  });

  it("has no name for a policy it doesn't know", () => {
    expect(policyNameKey(999)).toBeNull();
  });
});
