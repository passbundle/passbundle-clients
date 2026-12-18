import { BehaviorSubject } from "rxjs";

import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { AuthService } from "@bitwarden/common/auth/abstractions/auth.service";
import { AuthenticationStatus } from "@bitwarden/common/auth/enums/authentication-status";
import { UriMatchStrategy } from "@bitwarden/common/models/domain/domain-service";
import { UserId } from "@bitwarden/common/types/guid";
import { CipherService } from "@bitwarden/common/vault/abstractions/cipher.service";
import { CipherRepromptType, CipherType } from "@bitwarden/common/vault/enums";
import {
  editableCopy,
  PASSWORD_CHANGE_FIELD_NAME,
  readPasswordChangeMarker,
  unfinishedPasswordChange,
} from "@bitwarden/common/vault/keykeeper/password-change";
import { CipherView } from "@bitwarden/common/vault/models/view/cipher.view";
import { LoginUriView } from "@bitwarden/common/vault/models/view/login-uri.view";
import { LoginView } from "@bitwarden/common/vault/models/view/login.view";
import { PasswordHistoryView } from "@bitwarden/common/vault/models/view/password-history.view";

import { BrowserApi } from "../../../platform/browser/browser-api";

import {
  FillAnswer,
  PAGE_CODE,
  PAGE_SIGN_IN,
  PressAnswer,
  PAGE_FILL,
  PAGE_NOTE,
  PAGE_READ,
  PAGE_STEP,
  PAGE_WATCH,
  PageReading,
} from "./password-change-messages";
import {
  BATCH_NOTIFICATION,
  FIND_FORM_MS,
  KeykeeperPasswordChange,
  readBatchRequest,
  RESULT_MS,
} from "./password-change.background";

const userId = "user-1" as UserId;
const cipherId = "1b9b2c1e-0000-4000-8000-000000000001";
const site = "https://accounts.example.test";
const wellKnown = `${site}/.well-known/change-password`;
const formPage = `${site}/settings/password`;
const OLD = "old-password-1";
const webVault = "https://vault.example.test";
const cipherB = "1b9b2c1e-0000-4000-8000-000000000002";
const cipherC = "1b9b2c1e-0000-4000-8000-000000000003";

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
  cipher.login.password = OLD;
  const website = new LoginUriView();
  website.uri = `${site}/login`;
  cipher.login.uris = [website];
  return cipher;
}

/** Another login of the account's, for the same site. */
function otherItem(id: string, name: string): CipherView {
  const cipher = accountItem();
  cipher.id = id;
  cipher.name = name;
  return cipher;
}

/** What a page with a standard change-password form reads as. */
function formReading(more: Partial<PageReading> = {}): PageReading {
  return {
    url: formPage,
    form: "form",
    codeField: false,
    captcha: false,
    confirmMessage: false,
    changedMessage: false,
    errorMessage: false,
    invalidField: false,
    recipeChanged: false,
    recipeRefused: false,
    rules: [],
    submitButton: true,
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

describe("Keykeeper assisted password change: the background", () => {
  const popup = {} as chrome.runtime.MessageSender;

  let item: CipherView;
  let now: number;
  let status$: BehaviorSubject<AuthenticationStatus>;
  let activeAccount$: BehaviorSubject<{ id: UserId } | null>;
  let tabs: Map<number, chrome.tabs.Tab>;
  let injected: boolean;
  /** Every request the page got, in order, with the saves among them. */
  let log: string[];
  let read: jest.Mock<PageReading | undefined, [number]>;
  let signIn: jest.Mock<PressAnswer | undefined, [object]>;
  let enterCode: jest.Mock<PressAnswer | undefined, [object]>;
  let openBatchWindow: jest.Mock;
  let openTabIn: jest.Mock;
  let closeTab: jest.Mock;
  let showTab: jest.Mock;
  let windowShown: jest.Mock;
  let notify: jest.Mock;
  let hasMasterPassword: boolean;
  let nextTabId: number;
  let fill: jest.Mock<FillAnswer | undefined, [object]>;
  let watch: jest.Mock<PageReading | undefined, []>;
  let save: jest.Mock;
  let send: jest.Mock;
  let generated: string;
  let changePage: string | null;
  let allowed: Record<string, boolean>;
  let collectEvent: jest.Mock;
  /** The account's other logins, besides `item`. */
  let others: CipherView[];
  let openWalkPage: jest.Mock;
  let showWalkInToolbar: jest.Mock;
  let service: KeykeeperPasswordChange;

  const listener = (event: { addListener: unknown }) =>
    (event.addListener as jest.Mock).mock.calls.at(-1)[0];

  /** A top-frame page arriving in the tab, as the browser reports it. */
  async function load(url: string, tabId = 7) {
    const tab = tabs.get(tabId)!;
    tab.url = url;
    tab.status = "complete";
    injected = false;
    listener(chrome.webNavigation.onCommitted)({ tabId, frameId: 0, url, transitionType: "link" });
    listener(chrome.tabs.onUpdated)(tabId, { status: "complete" }, tab);
    await jest.advanceTimersByTimeAsync(0);
  }

  async function start(message: object = { cipherId, repromptPassed: false }, sender = popup) {
    const answer = await service.start(message, sender);
    await jest.advanceTimersByTimeAsync(0);
    return answer;
  }

  /** Runs the clock, the change's ticks with it. */
  const wait = (ms: number) => jest.advanceTimersByTimeAsync(ms);

  const marker = () => unfinishedPasswordChange(item);
  const pageGot = (command: string) => send.mock.calls.filter(([, m]) => m.command === command);

  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    item = accountItem();
    now = new Date("2026-11-08T10:00:00.000Z").getTime();
    jest.setSystemTime(now);
    status$ = new BehaviorSubject<AuthenticationStatus>(AuthenticationStatus.Unlocked);
    activeAccount$ = new BehaviorSubject<{ id: UserId } | null>({ id: userId });
    tabs = new Map();
    injected = false;
    log = [];
    generated = "Generated-password-20!";
    changePage = null;
    allowed = {};
    collectEvent = jest.fn(async () => {
      log.push("event");
    });
    others = [];
    openWalkPage = jest.fn(async () => {});
    showWalkInToolbar = jest.fn(async () => {});
    read = jest.fn((_tabId: number): PageReading | undefined => formReading());
    signIn = jest.fn((_message: object): PressAnswer | undefined => ({
      url: formPage,
      filled: true,
      submitted: true,
    }));
    enterCode = jest.fn((_message: object): PressAnswer | undefined => ({
      url: formPage,
      filled: true,
      submitted: true,
    }));
    hasMasterPassword = true;
    nextTabId = 11;
    openBatchWindow = jest.fn(async () => ({ windowId: 9, pageTabId: 90 }));
    // A new tab in the batch's window, in front of the others there.
    openTabIn = jest.fn(async (windowId: number, url: string) => {
      for (const other of tabs.values()) {
        if (other.windowId === windowId) {
          other.active = false;
        }
      }
      const tab = { id: nextTabId++, url, active: true, status: "loading", windowId };
      tabs.set(tab.id, tab as chrome.tabs.Tab);
      return { ...tab };
    });
    closeTab = jest.fn(async (tabId: number) => {
      tabs.delete(tabId);
    });
    showTab = jest.fn(async () => {});
    windowShown = jest.fn(async () => true);
    notify = jest.fn(async () => {});
    fill = jest.fn((_message: object): FillAnswer | undefined => ({
      url: formPage,
      filled: true,
      invalid: false,
      restInvalid: false,
      submitted: true,
    }));
    watch = jest.fn((): PageReading | undefined =>
      formReading({ changedMessage: true, filledHere: true }),
    );
    // Saves as upstream's does: a changed password goes to history, with its revision date.
    save = jest.fn(async (draft: CipherView) => {
      log.push("save");
      const before = draft.id === item.id ? item : others.find((o) => o.id === draft.id)!;
      const saved = editableCopy(draft);
      if (saved.login.password !== before.login.password) {
        const entry = new PasswordHistoryView();
        entry.password = before.login.password;
        entry.lastUsedDate = saved.login.passwordRevisionDate = new Date(Date.now());
        saved.passwordHistory = [entry, ...(before.passwordHistory ?? [])];
      }
      if (draft.id === item.id) {
        item = saved;
      } else {
        others = others.map((o) => (o.id === draft.id ? saved : o));
      }
      return saved;
    });
    send = jest.fn(async (_tabId: number, message: { command: string }) => {
      if (!injected) {
        return undefined;
      }
      log.push(message.command);
      switch (message.command) {
        case PAGE_READ:
          return read(_tabId);
        case PAGE_SIGN_IN:
          return signIn(message);
        case PAGE_CODE:
          return enterCode(message);
        case PAGE_FILL:
          return fill(message);
        case PAGE_WATCH:
          return watch();
        case PAGE_STEP:
          return { clicked: true };
        case PAGE_NOTE:
          return { shown: true };
      }
    });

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

    service = new KeykeeperPasswordChange({
      cipherService: {
        getAllDecrypted: jest.fn(async () => [item, ...others]),
        updateWithServer: save,
      } as unknown as CipherService,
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
      generatePassword: async () => generated,
      inject: jest.fn(async () => {
        injected = true;
      }),
      send,
      t: (key, ...subs) => [key, ...subs].join(" "),
      changePageFor: () => changePage,
      organizationsAllowing: async () => (orgId) => allowed[orgId] === true,
      collectEvent,
      recipeFor: () => null,
      webVaultOrigin: async () => webVault,
      openWalkPage,
      showWalkInToolbar,
      hasMasterPassword: async () => hasMasterPassword,
      openBatchWindow,
      openTabIn,
      closeTab,
      showTab,
      windowShown,
      notify,
      totpCode: async (cipher) => (cipher.login.totp ? "123456" : null),
      logError: jest.fn(),
    });
    service.init();
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  describe("starting", () => {
    it("starts only for one of the extension's own pages", async () => {
      const contentScript = {
        tab: { id: 3 },
        frameId: 0,
        url: site,
      } as chrome.runtime.MessageSender;
      expect(await start(undefined, contentScript)).toEqual({
        started: false,
        reason: "notAllowed",
      });
      expect(BrowserApi.createNewTab).not.toHaveBeenCalled();
      expect(await start({ cipherId: 42 })).toEqual({ started: false, reason: "notAllowed" });
    });

    it("starts only for a login the person can edit and see the password of", async () => {
      item.edit = false;
      expect(await start()).toEqual({ started: false, reason: "notAllowed" });
      item = accountItem();
      item.viewPassword = false;
      expect(await start()).toEqual({ started: false, reason: "notAllowed" });
      item = accountItem();
      item.organizationId = "org-1";
      expect(await start()).toEqual({ started: false, reason: "notAllowed" });
      expect(BrowserApi.createNewTab).not.toHaveBeenCalled();
    });

    it("starts for an organization's item only where the organization allows it", async () => {
      item.organizationId = "org-1";
      expect(await start()).toEqual({ started: false, reason: "notAllowed" });
      allowed["org-1"] = true;
      expect(await start()).toEqual({ started: true });
    });

    it("needs the master password asked for an item that asks for it", async () => {
      item.reprompt = CipherRepromptType.Password;
      expect(await start()).toEqual({ started: false, reason: "reprompt" });
      expect(await start({ cipherId, repromptPassed: true })).toEqual({ started: true });
    });

    it("isn't for a locked account", async () => {
      status$.next(AuthenticationStatus.Locked);
      expect(await start()).toEqual({ started: false, reason: "locked" });
    });

    it("runs one at a time", async () => {
      expect(await start()).toEqual({ started: true });
      expect(await start()).toEqual({ started: false, reason: "running" });
    });

    it("opens the site's well-known change-password address in a new tab", async () => {
      await start();
      expect(BrowserApi.createNewTab).toHaveBeenCalledWith(wellKnown, true);
      expect(service.isRunning(7)).toBe(true);
    });

    it("opens the published change-password page only when it's the item's own site", async () => {
      changePage = "https://www.example.test/account/password";
      await start();
      expect(BrowserApi.createNewTab).toHaveBeenLastCalledWith(changePage, true);
    });

    it("doesn't open a published page on another domain, and goes to the well-known address", async () => {
      changePage = "https://my.hosting.test/profile/security";
      await start();
      expect(BrowserApi.createNewTab).toHaveBeenLastCalledWith(wellKnown, true);
    });
  });

  describe("changing", () => {
    it("saves the new password before anything is filled, then fills, presses, and sees it changed", async () => {
      await start();
      await load(formPage);
      await wait(1_000);

      // Saved first: the save comes before any fill.
      expect(log.indexOf("save")).toBeGreaterThan(-1);
      expect(log.indexOf("save")).toBeLessThan(log.indexOf(PAGE_FILL));
      expect(fill).toHaveBeenCalledWith(
        expect.objectContaining({ current: OLD, next: generated, submit: true }),
      );
      // The site said it changed: the marker is off, the new password stays, the old is in history.
      expect(item.login.password).toBe(generated);
      expect(item.passwordHistory[0].password).toBe(OLD);
      expect(readPasswordChangeMarker(item)).toBeNull();
      expect(save).toHaveBeenCalledTimes(2);
      expect(service.status(cipherId)).toMatchObject({ running: false, result: "changed" });
      expect(service.isRunning(7)).toBe(false);
    });

    it("saves the marker with the new password, pending, before the fill", async () => {
      fill.mockImplementation(() => {
        // At the fill, the item already has the new password and says it's unfinished.
        expect(item.login.password).toBe(generated);
        expect(marker()?.state).toBe("pending");
        expect(item.fields.find((f) => f.name === PASSWORD_CHANGE_FIELD_NAME)).toBeTruthy();
        return { url: formPage, filled: true, invalid: false, restInvalid: false, submitted: true };
      });
      await start();
      await load(formPage);
      await wait(1_000);
      expect(fill).toHaveBeenCalled();
    });

    it("tells an organization's event log the password changed this way, right after the save", async () => {
      item.organizationId = "org-1";
      allowed["org-1"] = true;
      await start();
      await load(formPage);
      await wait(1_000);
      expect(collectEvent).toHaveBeenCalledWith(1192, cipherId, "org-1");
      expect(log.indexOf("save")).toBeLessThan(log.indexOf("event"));
      expect(log.indexOf("event")).toBeLessThan(log.indexOf(PAGE_FILL));
      expect(collectEvent).toHaveBeenCalledTimes(1);
    });

    it("sends no event for a personal item", async () => {
      await start();
      await load(formPage);
      await wait(1_000);
      expect(collectEvent).not.toHaveBeenCalled();
    });

    it("stops before saving when the organization turned it off meanwhile", async () => {
      item.organizationId = "org-1";
      allowed["org-1"] = true;
      await start();
      allowed["org-1"] = false;
      await load(formPage);
      await wait(1_000);
      expect(save).not.toHaveBeenCalled();
      expect(collectEvent).not.toHaveBeenCalled();
      expect(service.status(cipherId)?.note).toBe("stopped.changedMeanwhile");
    });

    it("fills nothing when the save fails, and says nothing changed", async () => {
      save.mockRejectedValueOnce(new Error("offline"));
      await start();
      await load(formPage);
      await wait(1_000);
      expect(pageGot(PAGE_FILL)).toHaveLength(0);
      expect(item.login.password).toBe(OLD);
      expect(service.status(cipherId)).toMatchObject({
        note: "stopped.saveFailed",
        running: false,
      });
    });

    it("stops when the item's password changed since the start", async () => {
      await start();
      item.login.password = "changed-by-hand";
      await load(formPage);
      await wait(1_000);
      expect(save).not.toHaveBeenCalled();
      expect(pageGot(PAGE_FILL)).toHaveLength(0);
      expect(service.status(cipherId)?.note).toBe("stopped.changedMeanwhile");
    });

    it("makes the new password to the form's own rules", async () => {
      generated = "Abcdefghijklmnopqrstuvwxyz-0123456789!";
      read.mockReturnValue(formReading({ rules: [{ maxLength: 16, minLength: 12 }] }));
      await start();
      await load(formPage);
      await wait(1_000);
      const next = (fill.mock.calls[0][0] as { next: string }).next;
      expect(next.length).toBeGreaterThanOrEqual(12);
      expect(next.length).toBeLessThanOrEqual(16);
      expect(item.login.password).toBe(next);
    });

    it("stops before saving when no password fits the rules", async () => {
      read.mockReturnValue(formReading({ rules: [{ maxLength: 6 }, { minLength: 10 }] }));
      await start();
      await load(formPage);
      await wait(1_000);
      expect(save).not.toHaveBeenCalled();
      expect(service.status(cipherId)?.note).toBe("stopped.rules");
    });
  });

  describe("only its own tab, in front, on the item's site", () => {
    it("doesn't read the page while the tab isn't in front, and goes on when it is", async () => {
      await start();
      tabs.get(7)!.active = false;
      await load(formPage);
      await wait(3_000);
      expect(pageGot(PAGE_READ)).toHaveLength(0);
      tabs.get(7)!.active = true;
      listener(chrome.tabs.onActivated)({ tabId: 7, windowId: 1 });
      await wait(1_000);
      expect(pageGot(PAGE_FILL)).toHaveLength(1);
    });

    it("ignores every other tab", async () => {
      await start();
      tabs.set(8, { id: 8, url: formPage, active: true, status: "complete" } as chrome.tabs.Tab);
      listener(chrome.tabs.onUpdated)(8, { status: "complete" }, tabs.get(8));
      await wait(0);
      expect(send.mock.calls.every(([tabId]) => tabId === 7)).toBe(true);
    });

    it("stops for good when the tab goes to another site before the save, and tells that site nothing", async () => {
      await start();
      await load("https://login.elsewhere.test/cp/form");
      await wait(2_000);
      expect(service.isRunning(7)).toBe(false);
      expect(save).not.toHaveBeenCalled();
      expect(send).not.toHaveBeenCalled();
      expect(service.status(cipherId)?.note).toBe("stopped.elsewhere");
      // Coming back to the site gets nothing either.
      await load(formPage);
      await wait(2_000);
      expect(send).not.toHaveBeenCalled();
    });

    it("never works on an http copy of the site", async () => {
      await start();
      await load("http://accounts.example.test/settings/password");
      await wait(1_000);
      expect(service.isRunning(7)).toBe(false);
      expect(send).not.toHaveBeenCalled();
    });

    it("leaves the item asking when the tab goes elsewhere after the save", async () => {
      watch.mockImplementation(() => undefined);
      fill.mockImplementation(() => undefined);
      await start();
      await load(formPage);
      await wait(1_000);
      await load("https://sso.elsewhere.test/");
      await wait(1_000);
      expect(item.login.password).toBe(generated);
      expect(marker()?.state).toBe("unsure");
      expect(service.isRunning(7)).toBe(false);
    });

    it("stops when the tab closes", async () => {
      await start();
      listener(chrome.tabs.onRemoved)(7);
      await wait(0);
      expect(service.isRunning(7)).toBe(false);
    });

    it("stops when the vault locks; after the save, the item is left asking", async () => {
      fill.mockReturnValue({
        url: formPage,
        filled: true,
        invalid: false,
        restInvalid: false,
        submitted: true,
      });
      watch.mockImplementation(() => formReading({ filledHere: true }));
      await start();
      await load(formPage);
      await wait(1_000);
      status$.next(AuthenticationStatus.Locked);
      await wait(0);
      expect(service.isRunning(7)).toBe(false);
      expect(marker()?.state).toBe("pending");
    });
  });

  describe("results", () => {
    it("leaves the marker saying refused when the form comes back with an error", async () => {
      watch.mockReturnValue(formReading({ errorMessage: true, filledHere: true }));
      await start();
      await load(formPage);
      await wait(1_000);
      expect(marker()?.state).toBe("refused");
      expect(item.login.password).toBe(generated);
      expect(service.status(cipherId)?.result).toBe("refused");
    });

    it("says refused without pressing when the fill didn't take or the form turned it down", async () => {
      fill.mockReturnValue({
        url: formPage,
        filled: true,
        invalid: true,
        restInvalid: false,
        submitted: false,
      });
      await start();
      await load(formPage);
      await wait(1_000);
      expect(pageGot(PAGE_WATCH)).toHaveLength(0);
      expect(marker()?.state).toBe("refused");
    });

    it("asks when the form goes away without a word", async () => {
      watch.mockReturnValue(formReading({ form: "none", filledHere: true }));
      await start();
      await load(formPage);
      await wait(1_000);
      expect(marker()?.state).toBe("unsure");
    });

    it("asks when nothing shows within the time", async () => {
      watch.mockReturnValue(formReading({ filledHere: true }));
      await start();
      await load(formPage);
      await wait(RESULT_MS + 2_000);
      expect(marker()?.state).toBe("unsure");
      expect(service.isRunning(7)).toBe(false);
    });

    it("reads the page the press led to", async () => {
      // The press took the page away before the fill's answer came back.
      fill.mockReturnValue(undefined);
      await start();
      await load(formPage);
      await wait(1_000);
      expect(service.isRunning(7)).toBe(true);
      read.mockReturnValue(
        formReading({ url: `${site}/done`, form: "none", changedMessage: true }),
      );
      await load(`${site}/done`);
      await wait(1_000);
      expect(readPasswordChangeMarker(item)).toBeNull();
      expect(service.status(cipherId)?.result).toBe("changed");
    });

    it("asks about a page after the press that says nothing either way", async () => {
      fill.mockReturnValue(undefined);
      await start();
      await load(formPage);
      await wait(1_000);
      read.mockReturnValue(formReading({ url: `${site}/account`, form: "signIn" }));
      await load(`${site}/account`);
      await wait(5_000);
      expect(marker()?.state).toBe("unsure");
    });

    it("never fills a page the press led to", async () => {
      fill.mockReturnValue(undefined);
      await start();
      await load(formPage);
      await wait(1_000);
      read.mockReturnValue(formReading({ errorMessage: true }));
      await load(formPage);
      await wait(1_000);
      expect(pageGot(PAGE_FILL)).toHaveLength(1);
      expect(marker()?.state).toBe("refused");
    });
  });

  describe("handing over", () => {
    it("fills without pressing for a CAPTCHA, saved first, and finishes when the person does", async () => {
      read.mockReturnValue(formReading({ captcha: true }));
      fill.mockReturnValue({
        url: formPage,
        filled: true,
        invalid: false,
        restInvalid: false,
        submitted: false,
      });
      watch.mockReturnValue(formReading({ filledHere: true, captcha: false }));
      await start();
      await load(formPage);
      await wait(1_000);
      expect(fill).toHaveBeenCalledWith(expect.objectContaining({ submit: false }));
      expect(log.indexOf("save")).toBeLessThan(log.indexOf(PAGE_FILL));
      expect(service.status(cipherId)?.note).toBe("handoverCaptcha");
      // Still watching long after the usual 30 seconds.
      await wait(RESULT_MS * 2);
      expect(service.isRunning(7)).toBe(true);

      watch.mockReturnValue(formReading({ filledHere: true, changedMessage: true }));
      await wait(30_000);
      expect(readPasswordChangeMarker(item)).toBeNull();
      expect(service.status(cipherId)?.result).toBe("changed");
    });

    it("hands over for a code the site asks for after the press", async () => {
      watch.mockReturnValueOnce(formReading({ filledHere: true, codeField: true }));
      watch.mockReturnValue(formReading({ filledHere: true }));
      await start();
      await load(formPage);
      await wait(1_000);
      expect(service.status(cipherId)?.note).toBe("handoverCode");
      expect(service.isRunning(7)).toBe(true);
      expect(marker()?.state).toBe("pending");
    });

    it("hands over a form whose button it can't be sure of", async () => {
      read.mockReturnValue(formReading({ submitButton: false }));
      fill.mockReturnValue({
        url: formPage,
        filled: true,
        invalid: false,
        restInvalid: false,
        submitted: false,
      });
      watch.mockReturnValue(formReading({ filledHere: true }));
      await start();
      await load(formPage);
      await wait(1_000);
      expect(fill).toHaveBeenCalledWith(expect.objectContaining({ submit: false }));
      expect(service.status(cipherId)?.note).toBe("handoverButton");
    });

    it("stops, changing nothing, at a form without a current password, or more than one form", async () => {
      read.mockReturnValue(formReading({ form: "noCurrent" }));
      await start();
      await load(formPage);
      await wait(1_000);
      expect(save).not.toHaveBeenCalled();
      expect(service.status(cipherId)?.note).toBe("stopped.noCurrent");

      read.mockReturnValue(formReading({ form: "ambiguous" }));
      await start();
      await load(formPage);
      await wait(1_000);
      expect(save).not.toHaveBeenCalled();
      expect(service.status(cipherId)?.note).toBe("stopped.ambiguous");
    });

    it("waits at a sign-in page for the change-password form", async () => {
      read.mockReturnValue(formReading({ form: "signIn" }));
      await start();
      await load(`${site}/login`);
      await wait(1_000);
      expect(service.status(cipherId)?.note).toBe("signIn");
      expect(save).not.toHaveBeenCalled();
      read.mockReturnValue(formReading());
      await load(formPage);
      await wait(1_000);
      expect(save).toHaveBeenCalled();
    });

    it("gives up waiting for a form after its time, changing nothing", async () => {
      read.mockReturnValue(formReading({ form: "none" }));
      await start();
      await load(`${site}/not-found`);
      await wait(15_000);
      expect(service.status(cipherId)?.note).toBe("noForm");
      await wait(FIND_FORM_MS);
      expect(service.isRunning(7)).toBe(false);
      expect(service.status(cipherId)?.note).toBe("stopped.timeout");
      expect(save).not.toHaveBeenCalled();
    });

    it("presses a recipe's step when the page shows it, then looks again", async () => {
      read.mockReturnValueOnce(formReading({ form: "none", stepReady: true }));
      read.mockReturnValue(formReading());
      await start();
      await load(`${site}/settings`);
      await wait(2_000);
      expect(pageGot(PAGE_STEP)).toHaveLength(1);
      expect(pageGot(PAGE_FILL)).toHaveLength(1);
    });
  });

  describe("From the web vault, a list at a time", () => {
    /** The web vault's tab, as the page script's messages come from it. */
    const fromVault = (more: Partial<chrome.runtime.MessageSender> = {}) =>
      ({
        id: chrome.runtime.id,
        tab: { id: 3, windowId: 1 } as chrome.tabs.Tab,
        frameId: 0,
        url: `${webVault}/#/organizations/org-1/members`,
        ...more,
      }) as chrome.runtime.MessageSender;

    const handOff = (ids = [cipherId, cipherB, cipherC], sender = fromVault(), picked = cipherId) =>
      service.handOff({ requestId: "req-1", cipherId: picked, list: "offboarding", ids }, sender);

    /** The list page's Change password, for the login it offers. */
    const startNext = (id: string) => start({ cipherId: id, repromptPassed: false, walk: true });

    const nextLine = (left: number) =>
      `keykeeperPasswordChangeNoteNext ${left} keykeeperProductName`;

    beforeEach(() => {
      others = [otherItem(cipherB, "Second login"), otherItem(cipherC, "Third login")];
    });

    it("takes a hand-off only from the top frame of the unlocked account's web vault, and starts nothing", async () => {
      expect(
        await handOff(undefined, fromVault({ url: "https://vault.elsewhere.test/#/vault" })),
      ).toEqual({ handedOver: false, reason: "otherAccount" });
      expect(await handOff(undefined, fromVault({ frameId: 2 }))).toEqual({
        handedOver: false,
        reason: "notAllowed",
      });
      // Never from an extension page, nor one whose address the page made up.
      expect(await handOff(undefined, popup)).toEqual({ handedOver: false, reason: "notAllowed" });
      expect(
        await handOff(undefined, fromVault({ url: chrome.runtime.getURL("popup/index.html") })),
      ).toEqual({ handedOver: false, reason: "notAllowed" });
      expect(
        await service.handOff(
          { requestId: "<x>", cipherId, list: "offboarding", ids: [cipherId] },
          fromVault(),
        ),
      ).toEqual({ handedOver: false, reason: "notAllowed" });
      expect(openWalkPage).not.toHaveBeenCalled();

      expect(await handOff()).toEqual({ handedOver: true });
      // It opens the list page beside the web vault's window, and the toolbar button points at it.
      expect(openWalkPage).toHaveBeenCalledWith(1);
      expect(showWalkInToolbar).toHaveBeenLastCalledWith(true);
      // Nothing started: no tab, no save.
      expect(BrowserApi.createNewTab).not.toHaveBeenCalled();
      expect(save).not.toHaveBeenCalled();
      expect(service.walkState(popup)).toEqual({
        list: "offboarding",
        rows: [
          { cipherId, result: null },
          { cipherId: cipherB, result: null },
          { cipherId: cipherC, result: null },
        ],
        next: cipherId,
        running: null,
      });
      // Only the extension's own pages read the list.
      expect(service.walkState(fromVault())).toBeNull();
    });

    it("refuses while locked, for another account's login, one rule 6 refuses, and while a change runs", async () => {
      status$.next(AuthenticationStatus.Locked);
      expect(await handOff()).toEqual({ handedOver: false, reason: "locked" });
      status$.next(AuthenticationStatus.Unlocked);

      expect(await handOff([], fromVault(), "1b9b2c1e-0000-4000-8000-0000000000ff")).toEqual({
        handedOver: false,
        reason: "otherAccount",
      });

      item.viewPassword = false;
      expect(await handOff()).toEqual({ handedOver: false, reason: "notAllowed" });
      item = accountItem();

      await start();
      expect(await handOff()).toEqual({ handedOver: false, reason: "running" });
      expect(openWalkPage).not.toHaveBeenCalled();
    });

    it("keeps the list to the account's logins the person may change, in the web vault's order", async () => {
      others[0].edit = false;
      expect(
        await handOff([cipherC, "1b9b2c1e-0000-4000-8000-0000000000ff", cipherId, cipherB]),
      ).toEqual({ handedOver: true });
      expect(service.walkState(popup)?.rows.map((r) => r.cipherId)).toEqual([cipherC, cipherId]);
      // The login picked in the web vault comes first, wherever it is on the list.
      expect(service.walkState(popup)?.next).toBe(cipherId);
    });

    it("starts only the login the list offers, from the list page, and the note then points to the next one without a name", async () => {
      await handOff();
      expect(await startNext(cipherB)).toEqual({ started: false, reason: "notAllowed" });
      expect(await startNext(cipherId)).toEqual({ started: true });
      // While it runs, the list waits: no next one can start.
      expect(await startNext(cipherB)).toEqual({ started: false, reason: "running" });
      expect(service.walkState(popup)?.running).toMatchObject({ cipherId, handedOver: false });

      await load(formPage);
      await wait(1_000);
      expect(service.status(cipherId)).toMatchObject({ result: "changed", next: nextLine(2) });
      const notes = pageGot(PAGE_NOTE).map(([, m]) => m as { text: string; next?: string });
      expect(notes.at(-1)).toMatchObject({ next: nextLine(2) });
      for (const note of notes) {
        expect(JSON.stringify(note)).not.toMatch(/Second login|Third login/);
      }
      expect(service.walkState(popup)).toMatchObject({
        rows: [
          { cipherId, result: "changed" },
          { cipherId: cipherB, result: null },
          { cipherId: cipherC, result: null },
        ],
        next: cipherB,
        running: null,
      });
    });

    it("goes on from a hand-over: that change ends as can't tell, and the next one starts", async () => {
      read.mockReturnValue(formReading({ captcha: true }));
      fill.mockReturnValue({
        url: formPage,
        filled: true,
        invalid: false,
        restInvalid: false,
        submitted: false,
      });
      watch.mockReturnValue(formReading({ filledHere: true }));
      await handOff();
      await startNext(cipherId);
      await load(formPage);
      await wait(1_000);
      expect(service.status(cipherId)).toMatchObject({
        note: "handoverCaptcha",
        next: nextLine(2),
      });
      expect(service.walkState(popup)?.running).toMatchObject({ cipherId, handedOver: true });

      read.mockReturnValue(formReading());
      fill.mockReturnValue({
        url: formPage,
        filled: true,
        invalid: false,
        restInvalid: false,
        submitted: true,
      });
      watch.mockReturnValue(formReading({ filledHere: true, changedMessage: true }));
      expect(await startNext(cipherB)).toEqual({ started: true });
      // The first one asks "Did the new password work?", with both passwords kept.
      expect(marker()?.state).toBe("unsure");
      expect(item.passwordHistory[0].password).toBe(OLD);
      expect(service.walkState(popup)?.rows[0]).toEqual({ cipherId, result: "unsure" });

      await load(formPage);
      await wait(1_000);
      expect(service.status(cipherB)).toMatchObject({ result: "changed", next: nextLine(1) });
      expect(others[0].login.password).toBe(generated);
      expect(BrowserApi.createNewTab).toHaveBeenCalledTimes(2);
    });

    it("a change started anywhere else doesn't go on from a hand-over", async () => {
      read.mockReturnValue(formReading({ captcha: true }));
      fill.mockReturnValue({
        url: formPage,
        filled: true,
        invalid: false,
        restInvalid: false,
        submitted: false,
      });
      watch.mockReturnValue(formReading({ filledHere: true }));
      await start();
      await load(formPage);
      await wait(1_000);
      expect(service.status(cipherId)?.note).toBe("handoverCaptcha");
      // A list handed over meanwhile is taken, but its first login waits for the change running.
      expect(await handOff([cipherB, cipherC], fromVault(), cipherB)).toEqual({ handedOver: true });
      expect(await startNext(cipherB)).toEqual({ started: false, reason: "running" });
      expect(service.isRunning(7)).toBe(true);
      expect(marker()?.state).toBe("pending");
    });

    it("skips the login it offers, and the end of the list points the toolbar back at the items", async () => {
      await handOff([cipherId, cipherB]);
      expect(await service.skip({ cipherId: cipherB }, popup)).toBe(false);
      expect(await service.skip({ cipherId }, fromVault())).toBe(false);

      expect(await service.skip({ cipherId }, popup)).toBe(true);
      expect(service.walkState(popup)).toMatchObject({
        rows: [
          { cipherId, result: "skipped" },
          { cipherId: cipherB, result: null },
        ],
        next: cipherB,
      });
      expect(showWalkInToolbar).toHaveBeenLastCalledWith(true);

      expect(await service.skip({ cipherId: cipherB }, popup)).toBe(true);
      expect(service.walkState(popup)?.next).toBeNull();
      expect(showWalkInToolbar).toHaveBeenLastCalledWith(false);
    });

    it("the last login's note offers no next one", async () => {
      await handOff([cipherId]);
      await startNext(cipherId);
      // Started: the toolbar button opens the items again.
      expect(showWalkInToolbar).toHaveBeenLastCalledWith(false);
      await load(formPage);
      await wait(1_000);
      expect(service.status(cipherId)?.result).toBe("changed");
      expect(service.status(cipherId)?.next).toBeUndefined();
      expect(pageGot(PAGE_NOTE).at(-1)?.[1]).toMatchObject({ next: null });
    });

    it("forgets the list when the list page is done with it", async () => {
      await handOff();
      expect(await service.endWalk(fromVault())).toBe(false);
      expect(service.walkState(popup)).not.toBeNull();
      expect(await service.endWalk(popup)).toBe(true);
      expect(service.walkState(popup)).toBeNull();
      expect(showWalkInToolbar).toHaveBeenLastCalledWith(false);
      expect(await startNext(cipherId)).toEqual({ started: false, reason: "notAllowed" });
    });

    it("tells the web vault how its logins went, only for the ids it asks about", async () => {
      await handOff();
      await startNext(cipherId);
      await load(formPage);
      await wait(1_000);
      const ask = { requestId: "req-2", ids: [cipherId, cipherB] };
      expect(await service.resultsFor(ask, fromVault())).toEqual({
        results: { [cipherId]: "changed" },
      });
      expect(await service.resultsFor({ ...ask, ids: [cipherB] }, fromVault())).toEqual({
        results: {},
      });
      // Not to any other page, nor to a request that isn't clean.
      expect(
        await service.resultsFor(ask, fromVault({ url: "https://vault.elsewhere.test/" })),
      ).toBeNull();
      expect(await service.resultsFor(ask, popup)).toBeNull();
      expect(await service.resultsFor({ requestId: "req-2", ids: "all" }, fromVault())).toBeNull();
    });

    it("forgets the list and its results on locking, and on switching accounts", async () => {
      await handOff();
      await startNext(cipherId);
      await load(formPage);
      await wait(1_000);

      status$.next(AuthenticationStatus.Locked);
      expect(service.walkState(popup)).toBeNull();
      expect(showWalkInToolbar).toHaveBeenLastCalledWith(false);
      status$.next(AuthenticationStatus.Unlocked);
      expect(
        await service.resultsFor({ requestId: "req-3", ids: [cipherId] }, fromVault()),
      ).toEqual({ results: {} });

      await handOff();
      activeAccount$.next({ id: "user-2" as UserId });
      expect(service.walkState(popup)).toBeNull();
    });
  });

  describe("Change several", () => {
    const cipherD = "1b9b2c1e-0000-4000-8000-000000000004";

    const startBatch = async (ids: string[], sender = popup, verified = true) => {
      const answer = await service.startBatch({ ids, verified }, sender);
      await wait(0);
      return answer;
    };

    const batch = () => service.batchState(popup);
    const row = (id: string) => batch()?.rows.find((r) => r.cipherId === id);

    /** The person (or the test) brings a tab of the batch's window to the front. */
    const bringToFront = async (tabId: number) => {
      for (const tab of tabs.values()) {
        tab.active = tab.id === tabId;
      }
      listener(chrome.tabs.onActivated)({ tabId, windowId: 9 });
      await wait(0);
    };

    /** What a page with nothing but a CAPTCHA reads as. */
    const captchaPage = () => formReading({ form: "none", captcha: true });

    beforeEach(() => {
      others = [
        otherItem(cipherB, "Second login"),
        otherItem(cipherC, "Third login"),
        otherItem(cipherD, "Fourth login"),
      ];
    });

    it("starts only from the extension's own pages, with the master password just entered, for an account that has one, at most 50, and not while a change runs", async () => {
      const contentScript = { tab: { id: 3 }, frameId: 0, url: site } as chrome.runtime.MessageSender;
      expect(await startBatch([cipherId], contentScript)).toEqual({
        started: false,
        reason: "notAllowed",
      });
      expect(await startBatch([cipherId], popup, false)).toEqual({
        started: false,
        reason: "verify",
      });
      const many = Array.from({ length: 51 }, (_, i) => `1b9b2c1e-0000-4000-8000-${String(i).padStart(12, "0")}`);
      expect(await startBatch(many)).toEqual({ started: false, reason: "tooMany" });
      hasMasterPassword = false;
      expect(await startBatch([cipherId])).toEqual({ started: false, reason: "noMasterPassword" });
      hasMasterPassword = true;
      status$.next(AuthenticationStatus.Locked);
      expect(await startBatch([cipherId])).toEqual({ started: false, reason: "locked" });
      status$.next(AuthenticationStatus.Unlocked);
      item.edit = false;
      expect(await startBatch([cipherId])).toEqual({ started: false, reason: "notAllowed" });
      item = accountItem();
      await start();
      expect(await startBatch([cipherB])).toEqual({ started: false, reason: "running" });
      expect(openBatchWindow).not.toHaveBeenCalled();
      expect(readBatchRequest({ ids: "all", verified: true })).toBeNull();
      expect(readBatchRequest({ ids: [], verified: true })).toBeNull();
    });

    it("opens a window of its own, and goes one site at a time, each in a new tab there, closed once its result is in", async () => {
      expect(await startBatch([cipherId, cipherB, cipherC])).toEqual({ started: true });
      expect(openBatchWindow).toHaveBeenCalledTimes(1);
      // One site at a time: only the first is open.
      expect(openTabIn).toHaveBeenCalledTimes(1);
      expect(openTabIn).toHaveBeenLastCalledWith(9, wellKnown);
      expect(BrowserApi.createNewTab).not.toHaveBeenCalled();
      // Nothing else starts while it runs.
      expect(await start({ cipherId: cipherD, repromptPassed: true })).toEqual({
        started: false,
        reason: "running",
      });

      for (const [tabId, id] of [
        [11, cipherId],
        [12, cipherB],
        [13, cipherC],
      ] as const) {
        expect(service.isRunning(tabId)).toBe(true);
        await load(formPage, tabId);
        await wait(1_000);
        expect(row(id)).toEqual({ cipherId: id, result: "changed", reason: null });
        expect(closeTab).toHaveBeenCalledWith(tabId);
      }
      expect(openTabIn).toHaveBeenCalledTimes(3);
      // Each saved its new password before its site was touched.
      expect(log.filter((l) => l === "save" || l === PAGE_FILL).slice(0, 2)).toEqual([
        "save",
        PAGE_FILL,
      ]);
      expect(batch()).toMatchObject({ done: true, stopped: false });
      // The end: its page in front, and the totals in a notification, without names or sites.
      expect(showTab).toHaveBeenCalledWith(90);
      expect(notify).toHaveBeenLastCalledWith(
        BATCH_NOTIFICATION,
        "keykeeperChangeSeveralTitle",
        "keykeeperChangeSeveralNotifyDone 3 0",
      );
    });

    it("leaves a site that needs the person open for them, says how many in a notification, and goes on; that site carries on when they finish", async () => {
      read.mockImplementation((tabId) => (tabId === 11 ? captchaPage() : formReading()));
      await startBatch([cipherId, cipherB]);
      await load(formPage, 11);
      await wait(1_000);
      expect(row(cipherId)).toEqual({
        cipherId,
        result: "waiting",
        reason: "keykeeperChangeSeveralNeedCaptcha",
      });
      expect(notify).toHaveBeenCalledWith(
        BATCH_NOTIFICATION,
        "keykeeperChangeSeveralTitle",
        "keykeeperChangeSeveralNotifyWaiting 1 keykeeperProductName",
      );
      // It moved on: the next site is open in front, and the first stays open, still watched.
      expect(openTabIn).toHaveBeenCalledTimes(2);
      expect(closeTab).not.toHaveBeenCalledWith(11);
      expect(service.isRunning(11)).toBe(true);
      await load(formPage, 12);
      await wait(1_000);
      expect(row(cipherB)?.result).toBe("changed");
      expect(notify).toHaveBeenLastCalledWith(
        BATCH_NOTIFICATION,
        "keykeeperChangeSeveralTitle",
        "keykeeperChangeSeveralNotifyDone 1 1",
      );

      // The person proves they're not a robot; the change carries on in that tab.
      read.mockImplementation(() => formReading());
      await bringToFront(11);
      await wait(3_000);
      expect(row(cipherId)?.result).toBe("changed");
      expect(item.login.password).toBe(generated);
      // A tab the person worked in stays open.
      expect(closeTab).not.toHaveBeenCalledWith(11);
    });

    it("three hand-overs in a row slow nothing down, and the page groups them by what the person has to do", async () => {
      read.mockImplementation((tabId) =>
        tabId === 11
          ? captchaPage()
          : tabId === 12
            ? formReading({ form: "none", codeField: true, asks: "sms" })
            : tabId === 13
              ? formReading({ form: "none", asks: "push" })
              : formReading(),
      );
      await startBatch([cipherId, cipherB, cipherC, cipherD]);
      for (const tabId of [11, 12, 13]) {
        await load(formPage, tabId);
        await wait(1_000);
      }
      expect(openTabIn).toHaveBeenCalledTimes(4);
      await load(formPage, 14);
      await wait(1_000);
      expect(row(cipherD)?.result).toBe("changed");
      expect(batch()?.rows.map((r) => [r.result, r.reason])).toEqual([
        ["waiting", "keykeeperChangeSeveralNeedCaptcha"],
        ["waiting", "keykeeperChangeSeveralNeedSms"],
        ["waiting", "keykeeperChangeSeveralNeedApprove"],
        ["changed", null],
      ]);
      expect(notify).toHaveBeenCalledWith(
        BATCH_NOTIFICATION,
        "keykeeperChangeSeveralTitle",
        "keykeeperChangeSeveralNotifyWaiting 3 keykeeperProductName",
      );
      // Each one's note names what the site wants.
      const notes = pageGot(PAGE_NOTE).map(([tabId, m]) => [tabId, (m as { text: string }).text]);
      expect(notes).toContainEqual([12, "keykeeperPasswordChangeHandoverSms accounts.example.test"]);
      expect(notes).toContainEqual([13, "keykeeperPasswordChangeHandoverPush accounts.example.test"]);
    });

    it("skips a site it can't do, with the reason", async () => {
      read.mockImplementation((tabId) =>
        tabId === 11 ? formReading({ form: "noCurrent" }) : formReading(),
      );
      await startBatch([cipherId, cipherB]);
      await load(formPage, 11);
      await wait(1_000);
      expect(row(cipherId)).toEqual({
        cipherId,
        result: "skipped",
        reason: "keykeeperPasswordChangeStoppedNoCurrent",
      });
      expect(save).not.toHaveBeenCalled();
      expect(closeTab).toHaveBeenCalledWith(11);
      expect(openTabIn).toHaveBeenCalledTimes(2);
    });

    it("enters the current authenticator code from the item's key where the page asks for one, once a page, and hands over without a key", async () => {
      item.login.totp = "JBSWY3DPEHPK3PXP";
      read.mockImplementation((tabId) =>
        tabId === 11 && enterCode.mock.calls.length === 0
          ? formReading({ form: "none", codeField: true, authenticatorCode: true })
          : tabId === 12
            ? formReading({ form: "none", codeField: true, authenticatorCode: true })
            : formReading(),
      );
      await startBatch([cipherId, cipherB]);
      await load(formPage, 11);
      await wait(1_000);
      expect(enterCode).toHaveBeenCalledWith(
        expect.objectContaining({ command: PAGE_CODE, url: formPage, code: "123456" }),
      );
      await wait(4_000);
      expect(row(cipherId)?.result).toBe("changed");

      // The second login has no authenticator key: the person enters the code.
      await load(formPage, 12);
      await wait(1_000);
      expect(enterCode).toHaveBeenCalledTimes(1);
      expect(row(cipherB)).toEqual({
        cipherId: cipherB,
        result: "waiting",
        reason: "keykeeperChangeSeveralNeedCode",
      });
    });

    it("signs in with the item's own username and password, or gives the password asked for again, then carries on", async () => {
      read.mockImplementation((tabId) =>
        signIn.mock.calls.length === 0 && tabId === 11
          ? formReading({ form: "signIn" })
          : signIn.mock.calls.length === 1 && tabId === 12
            ? formReading({ form: "none", reauth: true })
            : formReading(),
      );
      await startBatch([cipherId, cipherB]);
      await load(`${site}/login`, 11);
      await wait(1_000);
      expect(signIn).toHaveBeenLastCalledWith(
        expect.objectContaining({ command: PAGE_SIGN_IN, username: "alice", password: OLD }),
      );
      await load(formPage, 11);
      await wait(1_000);
      expect(row(cipherId)?.result).toBe("changed");

      await load(`${site}/confirm`, 12);
      await wait(1_000);
      expect(signIn).toHaveBeenLastCalledWith(
        expect.objectContaining({ command: PAGE_SIGN_IN, username: null, password: OLD }),
      );
      await load(formPage, 12);
      await wait(1_000);
      expect(row(cipherB)?.result).toBe("changed");
    });

    it("never signs in again on a page that shows an error: the person signs in", async () => {
      read.mockImplementation(() => formReading({ form: "signIn", errorMessage: true }));
      await startBatch([cipherId]);
      await load(`${site}/login`, 11);
      await wait(1_000);
      expect(signIn).not.toHaveBeenCalled();
      expect(row(cipherId)).toEqual({
        cipherId,
        result: "waiting",
        reason: "keykeeperChangeSeveralNeedSignIn",
      });
    });

    it("stops for good where the site says too many attempts, a locked account, or suspicious activity, or shows a new CAPTCHA after a press", async () => {
      read.mockImplementation((tabId) =>
        tabId === 11 ? formReading({ form: "none", stopSign: "tooMany" }) : formReading(),
      );
      watch.mockImplementation(() => formReading({ filledHere: true, captcha: true }));
      await startBatch([cipherId, cipherB]);
      await load(formPage, 11);
      await wait(1_000);
      expect(row(cipherId)).toEqual({
        cipherId,
        result: "blocked",
        reason: "keykeeperPasswordChangeBlockedTooMany",
      });
      // Its tab stays open, to see what the site said; nothing was saved.
      expect(closeTab).not.toHaveBeenCalledWith(11);
      expect(save).not.toHaveBeenCalled();

      // The second: saved, pressed, and then a CAPTCHA: stopped, and the item asks.
      await load(formPage, 12);
      await wait(1_000);
      expect(row(cipherB)).toEqual({
        cipherId: cipherB,
        result: "blocked",
        reason: "keykeeperPasswordChangeBlockedNewCaptcha",
      });
      const second = others.find((o) => o.id === cipherB)!;
      expect(unfinishedPasswordChange(second)?.state).toBe("unsure");
      expect(second.passwordHistory[0].password).toBe(OLD);
    });

    it("stops at once when its window closes: nothing more starts, and a saved item asks", async () => {
      read.mockImplementation((tabId) => (tabId === 11 ? formReading({ captcha: true }) : formReading()));
      fill.mockReturnValue({
        url: formPage,
        filled: true,
        invalid: false,
        restInvalid: false,
        submitted: false,
      });
      watch.mockReturnValue(formReading({ filledHere: true }));
      await startBatch([cipherId, cipherB, cipherC]);
      await load(formPage, 11);
      await wait(1_000);
      // The first handed over after its save; the second is open.
      expect(row(cipherId)?.result).toBe("waiting");
      expect(openTabIn).toHaveBeenCalledTimes(2);

      listener(chrome.windows.onRemoved)(9);
      await wait(0);
      expect(service.isRunning(11)).toBe(false);
      expect(service.isRunning(12)).toBe(false);
      expect(batch()).toMatchObject({ stopped: true, done: true });
      expect(row(cipherId)?.result).toBe("unsure");
      expect(marker()?.state).toBe("unsure");
      expect(row(cipherB)).toMatchObject({ result: "skipped" });
      expect(row(cipherC)).toEqual({
        cipherId: cipherC,
        result: "skipped",
        reason: "keykeeperChangeSeveralNotStarted",
      });
      await wait(5_000);
      expect(openTabIn).toHaveBeenCalledTimes(2);
    });

    it("stops at once on Stop, and on locking, which forgets it", async () => {
      await startBatch([cipherId, cipherB]);
      expect(await service.stopBatchFrom({ tab: { id: 3 }, frameId: 0, url: site } as chrome.runtime.MessageSender)).toBe(false);
      expect(await service.stopBatchFrom(popup)).toBe(true);
      expect(batch()).toMatchObject({ stopped: true });
      expect(service.isRunning(11)).toBe(false);

      openTabIn.mockClear();
      await startBatch([cipherB]);
      expect(openTabIn).toHaveBeenCalledTimes(1);
      status$.next(AuthenticationStatus.Locked);
      await wait(0);
      expect(service.isRunning(12)).toBe(false);
      expect(batch()).toBeNull();
    });

    it("waits while its window is minimized", async () => {
      windowShown.mockResolvedValue(false);
      await startBatch([cipherId]);
      await load(formPage, 11);
      await wait(5_000);
      expect(pageGot(PAGE_READ)).toHaveLength(0);
      windowShown.mockResolvedValue(true);
      await wait(3_000);
      expect(row(cipherId)?.result).toBe("changed");
    });

    it("keeps each single change's rules: the organization's setting, checked again before the save, and its event", async () => {
      item.organizationId = "org-1";
      allowed["org-1"] = true;
      others[0].organizationId = "org-1";
      await startBatch([cipherId, cipherB]);
      await load(formPage, 11);
      await wait(1_000);
      expect(collectEvent).toHaveBeenCalledWith(1192, cipherId, "org-1");
      allowed["org-1"] = false;
      await load(formPage, 12);
      await wait(1_000);
      expect(row(cipherB)).toMatchObject({ result: "skipped" });
      expect(collectEvent).toHaveBeenCalledTimes(1);
    });
  });
});
