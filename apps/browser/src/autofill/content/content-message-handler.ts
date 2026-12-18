import { ExtensionPageUrls } from "@bitwarden/common/vault/enums";
import { VaultMessages } from "@bitwarden/common/vault/enums/vault-messages.enum";
import {
  HAND_OFF,
  HAND_OFF_ANSWER,
  isRequestId,
  RESULTS,
  RESULTS_ANSWER,
  SIGN_IN_CHECK_HAND_OFF,
  SIGN_IN_CHECK_HAND_OFF_ANSWER,
} from "@bitwarden/common/vault/keykeeper/password-change-hand-off";

import {
  PASSWORD_CHANGE_HAND_OFF,
  PASSWORD_CHANGE_RESULTS,
} from "../keykeeper/password-change/password-change-messages";
import { SIGN_IN_CHECK_HAND_OFF_BG } from "../keykeeper/sign-in-check/sign-in-check-messages";
import { EventSecurity } from "../utils/event-security";

import {
  ContentMessageWindowData,
  ContentMessageWindowEventHandlers,
} from "./abstractions/content-message-handler";

/**
 * Handlers for window messages from the content script.
 * NOTE: These handlers should be above the event listener to ensure they are defined before being used.
 */
const windowMessageHandlers: ContentMessageWindowEventHandlers = {
  authResult: ({ data, referrer }: { data: any; referrer: string }) =>
    handleAuthResultMessage(data, referrer),
  webAuthnResult: ({ data, referrer }: { data: any; referrer: string }) =>
    handleWebAuthnResultMessage(data, referrer),
  [VaultMessages.checkBwInstalled]: () => handleExtensionInstallCheck(),
  duoResult: ({ data, referrer }: { data: any; referrer: string }) =>
    handleDuoResultMessage(data, referrer),
  [VaultMessages.OpenAtRiskPasswords]: () => handleOpenAtRiskPasswordsMessage(),
  [VaultMessages.OpenBrowserExtensionToUrl]: ({ data }) =>
    handleOpenBrowserExtensionToUrlMessage(data),
  // Keykeeper: the web vault hands a login to the extension for an assisted
  // password change, and asks how the ones it handed over went.
  [HAND_OFF]: ({ data }) => relayPasswordChange(PASSWORD_CHANGE_HAND_OFF, HAND_OFF_ANSWER, data),
  [RESULTS]: ({ data }) => relayPasswordChange(PASSWORD_CHANGE_RESULTS, RESULTS_ANSWER, data),
  // Keykeeper: the web vault hands a login over for "Check sign-in".
  [SIGN_IN_CHECK_HAND_OFF]: ({ data }) =>
    relayPasswordChange(SIGN_IN_CHECK_HAND_OFF_BG, SIGN_IN_CHECK_HAND_OFF_ANSWER, data),
};

/**
 * IMPORTANT: Safari seems to have a bug where it doesn't properly handle
 * window message events from content scripts when the listener these events
 * is registered within a class. This is why these listeners are registered
 * at the top level of this file.
 */
window.addEventListener("message", handleWindowMessageEvent, false);
chrome.runtime.onMessage.addListener(handleExtensionMessage);
setupExtensionDisconnectAction(() => {
  window.removeEventListener("message", handleWindowMessageEvent);
  chrome.runtime.onMessage.removeListener(handleExtensionMessage);
});

/**
 * Handles the post to the web vault showing the extension has been installed
 */
function handleExtensionInstallCheck() {
  window.postMessage({ command: VaultMessages.HasBwInstalled });
}

/**
 * Handles the auth result message from the window.
 *
 * @param data - Data from the window message
 * @param referrer - The referrer of the window
 */
function handleAuthResultMessage(data: ContentMessageWindowData, referrer: string) {
  const { command, lastpass, code, state } = data;
  sendExtensionRuntimeMessage({ command, code, state, lastpass, referrer });
}

/**
 * Handles the Duo 2FA result message from the window.
 *
 * @param data - Data from the window message
 * @param referrer - The referrer of the window
 */
async function handleDuoResultMessage(data: ContentMessageWindowData, referrer: string) {
  const { command, code, state } = data;
  sendExtensionRuntimeMessage({ command, code, state, referrer });
}

/**
 * Handles the webauthn result message from the window.
 *
 * @param data - Data from the window message
 * @param referrer - The referrer of the window
 */
function handleWebAuthnResultMessage(data: ContentMessageWindowData, referrer: string) {
  const { command, remember } = data;
  sendExtensionRuntimeMessage({ command, data: data.data, remember, referrer });
}

/** @deprecated use {@link handleOpenBrowserExtensionToUrlMessage} */
function handleOpenAtRiskPasswordsMessage() {
  sendExtensionRuntimeMessage({ command: VaultMessages.OpenAtRiskPasswords });
}

function handleOpenBrowserExtensionToUrlMessage({ url }: { url?: ExtensionPageUrls }) {
  sendExtensionRuntimeMessage({ command: VaultMessages.OpenBrowserExtensionToUrl, url });
}

/**
 * Keykeeper: carries the web vault's hand-off of a login, or its question
 * about results, to the background, and posts the background's answer back
 * to the page with the request's id (DESIGN.md, "Assisted password change",
 * "From the web vault, a list at a time"). It decides nothing: the background
 * reads the request itself and answers only the web vault of the account it
 * has unlocked, by this page's address as the browser reports it, and a
 * hand-off never starts a change.
 */
function relayPasswordChange(
  command: string,
  answerCommand: string,
  data: ContentMessageWindowData,
) {
  const requestId = data.requestId;
  if (!isRequestId(requestId)) {
    return;
  }
  const request = { requestId, cipherId: data.cipherId, list: data.list, ids: data.ids };
  chrome.runtime.sendMessage({ command, request }, (response?: { result?: unknown }) => {
    // Nothing answered (the extension is reloading, say): the web vault says so.
    void chrome.runtime.lastError;
    window.postMessage({ command: answerCommand, requestId, answer: response?.result ?? null });
  });
}

/**
 * Handles window message events, validating source and extracting referrer for security.
 *
 * @param event - The window message event
 */
function handleWindowMessageEvent(event: MessageEvent) {
  const { source, data, origin } = event;
  /**
   * Reject synthetic events (not originating from the user agent)
   */
  if (!EventSecurity.isEventTrusted(event) || source !== window || !data?.command) {
    return;
  }

  // Extract hostname from event.origin for secure referrer validation in background script
  let referrer: string;
  // Sandboxed iframe or opaque origin support
  if (origin === "null") {
    referrer = "null";
  } else {
    try {
      const originUrl = new URL(origin);
      referrer = originUrl.hostname;
    } catch {
      return;
    }
  }

  const handler = windowMessageHandlers[data.command];
  if (handler) {
    handler({ data, referrer });
  }
}

/**
 * Commands to forward from this script to the extension background.
 *
 * Only add a command here when a script outside the background needs to act on it. Forwarding
 * makes the command reachable by anything that can reach this content script.
 *
 * Do not add commands containing sensitive information to this set. Use the background's
 * `IntraprocessMessageSender` to transmit those commands instead of forwarding.
 */
const forwardCommands = new Set(["bgUnlockPopoutOpened", "addedCipher"]);

/**
 * Handles messages from the extension. Currently, this is
 * used to forward messages from the background context to
 * other scripts within the extension.
 *
 * @param message - The message from the extension
 */
function handleExtensionMessage(message: any) {
  if (forwardCommands.has(message.command)) {
    sendExtensionRuntimeMessage(message);
  }
}

/**
 * Sends a message to the extension runtime, and ignores
 * any potential promises that should be handled using
 * the `void` operator.
 *
 * @param message - The message to send to the extension runtime
 */
function sendExtensionRuntimeMessage(message: any) {
  void chrome.runtime.sendMessage(message);
}

/**
 * Duplicate implementation of the same named method within `apps/browser/src/autofill/utils/index.ts`.
 * This is done due to some strange observed compilation behavior present when importing the method from
 * the utils file.
 *
 * TODO: Investigate why webpack tree shaking is not removing other methods when importing from the utils file.
 * Possible cause can be seen below:
 * @see https://stackoverflow.com/questions/71679366/webpack5-does-not-seem-to-tree-shake-unused-exports
 *
 * @param callback - Callback function to run when the extension disconnects
 */
function setupExtensionDisconnectAction(callback: (port: chrome.runtime.Port) => void) {
  const port = chrome.runtime.connect({ name: "autofill-injected-script-port" });
  const onDisconnectCallback = (disconnectedPort: chrome.runtime.Port) => {
    callback(disconnectedPort);
    port.onDisconnect.removeListener(onDisconnectCallback);
  };
  port.onDisconnect.addListener(onDisconnectCallback);
}
