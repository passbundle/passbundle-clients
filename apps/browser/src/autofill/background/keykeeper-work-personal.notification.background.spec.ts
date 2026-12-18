// Keykeeper: the save prompt with a work account and a personal account
// (DESIGN.md, "Work and personal"): Save straight into the person's own
// folder, and the offer to save in the other account, in the background.
import { mock } from "jest-mock-extended";
import { BehaviorSubject, Subject } from "rxjs";

import { CollectionService } from "@bitwarden/admin-console/common";
import { OrganizationService } from "@bitwarden/common/admin-console/abstractions/organization/organization.service.abstraction";
import { PolicyService } from "@bitwarden/common/admin-console/abstractions/policy/policy.service.abstraction";
import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { AuthenticationStatus } from "@bitwarden/common/auth/enums/authentication-status";
import { AuthService } from "@bitwarden/common/auth/services/auth.service";
import { DomainSettingsService } from "@bitwarden/common/autofill/services/domain-settings.service";
import { UserNotificationSettingsServiceAbstraction } from "@bitwarden/common/autofill/services/user-notification-settings.service";
import { ConfigService } from "@bitwarden/common/platform/abstractions/config/config.service";
import { EnvironmentService } from "@bitwarden/common/platform/abstractions/environment.service";
import { LogService } from "@bitwarden/common/platform/abstractions/log.service";
import { MessagingService } from "@bitwarden/common/platform/abstractions/messaging.service";
import { ThemeTypes } from "@bitwarden/common/platform/enums";
import {
  IntraprocessMessageSender,
  Message,
  MessageListener,
} from "@bitwarden/common/platform/messaging";
import { Utils } from "@bitwarden/common/platform/misc/utils";
import { ThemeStateService } from "@bitwarden/common/platform/theming/theme-state.service";
import { mockAccountInfoWith } from "@bitwarden/common/spec";
import { CollectionId, OrganizationId, UserId } from "@bitwarden/common/types/guid";
import { ChangeLoginPasswordService } from "@bitwarden/common/vault/abstractions/change-login-password.service";
import {
  KeykeeperWorkPersonalAccounts,
  WorkPersonalAccount,
} from "@bitwarden/common/vault/keykeeper/work-personal-accounts";
import { CipherView } from "@bitwarden/common/vault/models/view/cipher.view";
import { CipherService } from "@bitwarden/common/vault/services/cipher.service";
import { FolderService } from "@bitwarden/common/vault/services/folder/folder.service";
import { TaskService } from "@bitwarden/common/vault/tasks";

import { BrowserApi } from "../../platform/browser/browser-api";
import { NotificationType } from "../enums/notification-type.enum";
import { Fido2Background } from "../fido2/background/abstractions/fido2.background";
import { KeykeeperWorkPersonalNudges } from "../keykeeper/work-personal-nudge";
import AutofillService from "../services/autofill.service";
import { createChromeTabMock } from "../spec/autofill-mocks";

import { AddLoginQueueMessage } from "./abstractions/notification.background";
import NotificationBackground from "./notification.background";

const USER = "work-user" as UserId;
const HOME = "home-user" as UserId;
const ORG = "org-1" as OrganizationId;
const OWN = "own-folder" as CollectionId;

describe("the save prompt with a work account and a personal account", () => {
  const cipherService = mock<CipherService>();
  const policyApplies$ = new BehaviorSubject<boolean>(true);
  const policyService = mock<PolicyService>({
    policyAppliesToUser$: jest.fn().mockReturnValue(policyApplies$),
  });
  const workPersonal = mock<KeykeeperWorkPersonalAccounts>();
  const nudges = mock<KeykeeperWorkPersonalNudges>();
  const home: WorkPersonalAccount = {
    userId: HOME,
    email: "ana.lopez@gmail.com",
    kind: "personal",
    unlocked: true,
  };
  const tab = createChromeTabMock({ id: 7, url: "https://netflix.example.com/login" });
  let sut: NotificationBackground;
  let tabSendMessageData: jest.SpyInstance;

  const queued = (): AddLoginQueueMessage => ({
    type: NotificationType.AddLogin,
    domain: Utils.getDomain(tab.url) as string,
    tab,
    data: {
      username: "ana.lopez@gmail.com",
      password: "a long password",
      uri: "https://netflix.example.com/login",
    },
    expires: new Date(Date.now() + 10000),
    wasVaultLocked: false,
    launchTimestamp: Date.now(),
  });

  beforeEach(() => {
    jest.clearAllMocks();
    policyApplies$.next(true);
    const accountService = mock<AccountService>();
    accountService.activeAccount$ = new BehaviorSubject({
      id: USER,
      ...mockAccountInfoWith({ email: "ana@harbor-dental.example", name: "Ana" }),
    });
    const authService = mock<AuthService>();
    authService.activeAccountStatus$ = new BehaviorSubject(AuthenticationStatus.Unlocked);
    const themeStateService = mock<ThemeStateService>();
    themeStateService.selectedTheme$ = new BehaviorSubject(ThemeTypes.Light);
    const autofillService = mock<AutofillService>();
    autofillService.enableNotificationAnimation$ = new BehaviorSubject(true);
    const intraprocessMessageSender = new IntraprocessMessageSender();
    sut = new NotificationBackground(
      accountService,
      authService,
      autofillService,
      cipherService,
      mock<CollectionService>(),
      mock<ConfigService>(),
      mock<DomainSettingsService>(),
      mock<EnvironmentService>(),
      mock<FolderService>(),
      mock<LogService>(),
      mock<OrganizationService>(),
      policyService,
      themeStateService,
      mock<UserNotificationSettingsServiceAbstraction>(),
      mock<TaskService>(),
      mock<ChangeLoginPasswordService>(),
      mock<MessagingService>(),
      mock<Fido2Background>(),
      intraprocessMessageSender,
      new MessageListener(
        intraprocessMessageSender.messages$({
          external$: new Subject<Message<Record<string, unknown>>>(),
        }),
      ),
      workPersonal,
      nudges,
    );
    workPersonal.ownFolder.mockResolvedValue({ organizationId: ORG, collectionId: OWN });
    nudges.offer.mockResolvedValue({ to: "personal", account: home, site: "netflix.example.com" });
    tabSendMessageData = jest.spyOn(BrowserApi, "tabSendMessageData").mockResolvedValue(undefined);
    jest.spyOn(BrowserApi, "tabSendMessage").mockResolvedValue(undefined);
  });

  it("tells the prompt that Save goes into the person's own folder, and offers the other account", async () => {
    const extras = await (sut as any).keykeeperSaveExtras(tab, queued().data, true);
    expect(extras).toEqual({
      ownFolder: true,
      nudge: { to: "personal", email: "ana.lopez@gmail.com" },
    });
    expect(nudges.offer).toHaveBeenCalledWith(USER, {
      username: "ana.lopez@gmail.com",
      uri: "https://netflix.example.com/login",
    });
  });

  it("says nothing of an own folder where the policy doesn't bind the person, or none is made yet", async () => {
    nudges.offer.mockResolvedValue(null);
    await expect((sut as any).keykeeperSaveExtras(tab, queued().data, false)).resolves.toEqual({});
    workPersonal.ownFolder.mockResolvedValue(null);
    await expect((sut as any).keykeeperSaveExtras(tab, queued().data, true)).resolves.toEqual({});
  });

  it("never fails the prompt when the accounts can't be read", async () => {
    workPersonal.ownFolder.mockRejectedValue(new Error("no"));
    await expect(
      (sut as any).keykeeperSaveExtras(tab, queued().data, true),
    ).resolves.toBeUndefined();
  });

  it("saves a new login into the person's own folder, without the editor", async () => {
    (sut as any).notificationQueue = [queued()];
    cipherService.createWithServer.mockResolvedValue(new CipherView());
    await (sut as any).saveOrUpdateCredentials(tab, null, false, undefined);
    const saved = cipherService.createWithServer.mock.calls[0][0] as CipherView;
    expect(saved.organizationId).toBe(ORG);
    expect(saved.collectionIds).toEqual([OWN]);
    expect(saved.folderId).toBeUndefined();
  });

  it("leaves a new login where it was going where the policy doesn't bind the person", async () => {
    policyApplies$.next(false);
    (sut as any).notificationQueue = [queued()];
    cipherService.createWithServer.mockResolvedValue(new CipherView());
    await (sut as any).saveOrUpdateCredentials(tab, null, false, undefined);
    const saved = cipherService.createWithServer.mock.calls[0][0] as CipherView;
    expect(saved.organizationId).toBeUndefined();
  });

  it("saves in the other account the prompt offered, with that account's keys, and says where", async () => {
    (sut as any).notificationQueue = [queued()];
    await (sut as any).keykeeperSaveExtras(tab, queued().data, true);
    workPersonal.saveInAccount.mockResolvedValue(["new-1"]);

    await (sut as any).keykeeperSaveInOtherAccount(tab);

    expect(workPersonal.saveInAccount).toHaveBeenCalledWith(HOME, [expect.any(CipherView)]);
    const saved = workPersonal.saveInAccount.mock.calls[0][1][0];
    expect(saved.login.username).toBe("ana.lopez@gmail.com");
    expect(cipherService.createWithServer).not.toHaveBeenCalled();
    expect(tabSendMessageData).toHaveBeenCalledWith(tab, "saveCipherAttemptCompleted", {
      itemName: "netflix.example.com",
      keykeeperSavedIn: "personal",
    });
    expect((sut as any).notificationQueue).toHaveLength(0);
  });

  it("saves nowhere when the prompt made no offer", async () => {
    (sut as any).notificationQueue = [queued()];
    await (sut as any).keykeeperSaveInOtherAccount(tab);
    expect(workPersonal.saveInAccount).not.toHaveBeenCalled();
  });

  it("says why when the other account can't take it, and keeps the login for the prompt's own Save", async () => {
    (sut as any).notificationQueue = [queued()];
    await (sut as any).keykeeperSaveExtras(tab, queued().data, true);
    workPersonal.saveInAccount.mockRejectedValue(new Error("Unlock that account first."));
    await (sut as any).keykeeperSaveInOtherAccount(tab);
    expect(tabSendMessageData).toHaveBeenCalledWith(tab, "saveCipherAttemptCompleted", {
      error: "Unlock that account first.",
    });
    expect((sut as any).notificationQueue).toHaveLength(1);
  });

  it("remembers No for the offer's site, on this device", async () => {
    await (sut as any).keykeeperSaveExtras(tab, queued().data, true);
    await (sut as any).keykeeperNudgeNo(tab);
    expect(nudges.rememberNo).toHaveBeenCalledWith("netflix.example.com");
    nudges.rememberNo.mockClear();
    await (sut as any).keykeeperNudgeNo(tab);
    expect(nudges.rememberNo).not.toHaveBeenCalled();
  });

  it("offers nothing for a site after the person saved there in the usual way", async () => {
    (sut as any).notificationQueue = [queued()];
    await (sut as any).keykeeperSaveExtras(tab, queued().data, true);
    cipherService.createWithServer.mockResolvedValue(new CipherView());
    await (sut as any).saveOrUpdateCredentials(tab, null, false, undefined);
    await (sut as any).keykeeperSaveInOtherAccount(tab);
    expect(workPersonal.saveInAccount).not.toHaveBeenCalled();
  });
});
