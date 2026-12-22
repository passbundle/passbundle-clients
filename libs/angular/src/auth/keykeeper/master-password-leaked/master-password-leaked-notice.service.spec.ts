// Keykeeper: the notice over the vault when a check at an unlock found the
// master password in a list of leaked passwords (DESIGN.md, "Master password
// rules (D47.3)", rule 5).

import { mock, MockProxy } from "jest-mock-extended";
import { BehaviorSubject, firstValueFrom } from "rxjs";

import { AuditService } from "@bitwarden/common/abstractions/audit.service";
import { AuthService } from "@bitwarden/common/auth/abstractions/auth.service";
import { AuthenticationStatus } from "@bitwarden/common/auth/enums/authentication-status";
import { KeykeeperMasterPasswordRecheck } from "@bitwarden/common/key-management/keykeeper/master-password-recheck";
import { LogService } from "@bitwarden/common/platform/abstractions/log.service";
import {
  FakeAccountService,
  FakeStateProvider,
  mockAccountInfoWith,
  mockAccountServiceWith,
} from "@bitwarden/common/spec";
import { UserId } from "@bitwarden/common/types/guid";
import { DialogService } from "@bitwarden/components";

import { KeykeeperMasterPasswordLeakedNoticeService } from "./master-password-leaked-notice.service";

const ANA = "ana-user-id" as UserId;
const BEN = "ben-user-id" as UserId;

/** Lets the dialog's promise and the state's updates settle. */
const settle = () => new Promise((resolve) => setTimeout(resolve));

describe("KeykeeperMasterPasswordLeakedNoticeService", () => {
  let status: BehaviorSubject<AuthenticationStatus>;
  let recheck: KeykeeperMasterPasswordRecheck;
  let dialog: MockProxy<DialogService>;
  let changeIt: jest.Mock<Promise<unknown>, []>;
  let notice: KeykeeperMasterPasswordLeakedNoticeService;
  let accounts: FakeAccountService;

  beforeEach(() => {
    status = new BehaviorSubject<AuthenticationStatus>(AuthenticationStatus.Locked);
    const auth = mock<AuthService>();
    auth.activeAccountStatus$ = status;
    accounts = mockAccountServiceWith(ANA);
    const audit = mock<AuditService>();
    audit.passwordLeaked.mockResolvedValue(5);
    recheck = new KeykeeperMasterPasswordRecheck(new FakeStateProvider(accounts), audit);
    dialog = mock<DialogService>();
    changeIt = jest.fn().mockResolvedValue(undefined);
    notice = new KeykeeperMasterPasswordLeakedNoticeService(
      accounts,
      auth,
      recheck,
      dialog,
      mock<LogService>(),
    );
  });

  afterEach(() => notice.ngOnDestroy());

  /** A check at an unlock found the master password. */
  async function foundLeaked(userId: UserId = ANA) {
    await recheck.committed(userId, true);
    expect(await recheck.recheck(userId, "seven owls hum softly at dawn")).toBe("leaked");
  }

  it("says it over the vault once it's unlocked, and Change it opens the change page", async () => {
    dialog.openSimpleDialog.mockResolvedValue(true);
    await foundLeaked();
    notice.start(changeIt);
    await settle();
    expect(dialog.openSimpleDialog).not.toHaveBeenCalled();

    status.next(AuthenticationStatus.Unlocked);
    await settle();
    expect(dialog.openSimpleDialog).toHaveBeenCalledTimes(1);
    expect(dialog.openSimpleDialog).toHaveBeenCalledWith(
      expect.objectContaining({
        content: { key: "keykeeperMasterPasswordLeakedLater" },
        acceptButtonText: { key: "keykeeperMasterPasswordChangeIt" },
      }),
    );
    expect(changeIt).toHaveBeenCalledTimes(1);
    expect(changeIt).toHaveBeenCalledWith(ANA);

    // Said once.
    status.next(AuthenticationStatus.Locked);
    status.next(AuthenticationStatus.Unlocked);
    await settle();
    expect(dialog.openSimpleDialog).toHaveBeenCalledTimes(1);
  });

  it("is put away by Close too, without opening the change page", async () => {
    dialog.openSimpleDialog.mockResolvedValue(false);
    status.next(AuthenticationStatus.Unlocked);
    notice.start(changeIt);
    await foundLeaked();
    await settle();
    expect(dialog.openSimpleDialog).toHaveBeenCalledTimes(1);
    expect(changeIt).not.toHaveBeenCalled();
    await settle();
    expect(dialog.openSimpleDialog).toHaveBeenCalledTimes(1);
  });

  it("says nothing when no check found it", async () => {
    status.next(AuthenticationStatus.Unlocked);
    notice.start(changeIt);
    await settle();
    expect(dialog.openSimpleDialog).not.toHaveBeenCalled();
  });

  it("after a switch while its notice is open, Change it isn't for the other account, and the other's own comes next", async () => {
    await accounts.addAccount(BEN, mockAccountInfoWith({ email: "ben@example.test", name: "Ben" }));
    await foundLeaked(ANA);
    await foundLeaked(BEN);
    let answer!: (change: boolean) => void;
    dialog.openSimpleDialog.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    dialog.openSimpleDialog.mockResolvedValueOnce(false);
    status.next(AuthenticationStatus.Unlocked);
    notice.start(changeIt);
    await settle();
    expect(dialog.openSimpleDialog).toHaveBeenCalledTimes(1);
    // Ben is switched to while Ana's notice is open; then Ana's Change it.
    accounts.activeAccountSubject.next({
      id: BEN,
      ...(await firstValueFrom(accounts.accounts$))[BEN],
    });
    await settle();
    answer(true);
    await settle();
    await settle();
    expect(changeIt).not.toHaveBeenCalled();
    expect(await firstValueFrom(recheck.leaked$(ANA))).toBe(false);
    // Ben's own notice follows.
    expect(dialog.openSimpleDialog).toHaveBeenCalledTimes(2);
    expect(await firstValueFrom(recheck.leaked$(BEN))).toBe(false);
  });

  it("locked while its notice is open, Change it opens nothing", async () => {
    await foundLeaked(ANA);
    let answer!: (change: boolean) => void;
    dialog.openSimpleDialog.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    status.next(AuthenticationStatus.Unlocked);
    notice.start(changeIt);
    await settle();
    status.next(AuthenticationStatus.Locked);
    answer(true);
    await settle();
    await settle();
    expect(changeIt).not.toHaveBeenCalled();
  });

  describe("when putting it away can't be written", () => {
    let diskFull: boolean;
    let writes: jest.SpyInstance;

    beforeEach(() => {
      diskFull = true;
      const write = recheck.clearLeaked.bind(recheck);
      writes = jest
        .spyOn(recheck, "clearLeaked")
        .mockImplementation((userId, revision) =>
          diskFull && userId === ANA
            ? Promise.reject(new Error("disk full"))
            : write(userId, revision),
        );
    });

    const showing = async (userId: UserId) =>
      accounts.activeAccountSubject.next({
        id: userId,
        ...(await firstValueFrom(accounts.accounts$))[userId],
      });

    it("isn't said again, another account's still comes, and it's written once it can be", async () => {
      await accounts.addAccount(
        BEN,
        mockAccountInfoWith({ email: "ben@example.test", name: "Ben" }),
      );
      await foundLeaked(ANA);
      await foundLeaked(BEN);
      await showing(ANA);
      dialog.openSimpleDialog.mockResolvedValue(false);
      status.next(AuthenticationStatus.Unlocked);
      notice.start(changeIt);
      for (let i = 0; i < 4; i++) {
        await settle();
      }
      // Ana's, once: Close, its write fails, and it isn't back.
      expect(dialog.openSimpleDialog).toHaveBeenCalledTimes(1);
      expect(await firstValueFrom(recheck.leaked$(ANA))).toBe(true);
      // Tried again when what's due was looked at after it closed.
      expect(writes.mock.calls.filter(([id]) => id === ANA).length).toBeGreaterThanOrEqual(2);

      // Ben's own comes, and goes.
      await showing(BEN);
      await settle();
      await settle();
      expect(dialog.openSimpleDialog).toHaveBeenCalledTimes(2);
      expect(await firstValueFrom(recheck.leaked$(BEN))).toBe(false);

      // Back to Ana: nothing again.
      await showing(ANA);
      await settle();
      await settle();
      expect(dialog.openSimpleDialog).toHaveBeenCalledTimes(2);

      // The disk takes it now: the next look writes it, and still says nothing.
      diskFull = false;
      status.next(AuthenticationStatus.Locked);
      status.next(AuthenticationStatus.Unlocked);
      await settle();
      await settle();
      expect(await firstValueFrom(recheck.leaked$(ANA))).toBe(false);
      expect(dialog.openSimpleDialog).toHaveBeenCalledTimes(2);
    });

    it("Change it still goes, once", async () => {
      await foundLeaked(ANA);
      dialog.openSimpleDialog.mockResolvedValue(true);
      status.next(AuthenticationStatus.Unlocked);
      notice.start(changeIt);
      for (let i = 0; i < 4; i++) {
        await settle();
      }
      expect(changeIt).toHaveBeenCalledTimes(1);
      expect(changeIt).toHaveBeenCalledWith(ANA);
      expect(dialog.openSimpleDialog).toHaveBeenCalledTimes(1);
    });
  });
});
