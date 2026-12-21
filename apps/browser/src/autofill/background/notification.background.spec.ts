import { mock, MockProxy } from "jest-mock-extended";
import { BehaviorSubject, firstValueFrom, of, Subject } from "rxjs";

import { CollectionService } from "@bitwarden/admin-console/common";
import { OrganizationService } from "@bitwarden/common/admin-console/abstractions/organization/organization.service.abstraction";
import { PolicyService } from "@bitwarden/common/admin-console/abstractions/policy/policy.service.abstraction";
import { Organization } from "@bitwarden/common/admin-console/models/domain/organization";
import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { AuthenticationStatus } from "@bitwarden/common/auth/enums/authentication-status";
import { AuthService } from "@bitwarden/common/auth/services/auth.service";
import { ExtensionCommand } from "@bitwarden/common/autofill/constants";
import { DomainSettingsService } from "@bitwarden/common/autofill/services/domain-settings.service";
import { UserNotificationSettingsServiceAbstraction } from "@bitwarden/common/autofill/services/user-notification-settings.service";
import { ProductTierType } from "@bitwarden/common/billing/enums";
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
import { SelfHostedEnvironment } from "@bitwarden/common/platform/services/default-environment.service";
import { ThemeStateService } from "@bitwarden/common/platform/theming/theme-state.service";
import { mockAccountInfoWith } from "@bitwarden/common/spec";
import { CipherId, UserId } from "@bitwarden/common/types/guid";
import { ChangeLoginPasswordService } from "@bitwarden/common/vault/abstractions/change-login-password.service";
import { CipherRepromptType } from "@bitwarden/common/vault/enums/cipher-reprompt-type";
import { CipherView } from "@bitwarden/common/vault/models/view/cipher.view";
import { FolderView } from "@bitwarden/common/vault/models/view/folder.view";
import { CipherService } from "@bitwarden/common/vault/services/cipher.service";
import { FolderService } from "@bitwarden/common/vault/services/folder/folder.service";
import { TaskService, SecurityTask } from "@bitwarden/common/vault/tasks";
import { SecurityTaskStatus, SecurityTaskType } from "@bitwarden/common/vault/tasks/enums";

import { BrowserApi } from "../../platform/browser/browser-api";
import { NotificationType } from "../enums/notification-type.enum";
import { Fido2Background } from "../fido2/background/abstractions/fido2.background";
import { noteFill } from "../keykeeper/hidden-fills";
import { NOTIFICATION_BAR_PORT } from "../notification/keykeeper-bar-port";
import { FormData } from "../services/abstractions/autofill.service";
import AutofillService from "../services/autofill.service";
import {
  createAutofillPageDetailsMock,
  createChromeTabMock,
  createPortSpyMock,
} from "../spec/autofill-mocks";
import {
  crossContextBoundary,
  flushPromises,
  sendMockExtensionMessage,
  triggerPortOnDisconnectEvent,
  triggerRuntimeOnConnectEvent,
} from "../spec/testing-utils";

import {
  AddChangePasswordNotificationQueueMessage,
  AddLoginQueueMessage,
  AddUnlockVaultQueueMessage,
  ADD_TO_LOCKED_VAULT_PENDING_NOTIFICATIONS,
  LockedVaultPendingNotificationsData,
  NotificationBackgroundExtensionMessage,
  RETRY_SENDER,
  RETRY_WHEN_UNLOCK_COMPLETED,
} from "./abstractions/notification.background";
import { ModifyLoginCipherFormData } from "./abstractions/overlay-notifications.background";
import NotificationBackground from "./notification.background";

jest.mock("rxjs", () => {
  const rxjs = jest.requireActual("rxjs");
  const { firstValueFrom } = rxjs;
  return {
    ...rxjs,
    firstValueFrom: jest.fn(firstValueFrom),
  };
});

describe("NotificationBackground", () => {
  const messagingService = mock<MessagingService>();
  const taskService = mock<TaskService>();
  let notificationBackground: NotificationBackground;
  // A real channel rather than a mock: what is under test is that the class reads the
  // channel's own messages, which no mocked listener would demonstrate.
  let intraprocessMessageSender: IntraprocessMessageSender;
  let externalMessages: Subject<Message<Record<string, unknown>>>;
  const autofillService = mock<AutofillService>();
  const cipherService = mock<CipherService>();
  const collectionService = mock<CollectionService>();
  let activeAccountStatusMock$: BehaviorSubject<AuthenticationStatus>;
  let authService: MockProxy<AuthService>;
  const policyAppliesToUser$ = new BehaviorSubject<boolean>(true);
  const policyService = mock<PolicyService>({
    policyAppliesToUser$: jest.fn().mockReturnValue(policyAppliesToUser$),
  });
  const folderService = mock<FolderService>();
  const enableChangedPasswordPromptMock$ = new BehaviorSubject(true);
  const enableAddedLoginPromptMock$ = new BehaviorSubject(true);
  const userNotificationSettingsService = mock<UserNotificationSettingsServiceAbstraction>();
  userNotificationSettingsService.enableChangedPasswordPrompt$ = enableChangedPasswordPromptMock$;
  userNotificationSettingsService.enableAddedLoginPrompt$ = enableAddedLoginPromptMock$;

  const domainSettingsService = mock<DomainSettingsService>();
  const environmentService = mock<EnvironmentService>();
  const logService = mock<LogService>();
  const selectedThemeMock$ = new BehaviorSubject(ThemeTypes.Light);
  const themeStateService = mock<ThemeStateService>();
  themeStateService.selectedTheme$ = selectedThemeMock$;
  const enableNotificationAnimationMock$ = new BehaviorSubject(true);
  autofillService.enableNotificationAnimation$ = enableNotificationAnimationMock$;
  const configService = mock<ConfigService>();
  const accountService = mock<AccountService>();
  const organizationService = mock<OrganizationService>();
  const fido2Background = mock<Fido2Background>();
  fido2Background.shouldDeferVaultNotificationsForPasskeyUi.mockReturnValue(false);
  const changeLoginPasswordService = mock<ChangeLoginPasswordService>();

  const userId = "testId" as UserId;
  const activeAccountSubject = new BehaviorSubject({
    id: userId,
    ...mockAccountInfoWith({
      email: "test@example.com",
      name: "Test User",
    }),
  });

  beforeEach(() => {
    intraprocessMessageSender = new IntraprocessMessageSender();
    externalMessages = new Subject<Message<Record<string, unknown>>>();
    activeAccountStatusMock$ = new BehaviorSubject(
      AuthenticationStatus.Locked as AuthenticationStatus,
    );
    authService = mock<AuthService>();
    authService.activeAccountStatus$ = activeAccountStatusMock$;
    accountService.activeAccount$ = activeAccountSubject;
    notificationBackground = new NotificationBackground(
      accountService,
      authService,
      autofillService,
      cipherService,
      collectionService,
      configService,
      domainSettingsService,
      environmentService,
      folderService,
      logService,
      organizationService,
      policyService,
      themeStateService,
      userNotificationSettingsService,
      taskService,
      changeLoginPasswordService,
      messagingService,
      fido2Background,
      intraprocessMessageSender,
      // Wired as `MainBackground` wires it, so ingest tagging is exercised rather than faked.
      new MessageListener(intraprocessMessageSender.messages$({ external$: externalMessages })),
    );
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe("convertAddLoginQueueMessageToCipherView", () => {
    it("returns a cipher view when passed an `AddLoginQueueMessage`", () => {
      const message: AddLoginQueueMessage = {
        type: "add",
        data: {
          username: "test",
          password: "password",
          uri: "https://example.com",
        },
        domain: "",
        tab: createChromeTabMock(),
        expires: new Date(),
        wasVaultLocked: false,
        launchTimestamp: 0,
      };
      const cipherView = notificationBackground["convertAddLoginQueueMessageToCipherView"](message);

      expect(cipherView.name).toEqual("example.com");
      expect(cipherView.login).toEqual({
        fido2Credentials: [],
        password: message.data.password,
        uris: [
          {
            _uri: message.data.uri,
          },
        ],
        username: message.data.username,
      });
    });

    it("returns a cipher view assigned to an existing folder id", () => {
      const folderId = "folder-id";
      const message: AddLoginQueueMessage = {
        type: "add",
        data: {
          username: "test",
          password: "password",
          uri: "https://example.com",
        },
        domain: "example.com",
        tab: createChromeTabMock(),
        expires: new Date(),
        wasVaultLocked: false,
        launchTimestamp: 0,
      };
      const cipherView = notificationBackground["convertAddLoginQueueMessageToCipherView"](
        message,
        folderId,
      );

      expect(cipherView.folderId).toEqual(folderId);
    });

    it("removes 'www.' prefix from hostname when generating cipher name", () => {
      const message: AddLoginQueueMessage = {
        type: "add",
        data: {
          username: "test",
          password: "password",
          uri: "https://www.example.com",
        },
        domain: "www.example.com",
        tab: createChromeTabMock(),
        expires: new Date(),
        wasVaultLocked: false,
        launchTimestamp: 0,
      };
      const cipherView = notificationBackground["convertAddLoginQueueMessageToCipherView"](message);

      expect(cipherView.name).toEqual("example.com");
    });

    it("uses domain as fallback when hostname cannot be extracted from uri", () => {
      const message: AddLoginQueueMessage = {
        type: "add",
        data: {
          username: "test",
          password: "password",
          uri: "",
        },
        domain: "fallback-domain.com",
        tab: createChromeTabMock(),
        expires: new Date(),
        wasVaultLocked: false,
        launchTimestamp: 0,
      };
      const cipherView = notificationBackground["convertAddLoginQueueMessageToCipherView"](message);

      expect(cipherView.name).toEqual("fallback-domain.com");
    });
  });

  describe("queueMessageIsFromTabOrigin", () => {
    const createQueueMessage = (tab: chrome.tabs.Tab, domain = "example.com") =>
      mock<AddLoginQueueMessage>({
        type: NotificationType.AddLogin,
        domain,
        tab,
        data: { username: "", password: "", uri: "" },
        expires: new Date(),
        wasVaultLocked: false,
        launchTimestamp: 0,
      });

    it.each([
      {
        name: "returns false when the tab navigated away from the queued domain (shared tab reference)",
        tab: createChromeTabMock({ id: 1, url: "https://example.net" }),
        expected: false,
      },
      {
        name: "returns true when the tab URL matches the queued domain",
        tab: createChromeTabMock({ id: 1, url: "https://example.com/login" }),
        expected: true,
      },
      {
        name: "returns false when the tab URL has no extractable domain",
        tab: createChromeTabMock({ id: 1, url: undefined }),
        expected: false,
      },
    ])("$name", ({ tab, expected }) => {
      const message = createQueueMessage(tab);
      expect(notificationBackground["queueMessageIsFromTabOrigin"](message, tab)).toBe(expected);
    });
  });

  describe("getOrgData", () => {
    it("omits disabled organizations from the notification bar vault list for cipher flows", async () => {
      organizationService.organizations$.mockReturnValue(
        of([
          {
            id: "enabledOrg",
            name: "On",
            enabled: true,
            productTierType: ProductTierType.Teams,
          } as Organization,
          {
            id: "disabledOrg",
            name: "Off",
            enabled: false,
            productTierType: ProductTierType.Free,
          } as Organization,
        ]),
      );

      await expect(notificationBackground["getOrgData"]()).resolves.toEqual([
        { id: "enabledOrg", name: "On", productTierType: ProductTierType.Teams },
      ]);
    });

    it("returns an empty array when every organization is disabled", async () => {
      organizationService.organizations$.mockReturnValue(
        of([
          {
            id: "disabledOrgA",
            name: "Disabled Org A",
            enabled: false,
            productTierType: ProductTierType.Free,
          } as Organization,
          {
            id: "disabledOrgB",
            name: "Disabled Org B",
            enabled: false,
            productTierType: ProductTierType.Teams,
          } as Organization,
        ]),
      );

      await expect(notificationBackground["getOrgData"]()).resolves.toEqual([]);
    });

    it("returns every organization when all are enabled", async () => {
      organizationService.organizations$.mockReturnValue(
        of([
          {
            id: "firstEnabledOrg",
            name: "FirstOrg",
            enabled: true,
            productTierType: ProductTierType.Teams,
          } as Organization,
          {
            id: "secondEnabledOrg",
            name: "SecondOrg",
            enabled: true,
            productTierType: ProductTierType.Families,
          } as Organization,
          {
            id: "thirdDisabledOrg",
            name: "ThirdOrg",
            enabled: false,
            productTierType: ProductTierType.Families,
          } as Organization,
        ]),
      );

      await expect(notificationBackground["getOrgData"]()).resolves.toEqual([
        { id: "firstEnabledOrg", name: "FirstOrg", productTierType: ProductTierType.Teams },
        { id: "secondEnabledOrg", name: "SecondOrg", productTierType: ProductTierType.Families },
      ]);
    });
  });

  describe("notification bar extension message handlers and triggers", () => {
    let showSavedInBarSpy: jest.SpyInstance;

    beforeEach(() => {
      notificationBackground.init();
      // Keykeeper: these tests are of a bar that a prompt is open for, as its buttons act only
      // then; "Keykeeper: the bar talks only to the background" below tests that gate.
      jest
        .spyOn(notificationBackground as any, "keykeeperBarTab")
        .mockImplementation((sender: chrome.runtime.MessageSender) => sender?.tab ?? null);
      // Keykeeper: a save's result goes to the bar over its port, not through the page.
      showSavedInBarSpy = jest.spyOn(notificationBackground as any, "keykeeperShowSavedInBar");
    });

    it("ignores messages whose command does not match the expected handlers", () => {
      const message: NotificationBackgroundExtensionMessage = { command: "unknown" };
      jest.spyOn(notificationBackground as any, "handleSaveCipherMessage");

      sendMockExtensionMessage(message);

      expect(notificationBackground["handleSaveCipherMessage"]).not.toHaveBeenCalled();
    });

    describe("unlockCompleted subscription", () => {
      it("sends a `closeNotificationBar` message if the retryCommand is for `autofill_login", async () => {
        const retrySender = mock<chrome.runtime.MessageSender>({ tab: { id: 1 } });
        const data = {
          commandToRetry: {
            message: { command: ExtensionCommand.AutofillLogin },
            [RETRY_SENDER]: retrySender,
          },
        } as LockedVaultPendingNotificationsData;
        jest.spyOn(BrowserApi, "tabSendMessageData").mockImplementation();

        intraprocessMessageSender.send(RETRY_WHEN_UNLOCK_COMPLETED, { data });
        await flushPromises();

        // The bar is closed in the tab the retry was queued for, which the background retained;
        // there is no `chrome.runtime` sender on an intraprocess message to fall back to.
        expect(BrowserApi.tabSendMessageData).toHaveBeenCalledWith(
          retrySender.tab,
          "closeNotificationBar",
        );
      });

      it("triggers a retryHandler if the message target is `notification.background` and a handler exists", async () => {
        const retrySender = mock<chrome.runtime.MessageSender>({
          tab: { id: 1 } as chrome.tabs.Tab,
        });
        const data = {
          commandToRetry: {
            message: { command: "bgSaveCipher" },
            [RETRY_SENDER]: retrySender,
          },
          target: "notification.background",
        } as LockedVaultPendingNotificationsData;
        jest.spyOn(notificationBackground as any, "handleSaveCipherMessage").mockImplementation();

        intraprocessMessageSender.send(RETRY_WHEN_UNLOCK_COMPLETED, { data });
        await flushPromises();

        expect(notificationBackground["handleSaveCipherMessage"]).toHaveBeenCalledWith(
          data.commandToRetry.message,
          data.commandToRetry[RETRY_SENDER],
        );
      });

      // Both effects of `handleUnlockCompleted` need a sender, and one fixture can only reach
      // one of them: an allowed retry command closes the bar but has no `extensionMessageHandlers`
      // entry, and `bgSaveCipher` has a handler but is not an allowed command.
      it.each([
        {
          effect: "closes the notification bar",
          command: ExtensionCommand.AutofillLogin,
        },
        {
          effect: "dispatches the retry handler",
          command: "bgSaveCipher",
        },
      ])(
        "security: drops a retry whose sender did not survive leaving this context, so it never $effect",
        async ({ command }) => {
          const data = crossContextBoundary({
            commandToRetry: {
              message: { command },
              [RETRY_SENDER]: { tab: createChromeTabMock({ id: 1 }) },
            },
            target: "notification.background",
          });
          jest.spyOn(BrowserApi, "tabSendMessageData").mockImplementation();
          jest.spyOn(notificationBackground as any, "handleSaveCipherMessage").mockImplementation();

          intraprocessMessageSender.send(RETRY_WHEN_UNLOCK_COMPLETED, { data });
          await flushPromises();

          expect(BrowserApi.tabSendMessageData).not.toHaveBeenCalled();
          expect(notificationBackground["handleSaveCipherMessage"]).not.toHaveBeenCalled();
        },
      );

      it("security: drops a retry whose sender names no tab", async () => {
        // Both effects act on the tab: the bar is closed in it, and the dispatched handlers read
        // it. A sender without one would reach `retryHandler` regardless.
        jest.spyOn(BrowserApi, "tabSendMessageData").mockImplementation();
        jest.spyOn(notificationBackground as any, "handleSaveCipherMessage").mockImplementation();

        intraprocessMessageSender.send(RETRY_WHEN_UNLOCK_COMPLETED, {
          data: {
            commandToRetry: {
              message: { command: "bgSaveCipher" },
              [RETRY_SENDER]: { frameId: 0 },
            },
            target: "notification.background",
          },
        });
        await flushPromises();

        expect(BrowserApi.tabSendMessageData).not.toHaveBeenCalled();
        expect(notificationBackground["handleSaveCipherMessage"]).not.toHaveBeenCalled();
      });

      it("security: ignores a retry that arrived from another context", async () => {
        // `commandToRetry.message.command` is dispatched through `extensionMessageHandlers`, so
        // honouring a payload from outside the background would be arbitrary handler dispatch
        // with an attacker-authored sender.
        jest.spyOn(notificationBackground as any, "handleSaveCipherMessage").mockImplementation();

        externalMessages.next({
          command: RETRY_WHEN_UNLOCK_COMPLETED.command,
          data: {
            commandToRetry: {
              message: { command: "bgSaveCipher" },
              [RETRY_SENDER]: { tab: createChromeTabMock({ id: 1 }) },
            },
            target: "notification.background",
          },
        } as unknown as Message<Record<string, unknown>>);
        await flushPromises();

        expect(notificationBackground["handleSaveCipherMessage"]).not.toHaveBeenCalled();
      });
    });

    describe("bgGetFolderData message handler", () => {
      it("returns a list of folders", async () => {
        const folderView = mock<FolderView>({ id: "folder-id" });
        const folderViews = [folderView];
        const message: NotificationBackgroundExtensionMessage = {
          command: "bgGetFolderData",
        };
        jest.spyOn(notificationBackground as any, "getFolderData");
        (firstValueFrom as jest.Mock).mockResolvedValueOnce(folderViews);

        sendMockExtensionMessage(message);
        await flushPromises();

        expect(notificationBackground["getFolderData"]).toHaveBeenCalled();
        expect(firstValueFrom).toHaveBeenCalled();
      });
    });

    describe("bgCloseNotificationBar message handler", () => {
      it("sends a `closeNotificationBar` message to the sender tab", async () => {
        const sender = mock<chrome.runtime.MessageSender>({ tab: { id: 1 } });
        const message: NotificationBackgroundExtensionMessage = {
          command: "bgCloseNotificationBar",
        };
        jest.spyOn(BrowserApi, "tabSendMessageData").mockImplementation();

        sendMockExtensionMessage(message, sender);
        await flushPromises();

        expect(BrowserApi.tabSendMessageData).toHaveBeenCalledWith(
          sender.tab,
          "closeNotificationBar",
          { fadeOutNotification: false },
        );
      });
    });

    describe("bgAdjustNotificationBar message handler", () => {
      it("sends a `adjustNotificationBar` message to the sender tab", async () => {
        const sender = mock<chrome.runtime.MessageSender>({ tab: { id: 1 } });
        const message: NotificationBackgroundExtensionMessage = {
          command: "bgAdjustNotificationBar",
          data: { height: 100 },
        };
        jest.spyOn(BrowserApi, "tabSendMessageData").mockImplementation();

        sendMockExtensionMessage(message, sender);
        await flushPromises();

        expect(BrowserApi.tabSendMessageData).toHaveBeenCalledWith(
          sender.tab,
          "adjustNotificationBar",
          message.data,
        );
      });
    });

    describe("bgOpenChangePasswordUrl message handler", () => {
      const tabUrl = "https://jest-testing-website.com";

      function createMockCipher(overrides: Partial<CipherView> = {}): CipherView {
        return {
          id: "cipher-1",
          deletedDate: null,
          ...overrides,
        } as CipherView;
      }

      function createMockSecurityTask(overrides: Partial<SecurityTask> = {}): SecurityTask {
        return {
          cipherId: "cipher-1",
          status: SecurityTaskStatus.Pending,
          type: SecurityTaskType.UpdateAtRiskCredential,
          ...overrides,
        } as SecurityTask;
      }

      let createNewTabSpy: jest.SpyInstance;

      beforeEach(() => {
        changeLoginPasswordService.getChangePasswordUrl.mockReset();
        taskService.tasksEnabled$.mockReturnValue(of(true));
        taskService.pendingTasks$.mockReturnValue(of([]));
        createNewTabSpy = jest.spyOn(BrowserApi, "createNewTab").mockResolvedValue(null as any);
      });

      it("opens a new tab with the trusted change-password URL when a matching cipher and task exist", async () => {
        const cipher = createMockCipher();
        const task = createMockSecurityTask();
        const sender = mock<chrome.runtime.MessageSender>({
          tab: { id: 1, url: tabUrl },
        });
        cipherService.getAllDecryptedForUrl.mockResolvedValue([cipher]);
        taskService.pendingTasks$.mockReturnValue(of([task]));
        changeLoginPasswordService.getChangePasswordUrl.mockResolvedValue(
          "https://jest-testing-website.com/.well-known/change-password",
        );

        sendMockExtensionMessage({ command: "bgOpenChangePasswordUrl" }, sender);
        await flushPromises();

        expect(cipherService.getAllDecryptedForUrl).toHaveBeenCalledWith(tabUrl, userId);
        expect(changeLoginPasswordService.getChangePasswordUrl).toHaveBeenCalledWith(cipher);
        expect(createNewTabSpy).toHaveBeenCalledWith(
          "https://jest-testing-website.com/.well-known/change-password",
        );
      });

      it("does nothing when the sender tab has no URL", async () => {
        const sender = mock<chrome.runtime.MessageSender>({
          tab: { id: 1, url: undefined },
        });

        sendMockExtensionMessage({ command: "bgOpenChangePasswordUrl" }, sender);
        await flushPromises();

        expect(cipherService.getAllDecryptedForUrl).not.toHaveBeenCalled();
        expect(createNewTabSpy).not.toHaveBeenCalled();
      });

      it("does nothing when there is no active user", async () => {
        const sender = mock<chrome.runtime.MessageSender>({
          tab: { id: 1, url: tabUrl },
        });
        activeAccountSubject.next(null as any);

        sendMockExtensionMessage({ command: "bgOpenChangePasswordUrl" }, sender);
        await flushPromises();

        expect(cipherService.getAllDecryptedForUrl).not.toHaveBeenCalled();
        expect(createNewTabSpy).not.toHaveBeenCalled();

        // Restore active account for subsequent tests
        activeAccountSubject.next({
          id: userId,
          ...mockAccountInfoWith({ email: "test@example.com", name: "Test User" }),
        });
      });

      it("does nothing when no ciphers match the tab URL", async () => {
        const sender = mock<chrome.runtime.MessageSender>({
          tab: { id: 1, url: tabUrl },
        });
        cipherService.getAllDecryptedForUrl.mockResolvedValue([]);

        sendMockExtensionMessage({ command: "bgOpenChangePasswordUrl" }, sender);
        await flushPromises();

        expect(cipherService.getAllDecryptedForUrl).toHaveBeenCalledWith(tabUrl, userId);
        expect(createNewTabSpy).not.toHaveBeenCalled();
      });

      it("does nothing when no pending security tasks exist", async () => {
        const cipher = createMockCipher();
        const sender = mock<chrome.runtime.MessageSender>({
          tab: { id: 1, url: tabUrl },
        });
        cipherService.getAllDecryptedForUrl.mockResolvedValue([cipher]);
        taskService.pendingTasks$.mockReturnValue(of([]));

        sendMockExtensionMessage({ command: "bgOpenChangePasswordUrl" }, sender);
        await flushPromises();

        expect(cipherService.getAllDecryptedForUrl).toHaveBeenCalled();
        expect(createNewTabSpy).not.toHaveBeenCalled();
      });

      it("skips soft-deleted ciphers", async () => {
        const cipher = createMockCipher({ deletedDate: new Date() });
        const task = createMockSecurityTask();
        const sender = mock<chrome.runtime.MessageSender>({
          tab: { id: 1, url: tabUrl },
        });
        cipherService.getAllDecryptedForUrl.mockResolvedValue([cipher]);
        taskService.pendingTasks$.mockReturnValue(of([task]));

        sendMockExtensionMessage({ command: "bgOpenChangePasswordUrl" }, sender);
        await flushPromises();

        expect(changeLoginPasswordService.getChangePasswordUrl).not.toHaveBeenCalled();
        expect(createNewTabSpy).not.toHaveBeenCalled();
      });

      it("does nothing when no task references any matched cipher", async () => {
        const cipher = createMockCipher({ id: "cipher-1" });
        const task = createMockSecurityTask({ cipherId: "cipher-999" as CipherId });
        const sender = mock<chrome.runtime.MessageSender>({
          tab: { id: 1, url: tabUrl },
        });
        cipherService.getAllDecryptedForUrl.mockResolvedValue([cipher]);
        taskService.pendingTasks$.mockReturnValue(of([task]));

        sendMockExtensionMessage({ command: "bgOpenChangePasswordUrl" }, sender);
        await flushPromises();

        expect(changeLoginPasswordService.getChangePasswordUrl).not.toHaveBeenCalled();
        expect(createNewTabSpy).not.toHaveBeenCalled();
      });

      it("does nothing when getChangePasswordUrl returns null", async () => {
        const cipher = createMockCipher();
        const task = createMockSecurityTask();
        const sender = mock<chrome.runtime.MessageSender>({
          tab: { id: 1, url: tabUrl },
        });
        cipherService.getAllDecryptedForUrl.mockResolvedValue([cipher]);
        taskService.pendingTasks$.mockReturnValue(of([task]));
        changeLoginPasswordService.getChangePasswordUrl.mockResolvedValue(null);

        sendMockExtensionMessage({ command: "bgOpenChangePasswordUrl" }, sender);
        await flushPromises();

        expect(changeLoginPasswordService.getChangePasswordUrl).toHaveBeenCalledWith(cipher);
        expect(createNewTabSpy).not.toHaveBeenCalled();
      });

      it("does nothing when sender has no tab", async () => {
        const sender = mock<chrome.runtime.MessageSender>({ tab: undefined });

        sendMockExtensionMessage({ command: "bgOpenChangePasswordUrl" }, sender);
        await flushPromises();

        expect(createNewTabSpy).not.toHaveBeenCalled();
      });
    });

    describe("bgTriggerAddLoginNotification message handler", () => {
      let tab: chrome.tabs.Tab;
      let sender: chrome.runtime.MessageSender;
      let getEnableAddedLoginPromptSpy: jest.SpyInstance;
      let pushAddLoginToQueueSpy: jest.SpyInstance;
      let pushChangePasswordToQueueSpy: jest.SpyInstance;
      let getAllDecryptedForUrlSpy: jest.SpyInstance;
      const mockModifyLoginCipherFormData: ModifyLoginCipherFormData = {
        username: "test",
        password: "password",
        uri: "https://example.com",
        newPassword: "",
      };
      beforeEach(() => {
        tab = createChromeTabMock();
        sender = mock<chrome.runtime.MessageSender>({ tab });
        getEnableAddedLoginPromptSpy = jest.spyOn(
          notificationBackground as any,
          "getEnableAddedLoginPrompt",
        );

        pushAddLoginToQueueSpy = jest.spyOn(notificationBackground as any, "pushAddLoginToQueue");
        pushChangePasswordToQueueSpy = jest.spyOn(
          notificationBackground as any,
          "pushChangePasswordToQueue",
        );
        getAllDecryptedForUrlSpy = jest.spyOn(cipherService, "getAllDecryptedForUrl");
      });

      it("skips attempting to add the login if the user is logged out", async () => {
        const data: ModifyLoginCipherFormData = mockModifyLoginCipherFormData;
        activeAccountStatusMock$.next(AuthenticationStatus.LoggedOut);

        await notificationBackground.triggerAddLoginNotification(data, tab);

        expect(getEnableAddedLoginPromptSpy).not.toHaveBeenCalled();
        expect(pushAddLoginToQueueSpy).not.toHaveBeenCalled();
      });

      it("skips attempting to add the login if the login data does not contain a valid url", async () => {
        const data: ModifyLoginCipherFormData = {
          ...mockModifyLoginCipherFormData,
          uri: "",
        };
        activeAccountStatusMock$.next(AuthenticationStatus.Unlocked);

        await notificationBackground.triggerAddLoginNotification(data, tab);

        expect(getEnableAddedLoginPromptSpy).not.toHaveBeenCalled();
        expect(pushAddLoginToQueueSpy).not.toHaveBeenCalled();
      });

      it("skips attempting to add the login if the user with a locked vault has disabled the login notification", async () => {
        const data: ModifyLoginCipherFormData = mockModifyLoginCipherFormData;
        activeAccountStatusMock$.next(AuthenticationStatus.Locked);
        getEnableAddedLoginPromptSpy.mockReturnValueOnce(false);

        await notificationBackground.triggerAddLoginNotification(data, tab);

        expect(getEnableAddedLoginPromptSpy).toHaveBeenCalled();
        expect(getAllDecryptedForUrlSpy).not.toHaveBeenCalled();
        expect(pushAddLoginToQueueSpy).not.toHaveBeenCalled();
        expect(pushChangePasswordToQueueSpy).not.toHaveBeenCalled();
      });

      it("skips attempting to add the login if the user with an unlocked vault has disabled the login notification", async () => {
        const data: ModifyLoginCipherFormData = mockModifyLoginCipherFormData;
        activeAccountStatusMock$.next(AuthenticationStatus.Unlocked);
        getEnableAddedLoginPromptSpy.mockReturnValueOnce(false);
        getAllDecryptedForUrlSpy.mockResolvedValueOnce([]);

        await notificationBackground.triggerAddLoginNotification(data, tab);

        expect(getEnableAddedLoginPromptSpy).toHaveBeenCalled();
        expect(getAllDecryptedForUrlSpy).toHaveBeenCalled();
        expect(pushAddLoginToQueueSpy).not.toHaveBeenCalled();
        expect(pushChangePasswordToQueueSpy).not.toHaveBeenCalled();
      });

      it("skips attempting to change the password for an existing login if the password has not changed", async () => {
        const data: ModifyLoginCipherFormData = mockModifyLoginCipherFormData;
        activeAccountStatusMock$.next(AuthenticationStatus.Unlocked);
        getEnableAddedLoginPromptSpy.mockReturnValueOnce(true);
        getAllDecryptedForUrlSpy.mockResolvedValueOnce([
          mock<CipherView>({
            viewPassword: true,
            login: { username: "test", password: "password" },
          }),
        ]);

        await notificationBackground.triggerAddLoginNotification(data, tab);

        expect(getEnableAddedLoginPromptSpy).toHaveBeenCalled();
        expect(getAllDecryptedForUrlSpy).toHaveBeenCalled();
        expect(pushAddLoginToQueueSpy).not.toHaveBeenCalled();
        expect(pushChangePasswordToQueueSpy).not.toHaveBeenCalled();
      });

      it("adds the login to the queue if the user has a locked account", async () => {
        const data: ModifyLoginCipherFormData = mockModifyLoginCipherFormData;
        activeAccountStatusMock$.next(AuthenticationStatus.Locked);
        getEnableAddedLoginPromptSpy.mockReturnValueOnce(true);

        await notificationBackground.triggerAddLoginNotification(data, tab);

        expect(pushAddLoginToQueueSpy).toHaveBeenCalledWith(
          "example.com",
          {
            url: data.uri,
            username: data.username,
            password: data.password,
          },
          sender.tab,
          true, // will yield an unlock followed by a new password notification
        );
      });

      it("adds the login to the queue if the user has an unlocked account and the login is new", async () => {
        const data: ModifyLoginCipherFormData = {
          ...mockModifyLoginCipherFormData,
          username: "",
        };

        activeAccountStatusMock$.next(AuthenticationStatus.Unlocked);
        getEnableAddedLoginPromptSpy.mockReturnValueOnce(true);
        getAllDecryptedForUrlSpy.mockResolvedValueOnce([
          mock<CipherView>({
            viewPassword: true,
            login: { username: "anotherTestUsername", password: "password" },
          }),
        ]);

        await notificationBackground.triggerAddLoginNotification(data, tab);

        expect(pushAddLoginToQueueSpy).toHaveBeenCalledWith(
          "example.com",
          {
            url: data.uri,
            username: data.username,
            password: data.password,
          },
          sender.tab,
        );
      });
    });

    describe("Keykeeper: a password the person can't see", () => {
      let tab: chrome.tabs.Tab;
      let pushAddLoginToQueueSpy: jest.SpyInstance;
      let pushChangePasswordToQueueSpy: jest.SpyInstance;
      const hidden = mock<CipherView>({
        viewPassword: false,
        id: "hidden-1",
        login: { username: "frontdesk", password: "lakeside-guest-2026" },
      });

      beforeEach(() => {
        tab = createChromeTabMock();
        jest
          .spyOn(notificationBackground as any, "getEnableAddedLoginPrompt")
          .mockReturnValue(true);
        jest
          .spyOn(notificationBackground as any, "getEnableChangedPasswordPrompt")
          .mockReturnValue(true);
        pushAddLoginToQueueSpy = jest
          .spyOn(notificationBackground as any, "pushAddLoginToQueue")
          .mockResolvedValue(undefined);
        pushChangePasswordToQueueSpy = jest
          .spyOn(notificationBackground as any, "pushChangePasswordToQueue")
          .mockResolvedValue(undefined);
        jest.spyOn(cipherService, "getAllDecryptedForUrl").mockResolvedValue([hidden]);
        activeAccountStatusMock$.next(AuthenticationStatus.Unlocked);
        // Whatever filled the tab last in another test is forgotten.
        noteFill(tab.id, "https://example.com", { viewPassword: true });
      });

      afterEach(() => {
        jest.restoreAllMocks();
      });

      it("isn't offered for saving, under another username, nor for an update", async () => {
        const data: ModifyLoginCipherFormData = {
          username: "someone-else",
          password: "lakeside-guest-2026",
          uri: "https://example.com",
          newPassword: "",
        };

        expect(await notificationBackground.triggerAddLoginNotification(data, tab)).toBe(false);
        expect(await notificationBackground.triggerCipherNotification(data, tab)).toBe(false);
        expect(
          await notificationBackground.triggerChangedPasswordNotification(
            { ...data, username: "frontdesk", newPassword: "lakeside-guest-2027" },
            tab,
          ),
        ).toBe(false);
        expect(pushAddLoginToQueueSpy).not.toHaveBeenCalled();
        expect(pushChangePasswordToQueueSpy).not.toHaveBeenCalled();
      });

      it("isn't offered while an item that hides its passwords filled the tab last, on that site", async () => {
        noteFill(tab.id, "https://example.com/login", hidden);
        const data: ModifyLoginCipherFormData = {
          username: "someone-else",
          password: "changed-in-the-page",
          uri: "https://example.com",
          newPassword: "",
        };

        expect(await notificationBackground.triggerAddLoginNotification(data, tab)).toBe(false);
        expect(await notificationBackground.triggerCipherNotification(data, tab)).toBe(false);
        expect(pushAddLoginToQueueSpy).not.toHaveBeenCalled();

        // Another site in the tab, or an item they can see filling it, and the prompt is back.
        expect(
          await notificationBackground.triggerAddLoginNotification(
            { ...data, uri: "https://other.example.test" },
            tab,
          ),
        ).toBe(true);
        noteFill(tab.id, "https://example.com", { viewPassword: true });
        expect(await notificationBackground.triggerAddLoginNotification(data, tab)).toBe(true);
      });
    });

    describe("bgTriggerChangedPasswordNotification message handler", () => {
      let tab: chrome.tabs.Tab;
      let sender: chrome.runtime.MessageSender;
      let getEnableChangedPasswordPromptSpy: jest.SpyInstance;
      let pushChangePasswordToQueueSpy: jest.SpyInstance;
      let getAllDecryptedForUrlSpy: jest.SpyInstance;
      const mockModifyLoginCipherFormData: ModifyLoginCipherFormData = {
        username: "",
        uri: "",
        password: "currentPassword",
        newPassword: "newPassword",
      };

      beforeEach(() => {
        tab = createChromeTabMock();
        sender = mock<chrome.runtime.MessageSender>({ tab });
        getEnableChangedPasswordPromptSpy = jest.spyOn(
          notificationBackground as any,
          "getEnableChangedPasswordPrompt",
        );

        pushChangePasswordToQueueSpy = jest.spyOn(
          notificationBackground as any,
          "pushChangePasswordToQueue",
        );
        getAllDecryptedForUrlSpy = jest.spyOn(cipherService, "getAllDecryptedForUrl");
      });

      afterEach(() => {
        getEnableChangedPasswordPromptSpy.mockRestore();
        pushChangePasswordToQueueSpy.mockRestore();
        getAllDecryptedForUrlSpy.mockRestore();
      });

      it("skips attempting to change the password for an existing login if the user has disabled changing the password notification", async () => {
        const data: ModifyLoginCipherFormData = {
          ...mockModifyLoginCipherFormData,
        };
        activeAccountStatusMock$.next(AuthenticationStatus.Unlocked);
        getEnableChangedPasswordPromptSpy.mockReturnValueOnce(false);
        getAllDecryptedForUrlSpy.mockResolvedValueOnce([
          mock<CipherView>({
            viewPassword: true,
            login: { username: "test", password: "oldPassword" },
          }),
        ]);

        await notificationBackground.triggerChangedPasswordNotification(data, tab);

        expect(pushChangePasswordToQueueSpy).not.toHaveBeenCalled();
      });

      it("skips attempting to add the change password message to the queue if the user is logged out", async () => {
        const data: ModifyLoginCipherFormData = {
          ...mockModifyLoginCipherFormData,
          uri: "https://example.com",
        };

        activeAccountStatusMock$.next(AuthenticationStatus.LoggedOut);

        await notificationBackground.triggerChangedPasswordNotification(data, tab);

        expect(pushChangePasswordToQueueSpy).not.toHaveBeenCalled();
      });

      it("skips attempting to add the change password message to the queue if the passed url is not valid", async () => {
        const data: ModifyLoginCipherFormData = mockModifyLoginCipherFormData;

        await notificationBackground.triggerChangedPasswordNotification(data, tab);

        expect(pushChangePasswordToQueueSpy).not.toHaveBeenCalled();
      });

      it("only only includes ciphers in notification data matching a username if username was present in the modify form data", async () => {
        const data: ModifyLoginCipherFormData = {
          ...mockModifyLoginCipherFormData,
          uri: "https://example.com",
          username: "userName",
        };

        activeAccountStatusMock$.next(AuthenticationStatus.Unlocked);
        getAllDecryptedForUrlSpy.mockResolvedValueOnce([
          mock<CipherView>({
            viewPassword: true,
            id: "cipher-id-1",
            login: { username: "test", password: "currentPassword" },
          }),
          mock<CipherView>({
            viewPassword: true,
            id: "cipher-id-2",
            login: { username: "username", password: "currentPassword" },
          }),
          mock<CipherView>({
            viewPassword: true,
            id: "cipher-id-3",
            login: { username: "uSeRnAmE", password: "currentPassword" },
          }),
        ]);

        await notificationBackground.triggerChangedPasswordNotification(data, tab);

        expect(pushChangePasswordToQueueSpy).toHaveBeenCalledWith(
          ["cipher-id-2", "cipher-id-3"],
          "example.com",
          data?.newPassword,
          sender.tab,
        );
      });

      it("adds a change password message to the queue with current password, if there is a current password, but no new password", async () => {
        const data: ModifyLoginCipherFormData = {
          ...mockModifyLoginCipherFormData,
          uri: "https://example.com",
          password: "newPasswordUpdatedElsewhere",
          newPassword: "",
        };
        activeAccountStatusMock$.next(AuthenticationStatus.Unlocked);
        getAllDecryptedForUrlSpy.mockResolvedValueOnce([
          mock<CipherView>({
            viewPassword: true,
            id: "cipher-id-1",
            login: { password: "currentPassword" },
          }),
        ]);
        await notificationBackground.triggerChangedPasswordNotification(data, tab);

        expect(pushChangePasswordToQueueSpy).toHaveBeenCalledWith(
          ["cipher-id-1"],
          "example.com",
          data?.password,
          sender.tab,
        );
      });

      it("adds a change password message to the queue with new password, if new password is provided", async () => {
        const data: ModifyLoginCipherFormData = {
          ...mockModifyLoginCipherFormData,
          uri: "https://example.com",
          password: "password2",
          newPassword: "password3",
        };
        activeAccountStatusMock$.next(AuthenticationStatus.Unlocked);
        getAllDecryptedForUrlSpy.mockResolvedValueOnce([
          mock<CipherView>({
            viewPassword: true,
            id: "cipher-id-1",
            login: { password: "password1" },
          }),
          mock<CipherView>({
            viewPassword: true,
            id: "cipher-id-4",
            login: { password: "password4" },
          }),
        ]);
        await notificationBackground.triggerChangedPasswordNotification(data, tab);

        expect(pushChangePasswordToQueueSpy).toHaveBeenCalledWith(
          ["cipher-id-1", "cipher-id-4"],
          "example.com",
          data?.newPassword,
          sender.tab,
        );
      });

      it("adds a change password message to the queue if the user has a locked account", async () => {
        const data: ModifyLoginCipherFormData = {
          ...mockModifyLoginCipherFormData,
          uri: "https://example.com",
        };

        activeAccountStatusMock$.next(AuthenticationStatus.Locked);

        await notificationBackground.triggerChangedPasswordNotification(data, tab);

        expect(pushChangePasswordToQueueSpy).toHaveBeenCalledWith(
          null,
          "example.com",
          data?.newPassword,
          sender.tab,
          true, // will yield an unlock followed by an update password notification
        );
      });

      it("doesn't add a password if there is no current or new password", async () => {
        const data: ModifyLoginCipherFormData = {
          ...mockModifyLoginCipherFormData,
          uri: "https://example.com",
          password: "",
          newPassword: "",
        };
        activeAccountStatusMock$.next(AuthenticationStatus.Unlocked);
        getAllDecryptedForUrlSpy.mockResolvedValueOnce([
          mock<CipherView>({
            viewPassword: true,
            login: { username: "test", password: "password" },
          }),
        ]);
        await notificationBackground.triggerChangedPasswordNotification(data, tab);

        expect(getAllDecryptedForUrlSpy).toHaveBeenCalled();
        expect(pushChangePasswordToQueueSpy).not.toHaveBeenCalled();
      });

      it("adds a change password message to the queue if a single cipher matches the passed current password", async () => {
        const data: ModifyLoginCipherFormData = {
          ...mockModifyLoginCipherFormData,
          uri: "https://example.com",
        };
        activeAccountStatusMock$.next(AuthenticationStatus.Unlocked);
        getAllDecryptedForUrlSpy.mockResolvedValueOnce([
          mock<CipherView>({
            viewPassword: true,
            id: "cipher-id",
            login: { username: "test", password: "currentPassword" },
          }),
        ]);

        await notificationBackground.triggerChangedPasswordNotification(data, tab);

        expect(pushChangePasswordToQueueSpy).toHaveBeenCalledWith(
          ["cipher-id"],
          "example.com",
          data?.newPassword,
          sender.tab,
        );
      });

      it("adds a change password message with all matching ciphers if no current password is passed and more than one cipher is found for a url", async () => {
        const data: ModifyLoginCipherFormData = {
          ...mockModifyLoginCipherFormData,
          uri: "https://example.com",
          password: "",
        };
        activeAccountStatusMock$.next(AuthenticationStatus.Unlocked);
        getAllDecryptedForUrlSpy.mockResolvedValueOnce([
          mock<CipherView>({
            viewPassword: true,
            id: "cipher-id-1",
            login: { username: "test", password: "password" },
          }),
          mock<CipherView>({
            viewPassword: true,
            id: "cipher-id-2",
            login: { username: "test2", password: "password" },
          }),
        ]);

        await notificationBackground.triggerChangedPasswordNotification(data, tab);

        expect(pushChangePasswordToQueueSpy).toHaveBeenCalledWith(
          ["cipher-id-1", "cipher-id-2"],
          "example.com",
          data?.newPassword,
          sender.tab,
        );
      });

      it("adds a change password message to the queue if no current password is passed with the message, but a single cipher is matched for the uri", async () => {
        const data: ModifyLoginCipherFormData = {
          ...mockModifyLoginCipherFormData,
          uri: "https://example.com",
          password: "",
        };
        activeAccountStatusMock$.next(AuthenticationStatus.Unlocked);
        getAllDecryptedForUrlSpy.mockResolvedValueOnce([
          mock<CipherView>({
            viewPassword: true,
            id: "cipher-id",
            login: { username: "test", password: "password" },
          }),
        ]);

        await notificationBackground.triggerChangedPasswordNotification(data, tab);

        expect(pushChangePasswordToQueueSpy).toHaveBeenCalledWith(
          ["cipher-id"],
          "example.com",
          data?.newPassword,
          sender.tab,
        );
      });
    });

    describe("triggerCipherNotification message handler", () => {
      let tab: chrome.tabs.Tab;
      let sender: chrome.runtime.MessageSender;
      let getEnableChangedPasswordPromptSpy: jest.SpyInstance;
      let getEnableAddedLoginPromptSpy: jest.SpyInstance;
      let pushChangePasswordToQueueSpy: jest.SpyInstance;
      let pushAddLoginToQueueSpy: jest.SpyInstance;
      let getAllDecryptedForUrlSpy: jest.SpyInstance;
      const mockFormattedURI = "archive.org";
      const mockFormURI = "https://www.archive.org";
      const expectSkippedCheckingNotification = () => {
        expect(getAllDecryptedForUrlSpy).not.toHaveBeenCalled();
        expect(pushAddLoginToQueueSpy).not.toHaveBeenCalled();
        expect(pushChangePasswordToQueueSpy).not.toHaveBeenCalled();
      };

      beforeEach(() => {
        tab = createChromeTabMock();
        sender = mock<chrome.runtime.MessageSender>({ tab });
        getEnableAddedLoginPromptSpy = jest.spyOn(
          notificationBackground as any,
          "getEnableAddedLoginPrompt",
        );
        getEnableChangedPasswordPromptSpy = jest.spyOn(
          notificationBackground as any,
          "getEnableChangedPasswordPrompt",
        );
        pushChangePasswordToQueueSpy = jest.spyOn(
          notificationBackground as any,
          "pushChangePasswordToQueue",
        );
        pushAddLoginToQueueSpy = jest.spyOn(notificationBackground as any, "pushAddLoginToQueue");
        getAllDecryptedForUrlSpy = jest.spyOn(cipherService, "getAllDecryptedForUrl");
      });

      afterEach(() => {
        getEnableAddedLoginPromptSpy.mockRestore();
        getEnableChangedPasswordPromptSpy.mockRestore();
        pushChangePasswordToQueueSpy.mockRestore();
        pushAddLoginToQueueSpy.mockRestore();
        getAllDecryptedForUrlSpy.mockRestore();
      });

      it("skips checking if a notification should trigger if no fields were filled", async () => {
        const formEntryData: ModifyLoginCipherFormData = {
          newPassword: "",
          password: "",
          uri: mockFormURI,
          username: "",
        };

        const storedCiphersForURL = [
          mock<CipherView>({
            viewPassword: true,
            id: "cipher-id-1",
            login: { password: "I<3VogonPoetry", username: "ADent" },
          }),
        ];

        activeAccountStatusMock$.next(AuthenticationStatus.Unlocked);
        getAllDecryptedForUrlSpy.mockResolvedValueOnce(storedCiphersForURL);

        await notificationBackground.triggerCipherNotification(formEntryData, tab);

        expectSkippedCheckingNotification();
      });

      it("skips checking if a notification should trigger if the passed url is not valid", async () => {
        const formEntryData: ModifyLoginCipherFormData = {
          newPassword: "Bab3lPhs5h",
          password: "I<3VogonPoetry",
          uri: "",
          username: "ADent",
        };

        const storedCiphersForURL = [
          mock<CipherView>({
            viewPassword: true,
            id: "cipher-id-1",
            login: { password: "I<3VogonPoetry", username: "ADent" },
          }),
        ];

        activeAccountStatusMock$.next(AuthenticationStatus.Unlocked);
        getAllDecryptedForUrlSpy.mockResolvedValueOnce(storedCiphersForURL);

        await notificationBackground.triggerCipherNotification(formEntryData, tab);

        expectSkippedCheckingNotification();
      });

      it("skips checking if a notification should trigger when a passkey picker is active for the tab", async () => {
        const formEntryData: ModifyLoginCipherFormData = {
          newPassword: "",
          password: "",
          uri: mockFormURI,
          username: "ADent",
        };

        activeAccountStatusMock$.next(AuthenticationStatus.Unlocked);
        fido2Background.shouldDeferVaultNotificationsForPasskeyUi.mockReturnValueOnce(true);

        await notificationBackground.triggerCipherNotification(formEntryData, tab);

        expectSkippedCheckingNotification();
      });

      it("skips checking if a notification should trigger if the user has disabled both the new login and update password notification", async () => {
        const formEntryData: ModifyLoginCipherFormData = {
          newPassword: "Bab3lPhs5h",
          password: "I<3VogonPoetry",
          uri: mockFormURI,
          username: "ADent",
        };

        const storedCiphersForURL = [
          mock<CipherView>({
            viewPassword: true,
            login: { username: "ADent", password: "I<3VogonPoetry" },
          }),
        ];

        activeAccountStatusMock$.next(AuthenticationStatus.Unlocked);
        getEnableChangedPasswordPromptSpy.mockReturnValueOnce(false);
        getEnableAddedLoginPromptSpy.mockReturnValueOnce(false);
        getAllDecryptedForUrlSpy.mockResolvedValueOnce(storedCiphersForURL);

        await notificationBackground.triggerCipherNotification(formEntryData, tab);

        expectSkippedCheckingNotification();
      });

      it("skips checking if a notification should trigger if the user is logged out", async () => {
        const formEntryData: ModifyLoginCipherFormData = {
          newPassword: "Bab3lPhs5h",
          password: "I<3VogonPoetry",
          uri: mockFormURI,
          username: "ADent",
        };

        const storedCiphersForURL = [
          mock<CipherView>({
            viewPassword: true,
            login: { username: "ADent", password: "I<3VogonPoetry" },
          }),
        ];

        activeAccountStatusMock$.next(AuthenticationStatus.LoggedOut);
        getAllDecryptedForUrlSpy.mockResolvedValueOnce(storedCiphersForURL);

        await notificationBackground.triggerCipherNotification(formEntryData, tab);

        expectSkippedCheckingNotification();
      });

      it("skips checking if a notification should trigger if there is no active account", async () => {
        const formEntryData: ModifyLoginCipherFormData = {
          newPassword: "Bab3lPhs5h",
          password: "I<3VogonPoetry",
          uri: mockFormURI,
          username: "ADent",
        };

        const storedCiphersForURL = [
          mock<CipherView>({
            viewPassword: true,
            login: { username: "ADent", password: "I<3VogonPoetry" },
          }),
        ];

        accountService.activeAccount$ = new BehaviorSubject(null);
        getAllDecryptedForUrlSpy.mockResolvedValueOnce(storedCiphersForURL);

        await notificationBackground.triggerCipherNotification(formEntryData, tab);

        expectSkippedCheckingNotification();
      });

      it("skips checking if a notification should trigger if the values for the `password` and `newPassword` fields match (no change)", async () => {
        const formEntryData: ModifyLoginCipherFormData = {
          newPassword: "Beeblebrox4Prez",
          password: "Beeblebrox4Prez",
          uri: mockFormURI,
          username: "ADent",
        };

        const storedCiphersForURL = [
          mock<CipherView>({
            viewPassword: true,
            login: { username: "ADent", password: "I<3VogonPoetry" },
          }),
        ];

        getAllDecryptedForUrlSpy.mockResolvedValueOnce(storedCiphersForURL);

        await notificationBackground.triggerCipherNotification(formEntryData, tab);

        expectSkippedCheckingNotification();
      });

      // Keykeeper: locked, a username and password offer "unlock to save" when saving is on, as
      // triggerAddLoginNotification does, without waiting on the vault: unlocked, they offer to
      // save on a site with nothing saved, and a page could tell the two apart (DESIGN.md, "What
      // a web page learns from the extension"). Upstream offered nothing here.
      it("offers to unlock and save a username and password while the vault is locked, when saving is on", async () => {
        const formEntryData: ModifyLoginCipherFormData = {
          newPassword: "",
          password: "Beeblebrox4Prez",
          uri: mockFormURI,
          username: "ADent",
        };
        getEnableAddedLoginPromptSpy.mockResolvedValue(true);
        activeAccountStatusMock$.next(AuthenticationStatus.Locked);

        await expect(
          notificationBackground.triggerCipherNotification(formEntryData, tab),
        ).resolves.toBe(true);

        expect(getAllDecryptedForUrlSpy).not.toHaveBeenCalled();
        expect(pushChangePasswordToQueueSpy).not.toHaveBeenCalled();
        expect(pushAddLoginToQueueSpy).toHaveBeenCalledWith(
          mockFormattedURI,
          { username: "ADent", url: mockFormURI, password: "Beeblebrox4Prez" },
          tab,
          true,
        );
      });

      it("skips checking if a notification should trigger if the vault is locked, there is no value for the `newPassword` field, and saving is off", async () => {
        const formEntryData: ModifyLoginCipherFormData = {
          newPassword: "",
          password: "Beeblebrox4Prez",
          uri: mockFormURI,
          username: "ADent",
        };
        getEnableAddedLoginPromptSpy.mockResolvedValue(false);
        getEnableChangedPasswordPromptSpy.mockResolvedValue(true);
        activeAccountStatusMock$.next(AuthenticationStatus.Locked);

        await notificationBackground.triggerCipherNotification(formEntryData, tab);

        expectSkippedCheckingNotification();
      });

      describe("when `username` and `password` and `newPassword` fields are filled, ", () => {
        const formEntryData: ModifyLoginCipherFormData = {
          newPassword: "Edro2x",
          password: "UShallKnotPassword",
          uri: mockFormURI,
          username: "gandalfG",
        };

        it("and the user vault is locked, trigger an unlock notification", async () => {
          const storedCiphersForURL = [
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-1",
              login: { password: "galadriel4Eva", username: "gandalfW" },
            }),
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-2",
              login: { password: "Edro2x", username: "shadowfax" },
            }),
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-3",
              login: { password: "sting123", username: "BBaggins" },
            }),
          ];

          activeAccountStatusMock$.next(AuthenticationStatus.Locked);
          getAllDecryptedForUrlSpy.mockResolvedValueOnce(storedCiphersForURL);

          await notificationBackground.triggerCipherNotification(formEntryData, tab);

          expect(getAllDecryptedForUrlSpy).not.toHaveBeenCalled();
          expect(pushAddLoginToQueueSpy).not.toHaveBeenCalled();

          expect(pushChangePasswordToQueueSpy).toHaveBeenCalledWith(
            null,
            mockFormattedURI,
            formEntryData.newPassword,
            tab,
            true, // will yield an unlock prompt followed by an update password prompt
          );
        });

        it("and cipher update candidates match `newPassword` only, trigger a new cipher notification", async () => {
          const storedCiphersForURL = [
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-1",
              login: { password: "galadriel4Eva", username: "gandalfW" },
            }),
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-2",
              login: { password: "Edro2x", username: "shadowfax" },
            }),
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-3",
              login: { password: "sting123", username: "BBaggins" },
            }),
          ];

          activeAccountStatusMock$.next(AuthenticationStatus.Unlocked);
          getAllDecryptedForUrlSpy.mockResolvedValueOnce(storedCiphersForURL);

          await notificationBackground.triggerCipherNotification(formEntryData, tab);

          expect(pushChangePasswordToQueueSpy).not.toHaveBeenCalled();
          expect(pushAddLoginToQueueSpy).toHaveBeenCalledWith(
            mockFormattedURI,
            {
              password: formEntryData.newPassword,
              url: formEntryData.uri,
              username: formEntryData.username,
            },
            sender.tab,
          );
        });

        it("and cipher update candidates match `newPassword` only, do not trigger a new cipher notification if the new cipher notification setting is disabled", async () => {
          const storedCiphersForURL = [
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-1",
              login: { password: "galadriel4Eva", username: "gandalfW" },
            }),
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-2",
              login: { password: "Edro2x", username: "shadowfax" },
            }),
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-3",
              login: { password: "sting123", username: "BBaggins" },
            }),
          ];

          activeAccountStatusMock$.next(AuthenticationStatus.Unlocked);
          getAllDecryptedForUrlSpy.mockResolvedValueOnce(storedCiphersForURL);
          getEnableAddedLoginPromptSpy.mockReturnValueOnce(false);

          await notificationBackground.triggerCipherNotification(formEntryData, tab);

          expect(pushChangePasswordToQueueSpy).not.toHaveBeenCalled();
          expect(pushAddLoginToQueueSpy).not.toHaveBeenCalled();
        });

        it("and cipher update candidates match `password` only, trigger an update cipher notification with those candidates", async () => {
          const storedCiphersForURL = [
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-1",
              login: { password: "UShallKnotPassword", username: "gandalfW" },
            }),
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-2",
              login: { password: "UShallKnotPassword", username: "shadowfax" },
            }),
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-3",
              login: { password: "sting123", username: "BBaggins" },
            }),
          ];

          activeAccountStatusMock$.next(AuthenticationStatus.Unlocked);
          getAllDecryptedForUrlSpy.mockResolvedValueOnce(storedCiphersForURL);

          await notificationBackground.triggerCipherNotification(formEntryData, tab);

          expect(pushAddLoginToQueueSpy).not.toHaveBeenCalled();
          expect(pushChangePasswordToQueueSpy).toHaveBeenCalledWith(
            ["cipher-id-1", "cipher-id-2"],
            mockFormattedURI,
            formEntryData.newPassword,
            sender.tab,
          );
        });

        it("and cipher update candidates match `password` only, do not trigger an update cipher notification if the update notification setting is disabled", async () => {
          const storedCiphersForURL = [
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-1",
              login: { password: "UShallKnotPassword", username: "gandalfW" },
            }),
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-2",
              login: { password: "UShallKnotPassword", username: "shadowfax" },
            }),
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-3",
              login: { password: "sting123", username: "BBaggins" },
            }),
          ];

          activeAccountStatusMock$.next(AuthenticationStatus.Unlocked);
          getAllDecryptedForUrlSpy.mockResolvedValueOnce(storedCiphersForURL);
          getEnableChangedPasswordPromptSpy.mockReturnValueOnce(false);

          await notificationBackground.triggerCipherNotification(formEntryData, tab);

          expect(pushChangePasswordToQueueSpy).not.toHaveBeenCalled();
          expect(pushAddLoginToQueueSpy).not.toHaveBeenCalled();
        });

        it("and cipher update candidates match `password` only, as well as `newPassword` only, trigger a new cipher notification", async () => {
          const storedCiphersForURL = [
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-1",
              login: { password: "UShallKnotPassword", username: "gandalfW" },
            }),
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-2",
              login: { password: "Edro2x", username: "TBombadil" },
            }),
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-3",
              login: { password: "UShallKnotPassword", username: "shadowfax" },
            }),
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-4",
              login: { password: "sting123", username: "BBaggins" },
            }),
          ];

          activeAccountStatusMock$.next(AuthenticationStatus.Unlocked);
          getAllDecryptedForUrlSpy.mockResolvedValueOnce(storedCiphersForURL);

          await notificationBackground.triggerCipherNotification(formEntryData, tab);

          expect(pushChangePasswordToQueueSpy).not.toHaveBeenCalled();
          expect(pushAddLoginToQueueSpy).toHaveBeenCalledWith(
            mockFormattedURI,
            {
              password: formEntryData.newPassword,
              url: formEntryData.uri,
              username: formEntryData.username,
            },
            sender.tab,
          );
        });

        it("and cipher update candidates match `username` only, trigger an update cipher notification with those candidates", async () => {
          const storedCiphersForURL = [
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-1",
              login: { password: "galadriel4Eva", username: "gandalfW" },
            }),
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-2",
              login: { password: "EdroEdro", username: "gandalfG" },
            }),
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-3",
              login: { password: "sting123", username: "BBaggins" },
            }),
          ];

          activeAccountStatusMock$.next(AuthenticationStatus.Unlocked);
          getAllDecryptedForUrlSpy.mockResolvedValueOnce(storedCiphersForURL);

          await notificationBackground.triggerCipherNotification(formEntryData, tab);

          expect(pushAddLoginToQueueSpy).not.toHaveBeenCalled();
          expect(pushChangePasswordToQueueSpy).toHaveBeenCalledWith(
            ["cipher-id-2"],
            mockFormattedURI,
            formEntryData.newPassword,
            sender.tab,
          );
        });

        it("and cipher update candidates match `username` only, do not trigger an update cipher notification if the update notification setting is disabled", async () => {
          const storedCiphersForURL = [
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-1",
              login: { password: "galadriel4Eva", username: "gandalfW" },
            }),
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-2",
              login: { password: "EdroEdro", username: "gandalfG" },
            }),
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-3",
              login: { password: "sting123", username: "BBaggins" },
            }),
          ];

          activeAccountStatusMock$.next(AuthenticationStatus.Unlocked);
          getAllDecryptedForUrlSpy.mockResolvedValueOnce(storedCiphersForURL);
          getEnableChangedPasswordPromptSpy.mockReturnValueOnce(false);

          await notificationBackground.triggerCipherNotification(formEntryData, tab);

          expect(pushChangePasswordToQueueSpy).not.toHaveBeenCalled();
          expect(pushAddLoginToQueueSpy).not.toHaveBeenCalled();
        });

        it("and cipher update candidates match `username` only, as well as `password` or `newPassword` only, trigger an update cipher notification with the candidates `username`", async () => {
          const storedCiphersForURL = [
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-1",
              login: { password: "UShallKnotPassword", username: "gandalfW" },
            }),
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-2",
              login: { password: "Edro2x", username: "BBaggins" },
            }),
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-3",
              login: { password: "EdroEdro", username: "gandalfG" },
            }),
          ];

          activeAccountStatusMock$.next(AuthenticationStatus.Unlocked);
          getAllDecryptedForUrlSpy.mockResolvedValueOnce(storedCiphersForURL);

          await notificationBackground.triggerCipherNotification(formEntryData, tab);

          expect(pushAddLoginToQueueSpy).not.toHaveBeenCalled();
          expect(pushChangePasswordToQueueSpy).toHaveBeenCalledWith(
            ["cipher-id-3"],
            mockFormattedURI,
            formEntryData.newPassword,
            sender.tab,
          );
        });

        it("and cipher update candidates match `username` and `newPassword`, do not trigger an update (nothing to change)", async () => {
          const storedCiphersForURL = [
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-1",
              login: { password: "galadriel4Eva", username: "gandalfW" },
            }),
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-2",
              login: { password: "sting123", username: "BBaggins" },
            }),
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-3",
              login: { password: "Edro2x", username: "gandalfG" },
            }),
          ];

          activeAccountStatusMock$.next(AuthenticationStatus.Unlocked);
          getAllDecryptedForUrlSpy.mockResolvedValueOnce(storedCiphersForURL);

          await notificationBackground.triggerCipherNotification(formEntryData, tab);

          expect(pushChangePasswordToQueueSpy).not.toHaveBeenCalled();
          expect(pushAddLoginToQueueSpy).not.toHaveBeenCalled();
        });

        it("and cipher update candidates match `username` and `newPassword` as well as any other combination of `username`, `password`, and/or `newPassword`, do not trigger an update (nothing to change)", async () => {
          const storedCiphersForURL = [
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-1",
              login: { password: "galadriel4Eva", username: "gandalfW" },
            }),
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-2",
              login: { password: "sting123", username: "BBaggins" },
            }),
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-3",
              login: { password: "Edro2x", username: "gandalfG" },
            }),
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-4",
              login: { password: "UShallKnotPassword", username: "gandalfG" },
            }),
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-5",
              login: { password: "Edro2x", username: "FBaggins" },
            }),
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-6",
              login: { password: "UShallKnotPassword", username: "TBombadil" },
            }),
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-7",
              login: { password: "ShyerH1re", username: "gandalfG" },
            }),
          ];

          activeAccountStatusMock$.next(AuthenticationStatus.Unlocked);
          getAllDecryptedForUrlSpy.mockResolvedValueOnce(storedCiphersForURL);

          await notificationBackground.triggerCipherNotification(formEntryData, tab);

          expect(pushChangePasswordToQueueSpy).not.toHaveBeenCalled();
          expect(pushAddLoginToQueueSpy).not.toHaveBeenCalled();
        });

        it("and cipher update candidates match `username` and `password`, trigger an update cipher notification with those candidates", async () => {
          const storedCiphersForURL = [
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-1",
              login: { password: "UShallKnotPassword", username: "gandalfG" },
            }),
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-2",
              login: { password: "galadriel4Eva", username: "gandalfW" },
            }),
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-3",
              login: { password: "sting123", username: "BBaggins" },
            }),
          ];

          activeAccountStatusMock$.next(AuthenticationStatus.Unlocked);
          getAllDecryptedForUrlSpy.mockResolvedValueOnce(storedCiphersForURL);

          await notificationBackground.triggerCipherNotification(formEntryData, tab);

          expect(pushAddLoginToQueueSpy).not.toHaveBeenCalled();
          expect(pushChangePasswordToQueueSpy).toHaveBeenCalledWith(
            ["cipher-id-1"],
            mockFormattedURI,
            formEntryData.newPassword,
            sender.tab,
          );
        });

        it("and cipher update candidates match `username` and `password`, do not trigger an update cipher notification if the update notification setting is disabled", async () => {
          const storedCiphersForURL = [
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-1",
              login: { password: "UShallKnotPassword", username: "gandalfG" },
            }),
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-2",
              login: { password: "galadriel4Eva", username: "gandalfW" },
            }),
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-3",
              login: { password: "sting123", username: "BBaggins" },
            }),
          ];

          activeAccountStatusMock$.next(AuthenticationStatus.Unlocked);
          getAllDecryptedForUrlSpy.mockResolvedValueOnce(storedCiphersForURL);
          getEnableChangedPasswordPromptSpy.mockReturnValueOnce(false);

          await notificationBackground.triggerCipherNotification(formEntryData, tab);

          expect(pushChangePasswordToQueueSpy).not.toHaveBeenCalled();
          expect(pushAddLoginToQueueSpy).not.toHaveBeenCalled();
        });

        it("and cipher update candidates match `username` AND `password` as well as any OTHER combination of `username`, `password`, and/or `newPassword` (excluding `username` AND `newPassword`), trigger an update cipher notification with the candidates matching `username` AND `password`", async () => {
          const storedCiphersForURL = [
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-1",
              login: { password: "UShallKnotPassword", username: "TBombadil" },
            }),
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-2",
              login: { password: "Edro2x", username: "shadowfax" },
            }),
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-3",
              login: { password: "UShallKnotPassword", username: "gandalfG" },
            }),
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-4",
              login: { password: "flyUPh00lz", username: "gandalfG" },
            }),
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-5",
              login: { password: "galadriel4Eva", username: "gandalfW" },
            }),
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-6",
              login: { password: "sting123", username: "BBaggins" },
            }),
          ];

          activeAccountStatusMock$.next(AuthenticationStatus.Unlocked);
          getAllDecryptedForUrlSpy.mockResolvedValueOnce(storedCiphersForURL);

          await notificationBackground.triggerCipherNotification(formEntryData, tab);

          expect(pushAddLoginToQueueSpy).not.toHaveBeenCalled();
          expect(pushChangePasswordToQueueSpy).toHaveBeenCalledWith(
            ["cipher-id-3"],
            mockFormattedURI,
            formEntryData.newPassword,
            sender.tab,
          );
        });

        it("and no cipher update candidates match `username`, `password`, nor `newPassword`, trigger a new cipher notification", async () => {
          const storedCiphersForURL = [
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-1",
              login: { password: "galadriel4Eva", username: "gandalfW" },
            }),
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-2",
              login: { password: "EdroEdro", username: "shadowfax" },
            }),
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-3",
              login: { password: "sting123", username: "BBaggins" },
            }),
          ];

          activeAccountStatusMock$.next(AuthenticationStatus.Unlocked);
          getAllDecryptedForUrlSpy.mockResolvedValueOnce(storedCiphersForURL);

          await notificationBackground.triggerCipherNotification(formEntryData, tab);

          expect(pushChangePasswordToQueueSpy).not.toHaveBeenCalled();
          expect(pushAddLoginToQueueSpy).toHaveBeenCalledWith(
            mockFormattedURI,
            {
              password: formEntryData.newPassword,
              url: formEntryData.uri,
              username: formEntryData.username,
            },
            sender.tab,
          );
        });

        it("and no cipher update candidates match `username`, `password`, nor `newPassword`, do not trigger a new cipher notification if the new cipher notification setting is disabled", async () => {
          const storedCiphersForURL = [
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-1",
              login: { password: "galadriel4Eva", username: "gandalfW" },
            }),
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-2",
              login: { password: "EdroEdro", username: "shadowfax" },
            }),
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-3",
              login: { password: "sting123", username: "BBaggins" },
            }),
          ];

          activeAccountStatusMock$.next(AuthenticationStatus.Unlocked);
          getAllDecryptedForUrlSpy.mockResolvedValueOnce(storedCiphersForURL);
          getEnableAddedLoginPromptSpy.mockReturnValueOnce(false);

          await notificationBackground.triggerCipherNotification(formEntryData, tab);

          expect(pushChangePasswordToQueueSpy).not.toHaveBeenCalled();
          expect(pushAddLoginToQueueSpy).not.toHaveBeenCalled();
        });
      });

      describe("when `username` and `newPassword` fields are filled, ", () => {
        const formEntryData: ModifyLoginCipherFormData = {
          newPassword: "2ndBreakf4st",
          password: "",
          uri: mockFormURI,
          username: "BBaggins",
        };

        it("and the user vault is locked, trigger an unlock notification", async () => {
          activeAccountStatusMock$.next(AuthenticationStatus.Locked);

          await notificationBackground.triggerCipherNotification(formEntryData, tab);

          expect(getAllDecryptedForUrlSpy).not.toHaveBeenCalled();
          expect(pushAddLoginToQueueSpy).not.toHaveBeenCalled();

          expect(pushChangePasswordToQueueSpy).toHaveBeenCalledWith(
            null,
            mockFormattedURI,
            formEntryData.newPassword,
            tab,
            true, // will yield an unlock followed by an update password notification
          );
        });

        it("and cipher update candidates match only `newPassword`, do not trigger a notification", async () => {
          const storedCiphersForURL = [
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-1",
              login: { username: "Frodo", password: "oldPassword" },
            }),
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-2",
              login: { username: "Pippin", password: "2ndBreakf4st" },
            }),
          ];

          activeAccountStatusMock$.next(AuthenticationStatus.Unlocked);
          getAllDecryptedForUrlSpy.mockResolvedValueOnce(storedCiphersForURL);

          await notificationBackground.triggerCipherNotification(formEntryData, tab);

          expect(pushChangePasswordToQueueSpy).not.toHaveBeenCalled();
          expect(pushAddLoginToQueueSpy).not.toHaveBeenCalled();
        });

        it("and cipher update candidates match only `username`, trigger an update cipher notification with those candidates", async () => {
          const storedCiphersForURL = [
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-1",
              login: { username: "BBaggins", password: "oldPassword" },
            }),
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-2",
              login: { username: "Frodo", password: "differentPassword" },
            }),
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-3",
              login: { username: "Pippin", password: "2ndBreakf4st" },
            }),
          ];

          activeAccountStatusMock$.next(AuthenticationStatus.Unlocked);
          getAllDecryptedForUrlSpy.mockResolvedValueOnce(storedCiphersForURL);

          await notificationBackground.triggerCipherNotification(formEntryData, tab);

          expect(pushAddLoginToQueueSpy).not.toHaveBeenCalled();
          expect(pushChangePasswordToQueueSpy).toHaveBeenCalledWith(
            ["cipher-id-1"],
            mockFormattedURI,
            formEntryData.newPassword,
            sender.tab,
          );
        });

        it("and at least one cipher update candidate matches both `username` and `newPassword`, do not trigger an update (nothing to change)", async () => {
          const storedCiphersForURL = [
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-1",
              login: { username: "BBaggins", password: "oldPassword" },
            }),
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-2",
              login: { username: "BBaggins", password: "2ndBreakf4st" },
            }),
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-3",
              login: { username: "Frodo", password: "differentPassword" },
            }),
          ];

          activeAccountStatusMock$.next(AuthenticationStatus.Unlocked);
          getAllDecryptedForUrlSpy.mockResolvedValueOnce(storedCiphersForURL);

          await notificationBackground.triggerCipherNotification(formEntryData, tab);

          expect(pushChangePasswordToQueueSpy).not.toHaveBeenCalled();
          expect(pushAddLoginToQueueSpy).not.toHaveBeenCalled();
        });

        it("and no cipher update candidates match `username` nor `newPassword`, trigger a new cipher notification", async () => {
          const storedCiphersForURL = [
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-1",
              login: { username: "Frodo", password: "oldPassword" },
            }),
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-2",
              login: { username: "Pippin", password: "differentPassword" },
            }),
          ];

          activeAccountStatusMock$.next(AuthenticationStatus.Unlocked);
          getAllDecryptedForUrlSpy.mockResolvedValueOnce(storedCiphersForURL);

          await notificationBackground.triggerCipherNotification(formEntryData, tab);

          expect(pushChangePasswordToQueueSpy).not.toHaveBeenCalled();
          expect(pushAddLoginToQueueSpy).toHaveBeenCalledWith(
            mockFormattedURI,
            {
              password: formEntryData.newPassword,
              url: formEntryData.uri,
              username: formEntryData.username,
            },
            sender.tab,
          );
        });

        it("and no cipher update candidates match `username` nor `newPassword`, do not trigger a new cipher notification if the new cipher notification setting is disabled", async () => {
          const storedCiphersForURL = [
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-1",
              login: { username: "Frodo", password: "oldPassword" },
            }),
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-2",
              login: { username: "Pippin", password: "differentPassword" },
            }),
          ];

          activeAccountStatusMock$.next(AuthenticationStatus.Unlocked);
          getAllDecryptedForUrlSpy.mockResolvedValueOnce(storedCiphersForURL);
          getEnableAddedLoginPromptSpy.mockReturnValueOnce(false);
          await notificationBackground.triggerCipherNotification(formEntryData, tab);

          expect(pushChangePasswordToQueueSpy).not.toHaveBeenCalled();
          expect(pushAddLoginToQueueSpy).not.toHaveBeenCalled();
        });
      });

      describe("when only `username` field is filled, ", () => {
        const formEntryData: ModifyLoginCipherFormData = {
          newPassword: "",
          password: "",
          uri: mockFormURI,
          username: "BBaggins",
        };

        it("and the user vault is locked, do not trigger a notification", async () => {
          activeAccountStatusMock$.next(AuthenticationStatus.Locked);

          await notificationBackground.triggerCipherNotification(formEntryData, tab);

          expectSkippedCheckingNotification();
        });

        it("and at least one cipher update candidate matches `username`, do not trigger a notification (nothing to change)", async () => {
          const storedCiphersForURL = [
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-1",
              login: { username: "BBaggins", password: "password1" },
            }),
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-2",
              login: { username: "Frodo", password: "password2" },
            }),
          ];

          activeAccountStatusMock$.next(AuthenticationStatus.Unlocked);
          getAllDecryptedForUrlSpy.mockResolvedValueOnce(storedCiphersForURL);

          await notificationBackground.triggerCipherNotification(formEntryData, tab);

          expect(pushChangePasswordToQueueSpy).not.toHaveBeenCalled();
          expect(pushAddLoginToQueueSpy).not.toHaveBeenCalled();
        });

        it("and no cipher update candidates match `username`, do not trigger a notification (username alone is insufficient signal)", async () => {
          const storedCiphersForURL = [
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-1",
              login: { username: "Frodo", password: "password1" },
            }),
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-2",
              login: { username: "Pippin", password: "password2" },
            }),
          ];

          activeAccountStatusMock$.next(AuthenticationStatus.Unlocked);
          getAllDecryptedForUrlSpy.mockResolvedValueOnce(storedCiphersForURL);

          await notificationBackground.triggerCipherNotification(formEntryData, tab);

          expect(pushChangePasswordToQueueSpy).not.toHaveBeenCalled();
          expect(pushAddLoginToQueueSpy).not.toHaveBeenCalled();
        });

        it("and no cipher update candidates match `username`, do not trigger a new cipher notification if the new cipher notification setting is disabled", async () => {
          const storedCiphersForURL = [
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-1",
              login: { username: "Frodo", password: "password1" },
            }),
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-2",
              login: { username: "Pippin", password: "password2" },
            }),
          ];

          activeAccountStatusMock$.next(AuthenticationStatus.Unlocked);
          getAllDecryptedForUrlSpy.mockResolvedValueOnce(storedCiphersForURL);
          getEnableAddedLoginPromptSpy.mockReturnValueOnce(false);

          await notificationBackground.triggerCipherNotification(formEntryData, tab);

          expect(pushChangePasswordToQueueSpy).not.toHaveBeenCalled();
          expect(pushAddLoginToQueueSpy).not.toHaveBeenCalled();
        });
      });

      describe("when `password` and `newPassword` fields are filled, ", () => {
        const formEntryData: ModifyLoginCipherFormData = {
          newPassword: "4WzrdIzN0tLa7e",
          password: "UShallKnotPassword",
          username: "",
          uri: mockFormURI,
        };

        it("and the user vault is locked, trigger an unlock notification", async () => {
          activeAccountStatusMock$.next(AuthenticationStatus.Locked);

          await notificationBackground.triggerCipherNotification(formEntryData, tab);

          expect(getAllDecryptedForUrlSpy).not.toHaveBeenCalled();
          expect(pushAddLoginToQueueSpy).not.toHaveBeenCalled();

          expect(pushChangePasswordToQueueSpy).toHaveBeenCalledWith(
            null,
            mockFormattedURI,
            formEntryData.newPassword,
            tab,
            true, // will yield an unlock followed by an update password notification
          );
        });

        it("and cipher update candidates only match `newPassword`, do not trigger a notification (nothing to change)", async () => {
          const storedCiphersForURL = [
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-1",
              login: { username: "GaldalfG", password: "4WzrdIzN0tLa7e" },
            }),
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-2",
              login: { username: "GaldalfW", password: "4WzrdIzN0tLa7e" },
            }),
          ];

          activeAccountStatusMock$.next(AuthenticationStatus.Unlocked);
          getAllDecryptedForUrlSpy.mockResolvedValueOnce(storedCiphersForURL);

          await notificationBackground.triggerCipherNotification(formEntryData, tab);

          expect(pushChangePasswordToQueueSpy).not.toHaveBeenCalled();
          expect(pushAddLoginToQueueSpy).not.toHaveBeenCalled();
        });

        it("and cipher update candidates only match `password`, trigger an update cipher notification with those candidates", async () => {
          const storedCiphersForURL = [
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-1",
              login: { username: "Frodo", password: "PutAR1ngOnIt" },
            }),
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-2",
              login: { username: "Pippin", password: "UShallKnotPassword" },
            }),
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-3",
              login: { username: "Merry", password: "UShallKnotPassword" },
            }),
          ];

          activeAccountStatusMock$.next(AuthenticationStatus.Unlocked);
          getAllDecryptedForUrlSpy.mockResolvedValueOnce(storedCiphersForURL);

          await notificationBackground.triggerCipherNotification(formEntryData, tab);

          expect(pushAddLoginToQueueSpy).not.toHaveBeenCalled();
          expect(pushChangePasswordToQueueSpy).toHaveBeenCalledWith(
            ["cipher-id-2", "cipher-id-3"],
            mockFormattedURI,
            formEntryData.newPassword,
            sender.tab,
          );
        });

        it("and cipher update candidates only match `password`, do not trigger an update cipher notification if the update cipher notification setting is disabled", async () => {
          const storedCiphersForURL = [
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-1",
              login: { username: "Frodo", password: "PutAR1ngOnIt" },
            }),
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-2",
              login: { username: "Pippin", password: "UShallKnotPassword" },
            }),
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-3",
              login: { username: "Merry", password: "UShallKnotPassword" },
            }),
          ];

          activeAccountStatusMock$.next(AuthenticationStatus.Unlocked);
          getAllDecryptedForUrlSpy.mockResolvedValueOnce(storedCiphersForURL);
          getEnableChangedPasswordPromptSpy.mockReturnValueOnce(false);

          await notificationBackground.triggerCipherNotification(formEntryData, tab);

          expect(pushChangePasswordToQueueSpy).not.toHaveBeenCalled();
          expect(pushAddLoginToQueueSpy).not.toHaveBeenCalled();
        });

        it("and no cipher update candidates match `password` or `newPassword`, trigger a new cipher notification", async () => {
          const storedCiphersForURL = [
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-1",
              login: { username: "Frodo", password: "PutAR1ngOnIt" },
            }),
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-2",
              login: { username: "PTook", password: "11sies" },
            }),
          ];

          activeAccountStatusMock$.next(AuthenticationStatus.Unlocked);
          getAllDecryptedForUrlSpy.mockResolvedValueOnce(storedCiphersForURL);

          await notificationBackground.triggerCipherNotification(formEntryData, tab);

          expect(pushChangePasswordToQueueSpy).not.toHaveBeenCalled();
          expect(pushAddLoginToQueueSpy).toHaveBeenCalledWith(
            mockFormattedURI,
            {
              password: formEntryData.newPassword,
              url: formEntryData.uri,
              username: formEntryData.username,
            },
            sender.tab,
          );
        });
      });

      describe("when only `password` field is filled, ", () => {
        const formEntryData: ModifyLoginCipherFormData = {
          newPassword: "",
          password: "UShallKnotPassword",
          uri: mockFormURI,
          username: "",
        };

        // Keykeeper: as unlocked offers to save it on a site with nothing saved; after the
        // unlock, a login for the site with that password is the one (saveOrUpdateCredentials).
        it("and the user vault is locked, offer to unlock and save when saving is on", async () => {
          getEnableAddedLoginPromptSpy.mockResolvedValue(true);
          activeAccountStatusMock$.next(AuthenticationStatus.Locked);

          await notificationBackground.triggerCipherNotification(formEntryData, tab);

          expect(getAllDecryptedForUrlSpy).not.toHaveBeenCalled();
          expect(pushAddLoginToQueueSpy).toHaveBeenCalledWith(
            mockFormattedURI,
            { username: "", url: mockFormURI, password: "UShallKnotPassword" },
            tab,
            true,
          );
        });

        it("and the user vault is locked and saving is off, do not trigger an unlock notification", async () => {
          getEnableAddedLoginPromptSpy.mockResolvedValue(false);
          getEnableChangedPasswordPromptSpy.mockResolvedValue(true);
          activeAccountStatusMock$.next(AuthenticationStatus.Locked);

          await notificationBackground.triggerCipherNotification(formEntryData, tab);

          expectSkippedCheckingNotification();
        });

        it("and cipher update candidates only match `password`, do not trigger a notification (nothing to change)", async () => {
          const storedCiphersForURL = [
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-1",
              login: { username: "FBaggins", password: "UShallKnotPassword" },
            }),
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-2",
              login: { username: "BBaggins", password: "UShallKnotPassword" },
            }),
          ];

          activeAccountStatusMock$.next(AuthenticationStatus.Unlocked);
          getAllDecryptedForUrlSpy.mockResolvedValueOnce(storedCiphersForURL);

          await notificationBackground.triggerCipherNotification(formEntryData, tab);

          expect(pushChangePasswordToQueueSpy).not.toHaveBeenCalled();
          expect(pushAddLoginToQueueSpy).not.toHaveBeenCalled();
        });

        it("and no cipher update candidates match `password`, trigger an update cipher notification with ALL cipher update candidates", async () => {
          const storedCiphersForURL = [
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-1",
              login: { username: "FBaggins", password: "PutAR1ngOnIt" },
            }),
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-2",
              login: { username: "BBaggins", password: "MahPr3c10us" },
            }),
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-3",
              login: { username: "PTook", password: "f00lOfAT00k" },
            }),
          ];

          activeAccountStatusMock$.next(AuthenticationStatus.Unlocked);
          getAllDecryptedForUrlSpy.mockResolvedValueOnce(storedCiphersForURL);

          await notificationBackground.triggerCipherNotification(formEntryData, tab);

          expect(pushAddLoginToQueueSpy).not.toHaveBeenCalled();
          expect(pushChangePasswordToQueueSpy).toHaveBeenCalledWith(
            ["cipher-id-1", "cipher-id-2", "cipher-id-3"],
            mockFormattedURI,
            formEntryData.password,
            sender.tab,
          );
        });

        it("and no cipher update candidates match `password`, do not trigger an update cipher notification if the update cipher notification setting is disabled", async () => {
          const storedCiphersForURL = [
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-1",
              login: { username: "FBaggins", password: "PutAR1ngOnIt" },
            }),
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-2",
              login: { username: "BBaggins", password: "MahPr3c10us" },
            }),
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-3",
              login: { username: "PTook", password: "f00lOfAT00k" },
            }),
          ];

          activeAccountStatusMock$.next(AuthenticationStatus.Unlocked);
          getAllDecryptedForUrlSpy.mockResolvedValueOnce(storedCiphersForURL);
          getEnableChangedPasswordPromptSpy.mockReturnValueOnce(false);

          await notificationBackground.triggerCipherNotification(formEntryData, tab);

          expect(pushChangePasswordToQueueSpy).not.toHaveBeenCalled();
          expect(pushAddLoginToQueueSpy).not.toHaveBeenCalled();
        });

        it("and no ciphers are saved for the URL, trigger a new cipher notification", async () => {
          activeAccountStatusMock$.next(AuthenticationStatus.Unlocked);
          getAllDecryptedForUrlSpy.mockResolvedValueOnce([]);

          await notificationBackground.triggerCipherNotification(formEntryData, tab);

          expect(pushChangePasswordToQueueSpy).not.toHaveBeenCalled();
          expect(pushAddLoginToQueueSpy).toHaveBeenCalledWith(
            mockFormattedURI,
            {
              username: formEntryData.username,
              url: formEntryData.uri,
              password: formEntryData.password,
            },
            sender.tab,
          );
        });
      });

      describe("when `username` and `password` fields are filled, ", () => {
        const formEntryData: ModifyLoginCipherFormData = {
          newPassword: "",
          password: "ShyerH1re",
          uri: mockFormURI,
          username: "BBaggins",
        };

        it("and cipher update candidates only match `password`, trigger an update cipher notification with those candidates", async () => {
          const storedCiphersForURL = [
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-1",
              login: { username: "FBaggins", password: "ShyerH1re" },
            }),
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-2",
              login: { username: "PTook", password: "ShyerH1re" },
            }),
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-3",
              login: { username: "FrodoB", password: "UShallKnotPassword" },
            }),
          ];

          activeAccountStatusMock$.next(AuthenticationStatus.Unlocked);
          getAllDecryptedForUrlSpy.mockResolvedValueOnce(storedCiphersForURL);

          await notificationBackground.triggerCipherNotification(formEntryData, tab);

          expect(pushAddLoginToQueueSpy).not.toHaveBeenCalled();
          expect(pushChangePasswordToQueueSpy).toHaveBeenCalledWith(
            ["cipher-id-1", "cipher-id-2"],
            mockFormattedURI,
            formEntryData.password,
            sender.tab,
          );
        });

        it("and cipher update candidates only match `password`, do not trigger an update cipher notification if the update cipher notification setting is disabled", async () => {
          const storedCiphersForURL = [
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-1",
              login: { username: "FBaggins", password: "ShyerH1re" },
            }),
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-2",
              login: { username: "PTook", password: "ShyerH1re" },
            }),
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-3",
              login: { username: "FrodoB", password: "UShallKnotPassword" },
            }),
          ];

          activeAccountStatusMock$.next(AuthenticationStatus.Unlocked);
          getAllDecryptedForUrlSpy.mockResolvedValueOnce(storedCiphersForURL);
          getEnableChangedPasswordPromptSpy.mockReturnValueOnce(false);

          await notificationBackground.triggerCipherNotification(formEntryData, tab);

          expect(pushChangePasswordToQueueSpy).not.toHaveBeenCalled();
          expect(pushAddLoginToQueueSpy).not.toHaveBeenCalled();
        });

        it("and cipher update candidates only match `username`, trigger an update cipher notification with those candidates", async () => {
          const storedCiphersForURL = [
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-1",
              login: { username: "BBaggins", password: "W0nWr1ng" },
            }),
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-2",
              login: { username: "BBaggins", password: "UShallKnotPassword" },
            }),
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-3",
              login: { username: "BilboB", password: "UShallKnotPassword" },
            }),
          ];

          activeAccountStatusMock$.next(AuthenticationStatus.Unlocked);
          getAllDecryptedForUrlSpy.mockResolvedValueOnce(storedCiphersForURL);

          await notificationBackground.triggerCipherNotification(formEntryData, tab);

          expect(pushAddLoginToQueueSpy).not.toHaveBeenCalled();
          expect(pushChangePasswordToQueueSpy).toHaveBeenCalledWith(
            ["cipher-id-1", "cipher-id-2"],
            mockFormattedURI,
            formEntryData.password,
            sender.tab,
          );
        });

        it("and cipher update candidates only match `username`, do not trigger an update cipher notification if the update cipher notification setting is disabled", async () => {
          const storedCiphersForURL = [
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-1",
              login: { username: "BBaggins", password: "W0nWr1ng" },
            }),
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-2",
              login: { username: "BBaggins", password: "UShallKnotPassword" },
            }),
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-3",
              login: { username: "BilboB", password: "UShallKnotPassword" },
            }),
          ];

          activeAccountStatusMock$.next(AuthenticationStatus.Unlocked);
          getAllDecryptedForUrlSpy.mockResolvedValueOnce(storedCiphersForURL);
          getEnableChangedPasswordPromptSpy.mockReturnValueOnce(false);

          await notificationBackground.triggerCipherNotification(formEntryData, tab);

          expect(pushChangePasswordToQueueSpy).not.toHaveBeenCalled();
          expect(pushAddLoginToQueueSpy).not.toHaveBeenCalled();
        });

        it("and cipher update candidates match `username` and `password`, do not trigger a notification (nothing to change)", async () => {
          const storedCiphersForURL = [
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-1",
              login: { username: "BBaggins", password: "ShyerH1re" },
            }),
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-2",
              login: { username: "FBaggins", password: "W0nWr1ng" },
            }),
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-3",
              login: { username: "BBaggins", password: "ShyerH1re" },
            }),
          ];

          activeAccountStatusMock$.next(AuthenticationStatus.Unlocked);
          getAllDecryptedForUrlSpy.mockResolvedValueOnce(storedCiphersForURL);

          await notificationBackground.triggerCipherNotification(formEntryData, tab);

          expect(pushChangePasswordToQueueSpy).not.toHaveBeenCalled();
          expect(pushAddLoginToQueueSpy).not.toHaveBeenCalled();
        });

        it("and cipher update candidates match `username` AND `password` and additionally `username` OR `password`, do not trigger a notification (nothing to change)", async () => {
          const storedCiphersForURL = [
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-1",
              login: { username: "BBaggins", password: "UShallKnotPassword" },
            }),
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-2",
              login: { username: "BBaggins", password: "ShyerH1re" },
            }),
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-3",
              login: { username: "FBaggins", password: "W0nWr1ng" },
            }),
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-4",
              login: { username: "TBombadil", password: "ShyerH1re" },
            }),
          ];

          activeAccountStatusMock$.next(AuthenticationStatus.Unlocked);
          getAllDecryptedForUrlSpy.mockResolvedValueOnce(storedCiphersForURL);

          await notificationBackground.triggerCipherNotification(formEntryData, tab);

          expect(pushChangePasswordToQueueSpy).not.toHaveBeenCalled();
          expect(pushAddLoginToQueueSpy).not.toHaveBeenCalled();
        });

        it("and no cipher update candidates match `username` or `password`, trigger a new cipher notification", async () => {
          const storedCiphersForURL = [
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-1",
              login: { username: "FBaggins", password: "W0nWr1ng" },
            }),
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-2",
              login: { username: "BilboB", password: "PutAR1ngOnIt" },
            }),
          ];

          activeAccountStatusMock$.next(AuthenticationStatus.Unlocked);
          getAllDecryptedForUrlSpy.mockResolvedValueOnce(storedCiphersForURL);

          await notificationBackground.triggerCipherNotification(formEntryData, tab);

          expect(pushChangePasswordToQueueSpy).not.toHaveBeenCalled();
          expect(pushAddLoginToQueueSpy).toHaveBeenCalledWith(
            mockFormattedURI,
            {
              password: formEntryData.password,
              url: formEntryData.uri,
              username: formEntryData.username,
            },
            sender.tab,
          );
        });

        it("and no cipher update candidates match `username` or `password`, do not trigger a new cipher notification if the new cipher notification setting is disabled", async () => {
          const storedCiphersForURL = [
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-1",
              login: { username: "FBaggins", password: "W0nWr1ng" },
            }),
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-2",
              login: { username: "BilboB", password: "PutAR1ngOnIt" },
            }),
          ];

          activeAccountStatusMock$.next(AuthenticationStatus.Unlocked);
          getAllDecryptedForUrlSpy.mockResolvedValueOnce(storedCiphersForURL);
          getEnableAddedLoginPromptSpy.mockReturnValueOnce(false);

          await notificationBackground.triggerCipherNotification(formEntryData, tab);

          expect(pushChangePasswordToQueueSpy).not.toHaveBeenCalled();
          expect(pushAddLoginToQueueSpy).not.toHaveBeenCalled();
        });
      });

      describe("when only `newPassword` field is filled, ", () => {
        const formEntryData: ModifyLoginCipherFormData = {
          newPassword: "ShyerH1re",
          password: "",
          uri: mockFormURI,
          username: "",
        };

        it("and the user vault is locked, trigger an unlock notification", async () => {
          activeAccountStatusMock$.next(AuthenticationStatus.Locked);

          await notificationBackground.triggerCipherNotification(formEntryData, tab);

          expect(getAllDecryptedForUrlSpy).not.toHaveBeenCalled();
          expect(pushAddLoginToQueueSpy).not.toHaveBeenCalled();

          expect(pushChangePasswordToQueueSpy).toHaveBeenCalledWith(
            null,
            mockFormattedURI,
            formEntryData.newPassword,
            tab,
            true, // will yield an unlock followed by an update password notification
          );
        });

        it("and cipher update candidates only match `newPassword`, do not trigger a notification (nothing to change)", async () => {
          const storedCiphersForURL = [
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-1",
              login: { username: "FBaggins", password: "ShyerH1re" },
            }),
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-2",
              login: { username: "PTook", password: "ShyerH1re" },
            }),
          ];

          activeAccountStatusMock$.next(AuthenticationStatus.Unlocked);
          getAllDecryptedForUrlSpy.mockResolvedValueOnce(storedCiphersForURL);

          await notificationBackground.triggerCipherNotification(formEntryData, tab);

          expect(pushChangePasswordToQueueSpy).not.toHaveBeenCalled();
          expect(pushAddLoginToQueueSpy).not.toHaveBeenCalled();
        });

        it("and no cipher update candidates match `newPassword`, trigger an update cipher notification with ALL cipher update candidates", async () => {
          const storedCiphersForURL = [
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-1",
              login: { username: "FBaggins", password: "W0nWr1ng" },
            }),
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-2",
              login: { username: "PTook", password: "PutAR1ngOnIt" },
            }),
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-3",
              login: { username: "SamwiseG", password: "P0t4toes" },
            }),
          ];

          activeAccountStatusMock$.next(AuthenticationStatus.Unlocked);
          getAllDecryptedForUrlSpy.mockResolvedValueOnce(storedCiphersForURL);

          await notificationBackground.triggerCipherNotification(formEntryData, tab);

          expect(pushAddLoginToQueueSpy).not.toHaveBeenCalled();
          expect(pushChangePasswordToQueueSpy).toHaveBeenCalledWith(
            ["cipher-id-1", "cipher-id-2", "cipher-id-3"],
            mockFormattedURI,
            formEntryData.newPassword,
            sender.tab,
          );
        });

        it("and no cipher update candidates match `newPassword`, do not trigger an update cipher notification if the update cipher notification setting is disabled", async () => {
          const storedCiphersForURL = [
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-1",
              login: { username: "FBaggins", password: "W0nWr1ng" },
            }),
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-2",
              login: { username: "PTook", password: "PutAR1ngOnIt" },
            }),
            mock<CipherView>({
              viewPassword: true,
              id: "cipher-id-3",
              login: { username: "SamwiseG", password: "P0t4toes" },
            }),
          ];

          activeAccountStatusMock$.next(AuthenticationStatus.Unlocked);
          getAllDecryptedForUrlSpy.mockResolvedValueOnce(storedCiphersForURL);
          getEnableChangedPasswordPromptSpy.mockReturnValueOnce(false);

          await notificationBackground.triggerCipherNotification(formEntryData, tab);

          expect(pushChangePasswordToQueueSpy).not.toHaveBeenCalled();
          expect(pushAddLoginToQueueSpy).not.toHaveBeenCalled();
        });

        it("and no ciphers are saved for the URL, trigger a new cipher notification", async () => {
          activeAccountStatusMock$.next(AuthenticationStatus.Unlocked);
          getAllDecryptedForUrlSpy.mockResolvedValueOnce([]);

          await notificationBackground.triggerCipherNotification(formEntryData, tab);

          expect(pushChangePasswordToQueueSpy).not.toHaveBeenCalled();
          expect(pushAddLoginToQueueSpy).toHaveBeenCalledWith(
            mockFormattedURI,
            {
              username: formEntryData.username,
              url: formEntryData.uri,
              password: formEntryData.newPassword,
            },
            sender.tab,
          );
        });
      });
    });

    describe("bgRemoveTabFromNotificationQueue message handler", () => {
      it("splices a notification queue item based on the passed tab", async () => {
        const tab = createChromeTabMock({ id: 2 });
        const sender = mock<chrome.runtime.MessageSender>({ tab });
        const message: NotificationBackgroundExtensionMessage = {
          command: "bgRemoveTabFromNotificationQueue",
        };
        const removeTabFromNotificationQueueSpy = jest.spyOn(
          notificationBackground as any,
          "removeTabFromNotificationQueue",
        );
        const firstQueueMessage = mock<AddLoginQueueMessage>({
          tab: createChromeTabMock({ id: 1 }),
        });
        const secondQueueMessage = mock<AddLoginQueueMessage>({ tab });
        const thirdQueueMessage = mock<AddLoginQueueMessage>({
          tab: createChromeTabMock({ id: 3 }),
        });
        notificationBackground["notificationQueue"] = [
          firstQueueMessage,
          secondQueueMessage,
          thirdQueueMessage,
        ];

        sendMockExtensionMessage(message, sender);
        await flushPromises();

        expect(removeTabFromNotificationQueueSpy).toHaveBeenCalledWith(tab);
        expect(notificationBackground["notificationQueue"]).toEqual([
          firstQueueMessage,
          thirdQueueMessage,
        ]);
      });
    });

    describe("bgSaveCipher message handler", () => {
      let openUnlockPopoutSpy: jest.SpyInstance;

      beforeEach(() => {
        jest.spyOn(BrowserApi, "tabSendMessageData").mockImplementation();
        openUnlockPopoutSpy = jest
          .spyOn(notificationBackground as any, "openUnlockPopout")
          .mockImplementation();
      });

      it("skips saving the cipher and opens an unlock popout if the extension is not unlocked", async () => {
        const sender = mock<chrome.runtime.MessageSender>({ tab: { id: 1 } });
        const message: NotificationBackgroundExtensionMessage = {
          command: "bgSaveCipher",
          edit: false,
          folder: "folder-id",
        };
        activeAccountStatusMock$.next(AuthenticationStatus.Locked);

        sendMockExtensionMessage(message, sender);
        await flushPromises();

        // The retry is queued by the callback `openUnlockPopout` runs once the popout exists,
        // so invoking it here is what proves the payload reaches the intraprocess channel.
        expect(openUnlockPopoutSpy).toHaveBeenCalledWith(sender.tab, expect.any(Function));
        const queued: unknown[] = [];
        intraprocessMessageSender.messages$().subscribe((published) => queued.push(published));
        openUnlockPopoutSpy.mock.calls[0][1]();

        expect(queued).toEqual([
          {
            command: ADD_TO_LOCKED_VAULT_PENDING_NOTIFICATIONS.command,
            data: {
              commandToRetry: { message, [RETRY_SENDER]: sender },
              target: "notification.background",
            },
          },
        ]);
      });

      describe("saveOrUpdateCredentials", () => {
        let getDecryptedCipherByIdSpy: jest.SpyInstance;
        let getAllDecryptedForUrlSpy: jest.SpyInstance;
        let updatePasswordSpy: jest.SpyInstance;
        let convertAddLoginQueueMessageToCipherViewSpy: jest.SpyInstance;
        let tabSendMessageSpy: jest.SpyInstance;
        let editItemSpy: jest.SpyInstance;
        let setAddEditCipherInfoSpy: jest.SpyInstance;
        let openAddEditVaultItemPopoutSpy: jest.SpyInstance;
        let createWithServerSpy: jest.SpyInstance;
        let updateWithServerSpy: jest.SpyInstance;
        let folderExistsSpy: jest.SpyInstance;

        beforeEach(() => {
          activeAccountStatusMock$.next(AuthenticationStatus.Unlocked);
          getDecryptedCipherByIdSpy = jest.spyOn(
            notificationBackground as any,
            "getDecryptedCipherById",
          );
          getAllDecryptedForUrlSpy = jest.spyOn(cipherService, "getAllDecryptedForUrl");
          updatePasswordSpy = jest.spyOn(notificationBackground as any, "updatePassword");
          convertAddLoginQueueMessageToCipherViewSpy = jest.spyOn(
            notificationBackground as any,
            "convertAddLoginQueueMessageToCipherView",
          );
          tabSendMessageSpy = jest.spyOn(BrowserApi, "tabSendMessage").mockImplementation();
          editItemSpy = jest.spyOn(notificationBackground as any, "editItem");
          setAddEditCipherInfoSpy = jest.spyOn(cipherService, "setAddEditCipherInfo");
          openAddEditVaultItemPopoutSpy = jest.spyOn(
            notificationBackground as any,
            "openAddEditVaultItemPopout",
          );
          createWithServerSpy = jest.spyOn(cipherService, "createWithServer");
          updateWithServerSpy = jest.spyOn(cipherService, "updateWithServer");
          folderExistsSpy = jest.spyOn(notificationBackground as any, "folderExists");

          accountService.activeAccount$ = activeAccountSubject;
        });

        it("skips saving the cipher if the notification queue does not have a tab that is related to the sender", async () => {
          const sender = mock<chrome.runtime.MessageSender>({ tab: { id: 2 } });
          const message: NotificationBackgroundExtensionMessage = {
            command: "bgSaveCipher",
            edit: false,
            folder: "folder-id",
          };
          notificationBackground["notificationQueue"] = [
            mock<AddLoginQueueMessage>({
              tab: createChromeTabMock({ id: 1 }),
            }),
          ];

          sendMockExtensionMessage(message, sender);
          await flushPromises();

          expect(updatePasswordSpy).not.toHaveBeenCalled();
          expect(editItemSpy).not.toHaveBeenCalled();
          expect(createWithServerSpy).not.toHaveBeenCalled();
        });

        it("skips saving the cipher if the notification queue does not contain an AddLogin or ChangePassword type", async () => {
          const tab = createChromeTabMock({ id: 1 });
          const sender = mock<chrome.runtime.MessageSender>({ tab });
          const message: NotificationBackgroundExtensionMessage = {
            command: "bgSaveCipher",
            edit: false,
            folder: "folder-id",
          };
          notificationBackground["notificationQueue"] = [
            mock<AddUnlockVaultQueueMessage>({
              tab,
              type: NotificationType.UnlockVault,
            }),
          ];

          sendMockExtensionMessage(message, sender);
          await flushPromises();

          expect(updatePasswordSpy).not.toHaveBeenCalled();
          expect(editItemSpy).not.toHaveBeenCalled();
          expect(createWithServerSpy).not.toHaveBeenCalled();
        });

        it("skips saving the cipher if the notification queue message has a different domain than the passed tab", () => {
          const tab = createChromeTabMock({ id: 1, url: "https://example.com" });
          const sender = mock<chrome.runtime.MessageSender>({ tab });
          const message: NotificationBackgroundExtensionMessage = {
            command: "bgSaveCipher",
            edit: false,
            folder: "folder-id",
          };
          notificationBackground["notificationQueue"] = [
            mock<AddLoginQueueMessage>({
              type: NotificationType.AddLogin,
              tab,
              domain: "another.com",
            }),
          ];

          sendMockExtensionMessage(message, sender);
          expect(updatePasswordSpy).not.toHaveBeenCalled();
          expect(editItemSpy).not.toHaveBeenCalled();
          expect(createWithServerSpy).not.toHaveBeenCalled();
        });

        it("updates the password if the notification message type is for ChangePassword", async () => {
          const tab = createChromeTabMock({ id: 1, url: "https://example.com" });
          const sender = mock<chrome.runtime.MessageSender>({ tab });
          const message: NotificationBackgroundExtensionMessage = {
            command: "bgSaveCipher",
            edit: false,
            folder: "folder-id",
          };
          const queueMessage = mock<AddChangePasswordNotificationQueueMessage>({
            type: NotificationType.ChangePassword,
            tab,
            domain: "example.com",
            data: { newPassword: "newPassword" },
          });
          notificationBackground["notificationQueue"] = [queueMessage];
          const cipherView = mock<CipherView>({
            viewPassword: true,
            id: "testId",
            name: "testItemName",
            login: { username: "testUser" },
            reprompt: CipherRepromptType.None,
          });
          getDecryptedCipherByIdSpy.mockResolvedValueOnce(cipherView);
          taskService.tasksEnabled$.mockImplementation(() => of(false));

          sendMockExtensionMessage(message, sender);
          await flushPromises();

          expect(editItemSpy).not.toHaveBeenCalled();
          expect(createWithServerSpy).not.toHaveBeenCalled();
          expect(updatePasswordSpy).toHaveBeenCalledWith(
            cipherView,
            queueMessage.data.newPassword,
            message.edit,
            sender.tab,
            "testId",
            false,
          );
          expect(updateWithServerSpy).toHaveBeenCalled();
          expect(showSavedInBarSpy).toHaveBeenCalledWith(sender.tab, {
            itemName: "testItemName",
            cipherId: cipherView.id,
            task: undefined,
          });
        });

        it("prompts the user for master password entry if the notification message type is for ChangePassword and the cipher reprompt is enabled", async () => {
          const tab = createChromeTabMock({ id: 1, url: "https://example.com" });
          const sender = mock<chrome.runtime.MessageSender>({ tab });
          const message: NotificationBackgroundExtensionMessage = {
            command: "bgSaveCipher",
            edit: false,
            folder: "folder-id",
          };
          const queueMessage = mock<AddChangePasswordNotificationQueueMessage>({
            type: NotificationType.ChangePassword,
            tab,
            domain: "example.com",
            data: { newPassword: "newPassword" },
          });
          notificationBackground["notificationQueue"] = [queueMessage];
          const cipherView = mock<CipherView>({
            viewPassword: true,
            id: "testId",
            name: "testItemName",
            login: { username: "testUser" },
            reprompt: CipherRepromptType.Password,
          });
          getDecryptedCipherByIdSpy.mockResolvedValueOnce(cipherView);
          taskService.tasksEnabled$.mockImplementation(() => of(false));
          sendMockExtensionMessage(message, sender);
          await flushPromises();

          expect(editItemSpy).not.toHaveBeenCalled();
          expect(autofillService.isPasswordRepromptRequired).toHaveBeenCalled();
          expect(createWithServerSpy).not.toHaveBeenCalled();
          expect(updatePasswordSpy).toHaveBeenCalledWith(
            cipherView,
            queueMessage.data.newPassword,
            message.edit,
            sender.tab,
            "testId",
            false,
          );
          expect(updateWithServerSpy).not.toHaveBeenCalled();
          expect(showSavedInBarSpy).not.toHaveBeenCalledWith(sender.tab, {
            itemName: "testItemName",
            cipherId: cipherView.id,
            task: undefined,
          });
        });

        it("completes password update notification with a security task notice if any are present for the cipher, and dismisses tasks for the updated cipher", async () => {
          const mockCipherId = "testId";
          const mockOrgId = "testOrgId";
          const mockSecurityTask = {
            id: "testTaskId",
            organizationId: mockOrgId,
            cipherId: mockCipherId,
            type: 0,
            status: 0,
            creationDate: new Date(),
            revisionDate: new Date(),
          } as SecurityTask;
          const mockSecurityTask2 = {
            ...mockSecurityTask,
            id: "testTaskId2",
            cipherId: "testId2",
          } as SecurityTask;
          taskService.tasksEnabled$.mockImplementation(() => of(true));
          taskService.pendingTasks$.mockImplementation(() =>
            of([mockSecurityTask, mockSecurityTask2]),
          );
          jest.spyOn(notificationBackground as any, "getOrgData").mockResolvedValueOnce([
            {
              id: mockOrgId,
              name: "Org Name, LLC",
              productTierType: 3,
            },
          ]);

          const tab = createChromeTabMock({ id: 1, url: "https://example.com" });
          const sender = mock<chrome.runtime.MessageSender>({ tab });
          const message: NotificationBackgroundExtensionMessage = {
            command: "bgSaveCipher",
            edit: false,
            folder: "folder-id",
          };
          const queueMessage = mock<AddChangePasswordNotificationQueueMessage>({
            type: NotificationType.ChangePassword,
            tab,
            domain: "example.com",
            data: { newPassword: "newPassword" },
          });
          notificationBackground["notificationQueue"] = [queueMessage];
          const cipherView = mock<CipherView>({
            viewPassword: true,
            id: mockCipherId,
            organizationId: mockOrgId,
            name: "Test Item",
            reprompt: CipherRepromptType.None,
          });
          getDecryptedCipherByIdSpy.mockResolvedValueOnce(cipherView);

          sendMockExtensionMessage(message, sender);
          await flushPromises();

          expect(editItemSpy).not.toHaveBeenCalled();
          expect(createWithServerSpy).not.toHaveBeenCalled();
          expect(updatePasswordSpy).toHaveBeenCalledWith(
            cipherView,
            queueMessage.data.newPassword,
            message.edit,
            sender.tab,
            mockCipherId,
            false,
          );
          expect(updateWithServerSpy).toHaveBeenCalled();
          expect(showSavedInBarSpy).toHaveBeenCalledWith(sender.tab, {
            cipherId: "testId",
            itemName: "Test Item",
            task: {
              orgName: "Org Name, LLC",
              remainingTasksCount: 1,
            },
          });
        });

        it("updates the cipher password if the queue message was locked and an existing cipher has the same username as the message", async () => {
          const tab = createChromeTabMock({ id: 1, url: "https://example.com" });
          const sender = mock<chrome.runtime.MessageSender>({ tab });
          const message: NotificationBackgroundExtensionMessage = {
            command: "bgSaveCipher",
            edit: false,
            folder: "folder-id",
          };
          const queueMessage = mock<AddLoginQueueMessage>({
            type: NotificationType.AddLogin,
            tab,
            domain: "example.com",
            data: {
              username: "test",
              password: "updated-password",
              uri: "https://example.com",
            },
            wasVaultLocked: true,
          });
          notificationBackground["notificationQueue"] = [queueMessage];
          const cipherView = mock<CipherView>({
            viewPassword: true,
            login: { username: "test", password: "old-password" },
          });
          getAllDecryptedForUrlSpy.mockResolvedValueOnce([cipherView]);

          sendMockExtensionMessage(message, sender);
          await flushPromises();

          expect(updatePasswordSpy).toHaveBeenCalledWith(
            cipherView,
            queueMessage.data.password,
            message.edit,
            sender.tab,
            "testId",
          );
          expect(editItemSpy).not.toHaveBeenCalled();
          expect(createWithServerSpy).not.toHaveBeenCalled();
        });

        it("opens an editItem window and closes the notification bar if the edit value is within the passed message when attempting to update an existing cipher", async () => {
          const tab = createChromeTabMock({ id: 1, url: "https://example.com" });
          const sender = mock<chrome.runtime.MessageSender>({ tab });
          const message: NotificationBackgroundExtensionMessage = {
            command: "bgSaveCipher",
            edit: true,
            folder: "folder-id",
          };
          const queueMessage = mock<AddChangePasswordNotificationQueueMessage>({
            type: NotificationType.ChangePassword,
            tab,
            domain: "example.com",
            data: { newPassword: "newPassword" },
          });
          notificationBackground["notificationQueue"] = [queueMessage];
          const cipherView = mock<CipherView>();
          getDecryptedCipherByIdSpy.mockResolvedValueOnce(cipherView);
          setAddEditCipherInfoSpy.mockResolvedValue(undefined);
          openAddEditVaultItemPopoutSpy.mockResolvedValue(undefined);

          sendMockExtensionMessage(message, sender);
          await flushPromises();

          expect(updatePasswordSpy).toHaveBeenCalledWith(
            cipherView,
            queueMessage.data.newPassword,
            message.edit,
            sender.tab,
            "testId",
            false,
          );
          expect(editItemSpy).toHaveBeenCalled();
          expect(updateWithServerSpy).not.toHaveBeenCalled();
          expect(tabSendMessageSpy).toHaveBeenCalledWith(sender.tab, {
            command: "closeNotificationBar",
          });
          expect(tabSendMessageSpy).toHaveBeenCalledWith(sender.tab, {
            command: "editedCipher",
          });
          expect(setAddEditCipherInfoSpy).toHaveBeenCalledWith(
            {
              cipher: cipherView,
              collectionIds: cipherView.collectionIds,
            },
            "testId",
          );
          expect(openAddEditVaultItemPopoutSpy).toHaveBeenCalledWith(sender.tab, {
            cipherId: cipherView.id,
          });
        });

        it("opens an editItem window and closes the notification bar if the edit value is within the passed message when attempting to save the cipher", async () => {
          const tab = createChromeTabMock({ id: 1, url: "https://example.com" });
          const sender = mock<chrome.runtime.MessageSender>({ tab });
          const message: NotificationBackgroundExtensionMessage = {
            command: "bgSaveCipher",
            edit: true,
            folder: "folder-id",
          };
          const queueMessage = mock<AddLoginQueueMessage>({
            type: NotificationType.AddLogin,
            tab,
            domain: "example.com",
            data: {
              username: "test",
              password: "password",
              uri: "https://example.com",
            },
            wasVaultLocked: false,
            launchTimestamp: Date.now(),
            expires: new Date(Date.now() + 10000),
          });
          notificationBackground["notificationQueue"] = [queueMessage];
          const cipherView = mock<CipherView>({
            viewPassword: true,
            login: { username: "test", password: "password" },
          });
          folderExistsSpy.mockResolvedValueOnce(true);
          convertAddLoginQueueMessageToCipherViewSpy.mockReturnValueOnce(cipherView);
          editItemSpy.mockResolvedValueOnce(undefined);

          sendMockExtensionMessage(message, sender);
          await flushPromises();

          expect(updatePasswordSpy).not.toHaveBeenCalled();
          expect(convertAddLoginQueueMessageToCipherViewSpy).toHaveBeenCalledWith(
            queueMessage,
            message.folder,
          );
          expect(editItemSpy).toHaveBeenCalledWith(cipherView, "testId", sender.tab);
          expect(tabSendMessageSpy).toHaveBeenCalledWith(sender.tab, {
            command: "closeNotificationBar",
          });
          expect(createWithServerSpy).not.toHaveBeenCalled();
        });

        it("creates the cipher within the server and sends an `saveCipherAttemptCompleted` and `addedCipher` message to the sender tab", async () => {
          const tab = createChromeTabMock({ id: 1, url: "https://example.com" });
          const sender = mock<chrome.runtime.MessageSender>({ tab });
          const message: NotificationBackgroundExtensionMessage = {
            command: "bgSaveCipher",
            edit: false,
            folder: "folder-id",
          };
          const queueMessage = mock<AddLoginQueueMessage>({
            type: NotificationType.AddLogin,
            tab,
            domain: "example.com",
            data: {
              username: "test",
              password: "password",
              uri: "https://example.com",
            },
            wasVaultLocked: false,
            launchTimestamp: Date.now(),
            expires: new Date(Date.now() + 10000),
          });
          notificationBackground["notificationQueue"] = [queueMessage];
          const cipherView = mock<CipherView>({
            viewPassword: true,
            id: "testId",
            name: "testName",
            login: { username: "test", password: "password" },
          });
          folderExistsSpy.mockResolvedValueOnce(false);
          convertAddLoginQueueMessageToCipherViewSpy.mockReturnValueOnce(cipherView);
          editItemSpy.mockResolvedValueOnce(undefined);
          createWithServerSpy.mockResolvedValueOnce(cipherView);

          sendMockExtensionMessage(message, sender);
          await flushPromises();

          expect(convertAddLoginQueueMessageToCipherViewSpy).toHaveBeenCalledWith(
            queueMessage,
            undefined,
          );
          expect(createWithServerSpy).toHaveBeenCalled();
          expect(showSavedInBarSpy).toHaveBeenCalledWith(sender.tab, {
            cipherId: cipherView.id,
            itemName: cipherView.name,
          });
          expect(tabSendMessageSpy).toHaveBeenCalledWith(sender.tab, { command: "addedCipher" });
        });

        it("sends an error message within the `saveCipherAttemptCompleted` message if the cipher cannot be saved to the server", async () => {
          const tab = createChromeTabMock({ id: 1, url: "https://example.com" });
          const sender = mock<chrome.runtime.MessageSender>({ tab });
          const message: NotificationBackgroundExtensionMessage = {
            command: "bgSaveCipher",
            edit: false,
            folder: "folder-id",
          };
          const queueMessage = mock<AddLoginQueueMessage>({
            type: NotificationType.AddLogin,
            tab,
            domain: "example.com",
            data: {
              username: "test",
              password: "password",
              uri: "https://example.com",
            },
            wasVaultLocked: false,
            launchTimestamp: Date.now(),
            expires: new Date(Date.now() + 10000),
          });
          notificationBackground["notificationQueue"] = [queueMessage];
          const cipherView = mock<CipherView>({
            viewPassword: true,
            login: { username: "test", password: "password" },
          });
          folderExistsSpy.mockResolvedValueOnce(true);
          convertAddLoginQueueMessageToCipherViewSpy.mockReturnValueOnce(cipherView);
          editItemSpy.mockResolvedValueOnce(undefined);
          const errorMessage = "fetch error";
          createWithServerSpy.mockImplementation(() => {
            throw new Error(errorMessage);
          });

          sendMockExtensionMessage(message, sender);
          await flushPromises();

          expect(createWithServerSpy).toThrow(errorMessage);
          expect(tabSendMessageSpy).not.toHaveBeenCalledWith(sender.tab, {
            command: "addedCipher",
          });
          expect(showSavedInBarSpy).toHaveBeenCalledWith(sender.tab, {
            error: errorMessage,
          });
        });

        it("sends an error message within the `saveCipherAttemptCompleted` message if the cipher cannot be updated within the server", async () => {
          const tab = createChromeTabMock({ id: 1, url: "https://example.com" });
          const sender = mock<chrome.runtime.MessageSender>({ tab });
          const message: NotificationBackgroundExtensionMessage = {
            command: "bgSaveCipher",
            edit: false,
            folder: "folder-id",
          };
          const queueMessage = mock<AddChangePasswordNotificationQueueMessage>({
            type: NotificationType.ChangePassword,
            tab,
            domain: "example.com",
            data: { newPassword: "newPassword" },
          });
          notificationBackground["notificationQueue"] = [queueMessage];
          const cipherView = mock<CipherView>({
            viewPassword: true,
            reprompt: CipherRepromptType.None,
          });
          getDecryptedCipherByIdSpy.mockResolvedValueOnce(cipherView);
          const errorMessage = "fetch error";
          updateWithServerSpy.mockImplementation(() => {
            throw new Error(errorMessage);
          });

          sendMockExtensionMessage(message, sender);
          await flushPromises();

          expect(updateWithServerSpy).toThrow(errorMessage);
          expect(showSavedInBarSpy).toHaveBeenCalledWith(sender.tab, {
            error: errorMessage,
          });
        });
      });
    });

    describe("bgNeverSave message handler", () => {
      let tabSendMessageDataSpy: jest.SpyInstance;

      beforeEach(() => {
        tabSendMessageDataSpy = jest.spyOn(BrowserApi, "tabSendMessageData");
      });

      it("skips saving the domain as a never value if the passed tab does not exist within the notification queue", async () => {
        const tab = createChromeTabMock({ id: 2 });
        const sender = mock<chrome.runtime.MessageSender>({ tab });
        const message: NotificationBackgroundExtensionMessage = { command: "bgNeverSave" };
        notificationBackground["notificationQueue"] = [
          mock<AddLoginQueueMessage>({
            tab: createChromeTabMock({ id: 1 }),
          }),
          mock<AddLoginQueueMessage>({
            tab: createChromeTabMock({ id: 3 }),
          }),
        ];

        sendMockExtensionMessage(message, sender);
        await flushPromises();

        expect(tabSendMessageDataSpy).not.toHaveBeenCalled();
      });

      it("skips saving the domain as a never value if the tab does not contain an addLogin message within the NotificationQueue", async () => {
        const tab = createChromeTabMock({ id: 2 });
        const sender = mock<chrome.runtime.MessageSender>({ tab });
        const message: NotificationBackgroundExtensionMessage = { command: "bgNeverSave" };
        notificationBackground["notificationQueue"] = [
          mock<AddUnlockVaultQueueMessage>({ type: NotificationType.UnlockVault, tab }),
        ];

        sendMockExtensionMessage(message, sender);
        await flushPromises();

        expect(tabSendMessageDataSpy).not.toHaveBeenCalled();
      });

      it("skips saving the domain as a never value if the tab url does not match the queue message domain", async () => {
        const tab = createChromeTabMock({ id: 2, url: "https://example.com" });
        const message: NotificationBackgroundExtensionMessage = { command: "bgNeverSave" };
        const secondaryTab = createChromeTabMock({ id: 3, url: "https://another.com" });
        const sender = mock<chrome.runtime.MessageSender>({ tab: secondaryTab });
        notificationBackground["notificationQueue"] = [
          mock<AddLoginQueueMessage>({
            type: NotificationType.AddLogin,
            tab,
            domain: "another.com",
          }),
        ];

        sendMockExtensionMessage(message, sender);
        await flushPromises();

        expect(tabSendMessageDataSpy).not.toHaveBeenCalled();
      });

      it("saves the submitting frame's hostname as a never value and closes the notification bar", async () => {
        const tab = createChromeTabMock({ id: 2, url: "https://www.example.com" });
        const sender = mock<chrome.runtime.MessageSender>({ tab });
        const message: NotificationBackgroundExtensionMessage = { command: "bgNeverSave" };
        const firstNotification = mock<AddLoginQueueMessage>({
          type: NotificationType.AddLogin,
          tab,
          domain: "example.com",
          // Submitted from a same-site sub-frame whose hostname differs from the tab's.
          data: { uri: "https://login.example.com/sign-in" },
        });
        const secondNotification = mock<AddLoginQueueMessage>({
          type: NotificationType.AddLogin,
          tab: createChromeTabMock({ id: 3 }),
          domain: "another.com",
        });
        notificationBackground["notificationQueue"] = [firstNotification, secondNotification];
        jest.spyOn(cipherService, "saveNeverDomain").mockImplementation();
        jest.spyOn(BrowserApi, "tabSendMessageData").mockImplementation();

        sendMockExtensionMessage(message, sender);
        await flushPromises();

        expect(tabSendMessageDataSpy).toHaveBeenCalledWith(tab, "closeNotificationBar");
        expect(cipherService.saveNeverDomain).toHaveBeenCalledWith("login.example.com");
        expect(cipherService.saveNeverDomain).not.toHaveBeenCalledWith("www.example.com");
        expect(notificationBackground["notificationQueue"]).toEqual([secondNotification]);
      });
    });

    describe("collectPageDetailsResponse", () => {
      let tabSendMessageDataSpy: jest.SpyInstance;

      beforeEach(() => {
        tabSendMessageDataSpy = jest.spyOn(BrowserApi, "tabSendMessageData");
      });

      it("skips sending the `notificationBarPageDetails` message if the message sender is not `notificationBar`", async () => {
        const message: NotificationBackgroundExtensionMessage = {
          command: "collectPageDetailsResponse",
          sender: "not-notificationBar",
        };

        sendMockExtensionMessage(message);
        await flushPromises();

        expect(tabSendMessageDataSpy).not.toHaveBeenCalled();
      });

      it("sends a `notificationBarPageDetails` message with the forms with password fields", async () => {
        const tab = createChromeTabMock();
        const message: NotificationBackgroundExtensionMessage = {
          command: "collectPageDetailsResponse",
          sender: "notificationBar",
          details: createAutofillPageDetailsMock(),
          tab,
        };
        const formData = [mock<FormData>()];
        jest.spyOn(autofillService, "getFormsWithPasswordFields").mockReturnValueOnce(formData);

        sendMockExtensionMessage(message);
        await flushPromises();

        expect(tabSendMessageDataSpy).toHaveBeenCalledWith(
          message.tab,
          "notificationBarPageDetails",
          {
            details: message.details,
            forms: formData,
          },
        );
      });
    });

    describe("checkNotificationQueue", () => {
      let doNotificationQueueCheckSpy: jest.SpyInstance;
      let getTabFromCurrentWindowSpy: jest.SpyInstance;

      beforeEach(() => {
        doNotificationQueueCheckSpy = jest.spyOn(
          notificationBackground as any,
          "doNotificationQueueCheck",
        );
        getTabFromCurrentWindowSpy = jest.spyOn(BrowserApi, "getTabFromCurrentWindow");
      });

      it("skips checking the notification queue if the queue does not contain any items", async () => {
        const message: NotificationBackgroundExtensionMessage = {
          command: "checkNotificationQueue",
        };
        notificationBackground["notificationQueue"] = [];

        sendMockExtensionMessage(message);
        await flushPromises();

        expect(doNotificationQueueCheckSpy).not.toHaveBeenCalled();
      });

      it("checks the notification queue for the sender tab", async () => {
        const tab = createChromeTabMock();
        const sender = mock<chrome.runtime.MessageSender>({ tab });
        const message: NotificationBackgroundExtensionMessage = {
          command: "checkNotificationQueue",
        };
        notificationBackground["notificationQueue"] = [
          mock<AddLoginQueueMessage>({ tab }),
          mock<AddLoginQueueMessage>({ tab: createChromeTabMock({ id: 2 }) }),
        ];

        sendMockExtensionMessage(message, sender);
        await flushPromises();

        expect(doNotificationQueueCheckSpy).toHaveBeenCalledWith(tab);
      });

      it("checks the notification queue for the current tab if the sender does not send a tab", async () => {
        const message: NotificationBackgroundExtensionMessage = {
          command: "checkNotificationQueue",
        };
        const currentTab = createChromeTabMock({ id: 2 });
        notificationBackground["notificationQueue"] = [
          mock<AddLoginQueueMessage>({ tab: currentTab }),
        ];
        getTabFromCurrentWindowSpy.mockResolvedValueOnce(currentTab);

        sendMockExtensionMessage(message, mock<chrome.runtime.MessageSender>({ tab: null }));
        await flushPromises();

        expect(getTabFromCurrentWindowSpy).toHaveBeenCalledWith();
        expect(doNotificationQueueCheckSpy).toHaveBeenCalledWith(currentTab);
      });
    });

    describe("bgReopenUnlockPopout message handler", () => {
      it("opens the unlock popout window", async () => {
        const message: NotificationBackgroundExtensionMessage = {
          command: "bgReopenUnlockPopout",
        };
        const openUnlockWindowSpy = jest.spyOn(notificationBackground as any, "openUnlockPopout");

        sendMockExtensionMessage(message);
        await flushPromises();

        expect(openUnlockWindowSpy).toHaveBeenCalled();
      });
    });

    describe("getWebVaultUrlForNotification", () => {
      it("returns the web vault url", async () => {
        const message: NotificationBackgroundExtensionMessage = {
          command: "getWebVaultUrlForNotification",
        };
        const env = new SelfHostedEnvironment({ webVault: "https://example.com" });

        Object.defineProperty(environmentService, "environment$", {
          configurable: true,
          get: () => null,
        });

        const environmentServiceSpy = jest
          .spyOn(environmentService as any, "environment$", "get")
          .mockReturnValue(new BehaviorSubject(env).asObservable());

        sendMockExtensionMessage(message);
        await flushPromises();

        expect(environmentServiceSpy).toHaveBeenCalled();
      });
    });

    describe("handleUnlockPopoutClosed", () => {
      let onRemovedListeners: Array<(tabId: number, removeInfo: chrome.tabs.OnRemovedInfo) => void>;
      let tabsQuerySpy: jest.SpyInstance;

      beforeEach(() => {
        onRemovedListeners = [];
        chrome.tabs.onRemoved.addListener = jest.fn((listener) => {
          onRemovedListeners.push(listener);
        });
        chrome.runtime.getURL = jest.fn().mockReturnValue("chrome-extension://id/popup/index.html");
        notificationBackground.init();
      });

      const triggerTabRemoved = async (tabId: number) => {
        onRemovedListeners[0](tabId, mock<chrome.tabs.OnRemovedInfo>());
        await flushPromises();
      };

      it("sends abandon message when unlock popout is closed and vault is locked", async () => {
        activeAccountStatusMock$.next(AuthenticationStatus.Locked);
        tabsQuerySpy = jest.spyOn(BrowserApi, "tabsQuery").mockResolvedValue([]);

        await triggerTabRemoved(1);

        expect(tabsQuerySpy).toHaveBeenCalled();
        expect(messagingService.send).toHaveBeenCalledWith("abandonAutofillPendingNotifications");
      });

      it("uses tracked tabId for fast lookup when available", async () => {
        activeAccountStatusMock$.next(AuthenticationStatus.Locked);
        tabsQuerySpy = jest.spyOn(BrowserApi, "tabsQuery").mockResolvedValue([
          {
            id: 123,
            url: "chrome-extension://id/popup/index.html?singleActionPopout=auth_unlockExtension",
          } as chrome.tabs.Tab,
        ]);

        await triggerTabRemoved(999);
        tabsQuerySpy.mockClear();
        messagingService.send.mockClear();

        await triggerTabRemoved(123);

        expect(tabsQuerySpy).not.toHaveBeenCalled();
        expect(messagingService.send).toHaveBeenCalledWith("abandonAutofillPendingNotifications");
      });

      it("returns early when vault is unlocked", async () => {
        activeAccountStatusMock$.next(AuthenticationStatus.Unlocked);
        tabsQuerySpy = jest.spyOn(BrowserApi, "tabsQuery").mockResolvedValue([]);

        await triggerTabRemoved(1);

        expect(tabsQuerySpy).not.toHaveBeenCalled();
        expect(messagingService.send).not.toHaveBeenCalled();
      });
    });
  });

  // Keykeeper: the bar's frame talks only to the background, which sends it what to show over
  // its port and takes its buttons only while a prompt is open for its tab; a page learns
  // nothing from it (keykeeper-bar-port.ts; DESIGN.md, "What a web page learns from the
  // extension").
  describe("Keykeeper: the bar talks only to the background", () => {
    const barUrl = "chrome-extension://id/notification/bar.html";
    let tab: chrome.tabs.Tab;
    const fromBar = (barTab: chrome.tabs.Tab = tab, url = barUrl) =>
      ({ id: chrome.runtime.id, tab: barTab, frameId: 3, url }) as chrome.runtime.MessageSender;
    const barPort = (sender = fromBar()) => {
      const port = createPortSpyMock(NOTIFICATION_BAR_PORT);
      port.sender = sender;
      return port;
    };
    const openPrompt = () =>
      notificationBackground["keykeeperShowInBar"](
        tab,
        { command: "initNotificationBar", initData: { type: "add", isVaultLocked: true } },
        true,
      );

    beforeEach(() => {
      // An earlier test points every extension address at the popup.
      chrome.runtime.getURL = jest.fn((path: string) => `chrome-extension://id/${path}`);
      tab = createChromeTabMock({ id: 7, url: "https://site.example.test/login" });
      notificationBackground.init();
      jest.spyOn(BrowserApi, "tabSendMessageData").mockResolvedValue(undefined);
      jest.spyOn(BrowserApi, "tabSendMessage").mockResolvedValue(undefined);
    });

    it("sends the bar page what its tab's prompt shows, over the bar's port", () => {
      openPrompt();
      const port = barPort();

      triggerRuntimeOnConnectEvent(port);

      expect(port.postMessage).toHaveBeenCalledWith({
        command: "initNotificationBar",
        initData: { type: "add", isVaultLocked: true },
      });
      expect(port.disconnect).not.toHaveBeenCalled();
    });

    it("sends a prompt opened after the bar connected, and a save's result, to the bar", async () => {
      openPrompt();
      const port = barPort();
      triggerRuntimeOnConnectEvent(port);

      await notificationBackground.triggerLoginSavedNotification("Saved", "cipher-1", tab);
      await notificationBackground["keykeeperShowSavedInBar"](tab, { itemName: "Saved" });

      expect(port.postMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          command: "initNotificationBar",
          initData: expect.objectContaining({
            isConfirmation: true,
            confirmationData: { cipherId: "cipher-1", itemName: "Saved" },
          }),
        }),
      );
      expect(port.postMessage).toHaveBeenLastCalledWith({
        command: "saveCipherAttemptCompleted",
        data: { itemName: "Saved" },
        error: undefined,
      });
      expect(BrowserApi.tabSendMessageData).not.toHaveBeenCalledWith(
        tab,
        "saveCipherAttemptCompleted",
        expect.anything(),
      );
    });

    it("sends the bar page served under a per-session ID what to show too", () => {
      openPrompt();
      const port = barPort(fromBar(tab, "chrome-extension://per-session/notification/bar.html"));

      triggerRuntimeOnConnectEvent(port);

      expect(port.postMessage).toHaveBeenCalled();
      expect(port.disconnect).not.toHaveBeenCalled();
    });

    it("sends nothing to a bar no prompt is open for, and lets it go", () => {
      const port = barPort();

      triggerRuntimeOnConnectEvent(port);

      expect(port.postMessage).not.toHaveBeenCalled();
      expect(port.disconnect).toHaveBeenCalled();
    });

    it("sends nothing to a port from anything but the bar page", () => {
      openPrompt();
      const port = barPort(fromBar(tab, "https://site.example.test/login"));

      triggerRuntimeOnConnectEvent(port);

      expect(port.postMessage).not.toHaveBeenCalled();
      expect(port.disconnect).toHaveBeenCalled();
    });

    it("stops sending to a bar once its port closes", () => {
      openPrompt();
      const port = barPort();
      triggerRuntimeOnConnectEvent(port);
      triggerPortOnDisconnectEvent(port);
      jest.mocked(port.postMessage).mockClear();

      openPrompt();

      expect(port.postMessage).not.toHaveBeenCalled();
    });

    describe("the bar's buttons", () => {
      let openUnlockPopoutSpy: jest.SpyInstance;

      beforeEach(() => {
        openUnlockPopoutSpy = jest
          .spyOn(notificationBackground as any, "openUnlockPopout")
          .mockResolvedValue(undefined);
        activeAccountStatusMock$.next(AuthenticationStatus.Locked);
      });

      it("act from the bar page while a prompt is open for its tab", async () => {
        openPrompt();

        sendMockExtensionMessage({ command: "bgSaveCipher", edit: false }, fromBar());
        await flushPromises();

        expect(openUnlockPopoutSpy).toHaveBeenCalledWith(tab, expect.any(Function));
      });

      it("open nothing for a bar no prompt asked for", async () => {
        const setPopup = jest.fn();
        jest.spyOn(BrowserApi, "getBrowserAction").mockReturnValue({ setPopup } as any);
        const openAddEdit = jest
          .spyOn(notificationBackground as any, "openAddEditVaultItemPopout")
          .mockResolvedValue(undefined);
        const openView = jest
          .spyOn(notificationBackground as any, "openViewVaultItemPopout")
          .mockResolvedValue(undefined);

        for (const command of [
          "bgSaveCipher",
          "bgOpenAtRiskPasswords",
          "bgOpenAddEditVaultItemPopout",
          "bgOpenViewVaultItemPopout",
          "bgReopenUnlockPopout",
          "bgNeverSave",
          "bgOpenChangePasswordUrl",
        ]) {
          sendMockExtensionMessage({ command, cipherId: "cipher-1" }, fromBar());
        }
        await flushPromises();

        expect(openUnlockPopoutSpy).not.toHaveBeenCalled();
        expect(setPopup).not.toHaveBeenCalled();
        expect(messagingService.send).not.toHaveBeenCalled();
        expect(openAddEdit).not.toHaveBeenCalled();
        expect(openView).not.toHaveBeenCalled();
      });

      it("open nothing from anything but the bar page, prompt or not", async () => {
        openPrompt();

        sendMockExtensionMessage(
          { command: "bgSaveCipher", edit: false },
          fromBar(tab, "https://site.example.test/login"),
        );
        sendMockExtensionMessage({ command: "bgSaveCipher", edit: false }, {
          id: chrome.runtime.id,
          tab,
          frameId: 0,
          url: "chrome-extension://id/popup/index.html",
        } as chrome.runtime.MessageSender);
        await flushPromises();

        expect(openUnlockPopoutSpy).not.toHaveBeenCalled();
      });

      it("open nothing once the prompt has run out, or the tab is at another site", async () => {
        openPrompt();
        const later = jest.spyOn(Date, "now").mockReturnValue(Date.now() + 10 * 60 * 1000);

        sendMockExtensionMessage({ command: "bgSaveCipher", edit: false }, fromBar());
        await flushPromises();
        later.mockRestore();

        openPrompt();
        sendMockExtensionMessage(
          { command: "bgSaveCipher", edit: false },
          fromBar(createChromeTabMock({ id: 7, url: "https://elsewhere.example.org/" })),
        );
        await flushPromises();

        expect(openUnlockPopoutSpy).not.toHaveBeenCalled();
      });

      it("open nothing after the bar closed its prompt", async () => {
        openPrompt();

        sendMockExtensionMessage({ command: "bgCloseNotificationBar" }, fromBar());
        await flushPromises();
        sendMockExtensionMessage({ command: "bgSaveCipher", edit: false }, fromBar());
        await flushPromises();

        expect(openUnlockPopoutSpy).not.toHaveBeenCalled();
      });
    });
  });

  // Keykeeper: with the default (older) prompts, locked and unlocked look the same to a page
  // after a submit on a site with nothing saved (DESIGN.md, "What a web page learns from the
  // extension").
  describe("Keykeeper: locked and unlocked prompts on a site with nothing saved", () => {
    const uri = "https://nothing-saved.example.test/login";
    let tab: chrome.tabs.Tab;
    let pushAddLoginToQueueSpy: jest.SpyInstance;
    let pushChangePasswordToQueueSpy: jest.SpyInstance;
    let getAllDecryptedForUrlSpy: jest.SpyInstance;

    beforeEach(() => {
      tab = createChromeTabMock({ id: 9, url: uri });
      jest
        .spyOn(notificationBackground as any, "getEnableAddedLoginPrompt")
        .mockResolvedValue(true);
      jest
        .spyOn(notificationBackground as any, "getEnableChangedPasswordPrompt")
        .mockResolvedValue(true);
      pushAddLoginToQueueSpy = jest
        .spyOn(notificationBackground as any, "pushAddLoginToQueue")
        .mockResolvedValue(undefined);
      pushChangePasswordToQueueSpy = jest
        .spyOn(notificationBackground as any, "pushChangePasswordToQueue")
        .mockResolvedValue(undefined);
      getAllDecryptedForUrlSpy = jest.spyOn(cipherService, "getAllDecryptedForUrl");
    });

    it("locked, the change prompt doesn't wait on the vault for a username and password, and the add prompt offers to unlock and save", async () => {
      activeAccountStatusMock$.next(AuthenticationStatus.Locked);
      // The vault's items never come while it's locked.
      getAllDecryptedForUrlSpy.mockReturnValue(new Promise(() => {}));
      const data = { uri, username: "someone", password: "a-password", newPassword: "" };

      await expect(
        notificationBackground.triggerChangedPasswordNotification(data, tab),
      ).resolves.toBe(false);
      await expect(notificationBackground.triggerAddLoginNotification(data, tab)).resolves.toBe(
        false,
      );

      expect(getAllDecryptedForUrlSpy).not.toHaveBeenCalled();
      expect(pushAddLoginToQueueSpy).toHaveBeenCalledWith(
        "example.test",
        { username: "someone", url: uri, password: "a-password" },
        tab,
        true,
      );
    });

    it("unlocked, a current and new password with no username offers to save, as locked offers to unlock", async () => {
      const data = { uri, username: "", password: "old-password", newPassword: "new-password" };

      activeAccountStatusMock$.next(AuthenticationStatus.Unlocked);
      getAllDecryptedForUrlSpy.mockResolvedValue([]);
      await expect(
        notificationBackground.triggerChangedPasswordNotification(data, tab),
      ).resolves.toBe(true);

      activeAccountStatusMock$.next(AuthenticationStatus.Locked);
      await expect(
        notificationBackground.triggerChangedPasswordNotification(data, tab),
      ).resolves.toBe(true);

      expect(pushAddLoginToQueueSpy).toHaveBeenCalledWith(
        "example.test",
        { username: "", url: uri, password: "new-password" },
        tab,
      );
      expect(pushChangePasswordToQueueSpy).toHaveBeenCalledWith(
        null,
        "example.test",
        "new-password",
        tab,
        true,
      );
    });
  });
});
