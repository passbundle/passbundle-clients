import { Inject, Injectable, DOCUMENT, inject, Injector } from "@angular/core";
import { Router } from "@angular/router";
import { firstValueFrom } from "rxjs";

import { KeykeeperMasterPasswordLeakedNoticeService } from "@bitwarden/angular/auth/keykeeper/master-password-leaked/master-password-leaked-notice.service";
import { KeykeeperNewDeviceApprovalsService } from "@bitwarden/angular/auth/keykeeper/new-device-approval/new-device-approvals.service";
import { KeykeeperRecoveryNoticesService } from "@bitwarden/angular/auth/keykeeper/recovery-notices/recovery-notices.service";
import { AbstractThemingService } from "@bitwarden/angular/platform/services/theming/theming.service.abstraction";
import { WINDOW } from "@bitwarden/angular/services/injection-tokens";
import { AutomationDriver } from "@bitwarden/automation-driver";
import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { AuthService } from "@bitwarden/common/auth/abstractions/auth.service";
import { TokenService } from "@bitwarden/common/auth/abstractions/token.service";
import { KeykeeperKeptRecoveries } from "@bitwarden/common/auth/keykeeper/kept-recovery";
import { OrganizationInviteService } from "@bitwarden/common/auth/organization-invite";
import { TwoFactorService } from "@bitwarden/common/auth/two-factor";
import { EventUploadService as EventUploadServiceAbstraction } from "@bitwarden/common/dirt/event-logs";
import { EventUploadService } from "@bitwarden/common/dirt/event-logs/services/event-upload.service";
import { SharedUnlockPeerService } from "@bitwarden/common/key-management/shared-unlock";
import { DefaultVaultTimeoutService } from "@bitwarden/common/key-management/vault-timeout";
import { I18nService as I18nServiceAbstraction } from "@bitwarden/common/platform/abstractions/i18n.service";
import { SdkLoadService } from "@bitwarden/common/platform/abstractions/sdk/sdk-load.service";
import { IpcService } from "@bitwarden/common/platform/ipc";
import { MessageListener } from "@bitwarden/common/platform/messaging";
import { ServerNotificationsService } from "@bitwarden/common/platform/server-notifications";
import { ContainerService } from "@bitwarden/common/platform/services/container.service";
import { MigrationRunner } from "@bitwarden/common/platform/services/migration-runner";
import { StateProvider } from "@bitwarden/common/platform/state";
import { SyncService } from "@bitwarden/common/platform/sync";
import { UserId } from "@bitwarden/common/types/guid";
import { TaskService } from "@bitwarden/common/vault/tasks";
import { DialogService } from "@bitwarden/components";
import { KeykeeperGeneratorSettingsSync } from "@bitwarden/generator-core";
import { KeyService as KeyServiceAbstraction } from "@bitwarden/key-management";
import { KeyRotationDialogComponent } from "@bitwarden/key-management-ui";
// eslint-disable-next-line no-restricted-imports
import { EncryptService, LegacyCompatKeyService } from "@bitwarden/legacy-crypto";
import { LogService } from "@bitwarden/logging";
import { UnlockService } from "@bitwarden/unlock";

import { breachCheckSyncedPart } from "../keykeeper/health/breach-check-setting.service";
import { KeykeeperMspWorkService } from "../keykeeper/msp/msp-work.service";
import { KeykeeperRecoveryAtUnlockService } from "../keykeeper/recovery/recovery-at-unlock.service";
import { KeykeeperReloadKeyService } from "../keykeeper/reload-key/reload-key.service";
import { VersionService } from "../platform/version.service";

@Injectable()
export class InitService {
  // Keykeeper: an MSP's background work (confirming members, keeping templates current).
  private readonly keykeeperMspWork = inject(KeykeeperMspWorkService);
  // Keykeeper: how that work hears that someone joined.
  private readonly keykeeperMessages = inject(MessageListener);
  // Keykeeper: enrolls people in account recovery at unlock, where their
  // organization turned it on after they joined.
  private readonly keykeeperRecoveryAtUnlock = inject(KeykeeperRecoveryAtUnlockService);
  // Keykeeper: a tab stays unlocked across a reload, within its timeout.
  private readonly keykeeperReloadKey = inject(KeykeeperReloadKeyService);
  private readonly keykeeperKeptRecoveries = inject(KeykeeperKeptRecoveries);
  // Keykeeper: prompts for the account's sign-ins on new devices.
  private readonly keykeeperNewDeviceApprovals = inject(KeykeeperNewDeviceApprovalsService);
  // Keykeeper: prompts and notices for requests waiting to get into the account.
  private readonly keykeeperRecoveryNotices = inject(KeykeeperRecoveryNoticesService);
  // Keykeeper: says over the vault when a check at an unlock found the master
  // password in a list of leaked passwords, with Change it.
  private readonly keykeeperLeakedNotice = inject(KeykeeperMasterPasswordLeakedNoticeService);
  private readonly keykeeperInjector = inject(Injector);
  // Keykeeper: the generator's settings, and the breach check's switch,
  // follow someone to each device.
  private readonly keykeeperGeneratorSettings = new KeykeeperGeneratorSettingsSync(
    inject(ApiService),
    inject(AccountService),
    inject(AuthService),
    inject(SyncService),
    inject(KeyServiceAbstraction),
    inject(EncryptService),
    inject(StateProvider),
    inject(LogService),
    undefined,
    undefined,
    [breachCheckSyncedPart(inject(StateProvider))],
  );

  constructor(
    @Inject(WINDOW) private win: Window,
    private serverNotificationsService: ServerNotificationsService,
    private vaultTimeoutService: DefaultVaultTimeoutService,
    private i18nService: I18nServiceAbstraction,
    private eventUploadService: EventUploadServiceAbstraction,
    private twoFactorService: TwoFactorService,
    private keyService: KeyServiceAbstraction,
    private themingService: AbstractThemingService,
    private encryptService: EncryptService,
    private unlockService: UnlockService,
    private accountService: AccountService,
    private tokenService: TokenService,
    private versionService: VersionService,
    private ipcService: IpcService,
    private sdkLoadService: SdkLoadService,
    private taskService: TaskService,
    private readonly migrationRunner: MigrationRunner,
    @Inject(DOCUMENT) private document: Document,
    private sharedUnlockPeerService: SharedUnlockPeerService,
    private legacyCompatKeyService: LegacyCompatKeyService,
    private organizationInviteService: OrganizationInviteService,
    private logService: LogService,
    private automationDriver: AutomationDriver,
  ) {}

  init() {
    return async () => {
      await this.sdkLoadService.loadAndInit();
      await this.migrationRunner.run();

      const accounts = await firstValueFrom(this.accountService.accounts$);
      await this.tokenService.cleanupTokenStorage(Object.keys(accounts) as UserId[]);

      const activeAccount = await firstValueFrom(this.accountService.activeAccount$);
      if (activeAccount) {
        // If there is an active account, we must await the process of setting the user key in memory
        // if the auto user key is set to avoid race conditions of any code trying to access the user key from mem.
        // A failure here leaves the account locked rather than failing app initialization.
        try {
          await this.unlockService.unlockWithAutoUnlockKey(activeAccount.id);
        } catch (e) {
          this.logService.error("[InitService] Failed to auto-unlock user on startup", e);
        }
        // Keykeeper: the same, for a reload within the timeout, from this
        // tab's reload key (KeykeeperReloadKey).
        await this.keykeeperReloadKey.restore(activeAccount.id);
      }
      this.keykeeperReloadKey.start();
      // Keykeeper: what a recovery's release gave never stays past its
      // request's end (KeykeeperKeptRecoveries).
      try {
        await this.keykeeperKeptRecoveries.sweep();
      } catch {
        // The next recovery page or start sweeps it.
      }

      this.serverNotificationsService.startListening();
      await this.vaultTimeoutService.init(true);
      await this.i18nService.init();
      (this.eventUploadService as EventUploadService).init(true);
      this.twoFactorService.init();
      const htmlEl = this.win.document.documentElement;
      htmlEl.classList.add("locale_" + this.i18nService.translationLocale);
      this.themingService.applyThemeChangesTo(this.document);
      this.versionService.applyVersionToWindow();
      await this.ipcService.init();
      await this.sharedUnlockPeerService.start();
      this.taskService.listenForTaskNotifications();
      // Keykeeper: see KeykeeperMspWork.
      this.keykeeperMspWork.start(this.keykeeperMessages.allMessages$);
      this.keykeeperRecoveryAtUnlock.start();
      this.keykeeperNewDeviceApprovals.start();
      this.keykeeperRecoveryNotices.start({
        makeNewRecoveryCode: async (userId) => {
          if (await this.keykeeperRecoveryNotices.stillShown(userId)) {
            await this.keykeeperInjector
              .get(Router)
              .navigate(["/settings/security/getting-back-in"]);
          }
        },
        changeMasterPassword: async (userId) => {
          if (await this.keykeeperRecoveryNotices.stillShown(userId)) {
            await this.keykeeperInjector.get(Router).navigate(["/settings/security/password"]);
          }
        },
        openSignInHistory: async (userId) => {
          if (await this.keykeeperRecoveryNotices.stillShown(userId)) {
            await this.keykeeperInjector
              .get(Router)
              .navigate(["/settings/security/sign-in-history"]);
          }
        },
        changeEncryptionKey: async (userId) => {
          if (await this.keykeeperRecoveryNotices.stillShown(userId)) {
            KeyRotationDialogComponent.open(this.keykeeperInjector.get(DialogService));
          }
        },
      });
      // The router only once Change it is pressed: it isn't ready while the
      // app starts. Only for the account the notice was about, still shown.
      this.keykeeperLeakedNotice.start(async (userId) => {
        if (await this.keykeeperLeakedNotice.stillShown(userId)) {
          await this.keykeeperInjector.get(Router).navigate(["/settings/security/password"]);
        }
      });
      this.keykeeperGeneratorSettings.start();

      // Opportunistic sweep of any sealed open-org-invite secrets whose TTL has expired
      // (defense-in-depth for abandoned registration-crossing flows). Runs unconditionally
      // once per boot so seeded entries still get cleaned up
      // The sweep is a cheap no-op when the state is empty. Wrapped so a
      // sweep failure does not block app startup.
      try {
        await this.organizationInviteService.clearExpiredSealedOpenOrgInviteSecrets();
      } catch {
        // Non-fatal: entries linger until the next boot's sweep.
      }

      const containerService = new ContainerService(
        this.keyService,
        this.encryptService,
        this.legacyCompatKeyService,
      );
      containerService.attachToGlobal(this.win);
      this.automationDriver.attachToGlobal(this.win);
    };
  }
}
