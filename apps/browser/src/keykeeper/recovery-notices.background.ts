// Keykeeper: while the browser extension is locked or its popup is closed, the
// background asks `GET /api/keykeeper/recovery/waiting` every 60 seconds with
// the account's tokens and raises at most one OS notification per waiting
// request (DESIGN.md, "Notices and Cancel", "On every signed-in device").
// Clicking the notification opens the popup, or the web vault when the browser
// doesn't open the popup.

import { firstValueFrom, Subscription } from "rxjs";

import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { AuthService } from "@bitwarden/common/auth/abstractions/auth.service";
import { TokenService } from "@bitwarden/common/auth/abstractions/token.service";
import { AuthenticationStatus } from "@bitwarden/common/auth/enums/authentication-status";
import {
  KEYKEEPER_RECOVERY_NOTICES_STATE,
  keykeeperListWaitingRecoveries,
  KeykeeperRecoveryNoticesDeviceState,
} from "@bitwarden/common/auth/keykeeper/recovery-waiting";
import { EnvironmentService } from "@bitwarden/common/platform/abstractions/environment.service";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { LogService } from "@bitwarden/common/platform/abstractions/log.service";
import { PlatformUtilsService } from "@bitwarden/common/platform/abstractions/platform-utils.service";
import { ActionsService } from "@bitwarden/common/platform/actions/actions-service";
import { MessageListener } from "@bitwarden/common/platform/messaging";
import {
  ButtonLocation,
  SystemNotificationEvent,
  SystemNotificationsService,
} from "@bitwarden/common/platform/system-notifications/system-notifications.service";
import { StateProvider } from "@bitwarden/state";

import { BrowserApi } from "../platform/browser/browser-api";

export const KEYKEEPER_RECOVERY_NOTIFICATION_TAG = "keykeeperRecovery";
export const KEYKEEPER_RECOVERY_ALARM = "keykeeper-recovery-waiting";
export const KEYKEEPER_RECOVERY_BACKGROUND_MS = 60_000;

const DEFAULT_TITLE = "PassBundle";
const DEFAULT_BODY =
  "Someone is getting back into your PassBundle account. Open PassBundle to review it.";

export class KeykeeperRecoveryNoticesBackground {
  private timer: ReturnType<typeof setInterval> | null = null;
  private messageSubscription: Subscription | null = null;
  private busy = false;
  private lastScheduledAt = 0;

  constructor(
    private readonly apiService: Pick<ApiService, "send">,
    private readonly accountService: Pick<AccountService, "activeAccount$">,
    private readonly authService: Pick<AuthService, "getAuthStatus">,
    private readonly tokenService: Pick<TokenService, "getAccessToken" | "getRefreshToken">,
    private readonly platformUtilsService: Pick<PlatformUtilsService, "isPopupOpen">,
    private readonly systemNotificationsService: Pick<
      SystemNotificationsService,
      "create" | "clear"
    >,
    private readonly actionsService: Pick<ActionsService, "openPopup">,
    private readonly environmentService: Pick<EnvironmentService, "environment$">,
    private readonly stateProvider: StateProvider,
    private readonly i18nService: Pick<I18nService, "t">,
    private readonly logService: Pick<LogService, "debug">,
    private readonly messageListener?: Pick<MessageListener, "allMessages$">,
  ) {}

  init(): void {
    if (this.timer != null) {
      return;
    }
    this.timer = setInterval(() => void this.scheduledCheck(), KEYKEEPER_RECOVERY_BACKGROUND_MS);

    if (typeof chrome !== "undefined" && chrome.alarms != null) {
      BrowserApi.addListener(chrome.alarms.onAlarm, (alarm: chrome.alarms.Alarm) => {
        if (alarm?.name === KEYKEEPER_RECOVERY_ALARM) {
          void this.scheduledCheck();
        }
      });
      chrome.alarms.create(
        KEYKEEPER_RECOVERY_ALARM,
        { delayInMinutes: 1, periodInMinutes: 1 },
        () => {},
      );
    }

    if (this.messageListener != null) {
      this.messageSubscription = this.messageListener.allMessages$.subscribe(
        (msg: Record<string, unknown>) => {
          if (msg?.command === "keykeeperSyncSettings") {
            void this.check();
          }
        },
      );
    }
  }

  destroy(): void {
    if (this.timer != null) {
      clearInterval(this.timer);
      this.timer = null;
    }
    this.messageSubscription?.unsubscribe();
    this.messageSubscription = null;
  }

  private async scheduledCheck(): Promise<void> {
    const now = Date.now();
    if (this.lastScheduledAt > 0 && now - this.lastScheduledAt < 30_000) {
      return;
    }
    this.lastScheduledAt = now;
    await this.check();
  }

  /**
   * Asks once when signed in with tokens and either locked or with the popup
   * closed; raises at most one OS notification per request. Returns the request
   * ids notified in this call.
   */
  async check(): Promise<string[]> {
    if (this.busy) {
      return [];
    }
    this.busy = true;
    try {
      const account = await firstValueFrom(this.accountService.activeAccount$);
      if (account == null) {
        return [];
      }
      const userId = account.id;
      const status = await this.authService.getAuthStatus(userId);
      if (status === AuthenticationStatus.LoggedOut) {
        return [];
      }

      const [accessToken, refreshToken] = await Promise.all([
        this.tokenService.getAccessToken(userId),
        this.tokenService.getRefreshToken(userId),
      ]);
      if (!accessToken && !refreshToken) {
        return [];
      }

      if (
        status === AuthenticationStatus.Unlocked &&
        (await this.platformUtilsService.isPopupOpen())
      ) {
        return [];
      }

      const waiting = await keykeeperListWaitingRecoveries(this.apiService);
      const state = this.stateProvider.getUser(userId, KEYKEEPER_RECOVERY_NOTICES_STATE);
      const current: KeykeeperRecoveryNoticesDeviceState = (await firstValueFrom(state.state$)) ?? {
        dismissedRequests: [],
        notifiedRequests: [],
        seenEnded: [],
        ownRequests: [],
        emailStoppedShown: false,
      };

      const notifiedNow: string[] = [];
      for (const request of waiting.data) {
        if (
          request.thisDevice ||
          current.notifiedRequests.includes(request.id) ||
          current.dismissedRequests.includes(request.id) ||
          notifiedNow.includes(request.id)
        ) {
          continue;
        }
        await this.systemNotificationsService.create({
          id: `${KEYKEEPER_RECOVERY_NOTIFICATION_TAG}_${request.id}`,
          title: this.notificationTitle(),
          body: this.notificationBody(),
          buttons: [],
        });
        notifiedNow.push(request.id);
      }

      if (notifiedNow.length > 0) {
        await state.update((prev) => {
          const base = prev ?? current;
          return {
            ...base,
            notifiedRequests: [...new Set([...base.notifiedRequests, ...notifiedNow])],
          };
        });
      }
      return notifiedNow;
    } catch (e) {
      this.logService.debug("Keykeeper: background recovery check failed", e);
      return [];
    } finally {
      this.busy = false;
    }
  }

  async handleNotificationClicked(event: SystemNotificationEvent): Promise<void> {
    if (event.buttonIdentifier !== ButtonLocation.NotificationButton) {
      return;
    }
    await this.systemNotificationsService.clear({ id: `${event.id}` });
    try {
      await this.actionsService.openPopup();
    } catch {
      // Fall back to opening the web vault below.
    }
    if (!(await this.platformUtilsService.isPopupOpen())) {
      const env = await firstValueFrom(this.environmentService.environment$);
      await BrowserApi.createNewTab(env.getWebVaultUrl());
    }
  }

  private notificationTitle(): string {
    const t = this.i18nService.t("keykeeperRecoveryNotificationTitle");
    return !t || t === "keykeeperRecoveryNotificationTitle" ? DEFAULT_TITLE : t;
  }

  private notificationBody(): string {
    const t = this.i18nService.t("keykeeperRecoveryNotificationBody");
    return !t || t === "keykeeperRecoveryNotificationBody" ? DEFAULT_BODY : t;
  }
}
