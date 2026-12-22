import { firstValueFrom, startWith, Subscription } from "rxjs";
import { pairwise } from "rxjs/operators";

import { AuthService } from "@bitwarden/common/auth/abstractions/auth.service";
import { AuthenticationStatus } from "@bitwarden/common/auth/enums/authentication-status";
import { Fido2ActiveRequestManager } from "@bitwarden/common/platform/abstractions/fido2/fido2-active-request-manager.abstraction";
import {
  AssertCredentialParams,
  AssertCredentialResult,
  CreateCredentialParams,
  CreateCredentialResult,
  Fido2ClientService,
} from "@bitwarden/common/platform/abstractions/fido2/fido2-client.service.abstraction";
import { LogService } from "@bitwarden/common/platform/abstractions/log.service";
import { VaultSettingsService } from "@bitwarden/common/vault/abstractions/vault-settings/vault-settings.service";

import { BrowserApi } from "../../../platform/browser/browser-api";
import { ScriptInjectorService } from "../../../platform/services/abstractions/script-injector.service";
import { AbortManager } from "../../../vault/background/abort-manager";
import { Fido2ContentScript, Fido2ContentScriptId } from "../enums/fido2-content-script.enum";
import { Fido2PortName } from "../enums/fido2-port-name.enum";
import { BrowserFido2ParentWindowReference } from "../services/browser-fido2-user-interface.service";

import {
  Fido2BackgroundExtensionMessageHandlers,
  Fido2Background as Fido2BackgroundInterface,
  Fido2ExtensionMessage,
  SharedFido2ScriptInjectionDetails,
  SharedFido2ScriptRegistrationOptions,
} from "./abstractions/fido2.background";
import { PermissionsPolicyBackground } from "./permissions-policy/permissions-policy.background";
import { WebAuthnPermissionsPolicyFeature } from "./permissions-policy/types";

export class Fido2Background implements Fido2BackgroundInterface {
  private currentAuthStatus$: Subscription = Subscription.EMPTY;
  private abortManager = new AbortManager();
  private fido2ContentScriptPortsSet = new Set<chrome.runtime.Port>();
  private activeCredentialRequests = new Set<number>();
  private registeredContentScripts: browser.contentScripts.RegisteredContentScript | undefined =
    undefined;
  private readonly sharedInjectionDetails: SharedFido2ScriptInjectionDetails = {
    runAt: "document_start",
  };
  private readonly sharedRegistrationOptions: SharedFido2ScriptRegistrationOptions = {
    matches: ["https://*/*", "http://localhost/*"],
    excludeMatches: ["https://*/*.xml*"],
    allFrames: true,
    ...this.sharedInjectionDetails,
  };
  private readonly extensionMessageHandlers: Fido2BackgroundExtensionMessageHandlers = {
    fido2AbortRequest: ({ message }) => this.abortRequest(message),
    fido2RegisterCredentialRequest: ({ message, sender }) =>
      this.registerCredentialRequest(message, sender),
    fido2GetCredentialRequest: ({ message, sender }) => this.getCredentialRequest(message, sender),
  };

  constructor(
    private logService: LogService,
    private fido2ActiveRequestManager: Fido2ActiveRequestManager,
    private fido2ClientService: Fido2ClientService<BrowserFido2ParentWindowReference>,
    private vaultSettingsService: VaultSettingsService,
    private scriptInjectorService: ScriptInjectorService,
    private authService: AuthService,
    private permissionsPolicy: PermissionsPolicyBackground,
  ) {}

  /**
   * Checks if a FIDO2 credential request (registration or assertion)
   * is currently in progress for the given tab.
   *
   * @param tabId - The tab id to check.
   */
  private isCredentialRequestInProgress(tabId: number): boolean {
    return this.activeCredentialRequests.has(tabId);
  }

  /**
   * Returns true when vault notifications should defer for visible FIDO2 UI.
   */
  shouldDeferVaultNotificationsForPasskeyUi(tabId: number): boolean {
    if (!this.isCredentialRequestInProgress(tabId)) {
      return false;
    }

    const activeRequest = this.fido2ActiveRequestManager.getActiveRequest(tabId);
    if (activeRequest == null) {
      return true;
    }

    return activeRequest.credentials.length > 0;
  }

  /**
   * Initializes the FIDO2 background service. Sets up the extension message
   * and port listeners. Subscribes to the enablePasskeys$ observable to
   * handle passkey enable/disable events.
   */
  init() {
    this.permissionsPolicy.init();
    BrowserApi.messageListener("fido2.background", this.handleExtensionMessage);
    BrowserApi.addListener(chrome.runtime.onConnect, this.handleInjectedScriptPortConnection);
    this.vaultSettingsService.enablePasskeys$
      .pipe(startWith(undefined), pairwise())
      .subscribe(([previous, current]) => this.handleEnablePasskeysUpdate(previous, current));
    this.currentAuthStatus$ = this.authService.activeAccountStatus$
      .pipe(startWith(undefined), pairwise())
      .subscribe(([_previous, current]) => {
        if (current !== undefined) {
          void this.handleAuthStatusUpdate(current);
        }
      });
  }

  /**
   * Handles initializing the FIDO2 content scripts based on the current
   * authentication status. We only want to inject the FIDO2 content scripts
   * if the user is logged in.
   *
   * Keykeeper: in every state, signed out too. The scripts change what a page sees
   * (`navigator.credentials`), so they're there the same whether anyone is signed in, and the
   * extension's WebAuthn client hands every request it won't take to the browser (DESIGN.md,
   * "What a web page learns from the extension").
   *
   * @param authStatus - The current authentication status.
   */
  private async handleAuthStatusUpdate(_authStatus: AuthenticationStatus) {
    const enablePasskeys = await this.isPasskeySettingEnabled();
    await this.handleEnablePasskeysUpdate(enablePasskeys, enablePasskeys);
    this.currentAuthStatus$.unsubscribe();
  }

  /**
   * Injects the FIDO2 content and page script into all existing browser tabs.
   */
  private async injectFido2ContentScriptsInAllTabs() {
    const tabs = await BrowserApi.tabsQuery({});

    for (let index = 0; index < tabs.length; index++) {
      const tab = tabs[index];
      const url = tab.url ?? "";
      if (
        url.startsWith("https://") ||
        url.startsWith("http://localhost/") ||
        url.startsWith("http://localhost:")
      ) {
        void this.injectFido2ContentScripts(tab);
      }
    }
  }

  /**
   * Handles reacting to the enablePasskeys setting being updated. If the setting
   * is enabled, the FIDO2 content scripts are injected into all tabs. If the setting
   * is disabled, the FIDO2 content scripts will be from all tabs. This logic will
   * not trigger until after the first setting update.
   *
   * @param previousEnablePasskeysSetting - The previous value of the enablePasskeys setting.
   * @param enablePasskeys - The new value of the enablePasskeys setting.
   */
  private async handleEnablePasskeysUpdate(
    previousEnablePasskeysSetting: boolean | undefined,
    enablePasskeys: boolean | undefined,
  ) {
    // Keykeeper: in every state, as handleAuthStatusUpdate says.
    if (previousEnablePasskeysSetting === undefined || enablePasskeys === undefined) {
      return;
    }

    this.fido2ActiveRequestManager.removeAllActiveRequests();
    await this.updateContentScriptRegistration();

    this.destroyLoadedFido2ContentScripts();
    if (enablePasskeys) {
      void this.injectFido2ContentScriptsInAllTabs();
    }
  }

  /**
   * Updates the registration status of static FIDO2 content
   * scripts based on the enablePasskeys setting.
   */
  private async updateContentScriptRegistration() {
    if (BrowserApi.isManifestVersion(2)) {
      await this.updateMv2ContentScriptsRegistration();

      return;
    }

    await this.updateMv3ContentScriptsRegistration();
  }

  /**
   * Updates the registration status of static FIDO2 content
   * scripts based on the enablePasskeys setting for manifest v2.
   */
  private async updateMv2ContentScriptsRegistration() {
    if (!(await this.isPasskeySettingEnabled())) {
      await this.registeredContentScripts?.unregister();
      this.registeredContentScripts = undefined;
      return;
    }

    this.registeredContentScripts = await BrowserApi.registerContentScriptsMv2({
      js: [
        { file: await this.getFido2PageScriptAppendFileName() },
        { file: Fido2ContentScript.ContentScript },
      ],
      ...this.sharedRegistrationOptions,
    });
  }

  /**
   * Updates the registration status of static FIDO2 content
   * scripts based on the enablePasskeys setting for manifest v3.
   */
  private async updateMv3ContentScriptsRegistration() {
    if (await this.isPasskeySettingEnabled()) {
      void BrowserApi.registerContentScriptsMv3([
        {
          id: Fido2ContentScriptId.PageScript,
          js: [Fido2ContentScript.PageScript],
          world: "MAIN",
          ...this.sharedRegistrationOptions,
        },
        {
          id: Fido2ContentScriptId.ContentScript,
          js: [Fido2ContentScript.ContentScript],
          ...this.sharedRegistrationOptions,
        },
      ]);

      return;
    }

    void BrowserApi.unregisterContentScriptsMv3({
      ids: [Fido2ContentScriptId.PageScript, Fido2ContentScriptId.ContentScript],
    });
  }

  /**
   * Injects the FIDO2 content and page script into the current tab.
   *
   * @param tab - The current tab to inject the scripts into.
   */
  private async injectFido2ContentScripts(tab: chrome.tabs.Tab): Promise<void> {
    const tabId = tab.id;
    if (tabId == null) {
      return;
    }
    // Keykeeper: the content script first, so it's listening when the page script hands it its
    // private channel (Messenger.forDOMCommunication); a handshake with no one listening would
    // reach the page.
    try {
      await this.scriptInjectorService.inject({
        tabId,
        injectDetails: {
          file: Fido2ContentScript.ContentScript,
          frame: "all_frames",
          ...this.sharedInjectionDetails,
        },
      });
    } catch (error) {
      this.logService.error(error);
      return;
    }

    void this.scriptInjectorService.inject({
      tabId,
      injectDetails: { frame: "all_frames", ...this.sharedInjectionDetails },
      mv2Details: { file: await this.getFido2PageScriptAppendFileName() },
      mv3Details: {
        file: Fido2ContentScript.PageScript,
        world: chrome.scripting.ExecutionWorld.MAIN,
      },
    });
  }

  /**
   * Iterates over the set of injected FIDO2 content script ports
   * and disconnects them, destroying the content scripts.
   */
  private destroyLoadedFido2ContentScripts() {
    for (const port of this.fido2ContentScriptPortsSet) {
      port.disconnect();
    }
    this.fido2ContentScriptPortsSet.clear();
  }

  /**
   * Aborts the FIDO2 request with the provided requestId.
   *
   * @param message - The FIDO2 extension message containing the requestId to abort.
   */
  private abortRequest(message: Fido2ExtensionMessage) {
    if (message.abortedRequestId != null) {
      this.abortManager.abort(message.abortedRequestId);
    }
  }

  /**
   * Registers a new FIDO2 credential with the provided request data.
   *
   * @param message - The FIDO2 extension message containing the request data.
   * @param sender - The sender of the message.
   */
  private async registerCredentialRequest(
    message: Fido2ExtensionMessage,
    sender: chrome.runtime.MessageSender,
  ): Promise<CreateCredentialResult> {
    await this.enforcePermissionsPolicyGate(sender, WebAuthnPermissionsPolicyFeature.Create);
    return await this.handleCredentialRequest<CreateCredentialResult>(
      message,
      sender.tab!,
      (data, tabParam, abortController) =>
        this.fido2ClientService.createCredential(
          data as CreateCredentialParams,
          tabParam,
          abortController,
        ),
    );
  }

  /**
   * Gets a FIDO2 credential with the provided request data.
   *
   * @param message - The FIDO2 extension message containing the request data.
   * @param sender - The sender of the message.
   */
  private async getCredentialRequest(
    message: Fido2ExtensionMessage,
    sender: chrome.runtime.MessageSender,
  ): Promise<AssertCredentialResult> {
    await this.enforcePermissionsPolicyGate(sender, WebAuthnPermissionsPolicyFeature.Get);
    return await this.handleCredentialRequest<AssertCredentialResult>(
      message,
      sender.tab!,
      (data, tabParam, abortController) =>
        this.fido2ClientService.assertCredential(
          data as AssertCredentialParams,
          tabParam,
          abortController,
        ),
    );
  }

  /**
   * Consults the Permissions Policy gate before starting a ceremony. Throws
   * a `NotAllowedError`-named Error when the gate denies, matching the error
   * the native browser API would throw. The page-script side rehydrates the
   * error into a real `DOMException` so callers that check `instanceof
   * DOMException` see what they'd see with the native API.
   *
   * Fails open when sender metadata is missing — the in-content-script gate
   * still provides defense-in-depth.
   */
  private async enforcePermissionsPolicyGate(
    sender: chrome.runtime.MessageSender,
    feature: WebAuthnPermissionsPolicyFeature,
  ): Promise<void> {
    const tabId = sender.tab?.id;
    if (tabId == null) {
      return;
    }
    const frameId = sender.frameId ?? 0;

    const allowed = await this.permissionsPolicy.isFeatureAllowedForFrame(tabId, frameId, feature);
    if (allowed) {
      return;
    }

    const error = new Error(
      `The '${feature}' feature is not enabled in this document. ` +
        "Permissions Policy may be used to delegate Web Authentication capabilities to cross-origin child frames.",
    );
    error.name = "NotAllowedError";
    throw error;
  }

  /**
   * Handles Fido2 credential requests by calling the provided callback with the
   * request data, tab, and abort controller. The callback is expected to return
   * a promise that resolves with the result of the credential request.
   *
   * @param requestId - The request ID associated with the request.
   * @param data - The request data to handle.
   * @param tab - The tab associated with the request.
   * @param callback - The callback to call with the request data, tab, and abort controller.
   */
  private handleCredentialRequest = async <CredentialResult>(
    message: Fido2ExtensionMessage,
    tab: chrome.tabs.Tab,
    callback: (
      data: AssertCredentialParams | CreateCredentialParams,
      tab: chrome.tabs.Tab,
      abortController: AbortController,
    ) => Promise<CredentialResult>,
  ): Promise<CredentialResult> => {
    const { requestId, data } = message;
    const tabId = tab.id;
    if (tabId != null) {
      this.activeCredentialRequests.add(tabId);
    }
    try {
      // Keykeeper: the tab gets focus back from PassBundle's window when that window closes
      // (BrowserFido2UserInterfaceSession.close), and only if one opened. Upstream focused the tab
      // and its window after every request, so a request handed to the browser before any window,
      // or a stopped autofill request, brought a background tab to the front only when someone
      // was signed in (DESIGN.md, "What a web page learns from the extension").
      return await this.abortManager.runWithAbortController(requestId!, (abortController) =>
        callback(data!, tab, abortController),
      );
    } finally {
      if (tabId != null) {
        this.activeCredentialRequests.delete(tabId);
      }
    }
  };

  /**
   * Checks if the enablePasskeys setting is enabled.
   */
  async isPasskeySettingEnabled() {
    return await firstValueFrom(this.vaultSettingsService.enablePasskeys$);
  }

  /**
   * Handles the FIDO2 extension message by calling the
   * appropriate handler based on the message command.
   *
   * @param message - The FIDO2 extension message to handle.
   * @param sender - The sender of the message.
   * @param sendResponse - The function to call with the response.
   */
  private handleExtensionMessage = (
    message: Fido2ExtensionMessage,
    sender: chrome.runtime.MessageSender,
    sendResponse: (response?: any) => void,
  ): boolean | void => {
    const handler: CallableFunction | undefined = this.extensionMessageHandlers[message?.command];
    if (!handler) {
      return;
    }

    const isCredentialCommand =
      message?.command === "fido2RegisterCredentialRequest" ||
      message?.command === "fido2GetCredentialRequest";
    if (
      isCredentialCommand &&
      (sender.tab == null || message.requestId == null || message.data == null)
    ) {
      sendResponse(undefined);
      return true;
    }

    const messageResponse = handler({ message, sender });
    if (typeof messageResponse === "undefined") {
      return;
    }

    Promise.resolve(messageResponse)
      .then(
        (response) => sendResponse(response),
        // Keykeeper: with the error's name too, which a DOMException keeps on its prototype, where
        // the spread doesn't reach, so the page gives the site WebAuthn's error by its name
        // (InvalidStateError, NotAllowedError) instead of a plain Error.
        (error) => sendResponse({ error: { ...error, name: error.name, message: error.message } }),
      )
      .catch(this.logService.error);

    return true;
  };

  /**
   * Handles the connection of a FIDO2 content script port by checking if the
   * FIDO2 feature is enabled for the sender's hostname and origin. If the feature
   * is not enabled, the port is disconnected.
   *
   * @param port - The port which is connecting
   */
  private handleInjectedScriptPortConnection = async (port: chrome.runtime.Port) => {
    if (port.name !== Fido2PortName.InjectedScript || !port.sender?.url) {
      return;
    }

    // Keykeeper: the port stays open whether or not passkeys are offered on this page (no one
    // signed in, a site excluded, the web vault). Closing it took PassBundle's wrapper off
    // `navigator.credentials`, which showed the page who was signed in; the WebAuthn client
    // hands those requests to the browser instead (Fido2ClientService.isFido2FeatureEnabled).
    this.fido2ContentScriptPortsSet.add(port);
    port.onDisconnect.addListener(this.handleInjectScriptPortOnDisconnect);
  };

  /**
   * Handles the disconnection of a FIDO2 content script port
   * by removing it from the set of connected ports.
   *
   * @param port - The port which is disconnecting
   */
  private handleInjectScriptPortOnDisconnect = (port: chrome.runtime.Port) => {
    if (port.name !== Fido2PortName.InjectedScript) {
      return;
    }

    this.fido2ContentScriptPortsSet.delete(port);
  };

  /**
   * Gets the file name of the page-script used within mv2. Will return the
   * delayed append script if the associated feature flag is enabled.
   */
  private async getFido2PageScriptAppendFileName() {
    return Fido2ContentScript.PageScriptDelayAppend;
  }
}
