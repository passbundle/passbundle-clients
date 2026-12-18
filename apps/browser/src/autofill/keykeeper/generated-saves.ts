// Keykeeper: generated passwords are saved at once (DESIGN.md, "Saving",
// "Generated passwords are saved at once"). People make a new account with
// the generator, and the password it made was saved only if they answered
// the save prompt after the form was sent; a page that never sent it, a
// sign-up that failed, or a prompt that didn't come left the password only
// in the generator's history, and the person with the wrong password.
//
// Here, the moment a password the generator made goes into a page's new
// password field (the menu's suggested password, or one pasted from
// "Generate password" in the right-click menu, the shortcut, or the
// popup's generator), it's saved, before the form is sent:
//
// - On a sign-up page, as a new login for the page's site, with the username
//   typed or already there, and the note "Sign-up not finished"
//   (unfinished-signup.ts). A login already saved for the site and that
//   username gets the password instead, never a second login.
// - On a change-password page (a current password and a new one), on the
//   login for the site whose username, else whose password, is the one
//   typed, with the old password kept in its history and assisted password
//   change's marker (password-change.ts), so it asks "Did the new password
//   work?" until the site takes it.
//
// What the person types into the page afterward (the username, another
// generated password) goes to that same login. When the form is sent and the
// site takes it (the page after it isn't the form back with an error), the
// note comes off and the tab shows "Login saved", with no question. When the
// site turns it down, the note says so. A page left without sending keeps
// the login and its note.

import { firstValueFrom, map, Observable, race, timer } from "rxjs";

import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { AuthService } from "@bitwarden/common/auth/abstractions/auth.service";
import { AuthenticationStatus } from "@bitwarden/common/auth/enums/authentication-status";
import { getOptionalUserId } from "@bitwarden/common/auth/services/account.service";
import { LogService } from "@bitwarden/common/platform/abstractions/log.service";
import { Utils } from "@bitwarden/common/platform/misc/utils";
import { UserId } from "@bitwarden/common/types/guid";
import { CipherService } from "@bitwarden/common/vault/abstractions/cipher.service";
import { CipherType } from "@bitwarden/common/vault/enums";
import {
  editableCopy,
  withChangeConfirmed,
  withChangeState,
  withNewPassword,
} from "@bitwarden/common/vault/keykeeper/password-change";
import {
  newGeneratedLogin,
  websitePage,
  withSignupFinished,
  withSignupState,
} from "@bitwarden/common/vault/keykeeper/unfinished-signup";
import { CipherView } from "@bitwarden/common/vault/models/view/cipher.view";

import { ModifyLoginCipherFormData } from "../background/abstractions/overlay-notifications.background";

import { sameSiteLogins } from "./save-matches";

/** How long after the generator made a password it counts as generated, going into a page. */
export const GENERATED_RECENTLY_MS = 30 * 60_000;

/** How long to wait for the generator's history before taking a password as not generated. */
const HISTORY_WAIT_MS = 2_000;

/** The generator's history, as far as this needs it: what it made, and when. */
type GeneratorHistory = {
  credentials$: (userId: UserId) => Observable<{ credential: string; generationDate: Date }[]>;
};

/** What a password the generator made has been saved as, in a tab. */
type EarlySave = {
  userId: UserId;
  cipherId: string;
  /** The page's base domain. */
  domain: string;
  kind: "signup" | "change";
  password: string;
  username: string;
};

/** When "Login saved" is shown after a form is sent, in milliseconds. */
export const CONFIRM_AGAIN_MS = [0, 750, 2000];

/**
 * Shows the confirmation in a tab now and twice more soon after, without
 * waiting: the page the form led to may not have the extension's scripts
 * yet when it has loaded, and a confirmation sent before them is lost.
 * Showing it again only draws it again.
 */
export function confirmInTab(show: () => Promise<void>, onError: (error: unknown) => void): void {
  for (const wait of CONFIRM_AGAIN_MS) {
    setTimeout(() => show().catch(onError), wait);
  }
}

/** A submission of the tab's early save: the site took it, or turned it down. */
export type GeneratedSubmission = "confirmed" | "refused";

export type GeneratedSavesDeps = {
  accountService: Pick<AccountService, "activeAccount$">;
  authService: Pick<AuthService, "activeAccountStatus$">;
  cipherService: Pick<
    CipherService,
    "getAllDecrypted" | "getAllDecryptedForUrl" | "createWithServer" | "updateWithServer"
  >;
  /** The generator's history, once the background has one (it's made at sign-in). */
  generatorHistory: () => GeneratorHistory | null | undefined;
  /** Shows "Login saved" in the tab, as a confirmation with no question. */
  confirmSaved: (name: string, cipherId: string, tab: chrome.tabs.Tab) => Promise<void>;
  logService: Pick<LogService, "error">;
  now?: () => number;
};

export class GeneratedSaves {
  private readonly saves = new Map<number, EarlySave>();
  private readonly work = new Map<number, Promise<unknown>>();

  constructor(private readonly deps: GeneratedSavesDeps) {}

  private now(): number {
    return this.deps.now?.() ?? Date.now();
  }

  /**
   * A tab's work in turn: each piece waits for the one before it, so a page's
   * reports, which come quickly one after another, never save twice.
   */
  private inTurn<T>(tabId: number, task: () => Promise<T>): Promise<T> {
    const before = this.work.get(tabId) ?? Promise.resolve();
    const run = before.then(task, task);
    this.work.set(
      tabId,
      run.catch((): undefined => undefined),
    );
    return run;
  }

  /**
   * A page's form has a new password in it (filled from the menu, pasted, or
   * typed, before the form is sent). Saves it when the generator made it,
   * or brings the tab's early save up to date with what the page has now.
   */
  async entered(tab: chrome.tabs.Tab, data: ModifyLoginCipherFormData): Promise<void> {
    const tabId = tab.id;
    if (typeof tabId !== "number") {
      return;
    }
    await this.inTurn(tabId, () => this.save(tabId, data)).catch((error: unknown) =>
      this.deps.logService.error(error),
    );
  }

  /**
   * A tab sent a form. When it's the form a generated password was saved
   * from, finishes that save, and answers how; null for any other
   * submission, which the save prompt handles as usual. `refused` reads the
   * page after it (keykeeper/sign-in-refused.ts).
   */
  async submitted(
    tab: chrome.tabs.Tab,
    data: ModifyLoginCipherFormData,
    refused: () => Promise<boolean>,
  ): Promise<GeneratedSubmission | null> {
    const tabId = tab.id;
    // A save still on its way for the tab counts: the form can be sent the
    // moment after the password went in.
    if (typeof tabId !== "number" || (!this.saves.has(tabId) && !this.work.has(tabId))) {
      return null;
    }
    return this.inTurn(tabId, () => this.finish(tabId, tab, data, refused)).catch(
      (error: unknown) => {
        this.deps.logService.error(error);
        return null;
      },
    );
  }

  /** Forgets a tab, when it closes. Its login and note stay. */
  forget(tabId: number) {
    this.saves.delete(tabId);
    this.work.delete(tabId);
  }

  private async save(tabId: number, data: ModifyLoginCipherFormData): Promise<void> {
    const domain = Utils.getDomain(data.uri);
    if (!domain || websitePage(data.uri) == null) {
      return;
    }
    const userId = await this.unlockedUserId();
    if (userId == null) {
      return;
    }
    const early = this.saves.get(tabId);
    if (early != null && early.userId === userId && early.domain === domain) {
      await this.follow(tabId, early, data);
      return;
    }
    if (!data.newPassword || !(await this.isGenerated(userId, data.newPassword))) {
      return;
    }

    const now = new Date(this.now());
    const host = new URL(data.uri).host.toLowerCase();
    const target = await this.loginFor(userId, data, domain);
    if (target === "unclear") {
      // Several logins could be the one, and nothing on the page says which:
      // the update prompt asks when the form is sent.
      return;
    }
    if (target != null) {
      const saved = await this.deps.cipherService.updateWithServer(
        withNewPassword(target, data.newPassword, host, now),
        userId,
        target,
      );
      this.saves.set(tabId, {
        userId,
        cipherId: saved.id,
        domain,
        kind: "change",
        password: data.newPassword,
        username: saved.login?.username ?? "",
      });
      return;
    }
    const login = newGeneratedLogin(data.uri, data.username, data.newPassword, now);
    if (login == null) {
      return;
    }
    const saved = await this.deps.cipherService.createWithServer(login, userId);
    this.saves.set(tabId, {
      userId,
      cipherId: saved.id,
      domain,
      kind: "signup",
      password: data.newPassword,
      username: data.username,
    });
  }

  /**
   * The saved login a generated password belongs on, if any: on a
   * change-password page, the site's login with the username typed, else
   * the one whose password is the current one typed, else the site's only
   * login; on a sign-up page, a login already saved for the site with the
   * username typed. Null for a new login; "unclear" when several could be it.
   */
  private async loginFor(
    userId: UserId,
    data: ModifyLoginCipherFormData,
    domain: string,
  ): Promise<CipherView | null | "unclear"> {
    const editable = (cipher: CipherView) =>
      cipher.type === CipherType.Login &&
      !cipher.isDeleted &&
      cipher.edit !== false &&
      cipher.viewPassword !== false;
    const forPage = (await this.deps.cipherService.getAllDecryptedForUrl(data.uri, userId)).filter(
      editable,
    );
    const username = (data.username ?? "").toLowerCase();
    const withUsername = (cipher: CipherView) =>
      (cipher.login?.username ?? "").toLowerCase() === username;

    if (!data.password || data.password === data.newPassword) {
      if (!username) {
        return null;
      }
      const same = new Map<string, CipherView>();
      for (const cipher of forPage.filter(withUsername)) {
        same.set(cipher.id, cipher);
      }
      const everyLogin = await this.deps.cipherService.getAllDecrypted(userId);
      for (const cipher of sameSiteLogins(everyLogin, domain, data.username).filter(editable)) {
        same.set(cipher.id, cipher);
      }
      return same.size === 0 ? null : same.size === 1 ? Array.from(same.values())[0] : "unclear";
    }

    const candidates = username ? forPage.filter(withUsername) : forPage;
    if (candidates.length === 0) {
      return null;
    }
    const current = candidates.filter((cipher) => cipher.login?.password === data.password);
    if (current.length === 1) {
      return current[0];
    }
    return candidates.length === 1 ? candidates[0] : "unclear";
  }

  /**
   * The page changed after the early save: the username typed after it, or
   * another generated password, go to the same login.
   */
  private async follow(
    tabId: number,
    early: EarlySave,
    data: ModifyLoginCipherFormData,
  ): Promise<void> {
    const username =
      early.kind === "signup" && data.username && data.username !== early.username
        ? data.username
        : null;
    const password =
      data.newPassword &&
      data.newPassword !== early.password &&
      (await this.isGenerated(early.userId, data.newPassword))
        ? data.newPassword
        : null;
    if (username == null && password == null) {
      return;
    }
    const item = await this.item(early.userId, early.cipherId);
    if (item == null) {
      this.saves.delete(tabId);
      return;
    }
    const draft = editableCopy(item);
    if (username != null) {
      draft.login.username = username;
    }
    if (password != null) {
      draft.login.password = password;
    }
    await this.deps.cipherService.updateWithServer(draft, early.userId, item);
    this.saves.set(tabId, {
      ...early,
      username: username ?? early.username,
      password: password ?? early.password,
    });
  }

  private async finish(
    tabId: number,
    tab: chrome.tabs.Tab,
    data: ModifyLoginCipherFormData,
    refused: () => Promise<boolean>,
  ): Promise<GeneratedSubmission | null> {
    const early = this.saves.get(tabId);
    const secret = data.newPassword || data.password;
    if (early == null || !secret || secret !== early.password) {
      return null;
    }
    if (Utils.getDomain(data.uri) !== early.domain) {
      return null;
    }
    const item = await this.item(early.userId, early.cipherId);
    if (item == null) {
      this.saves.delete(tabId);
      return null;
    }
    if (await refused()) {
      const noted =
        early.kind === "signup"
          ? withSignupState(item, "refused")
          : withChangeState(item, "refused");
      if (noted != null) {
        await this.deps.cipherService.updateWithServer(noted, early.userId, item);
      }
      return "refused";
    }
    const draft = early.kind === "signup" ? withSignupFinished(item) : withChangeConfirmed(item);
    const typed = data.username;
    if (early.kind === "signup" && typed && typed !== (item.login?.username ?? "")) {
      draft.login.username = typed;
    }
    const saved = await this.deps.cipherService.updateWithServer(draft, early.userId, item);
    this.saves.delete(tabId);
    await this.deps.confirmSaved(saved.name, saved.id, tab);
    return "confirmed";
  }

  private async item(userId: UserId, cipherId: string): Promise<CipherView | null> {
    const items = await this.deps.cipherService.getAllDecrypted(userId);
    return items.find((cipher) => cipher.id === cipherId && !cipher.isDeleted) ?? null;
  }

  private async unlockedUserId(): Promise<UserId | null> {
    const status = await firstValueFrom(this.deps.authService.activeAccountStatus$);
    if (status !== AuthenticationStatus.Unlocked) {
      return null;
    }
    const account$ = this.deps.accountService.activeAccount$.pipe(getOptionalUserId);
    return (await firstValueFrom(account$)) ?? null;
  }

  /** Whether the generator made this password for the person a short while ago. */
  private async isGenerated(userId: UserId, password: string): Promise<boolean> {
    const history = this.deps.generatorHistory();
    if (history == null) {
      return false;
    }
    const credentials = await firstValueFrom(
      race(history.credentials$(userId), timer(HISTORY_WAIT_MS).pipe(map(() => null))),
    ).catch(() => null);
    const now = this.now();
    return (credentials ?? []).some((generated) => {
      const age = now - new Date(generated.generationDate).getTime();
      return generated.credential === password && age >= -60_000 && age <= GENERATED_RECENTLY_MS;
    });
  }
}
