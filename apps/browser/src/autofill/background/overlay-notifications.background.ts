import { firstValueFrom, Subject, switchMap, timer } from "rxjs";

import { CLEAR_NOTIFICATION_LOGIN_DATA_DURATION } from "@bitwarden/common/autofill/constants";
import { LogService } from "@bitwarden/common/platform/abstractions/log.service";

import { BrowserApi } from "../../platform/browser/browser-api";
import { GeneratedSaves } from "../keykeeper/generated-saves";
import { pageShowsRefusedSignIn } from "../keykeeper/sign-in-refused";
import { UsernameSteps } from "../keykeeper/username-steps";
import { whenTabLoaded } from "../keykeeper/when-tab-loaded";
import { generateDomainMatchPatterns, isInvalidResponseStatusCode } from "../utils";

import {
  ActiveFormSubmissionRequests,
  ModifyLoginCipherFormData,
  ModifyLoginCipherFormDataForTab,
  OverlayNotificationsBackground as OverlayNotificationsBackgroundInterface,
  OverlayNotificationsExtensionMessage,
  OverlayNotificationsExtensionMessageHandlers,
  NotificationScenarios,
  NotificationScenario,
  WebsiteOriginsWithFields,
} from "./abstractions/overlay-notifications.background";
import NotificationBackground from "./notification.background";

/**
 * Keykeeper: true when a value looks like a one-time code (4 to 8 digits) rather
 * than a password.
 */
export function isLikelyOneTimeCode(value: string | undefined): boolean {
  return /^\d{4,8}$/.test((value ?? "").trim());
}

export class OverlayNotificationsBackground implements OverlayNotificationsBackgroundInterface {
  private websiteOriginsWithFields: WebsiteOriginsWithFields = new Map();
  private activeFormSubmissionRequests: ActiveFormSubmissionRequests = new Set();
  private modifyLoginCipherFormData: ModifyLoginCipherFormDataForTab = new Map();
  private clearLoginCipherFormDataSubject: Subject<void> = new Subject();
  private notificationFallbackTimeout: number | NodeJS.Timeout | null = null;
  /** Keykeeper: a sign-in's username from its first page, for its password page. */
  private keykeeperUsernameSteps = new UsernameSteps();
  private readonly formSubmissionRequestMethods: Set<string> = new Set(["POST", "PUT", "PATCH"]);
  private readonly extensionMessageHandlers: OverlayNotificationsExtensionMessageHandlers = {
    // Keykeeper: kept, and saved at once, but not a submission (keykeeper/generated-saves.ts).
    generatedPasswordFilled: ({ message, sender }) =>
      this.keykeeperGeneratedPasswordFilled(message, sender),
    // Keykeeper: a new password in a page's form, before it's sent.
    keykeeperNewPasswordEntered: ({ message, sender }) =>
      this.keykeeperNewPasswordEntered(message, sender),
    formFieldSubmitted: ({ message, sender }) => this.handleModifiedLoginFormData(message, sender),
    collectPageDetailsResponse: ({ message, sender }) =>
      this.handleCollectPageDetailsResponse(message, sender),
  };
  constructor(
    private logService: LogService,
    private notificationBackground: NotificationBackground,
    // Keykeeper: generated passwords saved at once (keykeeper/generated-saves.ts).
    private keykeeperGeneratedSaves?: GeneratedSaves,
  ) {}

  /**
   * Initialize the overlay notifications background service.
   */
  async init() {
    this.setupExtensionListeners();

    this.clearLoginCipherFormDataSubject
      .pipe(switchMap(() => timer(CLEAR_NOTIFICATION_LOGIN_DATA_DURATION)))
      .subscribe(() => this.modifyLoginCipherFormData.clear());
  }

  /**
   * Handles the response from the content script with the page details. Triggers an initialization
   * of the add login or change password notification if the conditions are met.
   *
   * @param message - The message from the content script
   * @param sender - The sender of the message
   */
  private async handleCollectPageDetailsResponse(
    message: OverlayNotificationsExtensionMessage,
    sender: chrome.runtime.MessageSender,
  ) {
    if (await this.shouldInitAddLoginOrChangePasswordNotification(message, sender)) {
      const tabId = sender.tab?.id;
      if (tabId === undefined) {
        return;
      }
      this.websiteOriginsWithFields.set(tabId, this.getSenderUrlMatchPatterns(sender));
      this.setupWebRequestsListeners();
    }
  }

  /**
   * Determines if the add login or change password notification should be initialized. This depends
   * on whether the user has enabled the notification, the sender is not from an excluded domain, the
   * tab's page details contains fillable fields, and the website origin has not been previously stored.
   *
   * @param message - The message from the content script
   * @param sender - The sender of the message
   */
  private async shouldInitAddLoginOrChangePasswordNotification(
    message: OverlayNotificationsExtensionMessage,
    sender: chrome.runtime.MessageSender,
  ) {
    const tabId = sender.tab?.id;
    if (tabId === undefined) {
      return false;
    }

    return (
      (await this.isAddLoginOrChangePasswordNotificationEnabled()) &&
      !(await this.isSenderFromExcludedDomain(sender)) &&
      (message.details?.fields?.length ?? 0) > 0 &&
      !this.websiteOriginsWithFields.has(tabId)
    );
  }

  /**
   * Determines if the add login or change password notification is enabled.
   * This is based on the user's settings for the notification.
   */
  private async isAddLoginOrChangePasswordNotificationEnabled() {
    return (
      (await this.notificationBackground.getEnableChangedPasswordPrompt()) ||
      (await this.notificationBackground.getEnableAddedLoginPrompt())
    );
  }

  /**
   * Returns the match patterns for the sender's URL. This is used to filter out
   * the web requests that are not from the sender's tab.
   *
   * @param sender - The sender of the message
   */
  private getSenderUrlMatchPatterns(sender: chrome.runtime.MessageSender) {
    return new Set([
      ...(sender.url ? generateDomainMatchPatterns(sender.url) : []),
      ...(sender.tab?.url ? generateDomainMatchPatterns(sender.tab.url) : []),
    ]);
  }

  /**
   * Handles a content script's report of modified login form data. The data is stored without
   * holding the message channel open for a response.
   *
   * @param message - The message from the content script
   * @param sender - The sender of the message
   */
  private handleModifiedLoginFormData(
    message: OverlayNotificationsExtensionMessage,
    sender: chrome.runtime.MessageSender,
  ): undefined {
    this.storeModifiedLoginFormData(message, sender).catch((error) => this.logService.error(error));
  }

  /**
   * Keykeeper: a password the generator made, filled from the menu inside a
   * field. Kept for the form's own submission as upstream keeps it, but not
   * taken as a submission (upstream then offered to save a login whose form
   * hadn't been sent): it's saved at once instead, and the submission
   * finishes that save (keykeeper/generated-saves.ts).
   */
  private keykeeperGeneratedPasswordFilled(
    message: OverlayNotificationsExtensionMessage,
    sender: chrome.runtime.MessageSender,
  ): undefined {
    this.storeModifiedLoginFormData(message, sender, false)
      .then(() => this.keykeeperSaveGenerated(message, sender))
      .catch((error) => this.logService.error(error));
  }

  /** Keykeeper: a new password went into a page's form, typed, pasted, or filled. */
  private keykeeperNewPasswordEntered(
    message: OverlayNotificationsExtensionMessage,
    sender: chrome.runtime.MessageSender,
  ): undefined {
    this.keykeeperSaveGenerated(message, sender).catch((error) => this.logService.error(error));
  }

  /**
   * Keykeeper: saves a new password in a page at once when the generator made
   * it, or brings the tab's early save up to date (keykeeper/generated-saves.ts).
   * Only for a tab the save prompt watches, from a frame that isn't excluded.
   */
  private async keykeeperSaveGenerated(
    message: OverlayNotificationsExtensionMessage,
    sender: chrome.runtime.MessageSender,
  ) {
    const tab = sender.tab;
    if (
      this.keykeeperGeneratedSaves == null ||
      tab?.id === undefined ||
      !this.websiteOriginsWithFields.has(tab.id) ||
      (await this.isSenderFromExcludedDomain(sender))
    ) {
      return;
    }
    const { uri, username, password, newPassword } = message;
    if (!newPassword) {
      return;
    }
    await this.keykeeperGeneratedSaves.entered(
      tab,
      this.keykeeperUsernameSteps.apply(tab.id, { uri, username, password, newPassword }),
    );
  }

  /**
   * Stores the login form data that was modified by the user in the content script. This data is
   * used to trigger the add login or change password notification when the form is submitted.
   *
   * @param message - The message from the content script
   * @param sender - The sender of the message
   */
  private storeModifiedLoginFormData = async (
    message: OverlayNotificationsExtensionMessage,
    sender: chrome.runtime.MessageSender,
    // Keykeeper: false for data that isn't a submission (a generated password filled).
    submitted = true,
  ) => {
    const tabId = sender.tab?.id;
    if (tabId === undefined || !this.websiteOriginsWithFields.has(tabId)) {
      return;
    }

    const { uri, username, password, newPassword } = message;
    if (!username && !password && !newPassword) {
      return;
    }

    // A tab is registered by the first frame that reports fields, but any frame in the tab may
    // submit afterward, so each submission is checked against exclusions using its own origin.
    if (await this.isSenderFromExcludedDomain(sender)) {
      return;
    }

    // Keykeeper: a submission with no username whose only secret looks like a
    // one-time code is the second step of a sign-in, not a password. Never keep
    // it, and never merge it with the username from the first step, which would
    // offer the code as a "changed password".
    if (!username && isLikelyOneTimeCode(password || newPassword) && !(password && newPassword)) {
      return;
    }

    this.clearLoginCipherFormDataSubject.next();
    // Keykeeper: a password page's submission takes the username its sign-in's
    // first page sent (keykeeper/username-steps.ts).
    const formData = this.keykeeperUsernameSteps.apply(tabId, {
      uri,
      username,
      password,
      newPassword,
    });

    const existingModifyLoginData = this.modifyLoginCipherFormData.get(tabId);
    if (existingModifyLoginData) {
      formData.username = formData.username || existingModifyLoginData.username;
      formData.password = formData.password || existingModifyLoginData.password;
      formData.newPassword = formData.newPassword || existingModifyLoginData.newPassword;
    }

    this.modifyLoginCipherFormData.set(tabId, formData);

    if (!submitted) {
      return;
    }
    this.clearNotificationFallbackTimeout();
    this.notificationFallbackTimeout = setTimeout(() => {
      const modifyLoginData = this.modifyLoginCipherFormData.get(tabId);
      if (modifyLoginData) {
        this.setupNotificationInitTrigger(tabId, "", modifyLoginData).catch((error) =>
          this.logService.error(error),
        );
      }
    }, 1500);
  };

  /**
   * Clears the timeout used when triggering a notification on click of the submit button.
   */
  private clearNotificationFallbackTimeout() {
    if (this.notificationFallbackTimeout) {
      clearTimeout(this.notificationFallbackTimeout);
      this.notificationFallbackTimeout = null;
    }
  }

  /**
   * Determines if the sender of the message is from an excluded domain. This is used to prevent the
   * add login or change password notification from being triggered on the user's vault domain or
   * other excluded domains.
   *
   * Both the sending frame and the top-level page of its tab are checked, so an exclusion for a
   * page covers every frame within it, while an exclusion for a sub-frame covers only that frame.
   *
   * @param sender - The sender of the message
   */
  private async isSenderFromExcludedDomain(sender: chrome.runtime.MessageSender): Promise<boolean> {
    try {
      const origins: string[] = [];
      if (sender.origin) {
        origins.push(sender.origin);
      }
      if (sender.tab?.url) {
        origins.push(new URL(sender.tab.url).origin);
      }
      if (!origins.length) {
        return false;
      }

      const serverConfig = await this.notificationBackground.getActiveUserServerConfig();
      const activeUserVault = serverConfig?.environment?.vault;
      if (activeUserVault && origins.includes(activeUserVault)) {
        return true;
      }

      const excludedDomains = await this.notificationBackground.getExcludedDomains();
      if (!excludedDomains) {
        return false;
      }

      return origins.some((origin) => excludedDomains[new URL(origin).hostname] !== undefined);
    } catch {
      return true;
    }
  }

  /**
   * Removes and resets the onBeforeRequest and onCompleted listeners for web requests. This ensures
   * that we are only listening for form submission requests on the tabs that have fillable form fields.
   */
  private setupWebRequestsListeners() {
    chrome.webRequest.onBeforeRequest.removeListener(this.handleOnBeforeRequestEvent);
    chrome.webRequest.onCompleted.removeListener(this.handleOnCompletedRequestEvent);
    if (this.websiteOriginsWithFields.size) {
      const requestFilter: chrome.webRequest.RequestFilter = this.generateRequestFilter();
      chrome.webRequest.onBeforeRequest.addListener(this.handleOnBeforeRequestEvent, requestFilter);
      chrome.webRequest.onCompleted.addListener(this.handleOnCompletedRequestEvent, requestFilter);
    }
  }

  /**
   * Generates the request filter for the web requests. This is used to filter out the web requests
   * that are not from the tabs that have fillable form fields.
   */
  private generateRequestFilter(): chrome.webRequest.RequestFilter {
    const websiteOrigins = Array.from(this.websiteOriginsWithFields.values());
    const urls: string[] = [];
    websiteOrigins.forEach((origins) => urls.push(...origins));
    return {
      urls,
      types: ["main_frame", "sub_frame", "xmlhttprequest"],
    };
  }

  /**
   * Handles the onBeforeRequest event for web requests. This is used to ensures that the following
   * onCompleted event is only triggered for form submission requests.
   *
   * @param details - The details of the web request
   */
  private handleOnBeforeRequestEvent = (
    details: chrome.webRequest.OnBeforeRequestDetails,
  ): undefined => {
    if (this.isPostSubmissionFormRedirection(details)) {
      const modifyLoginData = this.modifyLoginCipherFormData.get(details.tabId);
      if (modifyLoginData) {
        this.setupNotificationInitTrigger(details.tabId, details.requestId, modifyLoginData).catch(
          (error) => this.logService.error(error),
        );
      }

      return;
    }

    if (!this.isValidFormSubmissionRequest(details)) {
      return;
    }

    const { requestId, tabId, frameId } = details;
    this.activeFormSubmissionRequests.add(requestId);

    if (this.notificationDataIncompleteOnBeforeRequest(tabId)) {
      this.getFormFieldDataFromTab(tabId, frameId).catch((error) => this.logService.error(error));
    }
  };

  /**
   * Captures the modified login form data if the tab contains incomplete data. This is used as
   * a redundancy to ensure that the modified login form data is captured in cases where the form
   * is split into multiple parts.
   *
   * @param tabId - The id of the tab
   */
  private notificationDataIncompleteOnBeforeRequest = (tabId: number) => {
    const modifyLoginData = this.modifyLoginCipherFormData.get(tabId);

    if (!modifyLoginData) {
      return true;
    }

    const shouldAttemptAddNotification = this.shouldAttemptNotification(
      modifyLoginData,
      NotificationScenarios.Add,
    );

    if (shouldAttemptAddNotification) {
      return false;
    }

    const shouldAttemptChangeNotification = this.shouldAttemptNotification(
      modifyLoginData,
      NotificationScenarios.Change,
    );

    if (shouldAttemptChangeNotification) {
      return false;
    }

    return false;
  };

  /**
   * Determines whether the request is happening after a form submission. This is identified by a GET
   * request that is triggered after a form submission POST request from the same request id. If
   * this is the case, and the modified login form data is available, the add login or change password
   * notification is triggered.
   *
   * @param details - The details of the web request
   */
  private isPostSubmissionFormRedirection = (details: chrome.webRequest.OnBeforeRequestDetails) => {
    return (
      details.method?.toUpperCase() === "GET" &&
      this.activeFormSubmissionRequests.has(details.requestId) &&
      this.modifyLoginCipherFormData.has(details.tabId)
    );
  };

  /**
   * Determines if the web request is a valid form submission request. A valid web request
   * is a POST, PUT, or PATCH request that is not from an invalid host.
   *
   * @param details - The details of the web request
   */
  private isValidFormSubmissionRequest = (details: chrome.webRequest.OnBeforeRequestDetails) => {
    return (
      !this.requestHostIsInvalid(details) &&
      this.formSubmissionRequestMethods.has(details.method?.toUpperCase())
    );
  };

  /**
   * Retrieves the form field data from the tab. This is used to get the modified login form data
   * in cases where the submit button is not clicked, but the form is submitted through other means.
   *
   * @param tabId - The senders tab id
   * @param frameId - The frame where the form is located
   */
  private getFormFieldDataFromTab = async (tabId: number, frameId: number) => {
    const tab = await BrowserApi.getTab(tabId);
    if (!tab) {
      return;
    }

    const response = (await BrowserApi.tabSendMessage(
      tab,
      { command: "getInlineMenuFormFieldData" },
      { frameId },
    )) as OverlayNotificationsExtensionMessage;
    if (!response) {
      return;
    }

    // The response carries no browser-attested sender, so the responding frame's origin is
    // resolved here for the exclusion check. Without one, the data is not stored.
    const frameUrl = await BrowserApi.getFrameDetails({ tabId, frameId })
      .then((frame) => frame?.url)
      .catch((): undefined => undefined);
    if (!frameUrl) {
      return;
    }

    await this.storeModifiedLoginFormData(response, {
      tab,
      frameId,
      origin: new URL(frameUrl).origin,
    });
  };

  /**
   * Handles the onCompleted event for web requests. This is used to trigger the add login or change
   * password notification when a form submission request is completed.
   *
   * @param details - The details of the web response
   */
  private handleOnCompletedRequestEvent = async (details: chrome.webRequest.OnCompletedDetails) => {
    if (
      this.requestHostIsInvalid(details) ||
      !this.activeFormSubmissionRequests.has(details.requestId)
    ) {
      return;
    }

    if (isInvalidResponseStatusCode(details.statusCode)) {
      this.clearNotificationFallbackTimeout();
      return;
    }

    const modifyLoginData = this.modifyLoginCipherFormData.get(details.tabId);
    if (!modifyLoginData) {
      return;
    }

    this.setupNotificationInitTrigger(details.tabId, details.requestId, modifyLoginData).catch(
      (error) => this.logService.error(error),
    );
  };

  /**
   * Sets up the initialization trigger for the add login or change password notification. This is used
   * to ensure that the notification is triggered after the tab has finished loading.
   *
   * @param tabId - The id of the tab
   * @param requestId - The request id of the web request
   * @param modifyLoginData - The modified login form data
   */
  private setupNotificationInitTrigger = async (
    tabId: number,
    requestId: string,
    modifyLoginData: ModifyLoginCipherFormData,
  ) => {
    this.clearNotificationFallbackTimeout();

    const tab = await BrowserApi.getTab(tabId);
    if (!tab) {
      return;
    }

    if (tab.status !== "complete") {
      await this.delayNotificationInitUntilTabIsComplete(tabId, requestId, modifyLoginData);
      return;
    }

    await this.processNotifications(requestId, modifyLoginData, tab);
  };

  /**
   * Delays the initialization of the add login or change password notification
   * until the tab is complete. This is used to ensure that the notification is
   * triggered after the tab has finished loading.
   *
   * @param tabId - The id of the tab
   * @param requestId - The request id of the web request
   * @param modifyLoginData - The modified login form data
   */
  private delayNotificationInitUntilTabIsComplete = async (
    tabId: chrome.webRequest.WebRequestDetails["tabId"],
    requestId: chrome.webRequest.WebRequestDetails["requestId"],
    modifyLoginData: ModifyLoginCipherFormData,
  ) => {
    // Keykeeper: a page that loads at once could finish before a listener
    // added now heard of it, and the prompt was lost (keykeeper/when-tab-loaded.ts).
    // It runs once, and not at all if this submission was already handled.
    whenTabLoaded(
      tabId,
      () => this.modifyLoginCipherFormData.get(tabId) === modifyLoginData,
      (tab) => this.processNotifications(requestId, modifyLoginData, tab),
      (error) => this.logService.error(error),
    );
  };

  /**
   * This method attempts to trigger the add login, change password, or at-risk password notifications
   * based on the modified login data and the tab details.
   *
   * @param requestId - The details of the web response
   * @param modifyLoginData  - The modified login form data
   * @param tab - The tab details
   */
  private processNotifications = async (
    requestId: chrome.webRequest.WebRequestDetails["requestId"],
    modifyLoginData: ModifyLoginCipherFormData,
    tab: chrome.tabs.Tab,
    config: { skippable: NotificationScenario[] } = { skippable: [] },
  ) => {
    const useUndeterminedCipherScenarioTriggeringLogic = await firstValueFrom(
      this.notificationBackground.useUndeterminedCipherScenarioTriggeringLogic$,
    );

    const notificationCandidates = useUndeterminedCipherScenarioTriggeringLogic
      ? [
          {
            type: NotificationScenarios.Cipher,
            trigger: this.notificationBackground.triggerCipherNotification,
          },
          {
            type: NotificationScenarios.AtRiskPassword,
            trigger: this.notificationBackground.triggerAtRiskPasswordNotification,
          },
        ]
      : [
          {
            type: NotificationScenarios.Change,
            trigger: this.notificationBackground.triggerChangedPasswordNotification,
          },
          {
            type: NotificationScenarios.Add,
            trigger: this.notificationBackground.triggerAddLoginNotification,
          },
          {
            type: NotificationScenarios.AtRiskPassword,
            trigger: this.notificationBackground.triggerAtRiskPasswordNotification,
          },
        ];
    // Keykeeper: the form a generated password was saved from, sent: its
    // save is finished, or noted as turned down, and nothing is asked
    // (keykeeper/generated-saves.ts).
    const generated = await this.keykeeperGeneratedSaves?.submitted(tab, modifyLoginData, () =>
      this.keykeeperSignInRefused(tab),
    );
    if (generated === "refused") {
      this.activeFormSubmissionRequests.delete(requestId);
      if (tab.id != null) {
        this.modifyLoginCipherFormData.delete(tab.id);
      }
      return "Generated password: the site turned the form down.";
    }
    if (generated === "confirmed") {
      this.clearCompletedWebRequest(requestId, tab.id);
      return "Generated password: saved.";
    }

    // Keykeeper: a sign-in the site turned down (its sign-in page back, with
    // an error) offers nothing, so a mistyped password is never offered for
    // saving. The tab stays watched for the next try (keykeeper/sign-in-refused.ts).
    if (
      (modifyLoginData.password || modifyLoginData.newPassword) &&
      (await this.keykeeperSignInRefused(tab))
    ) {
      this.activeFormSubmissionRequests.delete(requestId);
      if (tab.id != null) {
        this.modifyLoginCipherFormData.delete(tab.id);
      }
      return "Sign-in refused.";
    }

    const filteredNotificationCandidates = notificationCandidates.filter(
      (candidate) =>
        this.shouldAttemptNotification(modifyLoginData, candidate.type) ||
        config.skippable.includes(candidate.type),
    );

    const results: string[] = [];
    for (const { trigger, type } of filteredNotificationCandidates) {
      const success = await trigger.bind(this.notificationBackground)(modifyLoginData, tab);
      if (success) {
        results.push(`Success: ${type}`);
        break;
      } else {
        results.push(`Unqualified ${type} notification attempt.`);
      }
    }

    this.clearCompletedWebRequest(requestId, tab.id);
    return results.join(" ");
  };

  /**
   * Keykeeper: whether the tab's page shows a sign-in the site turned down,
   * read in the page itself (keykeeper/sign-in-refused.ts). Where the page
   * can't be read, nothing is known, and the prompt goes ahead as upstream's
   * does.
   */
  private async keykeeperSignInRefused(tab: chrome.tabs.Tab): Promise<boolean> {
    if (
      typeof tab.id !== "number" ||
      !(BrowserApi.isManifestVersion(3) || BrowserApi.isManifestVersion(2))
    ) {
      return false;
    }
    try {
      return (await BrowserApi.executeFunctionInTab(tab.id, pageShowsRefusedSignIn)) === true;
    } catch {
      return false;
    }
  }

  /**
   * Determines if the add login notification should be attempted based on the modified login form data.
   * @param modifyLoginData modified login form data
   * @param notificationType The type of notification to be triggered
   * @returns true if the notification should be attempted, false otherwise
   */
  private shouldAttemptNotification = (
    modifyLoginData: ModifyLoginCipherFormData,
    notificationType: NotificationScenario,
  ): boolean => {
    if (notificationType === NotificationScenarios.Cipher) {
      // The logic after this block pre-qualifies some cipher add/update scenarios
      // prematurely (where matching against vault contents is required) and should be
      // skipped for this case (these same checks are performed early in the
      // notification triggering logic).
      return true;
    }

    // Intentionally not stripping whitespace characters here as they
    // represent user entry.
    const usernameFieldHasValue = !!(modifyLoginData?.username || "").length;
    const passwordFieldHasValue = !!(modifyLoginData?.password || "").length;
    const newPasswordFieldHasValue = !!(modifyLoginData?.newPassword || "").length;

    const canBeUserLogin = usernameFieldHasValue && passwordFieldHasValue;
    const canBePasswordUpdate = passwordFieldHasValue && newPasswordFieldHasValue;

    switch (notificationType) {
      // `Add` case included because all forms with cached usernames (from previous
      // visits) will appear to be "password only" and otherwise trigger the new login
      // save notification.
      case NotificationScenarios.Add:
        // Can be values for nonstored login or account creation
        return usernameFieldHasValue && (passwordFieldHasValue || newPasswordFieldHasValue);
      case NotificationScenarios.Change:
        // Can be login with nonstored login changes or account password update
        return canBeUserLogin || canBePasswordUpdate;
      case NotificationScenarios.AtRiskPassword:
        return !newPasswordFieldHasValue;
      case NotificationScenarios.Unlock:
        // Unlock notifications are handled separately and do not require form data
        return false;
      default:
        this.logService.error(`Unknown notification type: ${notificationType}`);
        return false;
    }
  };

  /**
   * Clears the completed web request and removes the modified login form data for the tab.
   *
   * @param requestId - The request id of the web request
   * @param tab - The tab details
   */
  private clearCompletedWebRequest = (
    requestId: chrome.webRequest.WebRequestDetails["requestId"],
    tabId: chrome.tabs.Tab["id"],
  ) => {
    this.activeFormSubmissionRequests.delete(requestId);
    this.modifyLoginCipherFormData.delete(tabId);
    this.websiteOriginsWithFields.delete(tabId);
    this.setupWebRequestsListeners();
  };

  /**
   * Determines if the host of the web request is invalid. An invalid host is any host that does not
   * start with "http" or a tab id that is less than 0.
   *
   * @param details - The details of the web request
   */
  private requestHostIsInvalid = (
    details: SetPartial<
      chrome.webRequest.WebRequestDetails,
      "documentId" | "documentLifecycle" | "frameType"
    >,
  ) => {
    return !details.url?.startsWith("http") || details.tabId < 0;
  };

  /**
   * Sets up the listeners for the extension messages and the tab events.
   */
  private setupExtensionListeners() {
    BrowserApi.addListener(chrome.runtime.onMessage, this.handleExtensionMessage);
    chrome.tabs.onRemoved.addListener(this.handleTabRemoved);
    chrome.tabs.onUpdated.addListener(this.handleTabUpdated);
  }

  /**
   * Handles messages that are sent to the extension background.
   *
   * @param message - The message from the content script
   * @param sender - The sender of the message
   * @param sendResponse - The response to send back to the content script
   */
  private handleExtensionMessage = (
    message: OverlayNotificationsExtensionMessage,
    sender: chrome.runtime.MessageSender,
    sendResponse: (response?: any) => void,
  ) => {
    const handler: CallableFunction = this.extensionMessageHandlers[message.command];
    if (!handler) {
      return null;
    }

    const messageResponse = handler({ message, sender });
    if (typeof messageResponse === "undefined") {
      return null;
    }

    Promise.resolve(messageResponse)
      .then((response) => sendResponse(response))
      .catch((error) => this.logService.error(error));
    return true;
  };

  /**
   * Handles the removal of a tab. This is used to remove the modified login form data for the tab.
   *
   * @param tabId - The id of the tab that was removed
   */
  private handleTabRemoved = (tabId: number) => {
    this.modifyLoginCipherFormData.delete(tabId);
    this.keykeeperUsernameSteps.forget(tabId);
    this.keykeeperGeneratedSaves?.forget(tabId);
    if (this.websiteOriginsWithFields.has(tabId)) {
      this.websiteOriginsWithFields.delete(tabId);
      this.setupWebRequestsListeners();
    }
  };

  /**
   * Handles the update of a tab. This is used to remove the modified
   * login form  data for the tab when the tab is loading.
   *
   * @param tabId - The id of the tab that was updated
   * @param changeInfo - The change info of the tab
   */
  private handleTabUpdated = (tabId: number, changeInfo: chrome.tabs.OnUpdatedInfo) => {
    if (changeInfo.status !== "loading" || !changeInfo.url) {
      return;
    }

    const originPatterns = this.websiteOriginsWithFields.get(tabId);
    if (!originPatterns) {
      return;
    }

    const matchPatters = generateDomainMatchPatterns(changeInfo.url);
    if (matchPatters.some((pattern) => originPatterns.has(pattern))) {
      return;
    }

    this.websiteOriginsWithFields.delete(tabId);
  };
}
