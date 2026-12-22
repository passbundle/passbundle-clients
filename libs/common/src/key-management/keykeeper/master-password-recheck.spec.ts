// Keykeeper: a new master password that couldn't be checked against known
// breaches is taken, and asked about again at the next unlock (DESIGN.md,
// "Master password rules (D47.3)", rule 5): for the password saved last, and a
// new account's from its first sign-in here.

import { mock, MockProxy } from "jest-mock-extended";
import { BehaviorSubject, firstValueFrom, ReplaySubject } from "rxjs";

import { FakeAccountService, FakeStateProvider, mockAccountInfoWith } from "../../../spec";
import { AuditService } from "../../abstractions/audit.service";
import { AccountInfo, AccountService } from "../../auth/abstractions/account.service";
import { PwnedPasswordsUnavailableError } from "../../dirt/keykeeper/pwned-passwords";
import { Environment, EnvironmentService } from "../../platform/abstractions/environment.service";
import { UserId } from "../../types/guid";

import {
  KEYKEEPER_MASTER_PASSWORD_CHECK,
  KEYKEEPER_MASTER_PASSWORD_NEW_ACCOUNTS,
  KeykeeperMasterPasswordRecheck,
} from "./master-password-recheck";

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

/** Lets what's waiting run. */
const settle = () => new Promise((resolve) => setTimeout(resolve));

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

  describe("when the disk won't take a new account's mark", () => {
    const quota = () => Promise.reject(new Error("quota exceeded"));

    it("is kept here, never holds anything up, and its first sign-in in this run still asks", async () => {
      const list = states.global.getFake(KEYKEEPER_MASTER_PASSWORD_NEW_ACCOUNTS);
      jest.spyOn(list, "update").mockImplementation(quota);
      await expect(recheck.newAccountUnchecked("ana@example.test")).resolves.toBeUndefined();
      audit.passwordLeaked.mockResolvedValueOnce(0);
      expect(await recheck.recheck(ANA, PASSWORD)).toBe("clean");
      expect(audit.passwordLeaked).toHaveBeenCalledTimes(1);
      expect(await recheck.recheck(ANA, PASSWORD)).toBe("nothing");
    });

    it("is written once the disk takes it, and waits past a restart from then on", async () => {
      const list = states.global.getFake(KEYKEEPER_MASTER_PASSWORD_NEW_ACCOUNTS);
      const full = jest.spyOn(list, "update").mockImplementation(quota);
      await recheck.newAccountUnchecked("ana@example.test");
      full.mockRestore();
      // Ben's sign-in is the next chance to write it.
      expect(await recheck.recheck(BEN, PASSWORD)).toBe("nothing");
      expect(await firstValueFrom(list.state$)).toEqual([
        "https://vault.example.test/api|ana@example.test",
      ]);
      recheck = make();
      audit.passwordLeaked.mockResolvedValueOnce(3);
      expect(await recheck.recheck(ANA, PASSWORD)).toBe("leaked");
    });

    it("waits for a sign-in whose own state can't be written either, until it can", async () => {
      await recheck.newAccountUnchecked("ana@example.test");
      const own = states.singleUser.getFake(ANA, KEYKEEPER_MASTER_PASSWORD_CHECK);
      const full = jest.spyOn(own, "update").mockImplementation(quota);
      expect(await recheck.recheck(ANA, PASSWORD)).toBe("unreachable");
      full.mockRestore();
      audit.passwordLeaked.mockResolvedValueOnce(0);
      expect(await recheck.recheck(ANA, PASSWORD)).toBe("clean");
    });
  });

  describe("an unlock that waits for the accounts while a new password is saved", () => {
    let accounts$: ReplaySubject<Record<UserId, AccountInfo>>;

    beforeEach(() => {
      accounts$ = new ReplaySubject(1);
      recheck = new KeykeeperMasterPasswordRecheck(
        states,
        audit,
        { accounts$ } as unknown as AccountService,
        { environment$: server } as unknown as EnvironmentService,
      );
    });

    const accountsAnswer = async () => accounts$.next(await firstValueFrom(accounts.accounts$));
    const check = () => firstValueFrom(states.getUser(ANA, KEYKEEPER_MASTER_PASSWORD_CHECK).state$);

    for (const seen of [0, 4]) {
      it(`never answers ${seen > 0 ? "a match" : "clean"} for the newer password`, async () => {
        await recheck.committed(ANA, true);
        audit.passwordLeaked.mockResolvedValueOnce(seen);
        const old = recheck.recheck(ANA, "the old master password!!");
        await settle();
        // A new one, whose check couldn't be made, is saved meanwhile.
        await recheck.committed(ANA, true);
        const replacement = (await check())!.revision;
        await accountsAnswer();
        expect(await old).toBe("superseded");
        expect(await check()).toEqual({ unchecked: true, leaked: false, revision: replacement });
        expect(await firstValueFrom(recheck.leaked$(ANA))).toBe(false);
        // Its own unlock asks about it.
        audit.passwordLeaked.mockResolvedValueOnce(0);
        expect(await recheck.recheck(ANA, PASSWORD)).toBe("clean");
      });
    }

    it("takes a new account's mark over only for the password it was made with", async () => {
      await recheck.newAccountUnchecked("ana@example.test");
      const old = recheck.recheck(ANA, "the first master password!!");
      await settle();
      // A new one, checked as it was saved, meanwhile.
      await recheck.committed(ANA, false);
      const replacement = (await check())!.revision;
      await accountsAnswer();
      expect(await old).toBe("nothing");
      expect(audit.passwordLeaked).not.toHaveBeenCalled();
      expect(await check()).toEqual({ unchecked: false, leaked: false, revision: replacement });
      // And the mark is done with: nothing at the next unlock either.
      expect(await recheck.recheck(ANA, PASSWORD)).toBe("nothing");
    });
  });
});
