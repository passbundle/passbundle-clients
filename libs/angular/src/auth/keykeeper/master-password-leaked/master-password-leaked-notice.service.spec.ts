// Keykeeper: the notice over the vault when a check at an unlock found the
// master password in a list of leaked passwords (DESIGN.md, "Master password
// rules (D47.3)", rule 5).

import { mock, MockProxy } from "jest-mock-extended";
import { BehaviorSubject } from "rxjs";

import { AuditService } from "@bitwarden/common/abstractions/audit.service";
import { AuthService } from "@bitwarden/common/auth/abstractions/auth.service";
import { AuthenticationStatus } from "@bitwarden/common/auth/enums/authentication-status";
import { KeykeeperMasterPasswordRecheck } from "@bitwarden/common/key-management/keykeeper/master-password-recheck";
import { LogService } from "@bitwarden/common/platform/abstractions/log.service";
import { FakeStateProvider, mockAccountServiceWith } from "@bitwarden/common/spec";
import { UserId } from "@bitwarden/common/types/guid";
import { DialogService } from "@bitwarden/components";

import { KeykeeperMasterPasswordLeakedNoticeService } from "./master-password-leaked-notice.service";

const ANA = "ana-user-id" as UserId;

/** Lets the dialog's promise and the state's updates settle. */
const settle = () => new Promise((resolve) => setTimeout(resolve));

describe("KeykeeperMasterPasswordLeakedNoticeService", () => {
  let status: BehaviorSubject<AuthenticationStatus>;
  let recheck: KeykeeperMasterPasswordRecheck;
  let dialog: MockProxy<DialogService>;
  let changeIt: jest.Mock<Promise<unknown>, []>;
  let notice: KeykeeperMasterPasswordLeakedNoticeService;

  beforeEach(() => {
    status = new BehaviorSubject<AuthenticationStatus>(AuthenticationStatus.Locked);
    const auth = mock<AuthService>();
    auth.activeAccountStatus$ = status;
    const accounts = mockAccountServiceWith(ANA);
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
  async function foundLeaked() {
    await recheck.markUnchecked(ANA);
    expect(await recheck.recheck(ANA, "seven owls hum softly at dawn")).toBe("leaked");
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
});
