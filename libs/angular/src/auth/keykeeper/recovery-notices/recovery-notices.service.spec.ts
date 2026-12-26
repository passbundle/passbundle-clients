import { TestBed } from "@angular/core/testing";
import { mock, MockProxy } from "jest-mock-extended";
import { BehaviorSubject, firstValueFrom, of, Subject } from "rxjs";

import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { AuthService } from "@bitwarden/common/auth/abstractions/auth.service";
import { AuthenticationStatus } from "@bitwarden/common/auth/enums/authentication-status";
import {
  KEYKEEPER_EMAIL_STOPPED,
  KEYKEEPER_EMAIL_STOPPED_TEXT,
  KEYKEEPER_PENDING_RECOVERED,
  keykeeperClearRememberedRecovered,
  KeykeeperRecovered,
  keykeeperRememberRecovered,
} from "@bitwarden/common/auth/keykeeper/recovery-waiting";
import { NotificationType } from "@bitwarden/common/enums";
import { ErrorResponse } from "@bitwarden/common/models/response/error.response";
import { NotificationResponse } from "@bitwarden/common/models/response/notification.response";
import { AppIdService } from "@bitwarden/common/platform/abstractions/app-id.service";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { LogService } from "@bitwarden/common/platform/abstractions/log.service";
import { MessageListener } from "@bitwarden/common/platform/messaging";
import { ServerNotificationsService } from "@bitwarden/common/platform/server-notifications";
import { GlobalStateProvider, StateProvider } from "@bitwarden/common/platform/state";
import {
  FakeAccountService,
  FakeStateProvider,
  mockAccountServiceWith,
} from "@bitwarden/common/spec";
import { UserId } from "@bitwarden/common/types/guid";
import { DialogService } from "@bitwarden/components";

import * as brandMessages from "../../../../../../brand/messages.en.json";

import {
  KEYKEEPER_RECOVERY_WAITING_MS,
  KeykeeperRecoveryNoticesActions,
  KeykeeperRecoveryNoticesService,
} from "./recovery-notices.service";
import {
  KeykeeperRecoveryPromptDialogComponent,
  KeykeeperRecoveryPromptDialogResult,
} from "./recovery-prompt-dialog.component";

type BrandEntry = { message: string; placeholders?: Record<string, { content: string }> };
const MESSAGES = brandMessages as unknown as Record<string, BrandEntry>;

function translate(key: string, ...args: string[]): string {
  const entry = MESSAGES[key];
  if (!entry) {
    return key;
  }
  let text = entry.message;
  for (const [name, placeholder] of Object.entries(entry.placeholders ?? {})) {
    const index = Number(placeholder.content.replace("$", "")) - 1;
    text = text.replace(new RegExp(`\\$${name.toUpperCase()}\\$`, "g"), args[index] ?? "");
  }
  return text;
}

const USER_ID = "user-ana" as UserId;
const THIS_APP_ID = "this-device-id";

function emptyWaitingResponse(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    data: [],
    recent: [],
    notice: null,
    locationSource: null,
    serverDate: "2026-12-22T11:00:00.000000Z",
    ...overrides,
  };
}

const flushMicrotasks = async () => {
  for (let i = 0; i < 40; i++) {
    await Promise.resolve();
  }
};

describe("KeykeeperRecoveryNoticesService", () => {
  let apiService: MockProxy<ApiService>;
  let accountService: FakeAccountService;
  let status$: BehaviorSubject<AuthenticationStatus>;
  let appIdService: MockProxy<AppIdService>;
  let stateProvider: FakeStateProvider;
  let dialogService: MockProxy<DialogService>;
  let messages$: Subject<Record<string, unknown>>;
  let notifications$: Subject<readonly [NotificationResponse, UserId]>;
  let actions: jest.Mocked<KeykeeperRecoveryNoticesActions>;
  let service: KeykeeperRecoveryNoticesService;
  let openDialogSpy: jest.SpyInstance;

  beforeEach(() => {
    jest.useFakeTimers();
    apiService = mock<ApiService>();
    apiService.send.mockResolvedValue(emptyWaitingResponse());

    accountService = mockAccountServiceWith(USER_ID, { email: "ana@example.test" });
    status$ = new BehaviorSubject<AuthenticationStatus>(AuthenticationStatus.Locked);
    const authService = mock<AuthService>();
    authService.activeAccountStatus$ = status$;

    appIdService = mock<AppIdService>();
    appIdService.getAppId.mockResolvedValue(THIS_APP_ID);

    stateProvider = new FakeStateProvider(accountService);
    dialogService = mock<DialogService>();
    messages$ = new Subject<Record<string, unknown>>();
    notifications$ = new Subject<readonly [NotificationResponse, UserId]>();

    actions = {
      makeNewRecoveryCode: jest.fn().mockResolvedValue(undefined),
      changeMasterPassword: jest.fn().mockResolvedValue(undefined),
      openSignInHistory: jest.fn().mockResolvedValue(undefined),
      changeEncryptionKey: jest.fn().mockResolvedValue(undefined),
    };

    openDialogSpy = jest.spyOn(KeykeeperRecoveryPromptDialogComponent, "open").mockReturnValue({
      closed: of({ outcome: "its-me" } as KeykeeperRecoveryPromptDialogResult),
    } as never);

    TestBed.configureTestingModule({
      providers: [
        KeykeeperRecoveryNoticesService,
        { provide: ApiService, useValue: apiService },
        { provide: AccountService, useValue: accountService },
        { provide: AuthService, useValue: authService },
        { provide: AppIdService, useValue: appIdService },
        { provide: StateProvider, useValue: stateProvider },
        { provide: GlobalStateProvider, useValue: stateProvider.global },
        { provide: DialogService, useValue: dialogService },
        { provide: I18nService, useValue: { t: translate, translationLocale: "en-GB" } },
        { provide: LogService, useValue: mock<LogService>() },
        { provide: MessageListener, useValue: { allMessages$: messages$.asObservable() } },
        {
          provide: ServerNotificationsService,
          useValue: { notifications$: notifications$.asObservable() },
        },
      ],
    });

    service = TestBed.inject(KeykeeperRecoveryNoticesService);
  });

  afterEach(() => {
    service.ngOnDestroy();
    keykeeperClearRememberedRecovered();
    jest.restoreAllMocks();
    jest.useRealTimers();
    TestBed.resetTestingModule();
  });

  it("says it has nothing to show once the first check is through, answered or not", async () => {
    let answer: (value: unknown) => void = () => {};
    apiService.send.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    service.start(actions);
    status$.next(AuthenticationStatus.Unlocked);
    await flushMicrotasks();
    expect(service.showing()).toBeNull();
    answer(emptyWaitingResponse());
    await flushMicrotasks();
    expect(service.showing()).toBe(false);

    // Locked: the next one unlocked is asked about anew.
    status$.next(AuthenticationStatus.Locked);
    expect(service.showing()).toBeNull();
    apiService.send.mockRejectedValueOnce(new Error("offline"));
    status$.next(AuthenticationStatus.Unlocked);
    await flushMicrotasks();
    expect(service.showing()).toBe(false);
  });

  it("knows before a request that's waiting is answered on screen", async () => {
    openDialogSpy.mockReturnValue({ closed: new Subject() } as never);
    apiService.send.mockResolvedValue(
      emptyWaitingResponse({
        notice: KEYKEEPER_EMAIL_STOPPED_TEXT,
        data: [
          {
            id: "r1",
            kind: "code",
            stage: "waiting",
            device: "Firefox",
            thisDevice: false,
            endsAt: "2026-12-25T10:42:00.000000Z",
            mayCancel: true,
          },
        ],
      }),
    );
    service.start(actions);
    status$.next(AuthenticationStatus.Unlocked);
    await flushMicrotasks();
    expect(openDialogSpy).toHaveBeenCalled();
    expect(service.showing()).toBe(true);
    service.dismissBanner("email-stopped");
    expect(service.showing()).toBe(false);
  });

  it("asks for the next account right away when the one before is still being answered", async () => {
    let answer: (value: unknown) => void = () => {};
    apiService.send.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    service.start(actions);
    status$.next(AuthenticationStatus.Unlocked);
    await flushMicrotasks();
    await accountService.addAccount(
      "user-ben" as UserId,
      {
        email: "ben@example.test",
        emailVerified: true,
        name: "Ben",
        creationDate: undefined,
      } as never,
    );
    await accountService.switchAccount("user-ben" as UserId);
    await flushMicrotasks();
    expect(apiService.send).toHaveBeenCalledTimes(1);
    answer(emptyWaitingResponse());
    await flushMicrotasks();
    expect(apiService.send).toHaveBeenCalledTimes(2);
    expect(service.showing()).toBe(false);
  });

  it("asks at unlock first, polls every 10 seconds while unlocked, checks on SyncSettings, and stops when locked", async () => {
    service.start(actions);
    await flushMicrotasks();
    expect(apiService.send).not.toHaveBeenCalled();

    // At unlock, first
    status$.next(AuthenticationStatus.Unlocked);
    await flushMicrotasks();
    expect(apiService.send).toHaveBeenCalledTimes(1);
    expect(apiService.send).toHaveBeenLastCalledWith(
      "GET",
      "/keykeeper/recovery/waiting",
      null,
      true,
      true,
    );

    // Every 10 seconds while unlocked
    jest.advanceTimersByTime(KEYKEEPER_RECOVERY_WAITING_MS);
    await flushMicrotasks();
    expect(apiService.send).toHaveBeenCalledTimes(2);

    // On SyncSettings message
    messages$.next({ command: "keykeeperSyncSettings", userId: USER_ID });
    await flushMicrotasks();
    expect(apiService.send).toHaveBeenCalledTimes(3);

    // On SyncSettings notification
    notifications$.next([{ type: NotificationType.SyncSettings } as NotificationResponse, USER_ID]);
    await flushMicrotasks();
    expect(apiService.send).toHaveBeenCalledTimes(4);

    // Stops when locked
    status$.next(AuthenticationStatus.Locked);
    await flushMicrotasks();
    jest.advanceTimersByTime(KEYKEEPER_RECOVERY_WAITING_MS * 3);
    await flushMicrotasks();
    expect(apiService.send).toHaveBeenCalledTimes(4);
  });

  it("skips thisDevice requests, remembers It's me per request, and runs after-cancel key rotation alone for a new code", async () => {
    apiService.send.mockResolvedValue(
      emptyWaitingResponse({
        data: [
          {
            id: "own-req",
            kind: "code",
            stage: "waiting",
            device: "This browser",
            thisDevice: true,
            endsAt: "2026-12-25T10:42:00.000000Z",
            mayCancel: true,
          },
          {
            id: "dismiss-me",
            kind: "code",
            stage: "waiting",
            device: "An app on Android",
            thisDevice: false,
            endsAt: "2026-12-25T10:42:00.000000Z",
            mayCancel: true,
          },
          {
            id: "cancel-me",
            kind: "code",
            stage: "released",
            device: "CLI on Linux",
            thisDevice: false,
            endsAt: "2026-12-25T10:42:00.000000Z",
            mayCancel: true,
          },
        ],
      }),
    );

    openDialogSpy
      .mockReturnValueOnce({
        closed: of({ outcome: "its-me" } as KeykeeperRecoveryPromptDialogResult),
      } as never)
      .mockReturnValueOnce({
        closed: of({
          outcome: "canceled",
          fixAction: "make-code",
          rotateKey: true,
        } as KeykeeperRecoveryPromptDialogResult),
      } as never);

    service.start(actions);
    status$.next(AuthenticationStatus.Unlocked);
    await flushMicrotasks();
    await flushMicrotasks();

    expect(openDialogSpy).toHaveBeenCalledTimes(2);
    expect(openDialogSpy.mock.calls[0][1].request.id).toBe("dismiss-me");
    expect(openDialogSpy.mock.calls[1][1].request.id).toBe("cancel-me");
    // Review RW-R9: with the key change ticked, the key change makes the one
    // new sheet: no code is made first, which it would void at once.
    expect(actions.makeNewRecoveryCode).not.toHaveBeenCalled();
    expect(actions.changeEncryptionKey).toHaveBeenCalledWith(USER_ID);

    // Next poll only returns dismiss-me: It's me was remembered, so no dialog opens
    openDialogSpy.mockClear();
    apiService.send.mockResolvedValue(
      emptyWaitingResponse({
        data: [
          {
            id: "dismiss-me",
            kind: "code",
            stage: "waiting",
            device: "An app on Android",
            thisDevice: false,
            endsAt: "2026-12-25T10:42:00.000000Z",
            mayCancel: true,
          },
        ],
      }),
    );

    jest.advanceTimersByTime(KEYKEEPER_RECOVERY_WAITING_MS);
    await flushMicrotasks();
    await flushMicrotasks();
    expect(openDialogSpy).not.toHaveBeenCalled();
  });

  it("shows each recent item and the email-stopped notice once, skipping finished requests started on this device", async () => {
    await stateProvider.setUserState(
      KEYKEEPER_EMAIL_STOPPED,
      KEYKEEPER_EMAIL_STOPPED_TEXT,
      USER_ID,
    );
    apiService.send.mockResolvedValue(
      emptyWaitingResponse({
        notice: KEYKEEPER_EMAIL_STOPPED_TEXT,
        recent: [
          {
            id: "rec-canceled",
            kind: "code",
            what: "canceled",
            at: "2026-12-21T09:00:00.000000Z",
            device: "An app on Android",
            canceledBy: { by: "device", device: "Web vault in Firefox" },
          },
          {
            id: "rec-own-finished",
            kind: "code",
            what: "finished",
            at: "2026-12-21T10:00:00.000000Z",
            device: "This browser",
            deviceIdentifier: THIS_APP_ID,
          },
          {
            id: "rec-other-finished",
            kind: "code",
            what: "finished",
            at: "2026-12-21T11:00:00.000000Z",
            device: "CLI on Linux",
            deviceIdentifier: "other-device",
          },
          {
            id: "rec-wrong-2fa",
            kind: "code",
            what: "wrong-second-step",
            at: "2026-12-21T12:00:00.000000Z",
            device: "Web vault in Chrome",
          },
          {
            id: "rec-not-deleted",
            kind: "delete",
            what: "not-deleted",
            at: "2026-12-21T13:00:00.000000Z",
            device: null,
          },
        ],
      }),
    );

    service.start(actions);
    status$.next(AuthenticationStatus.Unlocked);
    await flushMicrotasks();
    await flushMicrotasks();

    const shown = service.banners();
    expect(shown.map((b) => b.key)).toEqual([
      "email-stopped",
      "ended:rec-not-deleted",
      "ended:rec-wrong-2fa",
      "ended:rec-other-finished",
      "ended:rec-canceled",
    ]);

    // The sign-in history beside This wasn't me dismisses that banner and opens it
    const finishedBanner = shown.find((b) => b.key === "ended:rec-other-finished")!;
    expect(finishedBanner).toMatchObject({
      action: "not-me",
      actionLabel: "This wasn't me",
      historyLabel: "Sign-in history",
      requestId: "rec-other-finished",
      device: "CLI on Linux",
    });
    await service.actOnBanner(finishedBanner, "history");
    expect(actions.openSignInHistory).toHaveBeenCalledWith(USER_ID);
    expect(service.banners().some((b) => b.key === "ended:rec-other-finished")).toBe(false);

    // Lock and unlock again. The one that was closed doesn't come back. The others do, until
    // they've been on screen: in the extension they wait for their turn.
    const unlockAgain = async () => {
      status$.next(AuthenticationStatus.Locked);
      await flushMicrotasks();
      expect(service.banners()).toEqual([]);
      status$.next(AuthenticationStatus.Unlocked);
      await flushMicrotasks();
      await flushMicrotasks();
      return service.banners().map((b) => b.key);
    };
    const notYet = [
      "email-stopped",
      "ended:rec-not-deleted",
      "ended:rec-wrong-2fa",
      "ended:rec-canceled",
    ];
    expect(await unlockAgain()).toEqual(notYet);
    await service.seen([service.banners()[0]]);
    expect(await unlockAgain()).toEqual(notYet.slice(1));
    await service.seen(service.banners());
    expect(await unlockAgain()).toEqual([]);
  });

  it("keeps This wasn't me for the next time when another notice had the turn", async () => {
    apiService.send.mockResolvedValue(
      emptyWaitingResponse({
        recent: [
          {
            id: "rec-finished",
            kind: "code",
            what: "finished",
            at: "2026-12-21T09:00:00.000000Z",
            device: "CLI on Linux",
            deviceIdentifier: "other-device",
          },
          {
            id: "rec-canceled",
            kind: "code",
            what: "canceled",
            at: "2026-12-21T10:00:00.000000Z",
            device: "An app on Android",
          },
        ],
      }),
    );
    service.start(actions);
    status$.next(AuthenticationStatus.Unlocked);
    await flushMicrotasks();
    expect(service.banners().map((b) => b.key)).toEqual([
      "ended:rec-canceled",
      "ended:rec-finished",
    ]);
    await service.seen(service.banners().slice(0, 1));

    // The popup closed, and opened again.
    service.ngOnDestroy();
    service.start(actions);
    await flushMicrotasks();
    await flushMicrotasks();
    expect(service.banners()).toEqual([
      expect.objectContaining({ key: "ended:rec-finished", actionLabel: "This wasn't me" }),
    ]);
  });

  // The devices' notice "Your account was recovered on <device> at <time>."
  // answers the recovery from here (POST /api/keykeeper/recovered/<id>/not-me).
  describe("This wasn't me on a recovered notice", () => {
    async function showFinished() {
      apiService.send.mockResolvedValue(
        emptyWaitingResponse({
          recent: [
            {
              id: "rec-other-finished",
              kind: "code",
              what: "finished",
              at: "2026-12-21T11:00:00.000000Z",
              device: "CLI on Linux",
              deviceIdentifier: "other-device",
            },
          ],
        }),
      );
      service.start(actions);
      status$.next(AuthenticationStatus.Unlocked);
      await flushMicrotasks();
      await flushMicrotasks();
      return service.banners().find((b) => b.key === "ended:rec-other-finished")!;
    }

    it("asks first, then signs that device out and says what the email link's page says", async () => {
      const banner = await showFinished();
      dialogService.openSimpleDialog.mockResolvedValue(true);
      apiService.send.mockImplementation(async (method: string, path: string) => {
        if (method === "POST" && path === "/keykeeper/recovered/rec-other-finished/not-me") {
          return {
            signedOut: "CLI on Linux",
            mustChangePassword: true,
            newPasswordSet: false,
            object: "keykeeperNotMe",
          };
        }
        return emptyWaitingResponse();
      });

      await service.actOnBanner(banner);

      expect(dialogService.openSimpleDialog).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({
          title: "This wasn't me",
          content: "Sign out CLI on Linux and change your master password?",
          acceptButtonText: "Sign it out",
        }),
      );
      expect(apiService.send).toHaveBeenCalledWith(
        "POST",
        "/keykeeper/recovered/rec-other-finished/not-me",
        null,
        true,
        true,
      );
      expect(dialogService.openSimpleDialog).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
          content:
            "CLI on Linux was signed out. Every device will ask for a new master password at its next unlock.",
          cancelButtonText: null,
        }),
      );
      expect(service.banners().some((b) => b.key === banner.key)).toBe(false);
      expect(actions.openSignInHistory).not.toHaveBeenCalled();
    });

    it("sends nothing on no, and keeps the notice", async () => {
      const banner = await showFinished();
      apiService.send.mockClear();
      dialogService.openSimpleDialog.mockResolvedValue(false);

      await service.actOnBanner(banner);

      expect(apiService.send).not.toHaveBeenCalledWith(
        "POST",
        expect.stringContaining("/not-me"),
        null,
        true,
        true,
      );
      expect(service.banners().some((b) => b.key === banner.key)).toBe(true);
    });

    it("says the server's refusal, and keeps the notice", async () => {
      const banner = await showFinished();
      dialogService.openSimpleDialog.mockResolvedValue(true);
      apiService.send.mockImplementation(async (method: string) => {
        if (method === "POST") {
          throw new ErrorResponse(
            {
              message: "That recovery isn't one this can answer.",
              errorModel: { message: "That recovery isn't one this can answer." },
            },
            404,
          );
        }
        return emptyWaitingResponse();
      });

      await service.actOnBanner(banner);

      expect(dialogService.openSimpleDialog).toHaveBeenLastCalledWith(
        expect.objectContaining({
          content: "That recovery isn't one this can answer.",
          type: "danger",
        }),
      );
      expect(service.banners().some((b) => b.key === banner.key)).toBe(true);
    });
  });

  it("shows a recovery once when both the sign-in and the last 7 days tell of it", async () => {
    keykeeperRememberRecovered(USER_ID, {
      id: "rec-both",
      kind: "code",
      device: "Web vault in Firefox",
      deviceIdentifier: "other-device-id",
      at: "2026-12-21T10:45:00.000000Z",
    });
    apiService.send.mockResolvedValue(
      emptyWaitingResponse({
        recent: [
          {
            id: "rec-both",
            kind: "code",
            what: "finished",
            at: "2026-12-21T10:45:00.000000Z",
            device: "Web vault in Firefox",
            deviceIdentifier: "other-device-id",
          },
        ],
      }),
    );
    const theSignIns = [
      expect.objectContaining({
        key: "ended:rec-both",
        kind: "recovered",
        action: "not-me",
        actionLabel: "This wasn't me",
      }),
    ];
    service.start(actions);
    status$.next(AuthenticationStatus.Unlocked);
    await flushMicrotasks();
    await flushMicrotasks();
    expect(service.banners()).toEqual(theSignIns);

    // Nor does the next check add it again, with the first still waiting to be seen.
    await service.check();
    expect(apiService.send).toHaveBeenCalledTimes(2);
    expect(service.banners()).toEqual(theSignIns);

    // Closed, it's done with for both.
    service.dismissBanner("ended:rec-both");
    await flushMicrotasks();
    await service.check();
    expect(service.banners()).toEqual([]);
  });

  it("shows KeykeeperRecovered once after the vault opens, and never for this device's own recovery", async () => {
    // 1. This device's own recovery: not shown
    keykeeperRememberRecovered(USER_ID, {
      id: "own-rec-id",
      kind: "code",
      device: "This browser",
      deviceIdentifier: THIS_APP_ID,
      at: "2026-12-25T10:45:00.000000Z",
    });

    service.start(actions);
    status$.next(AuthenticationStatus.Unlocked);
    await flushMicrotasks();
    await flushMicrotasks();
    expect(service.banners()).toEqual([]);

    // 2. Another device's recovery: shown once
    status$.next(AuthenticationStatus.Locked);
    await flushMicrotasks();
    keykeeperRememberRecovered(USER_ID, {
      id: "other-rec-id",
      kind: "code",
      device: "Web vault in Firefox",
      deviceIdentifier: "other-device-id",
      at: "2026-12-25T10:45:00.000000Z",
    });

    status$.next(AuthenticationStatus.Unlocked);
    await flushMicrotasks();
    await flushMicrotasks();

    expect(service.banners()).toHaveLength(1);
    expect(service.banners()[0].sentence).toContain(
      "Your account was recovered on Web vault in Firefox at",
    );
    expect(service.banners()[0].actionLabel).toBe("This wasn't me");

    // Not seen yet when the vault closes: it's kept on disk since the sign-in, and comes back
    const pending = stateProvider.global.getFake(KEYKEEPER_PENDING_RECOVERED);
    await pending.update(() => ({
      [USER_ID]: {
        id: "other-rec-id",
        kind: "code",
        device: "Web vault in Firefox",
        deviceIdentifier: "other-device-id",
        at: "2026-12-25T10:45:00.000000Z",
      } as KeykeeperRecovered,
    }));
    status$.next(AuthenticationStatus.Locked);
    await flushMicrotasks();
    status$.next(AuthenticationStatus.Unlocked);
    await flushMicrotasks();
    await flushMicrotasks();
    expect(service.banners().map((b) => b.key)).toEqual(["ended:other-rec-id"]);
    expect(await firstValueFrom(pending.state$)).toHaveProperty(USER_ID);
    await service.seen(service.banners());
    expect(await firstValueFrom(pending.state$)).toEqual({});

    // Lock and sign in again with the same KeykeeperRecovered id within the 90 days: not shown again
    status$.next(AuthenticationStatus.Locked);
    await flushMicrotasks();
    keykeeperRememberRecovered(USER_ID, {
      id: "other-rec-id",
      kind: "code",
      device: "Web vault in Firefox",
      deviceIdentifier: "other-device-id",
      at: "2026-12-25T10:45:00.000000Z",
    });
    status$.next(AuthenticationStatus.Unlocked);
    await flushMicrotasks();
    await flushMicrotasks();
    expect(service.banners()).toEqual([]);
  });
});
