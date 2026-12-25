// Keykeeper: a new master password after "This wasn't me" (DESIGN.md,
// "Sign-in history and 'This wasn't me'", in the meta repo). Using the link
// marks the account (`keykeeperMustChangePassword` in the sync and the
// profile) until any new master password clears it on the server. While it's
// marked, every unlock and every sign-in asks for a new one before the vault
// opens, whatever opened it (the master password, a PIN, biometrics, a
// passkey, single sign-on, another device's approval): upstream's change
// password page, by the path it takes for a master password that doesn't meet
// an organization's rules (ForceSetPasswordReason.WeakMasterPassword): the
// current master password, then a new one by the rules, with our line in
// place of upstream's. Only an account with a master password is ever marked.
//
// An organization's account recovery marks it too, and gives the person a
// master password somebody else knows (DESIGN.md, "Someone recovered chooses
// their own"). The profile then says so as upstream's does
// (`forcePasswordReset`), and the page says that instead, by upstream's path
// for it (ForceSetPasswordReason.AdminForcePasswordReset), which a sign-in's
// own answer already takes. There the server holds the vault back too, so
// this only opens the right page.
//
// An unlock asks the server first: the last sync may be from before the link
// was used. A sign-in has just synced. The never-lock key ("Never" as the
// vault timeout) opens the vault at the app's start with no lock screen, and
// a start mustn't wait on the network: what this device last heard applies at
// once there, and the server's answer follows. A web vault tab's same-tab
// reload needs nothing here: "This wasn't me" ends every reload key of the
// account on the server, so that reload finds the vault locked and its lock
// screen asks.

import { firstValueFrom, map, Observable } from "rxjs";

import { KEYKEEPER_DISK, StateProvider, UserKeyDefinition } from "@bitwarden/state";

import { ApiService } from "../../abstractions/api.service";
import { InternalMasterPasswordServiceAbstraction } from "../../key-management/master-password/abstractions/master-password.service.abstraction";
import { ProfileResponse } from "../../models/response/profile.response";
import { LogService } from "../../platform/abstractions/log.service";
import { UserId } from "../../types/guid";
import { ForceSetPasswordReason } from "../models/domain/force-set-password-reason";

/** The profile's `keykeeperMustChangePassword` from the last sync or unlock, per account. */
export const KEYKEEPER_MUST_CHANGE_PASSWORD = new UserKeyDefinition<boolean>(
  KEYKEEPER_DISK,
  "mustChangePassword",
  {
    deserializer: (value) => value === true,
    clearOn: ["logout"],
  },
);

export class KeykeeperMustChangePassword {
  constructor(
    private readonly apiService: Pick<ApiService, "send">,
    private readonly stateProvider: StateProvider,
    private readonly masterPasswordService: Pick<
      InternalMasterPasswordServiceAbstraction,
      "setForceSetPasswordReason"
    >,
    private readonly logService: LogService,
  ) {}

  /** Whether the account was marked, as this device last heard. */
  marked$(userId: UserId): Observable<boolean> {
    return this.stateProvider
      .getUserState$(KEYKEEPER_MUST_CHANGE_PASSWORD, userId)
      .pipe(map((marked) => marked === true));
  }

  /**
   * After any unlock or sign-in: when the account is marked, the vault
   * doesn't open until a new master password is set. `askServer` asks the
   * server first (an unlock), falling back to what this device last heard
   * when it can't be reached. Whether it asks. Never throws: what goes wrong
   * is logged, and the server's mark stays for the next one.
   */
  async askIfMarked(userId: UserId, askServer: boolean): Promise<boolean> {
    try {
      let marked: boolean | null = null;
      let reason = ForceSetPasswordReason.WeakMasterPassword;
      if (askServer) {
        try {
          const raw = await this.apiService.send("GET", "/accounts/profile", null, userId, true);
          const profile = new ProfileResponse(raw);
          marked = profile.keykeeperMustChangePassword || profile.forcePasswordReset;
          if (profile.forcePasswordReset) {
            reason = ForceSetPasswordReason.AdminForcePasswordReset;
          }
          await this.stateProvider.setUserState(KEYKEEPER_MUST_CHANGE_PASSWORD, marked, userId);
        } catch (e) {
          this.logService.warning(
            "Keykeeper: couldn't ask whether a new master password is needed; using the last sync's answer",
            e,
          );
        }
      }
      if (marked == null) {
        marked = await firstValueFrom(this.marked$(userId));
      }
      if (marked) {
        await this.masterPasswordService.setForceSetPasswordReason(reason, userId);
      }
      return marked;
    } catch (e) {
      this.logService.error("Keykeeper: couldn't ask for a new master password", e);
      return false;
    }
  }

  /**
   * After the never-lock key opened the vault at the app's start, which
   * passes no lock screen: asks as every unlock does. What this device last
   * heard applies before this returns; the server's answer follows without
   * holding the start up, and asks once it comes. Never throws.
   */
  async askAfterNeverLockUnlock(userId: UserId): Promise<void> {
    if (await this.askIfMarked(userId, false)) {
      return;
    }
    void this.askIfMarked(userId, true);
  }
}
