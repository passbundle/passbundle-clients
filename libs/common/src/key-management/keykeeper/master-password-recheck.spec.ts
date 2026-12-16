// Keykeeper: a new master password that couldn't be checked against known
// breaches is taken, and asked about again at the next unlock (DESIGN.md,
// "Master password rules (D47.3)", rule 5).

import { mock, MockProxy } from "jest-mock-extended";
import { firstValueFrom } from "rxjs";

import { FakeStateProvider, mockAccountServiceWith } from "../../../spec";
import { AuditService } from "../../abstractions/audit.service";
import { PwnedPasswordsUnavailableError } from "../../dirt/keykeeper/pwned-passwords";
import { UserId } from "../../types/guid";

import { KeykeeperMasterPasswordRecheck } from "./master-password-recheck";

const ANA = "ana-user-id" as UserId;
const BEN = "ben-user-id" as UserId;
const PASSWORD = "seven owls hum softly at dawn";

describe("KeykeeperMasterPasswordRecheck", () => {
  let audit: MockProxy<AuditService>;
  let recheck: KeykeeperMasterPasswordRecheck;

  beforeEach(() => {
    audit = mock<AuditService>();
    recheck = new KeykeeperMasterPasswordRecheck(
      new FakeStateProvider(mockAccountServiceWith(ANA)),
      audit,
    );
  });

  it("asks nothing at an unlock when the password was checked as it was set", async () => {
    expect(await recheck.recheck(ANA, PASSWORD)).toBe("nothing");
    expect(audit.passwordLeaked).not.toHaveBeenCalled();
    expect(await firstValueFrom(recheck.leaked$(ANA))).toBe(false);
  });

  it("asks again at the next unlock when the check couldn't be made, and stops once it's answered", async () => {
    await recheck.markUnchecked(ANA);

    // Still not reached at this unlock: asked again at the next.
    audit.passwordLeaked.mockRejectedValueOnce(new PwnedPasswordsUnavailableError());
    expect(await recheck.recheck(ANA, PASSWORD)).toBe("unreachable");
    expect(audit.passwordLeaked).toHaveBeenLastCalledWith(PASSWORD);
    expect(await firstValueFrom(recheck.leaked$(ANA))).toBe(false);

    // Answered: not in a list, and nothing more is asked.
    audit.passwordLeaked.mockResolvedValueOnce(0);
    expect(await recheck.recheck(ANA, PASSWORD)).toBe("clean");
    expect(await firstValueFrom(recheck.leaked$(ANA))).toBe(false);
    expect(await recheck.recheck(ANA, PASSWORD)).toBe("nothing");
    expect(audit.passwordLeaked).toHaveBeenCalledTimes(2);
  });

  it("leaves the vault its notice when the answer is a match, until the notice is shown", async () => {
    await recheck.markUnchecked(ANA);
    audit.passwordLeaked.mockResolvedValueOnce(3);
    expect(await recheck.recheck(ANA, PASSWORD)).toBe("leaked");
    expect(await firstValueFrom(recheck.leaked$(ANA))).toBe(true);
    // Answered, so the next unlock asks nothing.
    expect(await recheck.recheck(ANA, PASSWORD)).toBe("nothing");
    expect(audit.passwordLeaked).toHaveBeenCalledTimes(1);

    await recheck.clearLeaked(ANA);
    expect(await firstValueFrom(recheck.leaked$(ANA))).toBe(false);
  });

  it("keeps each account's apart", async () => {
    await recheck.markUnchecked(ANA);
    expect(await recheck.recheck(BEN, PASSWORD)).toBe("nothing");
    expect(audit.passwordLeaked).not.toHaveBeenCalled();
  });

  it("never fails an unlock: a check called off counts as not reached", async () => {
    await recheck.markUnchecked(ANA);
    audit.passwordLeaked.mockRejectedValueOnce(new Error("called off"));
    expect(await recheck.recheck(ANA, PASSWORD)).toBe("unreachable");
    audit.passwordLeaked.mockResolvedValueOnce(0);
    expect(await recheck.recheck(ANA, PASSWORD)).toBe("clean");
  });
});
