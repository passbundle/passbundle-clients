import { BehaviorSubject } from "rxjs";

import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { AuthService } from "@bitwarden/common/auth/abstractions/auth.service";
import { AuthenticationStatus } from "@bitwarden/common/auth/enums/authentication-status";
import { UriMatchStrategy } from "@bitwarden/common/models/domain/domain-service";
import { UserId } from "@bitwarden/common/types/guid";
import { CipherService } from "@bitwarden/common/vault/abstractions/cipher.service";
import { CipherRepromptType, CipherType } from "@bitwarden/common/vault/enums";
import {
  SignInChecks,
  withSignInCheck,
} from "@bitwarden/common/vault/keykeeper/sign-in-check";
import { CipherView } from "@bitwarden/common/vault/models/view/cipher.view";
import { LoginUriView } from "@bitwarden/common/vault/models/view/login-uri.view";
import { LoginView } from "@bitwarden/common/vault/models/view/login.view";

import { BrowserApi } from "../../../platform/browser/browser-api";
import {
  PAGE_CODE,
  PAGE_NOTE,
  PAGE_READ,
  PAGE_SIGN_IN,
  PageReading,
  PressAnswer,
} from "../password-change/password-change-messages";

import { CHECK_HANDOVER_MS, KeykeeperSignInCheck } from "./sign-in-check.background";

const userId = "user-1" as UserId;
const cipherId = "1b9b2c1e-0000-4000-8000-000000000001";
const site = "https://accounts.example.test";
const loginPage = `${site}/login`;
const homePage = `${site}/home`;
const PASSWORD = "saved-password-1";
const webVault = "https://vault.example.test";

function accountItem(): CipherView {
  const cipher = new CipherView();
  cipher.id = cipherId;
  cipher.name = "Accounts";
  cipher.type = CipherType.Login;
  cipher.reprompt = CipherRepromptType.None;
  cipher.edit = true;
  cipher.viewPassword = true;
  cipher.login = new LoginView();
  cipher.login.username = "alice";
  cipher.login.password = PASSWORD;
  cipher.login.passwordRevisionDate = new Date("2026-12-01T09:00:00.000Z");
  const website = new LoginUriView();
  website.uri = loginPage;
  cipher.login.uris = [website];
  return cipher;
}

function reading(more: Partial<PageReading> = {}): PageReading {
  return {
    url: loginPage,
    form: "none",
    codeField: false,
    captcha: false,
    confirmMessage: false,
    changedMessage: false,
    errorMessage: false,
    invalidField: false,
    recipeChanged: false,
    recipeRefused: false,
    rules: [],
    submitButton: false,
    stepReady: false,
    filledHere: false,
    asks: null,
    authenticatorCode: false,
    reauth: false,
    stopSign: null,
    signOut: false,
    ...more,
  };
}

const signInPage = (more: Partial<PageReading> = {}) => reading({ form: "signIn", ...more });
const signedIn = () => reading({ url: homePage, signOut: true });

describe("Keykeeper Check sign-in: the background", () => {
  const popup = {} as chrome.runtime.MessageSender;

  let item: CipherView;
  let status$: BehaviorSubject<AuthenticationStatus>;
  let activeAccount$: BehaviorSubject<{ id: UserId } | null>;
  let tabs: Map<number, chrome.tabs.Tab>;
  let page: jest.Mock<PageReading, []>;
  let signIn: jest.Mock<PressAnswer, [object]>;
  let code: jest.Mock<PressAnswer, [object]>;
  let send: jest.Mock;
  /** The account's records of checks, as the extension keeps them. */
  let checks: SignInChecks;
  let getAll: jest.Mock;
  let changeRunning: boolean;
  let openCheckPage: jest.Mock;
  let service: KeykeeperSignInCheck;

  const listener = (event: { addListener: unknown }) =>
    (event.addListener as jest.Mock).mock.calls.at(-1)[0];
  const wait = (ms: number) => jest.advanceTimersByTimeAsync(ms);
  const pageGot = (command: string) => send.mock.calls.filter(([, m]) => m.command === command);
  const start = async (message: object = { cipherId, repromptPassed: false }, sender = popup) => {
    const answer = await service.start(message, sender);
    await wait(0);
    return answer;
  };

  /** A page arriving in the tab. */
  async function load(url: string) {
    const tab = tabs.get(7)!;
    tab.url = url;
    tab.status = "complete";
    listener(chrome.tabs.onUpdated)(7, { status: "complete" }, tab);
    await wait(0);
  }

  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    jest.setSystemTime(new Date("2026-12-18T10:00:00.000Z"));
    item = accountItem();
    status$ = new BehaviorSubject<AuthenticationStatus>(AuthenticationStatus.Unlocked);
    activeAccount$ = new BehaviorSubject<{ id: UserId } | null>({ id: userId });
    tabs = new Map();
    changeRunning = false;
    page = jest.fn(() => signInPage());
    // Presses unless told not to, as the content script does.
    signIn = jest.fn((message: object) => ({
      url: loginPage,
      filled: true,
      submitted: (message as { submit?: boolean }).submit !== false,
    }));
    code = jest.fn(() => ({ url: loginPage, filled: true, submitted: true }));
    checks = {};
    getAll = jest.fn(async () => [item]);
    send = jest.fn(async (_tabId: number, message: { command: string }) => {
      switch (message.command) {
        case PAGE_READ:
          return { ...page(), url: tabs.get(7)?.url };
        case PAGE_SIGN_IN:
          return signIn(message);
        case PAGE_CODE:
          return code(message);
        case PAGE_NOTE:
          return { shown: true };
      }
    });
    openCheckPage = jest.fn(async () => {});
    jest.spyOn(BrowserApi, "createNewTab").mockImplementation(async (url: string) => {
      const tab = { id: 7, url, active: true, status: "loading" } as chrome.tabs.Tab;
      tabs.set(7, tab);
      return tab;
    });
    jest.spyOn(BrowserApi, "getTab").mockImplementation(async (tabId: number) => {
      const tab = tabs.get(tabId);
      if (tab == null) {
        throw new Error("No tab with id");
      }
      return { ...tab };
    });

    service = new KeykeeperSignInCheck({
      cipherService: { getAllDecrypted: getAll } as unknown as CipherService,
      lastCheck: async (_userId, id) => checks[id] ?? null,
      recordCheck: async (_userId, id, result) => {
        checks = withSignInCheck(checks, id, result, new Date());
      },
      accountService: { activeAccount$ } as unknown as AccountService,
      authService: {
        activeAccountStatus$: status$,
        getAuthStatus: jest.fn(async () => status$.value),
      } as unknown as AuthService,
      passwordRepromptRequired: async (cipher) => cipher.reprompt === CipherRepromptType.Password,
      itemMatches: async (cipher, url) =>
        cipher.login.matchesUri(url, new Set<string>(), UriMatchStrategy.Domain),
      defaultMatch: async () => UriMatchStrategy.Domain,
      isBlocked: async () => false,
      inject: jest.fn(async () => {}),
      send,
      t: (key, ...subs) => [key, ...subs].join(" "),
      organizationsAllowing: async () => () => false,
      totpCode: async (cipher) => (cipher.login.totp ? "123456" : null),
      changeRunning: () => changeRunning,
      webVaultOrigin: async () => webVault,
      openCheckPage,
      logError: jest.fn(),
    });
    service.init();
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it("starts only for one of the extension's own pages, one at a time, and not while a password change runs", async () => {
    const contentScript = { tab: { id: 3 }, frameId: 0, url: site } as chrome.runtime.MessageSender;
    expect(await start(undefined, contentScript)).toEqual({ started: false, reason: "notAllowed" });
    changeRunning = true;
    expect(await start()).toEqual({ started: false, reason: "running" });
    changeRunning = false;
    expect(await start()).toEqual({ started: true });
    expect(BrowserApi.createNewTab).toHaveBeenCalledWith(loginPage, true);
    expect(await start()).toEqual({ started: false, reason: "running" });
    expect(service.isRunning()).toBe(true);
  });

  it("is for logins whose password the person may see, view-only too, and asks for the master password where the item does", async () => {
    item.viewPassword = false;
    expect(await start()).toEqual({ started: false, reason: "notAllowed" });
    item = accountItem();
    item.edit = false;
    expect(await start({ cipherId, repromptPassed: true })).toEqual({ started: true });
    listener(chrome.tabs.onRemoved)(7);
    await wait(0);
    item = accountItem();
    item.reprompt = CipherRepromptType.Password;
    expect(await start()).toEqual({ started: false, reason: "reprompt" });
    expect(await start({ cipherId, repromptPassed: true })).toEqual({ started: true });
  });

  it("waits an hour between checks, and after one that didn't work until the password changes", async () => {
    checks = withSignInCheck({}, cipherId, "works", new Date(Date.now() - 30 * 60_000));
    expect(await start()).toEqual({ started: false, reason: "recent" });
    checks = withSignInCheck({}, cipherId, "failed", new Date(Date.now() - 3 * 60 * 60_000));
    expect(await start()).toEqual({ started: false, reason: "failedUnchanged" });
    expect(BrowserApi.createNewTab).not.toHaveBeenCalled();
  });

  it("fills the item's username and password in the sign-in form, presses it, and says it works on a positive sign", async () => {
    await start();
    await load(loginPage);
    await wait(1_000);
    expect(signIn).toHaveBeenCalledWith(
      expect.objectContaining({ command: PAGE_SIGN_IN, username: "alice", password: PASSWORD, submit: true }),
    );
    page.mockImplementation(signedIn);
    await load(homePage);
    await wait(1_000);
    expect(service.status(cipherId)).toMatchObject({ running: false, result: "works" });
    // The date and the result are kept for the account; the item isn't saved at all.
    expect(checks[cipherId]).toEqual({ at: expect.any(String), result: "works" });
    expect(item.login.password).toBe(PASSWORD);
  });

  it("says it didn't work when the sign-in form comes back with an error", async () => {
    await start();
    await load(loginPage);
    await wait(1_000);
    page.mockImplementation(() => signInPage({ errorMessage: true }));
    await load(loginPage);
    await wait(1_000);
    expect(service.status(cipherId)?.result).toBe("failed");
    expect(checks[cipherId]?.result).toBe("failed");
    // Not again until the password changes.
    expect(await start()).toEqual({ started: false, reason: "failedUnchanged" });
  });

  it("can't tell when the page after the press says nothing either way", async () => {
    await start();
    await load(loginPage);
    await wait(1_000);
    page.mockImplementation(() => reading({ url: homePage }));
    await load(homePage);
    await wait(6_000);
    expect(service.status(cipherId)?.result).toBe("unsure");
    expect(checks[cipherId]?.result).toBe("unsure");
  });

  it("enters the authenticator code from the item's key once, and hands over a texted code", async () => {
    item.login.totp = "JBSWY3DPEHPK3PXP";
    await start();
    await load(loginPage);
    await wait(1_000);
    page.mockImplementation(() =>
      reading({ url: `${site}/mfa`, codeField: true, authenticatorCode: true }),
    );
    await load(`${site}/mfa`);
    await wait(1_000);
    expect(code).toHaveBeenCalledWith(expect.objectContaining({ command: PAGE_CODE, code: "123456" }));
    page.mockImplementation(() => reading({ url: `${site}/mfa`, codeField: true, asks: "sms" }));
    await wait(2_000);
    expect(code).toHaveBeenCalledTimes(1);
    expect(service.status(cipherId)).toMatchObject({
      running: true,
      text: "keykeeperPasswordChangeHandoverSms accounts.example.test",
    });
    // The person enters it, and it reads the result.
    page.mockImplementation(signedIn);
    await load(homePage);
    await wait(1_000);
    expect(service.status(cipherId)?.result).toBe("works");
    expect(CHECK_HANDOVER_MS).toBeGreaterThan(60_000);
  });

  it("stops at once on a sign to stop, or a CAPTCHA after its press, as can't tell", async () => {
    await start();
    await load(loginPage);
    await wait(1_000);
    page.mockImplementation(() => signInPage({ captcha: true }));
    await load(loginPage);
    await wait(1_000);
    expect(service.status(cipherId)).toMatchObject({
      result: "unsure",
      text: "keykeeperPasswordChangeBlockedNewCaptcha accounts.example.test",
    });

    jest.setSystemTime(Date.now() + 2 * 60 * 60_000);
    page.mockImplementation(() => signInPage({ stopSign: "tooMany" }));
    await start();
    await load(loginPage);
    await wait(1_000);
    expect(signIn).toHaveBeenCalledTimes(1);
    expect(service.status(cipherId)?.result).toBe("unsure");
  });

  it("with a CAPTCHA before the press, fills and leaves the press to the person", async () => {
    page.mockImplementation(() => signInPage({ captcha: true }));
    await start();
    await load(loginPage);
    await wait(1_000);
    expect(signIn).toHaveBeenCalledWith(expect.objectContaining({ submit: false }));
    expect(service.status(cipherId)?.text).toBe("keykeeperSignInCheckCaptcha accounts.example.test");
    page.mockImplementation(signedIn);
    await load(homePage);
    await wait(1_000);
    expect(service.status(cipherId)?.result).toBe("works");
  });

  it("records nothing when already signed in, or when it stops before the press", async () => {
    page.mockImplementation(signedIn);
    await start();
    await load(homePage);
    await wait(1_000);
    expect(service.status(cipherId)).toMatchObject({
      result: "stopped",
      text: "keykeeperSignInCheckAlreadySignedIn accounts.example.test",
    });
    expect(signIn).not.toHaveBeenCalled();

    page.mockImplementation(() => signInPage());
    await start();
    await load("https://login.elsewhere.test/login");
    await wait(1_000);
    expect(service.status(cipherId)?.result).toBe("stopped");
    expect(checks).toEqual({});
    expect(signIn).not.toHaveBeenCalled();
  });

  it("works only in its tab while it's in front", async () => {
    await start();
    tabs.get(7)!.active = false;
    await load(loginPage);
    await wait(3_000);
    expect(pageGot(PAGE_READ)).toHaveLength(0);
    tabs.get(7)!.active = true;
    listener(chrome.tabs.onActivated)({ tabId: 7, windowId: 1 });
    await wait(1_000);
    expect(signIn).toHaveBeenCalled();
  });

  it("takes the web vault's hand-off only from its own address, and starts nothing", async () => {
    const fromVault = {
      id: chrome.runtime.id,
      tab: { id: 3, windowId: 1 } as chrome.tabs.Tab,
      frameId: 0,
      url: `${webVault}/#/vault`,
    } as chrome.runtime.MessageSender;
    const request = { requestId: "req-1", cipherId };
    expect(
      await service.handOff(request, { ...fromVault, url: "https://vault.elsewhere.test/" }),
    ).toEqual({ handedOver: false, reason: "otherAccount" });
    expect(await service.handOff(request, popup)).toEqual({ handedOver: false, reason: "notAllowed" });
    expect(await service.handOff(request, fromVault)).toEqual({ handedOver: true });
    expect(openCheckPage).toHaveBeenCalledWith(cipherId, 1);
    expect(BrowserApi.createNewTab).not.toHaveBeenCalled();
  });

  it("stops on locking", async () => {
    await start();
    status$.next(AuthenticationStatus.Locked);
    await wait(0);
    expect(service.isRunning()).toBe(false);
  });
});
