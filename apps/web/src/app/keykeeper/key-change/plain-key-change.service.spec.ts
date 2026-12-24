import { TestBed } from "@angular/core/testing";
import { BehaviorSubject } from "rxjs";

import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { AuthService } from "@bitwarden/common/auth/abstractions/auth.service";
import { AuthenticationStatus } from "@bitwarden/common/auth/enums/authentication-status";
import { UserId } from "@bitwarden/common/types/guid";
import { SyncService } from "@bitwarden/common/vault/abstractions/sync/sync.service.abstraction";

import { UserKeyRotationService } from "../../key-management/key-rotation/user-key-rotation.service";

import { KeykeeperWebPlainKeyChange } from "./plain-key-change.service";

const USER_ID = "00000000-0000-0000-0000-00000000000a" as UserId;
const ACCOUNT = { id: USER_ID, email: "ana@example.test", name: "Ana" };

describe("the key change dialog's key change in the web vault", () => {
  let service: KeykeeperWebPlainKeyChange;
  let calls: string[];
  let status: BehaviorSubject<AuthenticationStatus>;
  let rotate: jest.Mock;
  let fullSync: jest.Mock;

  beforeEach(() => {
    calls = [];
    status = new BehaviorSubject<AuthenticationStatus>(AuthenticationStatus.Unlocked);
    fullSync = jest.fn(async () => {
      calls.push("sync");
      return true;
    });
    // A saved change signs this device out, as upstream's does.
    rotate = jest.fn(async () => {
      calls.push("rotate");
      status.next(AuthenticationStatus.LoggedOut);
    });
    TestBed.configureTestingModule({
      providers: [
        { provide: AccountService, useValue: { activeAccount$: new BehaviorSubject(ACCOUNT) } },
        { provide: AuthService, useValue: { authStatusFor$: () => status } },
        { provide: SyncService, useValue: { fullSync } },
        {
          provide: UserKeyRotationService,
          useValue: { rotateUserKeyMasterPasswordAndEncryptedData: rotate },
        },
      ],
    });
    service = TestBed.inject(KeykeeperWebPlainKeyChange);
  });

  afterEach(() => TestBed.resetTestingModule());

  it("syncs, then changes the key through the web vault's own key change, keeping the master password", async () => {
    await expect(service.changeKey("correct horse", USER_ID)).resolves.toBe(true);
    expect(calls).toEqual(["sync", "rotate"]);
    expect(fullSync).toHaveBeenCalledWith(true);
    expect(rotate).toHaveBeenCalledWith("correct horse", "correct horse", ACCOUNT);
  });

  it("says nothing was done when the person said no to a trust prompt, so the dialog stays open", async () => {
    rotate.mockImplementation(async () => {});
    await expect(service.changeKey("correct horse", USER_ID)).resolves.toBe(false);
  });

  it("passes on what stopped it, such as the new code's sheet being closed", async () => {
    rotate.mockRejectedValue(new Error("Your encryption key wasn't changed."));
    await expect(service.changeKey("correct horse", USER_ID)).rejects.toThrow(
      "Your encryption key wasn't changed.",
    );
  });

  it("only changes the key of the account that's open", async () => {
    await expect(
      service.changeKey("correct horse", "00000000-0000-0000-0000-00000000000b" as UserId),
    ).rejects.toThrow("Only the account that's open here can change its key.");
    expect(rotate).not.toHaveBeenCalled();
  });
});
