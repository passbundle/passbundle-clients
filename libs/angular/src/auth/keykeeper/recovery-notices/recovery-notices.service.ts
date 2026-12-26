// Keykeeper: polling `GET /api/keykeeper/recovery/waiting` on every signed-in
// unlocked device (at unlock first, every 10 seconds while unlocked and on
// screen, and when the notifications hub sends `SyncSettings`), opening the
// prompt dialog for open requests, and exposing the one-line notices over the
// vault for `recent` items, `KeykeeperRecovered` after a sign-in, and a server
// that stopped sending email (DESIGN.md, "Notices and Cancel", "On every
// signed-in device").

import { computed, inject, Injectable, OnDestroy, signal } from "@angular/core";
import { combineLatest, firstValueFrom, Subscription } from "rxjs";

import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { AuthService } from "@bitwarden/common/auth/abstractions/auth.service";
import { AuthenticationStatus } from "@bitwarden/common/auth/enums/authentication-status";
import {
  KEYKEEPER_EMAIL_STOPPED,
  KEYKEEPER_PENDING_RECOVERED,
  KEYKEEPER_RECOVERY_NOTICES_STATE,
  KeykeeperEndedNoticeAction,
  keykeeperEndedRecoveryWords,
  keykeeperListWaitingRecoveries,
  keykeeperRecoveredSignInWords,
  KeykeeperRecoveryNoticesDeviceState,
  keykeeperTakeOwnRecoveries,
  keykeeperTakeRecovered,
} from "@bitwarden/common/auth/keykeeper/recovery-waiting";
import { NotificationType } from "@bitwarden/common/enums";
import { AppIdService } from "@bitwarden/common/platform/abstractions/app-id.service";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { LogService } from "@bitwarden/common/platform/abstractions/log.service";
import { MessageListener } from "@bitwarden/common/platform/messaging";
import { ServerNotificationsService } from "@bitwarden/common/platform/server-notifications";
import { GlobalStateProvider, StateProvider } from "@bitwarden/common/platform/state";
import { UserId } from "@bitwarden/common/types/guid";
import { DialogService } from "@bitwarden/components";

import { keykeeperAnswerRecoveredNotMe } from "./recovered-not-me";
import { KeykeeperRecoveryPromptDialogComponent } from "./recovery-prompt-dialog.component";

/** How often an unlocked vault on screen asks what's waiting to get in. */
export const KEYKEEPER_RECOVERY_WAITING_MS = 10_000;

export type KeykeeperRecoveryNoticesActions = {
  makeNewRecoveryCode: (userId: UserId) => Promise<unknown>;
  changeMasterPassword: (userId: UserId) => Promise<unknown>;
  openSignInHistory: (userId: UserId) => Promise<unknown>;
  changeEncryptionKey: (userId: UserId) => Promise<unknown>;
};

export type KeykeeperRecoveryBanner = {
  key: string;
  userId: UserId;
  kind:
    "canceled" | "finished" | "wrong-second-step" | "not-deleted" | "recovered" | "email-stopped";
  sentence: string;
  action: KeykeeperEndedNoticeAction | null;
  actionLabel: string | null;
  /** Beside "This wasn't me": the link to the sign-in history. */
  historyLabel: string | null;
  /** The request it's about, for "This wasn't me". */
  requestId: string | null;
  /** The device that finished it, in the server's words. */
  device: string | null;
};

@Injectable({ providedIn: "root" })
export class KeykeeperRecoveryNoticesService implements OnDestroy {
  private readonly apiService = inject(ApiService, { optional: true });
  private readonly accountService = inject(AccountService, { optional: true });
  private readonly authService = inject(AuthService, { optional: true });
  private readonly appIdService = inject(AppIdService, { optional: true });
  private readonly stateProvider = inject(StateProvider, { optional: true });
  private readonly globalStateProvider = inject(GlobalStateProvider, { optional: true });
  private readonly dialogService = inject(DialogService, { optional: true });
  private readonly i18nService = inject(I18nService, { optional: true });
  private readonly logService = inject(LogService, { optional: true });
  private readonly messageListener = inject(MessageListener, { optional: true });
  private readonly serverNotificationsService = inject(ServerNotificationsService, {
    optional: true,
  });

  private readonly bannersSignal = signal<KeykeeperRecoveryBanner[]>([]);
  readonly banners = this.bannersSignal.asReadonly();
  /** Whether the first check for this account is through, with an answer or without one. */
  private readonly checked = signal(false);
  /** Whether there's a notice; null until the first check for this account is through. */
  readonly showing = computed(() =>
    this.banners().length > 0 ? true : this.checked() ? false : null,
  );

  private actions: KeykeeperRecoveryNoticesActions | null = null;
  private subscriptions = new Subscription();
  private started = false;
  private activeUserId: UserId | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private busy = false;
  private pendingCheck = false;

  private readonly onVisibilityChange = () => {
    if (
      this.activeUserId != null &&
      typeof document !== "undefined" &&
      document.visibilityState !== "hidden"
    ) {
      void this.requestCheck();
    }
  };

  private readonly translate = (key: string, ...args: string[]): string =>
    this.i18nService != null ? this.i18nService.t(key, ...args) : key;

  start(actions: KeykeeperRecoveryNoticesActions): void {
    this.actions = actions;
    if (this.started || this.accountService == null || this.authService == null) {
      return;
    }
    this.started = true;

    this.subscriptions.add(
      combineLatest([
        this.accountService.activeAccount$,
        this.authService.activeAccountStatus$,
      ]).subscribe(([account, status]) => {
        if (account != null && status === AuthenticationStatus.Unlocked) {
          if (this.activeUserId !== account.id || this.timer == null) {
            this.halt();
            this.activeUserId = account.id;
            this.run();
          }
        } else {
          this.halt();
        }
      }),
    );

    if (this.messageListener != null) {
      this.subscriptions.add(
        this.messageListener.allMessages$.subscribe((msg: Record<string, unknown>) => {
          if (
            msg?.command === "keykeeperSyncSettings" &&
            this.activeUserId != null &&
            (msg.userId == null || msg.userId === this.activeUserId)
          ) {
            void this.requestCheck();
          }
        }),
      );
    }

    if (this.serverNotificationsService?.notifications$ != null) {
      this.subscriptions.add(
        this.serverNotificationsService.notifications$.subscribe(([notification, userId]) => {
          if (
            notification?.type === NotificationType.SyncSettings &&
            this.activeUserId != null &&
            userId === this.activeUserId
          ) {
            void this.requestCheck();
          }
        }),
      );
    }

    if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
      document.addEventListener("visibilitychange", this.onVisibilityChange);
    }
  }

  ngOnDestroy(): void {
    this.subscriptions.unsubscribe();
    this.subscriptions = new Subscription();
    this.started = false;
    this.halt();
    if (typeof document !== "undefined" && typeof document.removeEventListener === "function") {
      document.removeEventListener("visibilitychange", this.onVisibilityChange);
    }
  }

  /** Whether `userId` is still the active unlocked account on screen. */
  async stillShown(userId: UserId): Promise<boolean> {
    if (this.accountService == null || this.authService == null) {
      return false;
    }
    const [account, status] = await firstValueFrom(
      combineLatest([this.accountService.activeAccount$, this.authService.activeAccountStatus$]),
    );
    return account?.id === userId && status === AuthenticationStatus.Unlocked;
  }

  /** Closes a notice, which also counts as seen: this device doesn't show it again. */
  dismissBanner(key: string): void {
    const closed = this.banners().filter((b) => b.key === key);
    this.bannersSignal.update((list) => list.filter((b) => b.key !== key));
    void this.seen(closed);
  }

  /**
   * These notices have been on screen, so this device doesn't show them again.
   * Nothing else may say so: the extension shows one at a time, and one whose
   * turn hadn't come when the popup closed has to be there the next time.
   */
  async seen(banners: KeykeeperRecoveryBanner[]): Promise<void> {
    const userId = banners[0]?.userId;
    if (userId == null) {
      return;
    }
    const ended = banners.flatMap((b) => (b.requestId == null ? [] : [b.requestId]));
    const emailStopped = banners.some((b) => b.kind === "email-stopped");
    await this.updateDeviceState(userId, (s) => ({
      ...s,
      seenEnded: uniqueStrings([...s.seenEnded, ...ended]),
      emailStoppedShown: s.emailStoppedShown || emailStopped,
    }));
    if (banners.some((b) => b.kind === "recovered")) {
      await this.forgetPendingRecovered(userId, ended);
    }
  }

  /**
   * A notice's action, or, with `history`, the sign-in history beside "This
   * wasn't me". "This wasn't me" asks first, and the notice stays when the
   * person says no or the server refuses.
   */
  async actOnBanner(
    banner: KeykeeperRecoveryBanner,
    which: "action" | "history" = "action",
  ): Promise<void> {
    if (which === "action" && banner.action === "not-me") {
      if (banner.requestId == null || !(await this.stillShown(banner.userId))) {
        return;
      }
      if (await this.answerNotMe(banner.requestId, banner.device)) {
        this.dismissBanner(banner.key);
      }
      return;
    }
    this.dismissBanner(banner.key);
    const action = which === "history" ? "sign-in-history" : banner.action;
    if (action == null || this.actions == null) {
      return;
    }
    if (!(await this.stillShown(banner.userId))) {
      return;
    }
    if (action === "sign-in-history") {
      await this.actions.openSignInHistory(banner.userId);
    } else if (action === "make-code") {
      await this.actions.makeNewRecoveryCode(banner.userId);
    }
  }

  /** "This wasn't me" for a recovery another device finished; whether it was done. */
  private async answerNotMe(requestId: string, device: string | null): Promise<boolean> {
    if (this.apiService == null || this.dialogService == null || this.i18nService == null) {
      return false;
    }
    const done = await keykeeperAnswerRecoveredNotMe(
      { id: requestId, device },
      {
        apiService: this.apiService,
        dialogService: this.dialogService,
        i18nService: this.i18nService,
      },
    );
    return done != null;
  }

  private run(): void {
    if (this.timer != null) {
      return;
    }
    // Another account's check may still be on its way: this one's comes right after it.
    void this.requestCheck();
    this.timer = setInterval(() => void this.check(), KEYKEEPER_RECOVERY_WAITING_MS);
  }

  private halt(): void {
    if (this.timer != null) {
      clearInterval(this.timer);
      this.timer = null;
    }
    this.activeUserId = null;
    this.pendingCheck = false;
    this.bannersSignal.set([]);
    this.checked.set(false);
  }

  private setChecked(userId: UserId): void {
    if (this.activeUserId === userId) {
      this.checked.set(true);
    }
  }

  private async requestCheck(): Promise<void> {
    if (this.busy) {
      this.pendingCheck = true;
      return;
    }
    await this.check();
  }

  /** Checks `KeykeeperRecovered`, synced `keykeeperEmailStopped`, and `GET /keykeeper/recovery/waiting`. */
  async check(): Promise<void> {
    if (
      this.busy ||
      this.apiService == null ||
      this.accountService == null ||
      this.authService == null ||
      this.stateProvider == null ||
      this.dialogService == null ||
      (typeof document !== "undefined" && document.visibilityState === "hidden")
    ) {
      return;
    }
    const [account, status] = await firstValueFrom(
      combineLatest([this.accountService.activeAccount$, this.authService.activeAccountStatus$]),
    );
    if (account == null || status !== AuthenticationStatus.Unlocked) {
      return;
    }
    const userId = account.id;
    this.busy = true;
    try {
      const appId = (await this.appIdService?.getAppId()) ?? "";
      await this.processSignInRecovered(userId, appId);
      await this.processProfileEmailStopped(userId);

      const waiting = await keykeeperListWaitingRecoveries(this.apiService);
      if (!(await this.stillShown(userId))) {
        return;
      }

      if (waiting.notice != null) {
        await this.enqueueEmailStoppedBanner(userId, waiting.notice);
      }

      const ownStartedNow = waiting.data.filter((r) => r.thisDevice).map((r) => r.id);
      if (ownStartedNow.length > 0) {
        await this.updateDeviceState(userId, (s) => ({
          ...s,
          ownRequests: uniqueStrings([...s.ownRequests, ...ownStartedNow]),
        }));
      }

      await this.processRecentEnded(userId, appId, waiting.recent);
      this.setChecked(userId);

      for (const request of waiting.data) {
        if (request.thisDevice) {
          continue;
        }
        if (!(await this.stillShown(userId))) {
          return;
        }
        const deviceState = await this.readDeviceState(userId);
        if (deviceState.dismissedRequests.includes(request.id)) {
          continue;
        }

        const ref = KeykeeperRecoveryPromptDialogComponent.open(this.dialogService, {
          mode: "waiting",
          request,
          source: waiting.locationSource,
        });
        const result = await firstValueFrom(ref.closed);
        if (result == null) {
          continue;
        }

        if (result.outcome === "its-me" || result.outcome === "dismissed") {
          await this.updateDeviceState(userId, (s) => ({
            ...s,
            dismissedRequests: uniqueStrings([...s.dismissedRequests, request.id]),
          }));
          continue;
        }

        if (result.outcome === "canceled" && (await this.stillShown(userId))) {
          await this.handleAfterCancelResult(userId, result.fixAction, result.rotateKey);
        }
      }
    } catch (e) {
      this.logService?.debug("Keykeeper: couldn't check waiting recovery requests", e);
    } finally {
      this.setChecked(userId);
      this.busy = false;
      if (this.pendingCheck && this.activeUserId != null) {
        this.pendingCheck = false;
        void this.check();
      }
    }
  }

  private async processSignInRecovered(userId: UserId, appId: string): Promise<void> {
    const ownInMemory = keykeeperTakeOwnRecoveries(userId);
    if (ownInMemory.length > 0) {
      await this.updateDeviceState(userId, (s) => ({
        ...s,
        ownRequests: uniqueStrings([...s.ownRequests, ...ownInMemory]),
      }));
    }

    let recovered = keykeeperTakeRecovered(userId);
    if (this.globalStateProvider != null) {
      const pendingAll = await firstValueFrom(
        this.globalStateProvider.get(KEYKEEPER_PENDING_RECOVERED).state$,
      );
      // Left there until it has been seen, so closing before that doesn't lose it.
      recovered ??= pendingAll?.[userId] ?? null;
    }

    if (recovered == null) {
      return;
    }

    if (recovered.deviceIdentifier != null && recovered.deviceIdentifier === appId) {
      await this.updateDeviceState(userId, (s) => ({
        ...s,
        ownRequests: uniqueStrings([...s.ownRequests, recovered.id]),
      }));
      await this.forgetPendingRecovered(userId, [recovered.id]);
      return;
    }

    const deviceState = await this.readDeviceState(userId);
    if (
      deviceState.seenEnded.includes(recovered.id) ||
      deviceState.ownRequests.includes(recovered.id)
    ) {
      await this.forgetPendingRecovered(userId, [recovered.id]);
      return;
    }

    const words = keykeeperRecoveredSignInWords(
      recovered,
      this.translate,
      this.i18nService?.translationLocale,
    );
    this.appendBanner({
      key: `ended:${recovered.id}`,
      userId,
      kind: "recovered",
      sentence: words.sentence,
      action: words.action,
      actionLabel: words.actionLabel,
      historyLabel: words.historyLabel,
      requestId: recovered.id,
      device: recovered.device,
    });
  }

  /** The notice a sign-in left on disk is done with, if it's about one of these. */
  private async forgetPendingRecovered(userId: UserId, ids: string[]): Promise<void> {
    await this.globalStateProvider?.get(KEYKEEPER_PENDING_RECOVERED).update(
      (current) => {
        const next = { ...(current ?? {}) };
        delete next[userId];
        return next;
      },
      { shouldUpdate: (current) => ids.includes(current?.[userId]?.id ?? "") },
    );
  }

  private async processProfileEmailStopped(userId: UserId): Promise<void> {
    if (this.stateProvider == null) {
      return;
    }
    const profileNotice = await firstValueFrom(
      this.stateProvider.getUser(userId, KEYKEEPER_EMAIL_STOPPED).state$,
    );
    if (profileNotice != null) {
      await this.enqueueEmailStoppedBanner(userId, profileNotice);
    }
  }

  private async enqueueEmailStoppedBanner(userId: UserId, sentence: string): Promise<void> {
    const deviceState = await this.readDeviceState(userId);
    if (deviceState.emailStoppedShown) {
      return;
    }
    this.appendBanner({
      key: "email-stopped",
      userId,
      kind: "email-stopped",
      sentence,
      action: null,
      actionLabel: null,
      historyLabel: null,
      requestId: null,
      device: null,
    });
  }

  private async processRecentEnded(
    userId: UserId,
    appId: string,
    recent: Awaited<ReturnType<typeof keykeeperListWaitingRecoveries>>["recent"],
  ): Promise<void> {
    if (recent.length === 0) {
      return;
    }
    const deviceState = await this.readDeviceState(userId);
    // What has nothing to say here. The others are seen once they've been on screen (`seen`).
    const nothingToSay: string[] = [];

    for (const item of recent) {
      if (deviceState.seenEnded.includes(item.id)) {
        continue;
      }
      const startedHere =
        item.thisDevice ||
        (item.deviceIdentifier != null && item.deviceIdentifier === appId) ||
        deviceState.ownRequests.includes(item.id);

      if (item.what === "finished" && startedHere) {
        nothingToSay.push(item.id);
        continue;
      }

      const words = keykeeperEndedRecoveryWords(
        item,
        this.translate,
        this.i18nService?.translationLocale,
      );
      if (words == null) {
        nothingToSay.push(item.id);
        continue;
      }

      const bannerKind =
        item.what === "canceled" ||
        item.what === "finished" ||
        item.what === "wrong-second-step" ||
        item.what === "not-deleted"
          ? item.what
          : "canceled";

      this.appendBanner({
        key: `ended:${item.id}`,
        userId,
        kind: bannerKind,
        sentence: words.sentence,
        action: words.action,
        actionLabel: words.actionLabel,
        historyLabel: words.historyLabel,
        requestId: item.id,
        device: item.device,
      });
    }

    if (nothingToSay.length > 0) {
      await this.updateDeviceState(userId, (s) => ({
        ...s,
        seenEnded: uniqueStrings([...s.seenEnded, ...nothingToSay]),
      }));
    }
  }

  private async handleAfterCancelResult(
    userId: UserId,
    fixAction: "make-code" | "change-password" | "sign-out-device" | "signed-out-here" | null,
    rotateKey: boolean,
  ): Promise<void> {
    if (this.actions == null) {
      return;
    }
    // A new code with a key change ticked: the key change makes the one new
    // sheet for the new key, so no code is made first (one sheet, not two).
    if (fixAction === "make-code" && !rotateKey) {
      await this.actions.makeNewRecoveryCode(userId);
    } else if (fixAction === "change-password") {
      await this.actions.changeMasterPassword(userId);
    } else if (fixAction === "sign-out-device") {
      await this.actions.openSignInHistory(userId);
    }

    if (rotateKey && (await this.stillShown(userId))) {
      await this.actions.changeEncryptionKey(userId);
    }
  }

  private appendBanner(banner: KeykeeperRecoveryBanner): void {
    this.bannersSignal.update((current) =>
      current.some((existing) => existing.key === banner.key) ? current : [...current, banner],
    );
  }

  private async readDeviceState(userId: UserId): Promise<KeykeeperRecoveryNoticesDeviceState> {
    if (this.stateProvider == null) {
      return {
        dismissedRequests: [],
        notifiedRequests: [],
        seenEnded: [],
        ownRequests: [],
        emailStoppedShown: false,
      };
    }
    const current = await firstValueFrom(
      this.stateProvider.getUser(userId, KEYKEEPER_RECOVERY_NOTICES_STATE).state$,
    );
    return (
      current ?? {
        dismissedRequests: [],
        notifiedRequests: [],
        seenEnded: [],
        ownRequests: [],
        emailStoppedShown: false,
      }
    );
  }

  private async updateDeviceState(
    userId: UserId,
    updater: (state: KeykeeperRecoveryNoticesDeviceState) => KeykeeperRecoveryNoticesDeviceState,
  ): Promise<void> {
    if (this.stateProvider == null) {
      return;
    }
    await this.stateProvider.getUser(userId, KEYKEEPER_RECOVERY_NOTICES_STATE).update((current) =>
      updater(
        current ?? {
          dismissedRequests: [],
          notifiedRequests: [],
          seenEnded: [],
          ownRequests: [],
          emailStoppedShown: false,
        },
      ),
    );
  }
}

function uniqueStrings(items: string[]): string[] {
  return [...new Set(items)];
}
