import { TestBed } from "@angular/core/testing";
import { Router } from "@angular/router";
import { mock, MockProxy } from "jest-mock-extended";
import { of } from "rxjs";

import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { LogService } from "@bitwarden/common/platform/abstractions/log.service";
import { CipherService } from "@bitwarden/common/vault/abstractions/cipher.service";
import { CipherRepromptType, CipherType } from "@bitwarden/common/vault/enums";
import { CipherView } from "@bitwarden/common/vault/models/view/cipher.view";
import { LoginUriView } from "@bitwarden/common/vault/models/view/login-uri.view";
import { LoginView } from "@bitwarden/common/vault/models/view/login.view";
import { ToastService } from "@bitwarden/components";
import { PasswordRepromptService } from "@bitwarden/vault";

import {
  PASSWORD_CHANGE_START,
  PASSWORD_CHANGE_WALK,
  PASSWORD_CHANGE_WALK_END,
  PASSWORD_CHANGE_WALK_SKIP,
  WalkState,
} from "../../../../autofill/keykeeper/password-change/password-change-messages";
import { BrowserApi } from "../../../../platform/browser/browser-api";
import BrowserPopupUtils from "../../../../platform/browser/browser-popup-utils";

import {
  KeykeeperPasswordChangeWalkPageComponent,
  WALK_REFRESH_MS,
} from "./password-change-walk-page.component";

function login(id: string, name: string, host: string): CipherView {
  const item = new CipherView();
  item.id = id;
  item.name = name;
  item.type = CipherType.Login;
  item.edit = true;
  item.viewPassword = true;
  item.login = new LoginView();
  item.login.password = "old-password-1";
  const website = new LoginUriView();
  website.uri = `https://${host}/login`;
  item.login.uris = [website];
  return item;
}

describe("KeykeeperPasswordChangeWalkPageComponent", () => {
  const first = login("c1", "Front desk PC", "frontdesk.example.test");
  const second = login("c2", "Payroll portal", "payroll.example.test");

  let page: KeykeeperPasswordChangeWalkPageComponent;
  let walk: WalkState | null;
  let answers: Record<string, unknown>;
  let send: jest.SpyInstance;
  let reprompt: MockProxy<PasswordRepromptService>;
  let toastService: MockProxy<ToastService>;
  let router: MockProxy<Router>;
  let cipherService: MockProxy<CipherService>;

  /** What the page shows, as its template reads it. */
  const view = () => ({
    next: page["offered"](),
    waiting: page["waiting"](),
    rows: page["rows"](),
  });

  beforeEach(async () => {
    walk = {
      list: "offboarding",
      rows: [
        { cipherId: "c1", result: null },
        { cipherId: "c2", result: null },
      ],
      next: "c1",
      running: null,
    };
    answers = {};
    send = jest
      .spyOn(BrowserApi, "sendMessageWithResponse")
      .mockImplementation(async (command: string) => ({
        result: command === PASSWORD_CHANGE_WALK ? walk : answers[command],
      }));
    jest.spyOn(BrowserApi, "closePopup").mockImplementation(() => {});
    jest.spyOn(BrowserPopupUtils, "inPopout").mockReturnValue(false);
    jest.spyOn(BrowserPopupUtils, "inPopup").mockReturnValue(true);
    reprompt = mock<PasswordRepromptService>();
    reprompt.passwordRepromptCheck.mockResolvedValue(true);
    toastService = mock<ToastService>();
    router = mock<Router>();
    cipherService = mock<CipherService>();
    cipherService.getAllDecrypted.mockResolvedValue([first, second]);

    TestBed.configureTestingModule({
      providers: [
        { provide: AccountService, useValue: { activeAccount$: of({ id: "user-1" }) } },
        { provide: CipherService, useValue: cipherService },
        { provide: I18nService, useValue: { t: (key: string) => key } },
        { provide: LogService, useValue: mock<LogService>() },
        { provide: PasswordRepromptService, useValue: reprompt },
        { provide: Router, useValue: router },
        { provide: ToastService, useValue: toastService },
      ],
    });
    page = TestBed.runInInjectionContext(() => new KeykeeperPasswordChangeWalkPageComponent());
    await page.load();
  });

  afterEach(() => {
    page.ngOnDestroy();
    jest.restoreAllMocks();
  });

  it("offers the login the list offers, by name and site, and each login with how it went", async () => {
    expect(view().next).toEqual({
      id: "c1",
      name: "Front desk PC",
      site: "frontdesk.example.test",
    });
    expect(view().waiting).toBe(false);

    walk = {
      ...walk!,
      rows: [
        { cipherId: "c1", result: "changed" },
        { cipherId: "c2", result: null },
      ],
      next: "c2",
    };
    await page.refresh();
    expect(view().next?.name).toBe("Payroll portal");
    expect(view().rows).toEqual([
      {
        cipherId: "c1",
        name: "Front desk PC",
        result: { words: "keykeeperChangeResultChanged", tone: "success" },
      },
      { cipherId: "c2", name: "Payroll portal", result: null },
    ]);
  });

  it("asks for the master password first, then starts the offered login and closes", async () => {
    answers[PASSWORD_CHANGE_START] = { started: true };

    await page["start"]();

    expect(reprompt.passwordRepromptCheck).toHaveBeenCalledWith(first);
    expect(send).toHaveBeenCalledWith(PASSWORD_CHANGE_START, {
      cipherId: "c1",
      repromptPassed: true,
      walk: true,
    });
    expect(BrowserApi.closePopup).toHaveBeenCalled();
  });

  it("asks by the login as it is now, which may ask for the master password since the page opened", async () => {
    const now = login("c1", "Front desk PC", "frontdesk.example.test");
    now.reprompt = CipherRepromptType.Password;
    cipherService.getAllDecrypted.mockResolvedValue([now, second]);

    await page["start"]();

    expect(reprompt.passwordRepromptCheck).toHaveBeenCalledWith(now);
  });

  it("names the logins of a list handed over while it was open, newer than the page", async () => {
    const third = login("c3", "Wi-Fi portal", "wifi.example.test");
    cipherService.getAllDecrypted.mockResolvedValue([first, second, third]);
    walk = { ...walk!, rows: [{ cipherId: "c3", result: null }], next: "c3" };

    await page.refresh();

    expect(view().next?.name).toBe("Wi-Fi portal");
    expect(view().rows.map((row) => row.name)).toEqual(["Wi-Fi portal"]);
  });

  it("asks no more once it's gone, even when it goes while it loads", async () => {
    jest.useFakeTimers();
    try {
      const opening = page.ngOnInit();
      page.ngOnDestroy();
      await opening;
      send.mockClear();
      await jest.advanceTimersByTimeAsync(WALK_REFRESH_MS * 3);
      expect(send).not.toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });

  it("starts nothing when the master password prompt is cancelled", async () => {
    reprompt.passwordRepromptCheck.mockResolvedValueOnce(false);

    await page["start"]();

    expect(send).not.toHaveBeenCalledWith(PASSWORD_CHANGE_START, expect.anything());
  });

  it("says why it didn't start, and stays", async () => {
    answers[PASSWORD_CHANGE_START] = { started: false, reason: "running" };

    await page["start"]();

    expect(toastService.showToast).toHaveBeenCalledWith(
      expect.objectContaining({
        variant: "error",
        message: "keykeeperPasswordChangeNotStartedRunning",
      }),
    );
    expect(BrowserApi.closePopup).not.toHaveBeenCalled();
  });

  it("waits while a change runs, and goes on once it hands over", async () => {
    walk = {
      ...walk!,
      next: "c2",
      running: { cipherId: "c1", text: "Saving.", handedOver: false },
    };
    await page.refresh();
    expect(view().waiting).toBe(true);
    await page["start"]();
    expect(reprompt.passwordRepromptCheck).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalledWith(PASSWORD_CHANGE_START, expect.anything());

    walk = { ...walk!, running: { cipherId: "c1", text: "Enter the code.", handedOver: true } };
    await page.refresh();
    expect(view().waiting).toBe(false);
    answers[PASSWORD_CHANGE_START] = { started: true };
    await page["start"]();
    expect(send).toHaveBeenCalledWith(PASSWORD_CHANGE_START, {
      cipherId: "c2",
      repromptPassed: true,
      walk: true,
    });
  });

  it("skips the offered login", async () => {
    await page["skip"]();
    expect(send).toHaveBeenCalledWith(PASSWORD_CHANGE_WALK_SKIP, { cipherId: "c1" });
  });

  it("is done with the list: it's forgotten and the items open", async () => {
    await page["done"]();
    expect(send).toHaveBeenCalledWith(PASSWORD_CHANGE_WALK_END);
    expect(router.navigate).toHaveBeenCalledWith(["/tabs/vault"]);
  });

  it("says so when there's no list, and at the end of one", async () => {
    walk = { ...walk!, next: null };
    await page.refresh();
    expect(view().next).toBeNull();

    walk = null;
    await page.refresh();
    expect(page["state"]()).toBeNull();
    expect(page["loaded"]()).toBe(true);
  });
});
