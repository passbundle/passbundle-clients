// Keykeeper: the device's own check of a new recovery code (DESIGN.md, "The
// recovery code", "Before it's sent") when the code doesn't read back as
// itself. EFF's list can't make such a code (recovery-code.spec.ts checks
// every word reads back), so this file gives the module a list whose first
// word has a capital, and random bytes that pick it.
import { makeRecoveryCode, RecoveryCodeCheckError } from "./recovery-code";

jest.mock("@bitwarden/common/platform/misc/wordlist", () => {
  const actual = jest.requireActual("@bitwarden/common/platform/misc/wordlist");
  return { EFFLongWordList: ["Abacus", ...actual.EFFLongWordList.slice(1)] };
});

describe("a new recovery code that doesn't read back as itself", () => {
  it("is refused before anything is derived, wrapped, or given back", async () => {
    const encrypt = jest.spyOn(globalThis.crypto.subtle, "encrypt");
    const asked: number[] = [];
    // Every 2 bytes zero: the list's first word, 12 times.
    const zeros = (length: number) => {
      asked.push(length);
      return new Uint8Array(length);
    };

    await expect(makeRecoveryCode(new Uint8Array(64).fill(0x20), zeros)).rejects.toThrow(
      RecoveryCodeCheckError,
    );
    expect(asked).toEqual([24]);
    expect(encrypt).not.toHaveBeenCalled();
    encrypt.mockRestore();
  });
});
