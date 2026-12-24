import { mock, MockProxy } from "jest-mock-extended";
import { of } from "rxjs";

import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { AuthService } from "@bitwarden/common/auth/abstractions/auth.service";
import { TokenService } from "@bitwarden/common/auth/abstractions/token.service";
import { AuthenticationStatus } from "@bitwarden/common/auth/enums/authentication-status";
import { EnvironmentService } from "@bitwarden/common/platform/abstractions/environment.service";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { LogService } from "@bitwarden/common/platform/abstractions/log.service";
import { PlatformUtilsService } from "@bitwarden/common/platform/abstractions/platform-utils.service";
import { ActionsService } from "@bitwarden/common/platform/actions/actions-service";
import {
  ButtonLocation,
  SystemNotificationsService,
} from "@bitwarden/common/platform/system-notifications/system-notifications.service";
import {
  FakeAccountService,
  FakeStateProvider,
  mockAccountInfoWith,
  mockAccountServiceWith,
} from "@bitwarden/common/spec";
import { UserId } from "@bitwarden/common/types/guid";

import * as brandMessages from "../../../../brand/messages.en.json";
import { BrowserApi } from "../platform/browser/browser-api";

import {
  KEYKEEPER_RECOVERY_BACKGROUND_MS,
  KEYKEEPER_RECOVERY_NOTIFICATION_TAG,
  KeykeeperRecoveryNoticesBackground,
} from "./recovery-notices.background";

type BrandEntry = { message: string };
const MESSAGES = brandMessages as unknown as Record<string, BrandEntry>;

function translate(key: string): string {
  return MESSAGES[key]?.message ?? key;
}

const USER_ID = "user-1" as UserId;

const flushMicrotasks = async () => {
  for (let i = 0; i < 30; i++) {
    await Promise.resolve();
  }
};

describe("KeykeeperRecoveryNoticesBackground", () => {
  let apiService: MockProxy<ApiService>;
  let accountService: FakeAccountService;
  let authService: MockProxy<AuthService>;
  let tokenService: MockProxy<TokenService>;
  let platformUtilsService: MockProxy<PlatformUtilsService>;
  let systemNotificationsService: MockProxy<SystemNotificationsService>;
  let actionsService: MockProxy<ActionsService>;
  let stateProvider: FakeStateProvider;
  let background: KeykeeperRecoveryNoticesBackground;

  beforeEach(() => {
    jest.useFakeTimers();
    apiService = mock<ApiService>();
    accountService = mockAccountServiceWith(USER_ID);
    authService = mock<AuthService>();
    authService.getAuthStatus.mockResolvedValue(AuthenticationStatus.Locked);
    tokenService = mock<TokenService>();
    tokenService.getAccessToken.mockResolvedValue("access-token");
    tokenService.getRefreshToken.mockResolvedValue("refresh-token");
    platformUtilsService = mock<PlatformUtilsService>();
    platformUtilsService.isPopupOpen.mockResolvedValue(false);
    systemNotificationsService = mock<SystemNotificationsService>();
    systemNotificationsService.create.mockResolvedValue("notif-id");
    systemNotificationsService.clear.mockResolvedValue(undefined);
    actionsService = mock<ActionsService>();
    actionsService.openPopup.mockResolvedValue(undefined);
    stateProvider = new FakeStateProvider(accountService);

    const environmentService = {
      environment$: of({ getWebVaultUrl: () => "https://vault.example.test" }),
    } as unknown as EnvironmentService;

    background = new KeykeeperRecoveryNoticesBackground(
      apiService,
      accountService,
      authService,
      tokenService,
      platformUtilsService,
      systemNotificationsService,
      actionsService,
      environmentService,
      stateProvider,
      { t: translate } as unknown as I18nService,
      mock<LogService>(),
    );
  });

  afterEach(() => {
    background.destroy();
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  it("asks every 60 seconds while locked or popup closed, raises at most one OS notification per request, and skips thisDevice", async () => {
    apiService.send.mockResolvedValue({
      data: [
        {
          id: "req-own",
          kind: "code",
          stage: "waiting",
          device: "This extension",
          thisDevice: true,
          endsAt: "2026-12-25T10:42:00.000000Z",
          mayCancel: true,
        },
        {
          id: "req-1",
          kind: "code",
          stage: "waiting",
          device: "An app on Android",
          thisDevice: false,
          endsAt: "2026-12-25T10:42:00.000000Z",
          mayCancel: true,
        },
      ],
      recent: [],
      notice: null,
      locationSource: null,
    });

    background.init();

    // First 60-second tick while locked
    jest.advanceTimersByTime(KEYKEEPER_RECOVERY_BACKGROUND_MS);
    await flushMicrotasks();

    expect(apiService.send).toHaveBeenCalledTimes(1);
    expect(apiService.send).toHaveBeenCalledWith(
      "GET",
      "/keykeeper/recovery/waiting",
      null,
      USER_ID,
      true,
    );
    expect(systemNotificationsService.create).toHaveBeenCalledTimes(1);
    expect(systemNotificationsService.create).toHaveBeenCalledWith({
      id: `${KEYKEEPER_RECOVERY_NOTIFICATION_TAG}_req-1`,
      title: "PassBundle",
      body: "Someone is getting back into your PassBundle account. Open PassBundle to review it.",
      buttons: [],
    });

    // Second 60-second tick with the same request: asks again, but raises no second OS notification
    jest.advanceTimersByTime(KEYKEEPER_RECOVERY_BACKGROUND_MS);
    await flushMicrotasks();

    expect(apiService.send).toHaveBeenCalledTimes(2);
    expect(systemNotificationsService.create).toHaveBeenCalledTimes(1);

    // Also asks when unlocked if the popup is closed, and notifies for a new request
    authService.getAuthStatus.mockResolvedValue(AuthenticationStatus.Unlocked);
    platformUtilsService.isPopupOpen.mockResolvedValue(false);
    apiService.send.mockResolvedValue({
      data: [
        {
          id: "req-1",
          kind: "code",
          stage: "waiting",
          device: "An app on Android",
          thisDevice: false,
          endsAt: "2026-12-25T10:42:00.000000Z",
          mayCancel: true,
        },
        {
          id: "req-2",
          kind: "second-step",
          stage: "waiting",
          device: "CLI on Linux",
          thisDevice: false,
          endsAt: "2026-12-25T10:42:00.000000Z",
          mayCancel: true,
        },
      ],
      recent: [],
    });

    jest.advanceTimersByTime(KEYKEEPER_RECOVERY_BACKGROUND_MS);
    await flushMicrotasks();

    expect(apiService.send).toHaveBeenCalledTimes(3);
    expect(systemNotificationsService.create).toHaveBeenCalledTimes(2);
    expect(systemNotificationsService.create).toHaveBeenLastCalledWith({
      id: `${KEYKEEPER_RECOVERY_NOTIFICATION_TAG}_req-2`,
      title: "PassBundle",
      body: "Someone is getting back into your PassBundle account. Open PassBundle to review it.",
      buttons: [],
    });
  });

  it("skips polling while signed out, without tokens, or while unlocked with the popup open", async () => {
    authService.getAuthStatus.mockResolvedValue(AuthenticationStatus.LoggedOut);
    expect(await background.check()).toEqual([]);
    expect(apiService.send).not.toHaveBeenCalled();

    authService.getAuthStatus.mockResolvedValue(AuthenticationStatus.Locked);
    tokenService.getAccessToken.mockResolvedValue(null);
    tokenService.getRefreshToken.mockResolvedValue(null);
    expect(await background.check()).toEqual([]);
    expect(apiService.send).not.toHaveBeenCalled();

    tokenService.getAccessToken.mockResolvedValue("access-token");
    authService.getAuthStatus.mockResolvedValue(AuthenticationStatus.Unlocked);
    platformUtilsService.isPopupOpen.mockResolvedValue(true);
    expect(await background.check()).toEqual([]);
    expect(apiService.send).not.toHaveBeenCalled();
  });

  // Review RW-R10: a second signed-in account got no OS notification while
  // locked, since only the active one was asked.
  it("asks for every signed-in account with tokens, each with its own session, and keeps what it notified per account", async () => {
    const OTHER = "user-2" as UserId;
    const GONE = "user-3" as UserId;
    accountService.accountsSubject.next({
      [USER_ID]: mockAccountInfoWith({ email: "ana@example.test" }),
      [OTHER]: mockAccountInfoWith({ email: "bo@example.test" }),
      [GONE]: mockAccountInfoWith({ email: "cy@example.test" }),
    });
    // The active account is unlocked with the popup open: the popup shows its
    // prompt. The second is locked; the third has no tokens.
    authService.getAuthStatus.mockImplementation(async (userId) =>
      userId === USER_ID ? AuthenticationStatus.Unlocked : AuthenticationStatus.Locked,
    );
    platformUtilsService.isPopupOpen.mockResolvedValue(true);
    tokenService.getAccessToken.mockImplementation(async (userId) =>
      userId === GONE ? null : "access-token",
    );
    tokenService.getRefreshToken.mockImplementation(async (userId) =>
      userId === GONE ? null : "refresh-token",
    );
    apiService.send.mockImplementation(async (_method, _path, _body, who) => ({
      data: [
        {
          id: `req-for-${String(who)}`,
          kind: "code",
          stage: "waiting",
          device: "An app on Android",
          thisDevice: false,
          endsAt: "2026-12-25T10:42:00.000000Z",
          mayCancel: true,
        },
      ],
      recent: [],
    }));

    expect(await background.check()).toEqual([`req-for-${OTHER}`]);
    expect(apiService.send).toHaveBeenCalledTimes(1);
    expect(apiService.send).toHaveBeenCalledWith(
      "GET",
      "/keykeeper/recovery/waiting",
      null,
      OTHER,
      true,
    );

    // Asked again: nothing new for the second account; the active one, now
    // locked, gets its own.
    authService.getAuthStatus.mockResolvedValue(AuthenticationStatus.Locked);
    expect(await background.check()).toEqual([`req-for-${USER_ID}`]);
    expect(systemNotificationsService.create).toHaveBeenCalledTimes(2);
  });

  it("opens the popup when the OS notification is clicked, or falls back to the web vault", async () => {
    const createTabSpy = jest
      .spyOn(BrowserApi, "createNewTab")
      .mockResolvedValue({} as chrome.tabs.Tab);

    platformUtilsService.isPopupOpen.mockResolvedValue(true);
    await background.handleNotificationClicked({
      id: `${KEYKEEPER_RECOVERY_NOTIFICATION_TAG}_req-1`,
      buttonIdentifier: ButtonLocation.NotificationButton,
    });
    expect(systemNotificationsService.clear).toHaveBeenCalledWith({
      id: `${KEYKEEPER_RECOVERY_NOTIFICATION_TAG}_req-1`,
    });
    expect(actionsService.openPopup).toHaveBeenCalledTimes(1);
    expect(createTabSpy).not.toHaveBeenCalled();

    platformUtilsService.isPopupOpen.mockResolvedValue(false);
    await background.handleNotificationClicked({
      id: `${KEYKEEPER_RECOVERY_NOTIFICATION_TAG}_req-1`,
      buttonIdentifier: ButtonLocation.NotificationButton,
    });
    expect(createTabSpy).toHaveBeenCalledWith("https://vault.example.test");
  });
});
