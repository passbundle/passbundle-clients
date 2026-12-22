// Keykeeper: a new master password that couldn't be checked against known
// breaches is taken, and asked about again at the next unlock (DESIGN.md,
// "Master password rules (D47.3)", rule 5): for the password saved last, and a
// new account's from its first sign-in here.

import { mock, MockProxy } from "jest-mock-extended";
import { BehaviorSubject, firstValueFrom } from "rxjs";

import { FakeAccountService, FakeStateProvider, mockAccountInfoWith } from "../../../spec";
import { AuditService } from "../../abstractions/audit.service";
import { PwnedPasswordsUnavailableError } from "../../dirt/keykeeper/pwned-passwords";
import { Environment, EnvironmentService } from "../../platform/abstractions/environment.service";
import { UserId } from "../../types/guid";

import { KeykeeperMasterPasswordRecheck } from "./master-password-recheck";

const ANA = "ana-user-id" as UserId;
const BEN = "ben-user-id" as UserId;
const PASSWORD = "seven owls hum softly at dawn";

/** The service's answer, held until settled by hand, and when it was asked. */
function askedAndHeld(audit: MockProxy<AuditService>) {
  const answer = held<number>();
  let called!: () => void;
  const asked = new Promise<void>((resolve) => (called = resolve));
  audit.passwordLeaked.mockImplementationOnce(() => {
    called();
    return answer.promise;
  });
  return { asked, answer };
}

/** A promise to settle by hand. */
function held<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => ((resolve = res), (reject = rej)));
  return { promise, resolve, reject };
}

describe("KeykeeperMasterPasswordRecheck", () => {
  let audit: MockProxy<AuditService>;
  let accounts: FakeAccountService;
  let server: BehaviorSubject<Environment>;
  let states: FakeStateProvider;
  let recheck: KeykeeperMasterPasswordRecheck;

  const environmentAt = (api: string) => ({ getApiUrl: () => api }) as unknown as Environment;
  const make = () =>
    new KeykeeperMasterPasswordRecheck(states, audit, accounts, {
      environment$: server,
    } as unknown as EnvironmentService);

  beforeEach(() => {
    audit = mock<AuditService>();
    accounts = new FakeAccountService({
      [ANA]: mockAccountInfoWith({ email: "Ana@Example.test" }),
      [BEN]: mockAccountInfoWith({ email: "ben@example.test" }),
    });
    server = new BehaviorSubject(environmentAt("https://vault.example.test/api"));
    states = new FakeStateProvider(accounts);
    recheck = make();
  });

  it("asks nothing at an unlock when the password was checked as it was saved", async () => {
    await recheck.committed(ANA, false);
    expect(await recheck.recheck(ANA, PASSWORD)).toBe("nothing");
    expect(audit.passwordLeaked).not.toHaveBeenCalled();
    expect(await firstValueFrom(recheck.leaked$(ANA))).toBe(false);
  });

  it("asks again at the next unlock when the check couldn't be made, and stops once it's answered", async () => {
    await recheck.committed(ANA, true);

    audit.passwordLeaked.mockRejectedValueOnce(new PwnedPasswordsUnavailableError());
    expect(await recheck.recheck(ANA, PASSWORD)).toBe("unreachable");
    expect(audit.passwordLeaked).toHaveBeenLastCalledWith(PASSWORD);

    audit.passwordLeaked.mockResolvedValueOnce(0);
    expect(await recheck.recheck(ANA, PASSWORD)).toBe("clean");
    expect(await recheck.recheck(ANA, PASSWORD)).toBe("nothing");
    expect(audit.passwordLeaked).toHaveBeenCalledTimes(2);
    // An unlock without the master password asks nothing.
    await recheck.committed(ANA, true);
    expect(await recheck.recheck(ANA, null)).toBe("nothing");
    expect(audit.passwordLeaked).toHaveBeenCalledTimes(2);
  });

  it("leaves the vault its notice when the answer is a match, until that notice is shown", async () => {
    await recheck.committed(ANA, true);
    audit.passwordLeaked.mockResolvedValueOnce(3);
    expect(await recheck.recheck(ANA, PASSWORD)).toBe("leaked");
    expect(await firstValueFrom(recheck.leaked$(ANA))).toBe(true);
    const revision = await firstValueFrom(recheck.leakedRevision$(ANA));
    expect(typeof revision).toBe("string");
    await recheck.clearLeaked(ANA, revision ?? null);
    expect(await firstValueFrom(recheck.leaked$(ANA))).toBe(false);
  });

  it("lets go of an answer for a password changed meanwhile, in either order", async () => {
    // The first unlock asks, and the service is slow.
    await recheck.committed(ANA, true);
    const first = askedAndHeld(audit);
    const asking = recheck.recheck(ANA, "the old master password!!");
    await first.asked;
    // Meanwhile a new master password is saved, and its check couldn't be made.
    await recheck.committed(ANA, true);
    first.answer.resolve(0);
    expect(await asking).toBe("superseded");
    // The new one still waits.
    audit.passwordLeaked.mockResolvedValueOnce(4);
    expect(await recheck.recheck(ANA, PASSWORD)).toBe("leaked");

    // The other way: an old match never flags the new, checked, password.
    await recheck.committed(ANA, true);
    const late = askedAndHeld(audit);
    const old = recheck.recheck(ANA, "the old master password!!");
    await late.asked;
    await recheck.committed(ANA, false);
    late.answer.resolve(9);
    expect(await old).toBe("superseded");
    expect(await firstValueFrom(recheck.leaked$(ANA))).toBe(false);
  });

  it("a saved password clears an older one's mark and notice; a failed save leaves them", async () => {
    await recheck.committed(ANA, true);
    audit.passwordLeaked.mockResolvedValueOnce(2);
    expect(await recheck.recheck(ANA, PASSWORD)).toBe("leaked");
    // A change that the server refused saves nothing here (no `committed`).
    expect(await firstValueFrom(recheck.leaked$(ANA))).toBe(true);
    // One it took, checked clean: nothing waits, nothing is said.
    await recheck.committed(ANA, false);
    expect(await firstValueFrom(recheck.leaked$(ANA))).toBe(false);
    expect(await recheck.recheck(ANA, PASSWORD)).toBe("nothing");
  });

  it("a dismissal shown for an older password never puts away a newer one's", async () => {
    await recheck.committed(ANA, true);
    audit.passwordLeaked.mockResolvedValueOnce(2);
    await recheck.recheck(ANA, PASSWORD);
    const shown = (await firstValueFrom(recheck.leakedRevision$(ANA))) ?? null;
    // A new password, leaked too, before the first notice's Close lands.
    await recheck.committed(ANA, true);
    audit.passwordLeaked.mockResolvedValueOnce(5);
    await recheck.recheck(ANA, PASSWORD);
    await recheck.clearLeaked(ANA, shown);
    expect(await firstValueFrom(recheck.leaked$(ANA))).toBe(true);
  });

  it("keeps each account's apart", async () => {
    await recheck.committed(ANA, true);
    expect(await recheck.recheck(BEN, PASSWORD)).toBe("nothing");
    expect(audit.passwordLeaked).not.toHaveBeenCalled();
  });

  it("a new account's mark waits, past a restart and another account, for its own first sign-in", async () => {
    await recheck.newAccountUnchecked(" ana@example.TEST ");
    // The app starts again; Ben signs in first: nothing of Ana's is his.
    recheck = make();
    audit.passwordLeaked.mockResolvedValue(0);
    expect(await recheck.recheck(BEN, PASSWORD)).toBe("nothing");
    // Ana on another server: not hers there.
    server.next(environmentAt("https://other.example.test/api"));
    expect(await recheck.recheck(ANA, PASSWORD)).toBe("nothing");
    // Ana, back on the server it was made on: asked, once.
    server.next(environmentAt("https://vault.example.test/api"));
    expect(await recheck.recheck(ANA, PASSWORD)).toBe("clean");
    expect(audit.passwordLeaked).toHaveBeenCalledTimes(1);
    expect(await recheck.recheck(ANA, PASSWORD)).toBe("nothing");
  });

  it("a new account signed in to with two-step login takes its mark over, and asks at the next unlock", async () => {
    await recheck.newAccountUnchecked("ana@example.test");
    // Two-step login's end passes no master password.
    expect(await recheck.recheck(ANA, null)).toBe("nothing");
    audit.passwordLeaked.mockResolvedValueOnce(6);
    expect(await recheck.recheck(ANA, PASSWORD)).toBe("leaked");
  });

  it("never fails an unlock: a check called off counts as not reached", async () => {
    await recheck.committed(ANA, true);
    audit.passwordLeaked.mockRejectedValueOnce(new Error("called off"));
    expect(await recheck.recheck(ANA, PASSWORD)).toBe("unreachable");
    audit.passwordLeaked.mockResolvedValueOnce(0);
    expect(await recheck.recheck(ANA, PASSWORD)).toBe("clean");
  });
});
