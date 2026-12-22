import { currentlyInSandboxedIframe } from "../../../autofill/utils";
import { WebauthnUtils } from "../utils/webauthn-utils";

import { MessageTypes } from "./messaging/message";
import { Messenger } from "./messaging/messenger";

(function (globalContext) {
  if (globalContext.document.currentScript?.parentNode) {
    globalContext.document.currentScript.parentNode.removeChild(
      globalContext.document.currentScript,
    );
  }

  const shouldExecuteContentScript =
    globalContext.document.contentType === "text/html" &&
    (globalContext.document.location.protocol === "https:" ||
      (globalContext.document.location.protocol === "http:" &&
        globalContext.document.location.hostname === "localhost"));

  if (!shouldExecuteContentScript) {
    return;
  }

  // Match the fido2 content script's sandbox bail. Without this, the page-script
  // override would still hijack navigator.credentials.{create,get} in frames where
  // the content script has already returned early — leaving requests with no other
  // end of the messenger to receive them. Bailing here lets the native browser API
  // handle WebAuthn in those frames instead.
  if (currentlyInSandboxedIframe()) {
    return;
  }

  const BrowserPublicKeyCredential = globalContext.PublicKeyCredential;
  const BrowserNavigatorCredentials = navigator.credentials;
  const BrowserAuthenticatorAttestationResponse = globalContext.AuthenticatorAttestationResponse;
  // Keykeeper: put back in destroy(), as the wrapping functions are.
  const BrowserIsUserVerifyingPlatformAuthenticatorAvailable =
    BrowserPublicKeyCredential?.isUserVerifyingPlatformAuthenticatorAvailable;

  const browserNativeWebauthnSupport = globalContext.PublicKeyCredential != undefined;
  let browserNativeWebauthnPlatformAuthenticatorSupport = false;
  if (!browserNativeWebauthnSupport) {
    // Polyfill webauthn support
    try {
      // credentials are read-only if supported, use type-casting to force assignment
      (navigator as any).credentials = {
        async create() {
          throw new Error("Webauthn not supported in this browser.");
        },
        async get() {
          throw new Error("Webauthn not supported in this browser.");
        },
      };
      globalContext.PublicKeyCredential = class PolyfillPublicKeyCredential {
        static isUserVerifyingPlatformAuthenticatorAvailable() {
          return Promise.resolve(true);
        }
      } as any;
      globalContext.AuthenticatorAttestationResponse =
        class PolyfillAuthenticatorAttestationResponse {} as any;
    } catch {
      /* empty */
    }
  } else {
    void BrowserPublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable().then(
      (available) => {
        browserNativeWebauthnPlatformAuthenticatorSupport = available;

        if (!available) {
          // Polyfill platform authenticator support
          globalContext.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable = () =>
            Promise.resolve(true);
        }
      },
    );
  }

  const browserCredentials = {
    create: navigator.credentials.create.bind(
      navigator.credentials,
    ) as typeof navigator.credentials.create,
    get: navigator.credentials.get.bind(navigator.credentials) as typeof navigator.credentials.get,
  };

  const messenger = Messenger.forDOMCommunication(window);
  let waitForFocusTimeout: number | NodeJS.Timeout;
  let focusListenerHandler: () => void;

  navigator.credentials.create = createWebAuthnCredential;
  navigator.credentials.get = getWebAuthnCredential;

  /**
   * Creates a new webauthn credential.
   *
   * @param options Options for creating new credentials.
   * @returns Promise that resolves to the new credential object.
   */
  async function createWebAuthnCredential(
    options?: CredentialCreationOptions,
  ): Promise<Credential | null> {
    if (!isWebauthnCall(options)) {
      return await browserCredentials.create(options);
    }

    // Keykeeper: a request the page already stopped goes to the browser as it is, which
    // answers it as it would without PassBundle, in every state.
    if (options.signal?.aborted) {
      return await browserCredentials.create(options);
    }

    const authenticatorAttachmentIsPlatform =
      options?.publicKey?.authenticatorSelection?.authenticatorAttachment === "platform";

    const fallbackSupported =
      (authenticatorAttachmentIsPlatform && browserNativeWebauthnPlatformAuthenticatorSupport) ||
      (!authenticatorAttachmentIsPlatform && browserNativeWebauthnSupport);
    // Keykeeper: options PassBundle can't read (no public key options, a challenge that isn't
    // bytes, a missing field) go to the browser as they are, so the page gets the browser's own
    // error, as without PassBundle, in every state (DESIGN.md, "What a web page learns from the
    // extension").
    let data: ReturnType<typeof WebauthnUtils.mapCredentialCreationOptions>;
    try {
      data = WebauthnUtils.mapCredentialCreationOptions(options, fallbackSupported);
    } catch {
      return await browserCredentials.create(options);
    }
    try {
      const response = await messenger.request(
        {
          type: MessageTypes.CredentialCreationRequest,
          data,
        },
        options?.signal,
      );

      if (response.type !== MessageTypes.CredentialCreationResponse || !response.result) {
        throw new Error("Something went wrong.");
      }

      return WebauthnUtils.mapCredentialRegistrationResult(response.result);
    } catch (error) {
      if (
        fallbackSupported &&
        error instanceof Object &&
        "fallbackRequested" in error &&
        error.fallbackRequested
      ) {
        await waitForFocusAfterWindow(error);
        return await browserCredentials.create(options);
      }

      throw rehydrateDOMException(error);
    }
  }

  /**
   * Retrieves a webauthn credential.
   *
   * @param options Options for creating new credentials.
   * @returns Promise that resolves to the new credential object.
   */
  async function getWebAuthnCredential(
    options?: CredentialRequestOptions,
  ): Promise<Credential | null> {
    if (!isWebauthnCall(options)) {
      return await browserCredentials.get(options);
    }

    // Keykeeper: as in createWebAuthnCredential.
    if (options.signal?.aborted) {
      return await browserCredentials.get(options);
    }

    const abortSignal = options?.signal || new AbortController().signal;
    const fallbackSupported = browserNativeWebauthnSupport;
    // Keykeeper: as in createWebAuthnCredential.
    let data: ReturnType<typeof WebauthnUtils.mapCredentialRequestOptions>;
    try {
      data = WebauthnUtils.mapCredentialRequestOptions(options, fallbackSupported);
    } catch {
      return await browserCredentials.get(options);
    }

    if (options?.mediation && options.mediation === "conditional") {
      const internalAbortControllers = [new AbortController(), new AbortController()];
      const bitwardenResponse = async (internalAbortController: AbortController) => {
        try {
          const abortListener = () =>
            messenger.request({
              type: MessageTypes.AbortRequest,
              abortedRequestId: abortSignal.toString(),
            });
          internalAbortController.signal.addEventListener("abort", abortListener);
          const response = await messenger.request(
            {
              type: MessageTypes.CredentialGetRequest,
              data,
            },
            internalAbortController.signal,
          );
          internalAbortController.signal.removeEventListener("abort", abortListener);
          if (response.type !== MessageTypes.CredentialGetResponse || !response.result) {
            throw new Error("Something went wrong.");
          }

          return WebauthnUtils.mapCredentialAssertResult(response.result);
        } catch {
          // Keykeeper: when PassBundle's side ends without a passkey, the browser's own request
          // beside it decides, as without PassBundle; upstream ended the page's request with
          // null at once (DESIGN.md, "What a web page learns from the extension").
          return await new Promise<never>(() => {});
        }
      };
      const browserResponse = (internalAbortController: AbortController) =>
        browserCredentials.get({ ...options, signal: internalAbortController.signal });
      const abortListener = () => {
        internalAbortControllers.forEach((controller) => controller.abort());
      };
      abortSignal.addEventListener("abort", abortListener);

      const response = await Promise.race([
        bitwardenResponse(internalAbortControllers[0]),
        browserResponse(internalAbortControllers[1]),
      ]);
      abortSignal.removeEventListener("abort", abortListener);
      internalAbortControllers.forEach((controller) => controller.abort());

      return response ?? null;
    }

    try {
      const response = await messenger.request(
        {
          type: MessageTypes.CredentialGetRequest,
          data,
        },
        options?.signal,
      );

      if (response.type !== MessageTypes.CredentialGetResponse || !response.result) {
        throw new Error("Something went wrong.");
      }

      return WebauthnUtils.mapCredentialAssertResult(response.result);
    } catch (error) {
      if (
        fallbackSupported &&
        error instanceof Object &&
        "fallbackRequested" in error &&
        error.fallbackRequested
      ) {
        await waitForFocusAfterWindow(error);
        return await browserCredentials.get(options);
      }

      throw rehydrateDOMException(error);
    }
  }

  function isWebauthnCall(
    options?: CredentialCreationOptions | CredentialRequestOptions,
  ): options is CredentialCreationOptions | CredentialRequestOptions {
    return options != null && "publicKey" in options;
  }

  /**
   * Errors thrown from the content-script messenger handler cross the page/isolated
   * world boundary as JSON, which strips DOMException's prototype. Reconstruct a
   * real DOMException so callers that check `instanceof DOMException` or `.code`
   * see what the native browser API would throw.
   *
   * Keykeeper: scoped to the DOMException names WebAuthn gives a site, which our gate
   * and the extension's WebAuthn client produce: a site's library tells a passkey it
   * already has (InvalidStateError) from someone cancelling (NotAllowedError) by name.
   */
  const webAuthnErrorNames = new Set([
    "NotAllowedError",
    "InvalidStateError",
    "SecurityError",
    "NotSupportedError",
    "AbortError",
  ]);
  function rehydrateDOMException(error: unknown): unknown {
    if (
      error != null &&
      typeof error === "object" &&
      "name" in error &&
      typeof (error as { name: unknown }).name === "string" &&
      webAuthnErrorNames.has((error as { name: string }).name) &&
      "message" in error &&
      typeof (error as { message: unknown }).message === "string"
    ) {
      return new DOMException(
        (error as { message: string }).message,
        (error as { name: string }).name,
      );
    }
    return error;
  }

  /**
   * Keykeeper: waits for focus only when PassBundle's window was open, and so had taken it. A
   * request handed over before any window opened goes to the browser at once: focus never left
   * the page, and a wait there (half a second in a frame of another site) showed a page that
   * someone was signed in (DESIGN.md, "What a web page learns from the extension").
   */
  async function waitForFocusAfterWindow(error: object) {
    if ("keykeeperNoWindow" in error && error.keykeeperNoWindow === true) {
      return;
    }
    await waitForFocus();
  }

  /**
   * Wait for window to be focused.
   * Safari doesn't allow scripts to trigger webauthn when window is not focused.
   *
   * @param fallbackWait How long to wait when the script is not able to add event listeners to `window.top`. Defaults to 500ms.
   * @param timeout Maximum time to wait for focus in milliseconds. Defaults to 5 minutes.
   * @returns Promise that resolves when window is focused, or rejects if timeout is reached.
   */
  async function waitForFocus(fallbackWait = 500, timeout = 5 * 60 * 1000) {
    try {
      if (globalContext.top?.document.hasFocus()) {
        return;
      }
    } catch {
      // Cannot access window.top due to cross-origin frame, fallback to waiting
      return await new Promise((resolve) => globalContext.setTimeout(resolve, fallbackWait));
    }

    if (!globalContext.top) {
      return await new Promise((resolve) => globalContext.setTimeout(resolve, fallbackWait));
    }

    const topWindow = globalContext.top;
    const focusPromise = new Promise<void>((resolve) => {
      focusListenerHandler = () => resolve();
      topWindow.addEventListener("focus", focusListenerHandler);
    });

    const timeoutPromise = new Promise<void>((_, reject) => {
      waitForFocusTimeout = globalContext.setTimeout(
        () =>
          reject(
            new DOMException("The operation either timed out or was not allowed.", "AbortError"),
          ),
        timeout,
      );
    });

    try {
      await Promise.race([focusPromise, timeoutPromise]);
    } finally {
      clearWaitForFocus();
    }
  }

  function clearWaitForFocus() {
    globalContext.top?.removeEventListener("focus", focusListenerHandler);
    if (waitForFocusTimeout) {
      globalContext.clearTimeout(waitForFocusTimeout);
    }
  }

  function destroy() {
    try {
      if (browserNativeWebauthnSupport) {
        navigator.credentials.create = browserCredentials.create;
        navigator.credentials.get = browserCredentials.get;
        // Keykeeper: and the platform authenticator check, if it was replaced.
        if (
          BrowserIsUserVerifyingPlatformAuthenticatorAvailable != null &&
          globalContext.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable !==
            BrowserIsUserVerifyingPlatformAuthenticatorAvailable
        ) {
          globalContext.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable =
            BrowserIsUserVerifyingPlatformAuthenticatorAvailable;
        }
      } else {
        (navigator as any).credentials = BrowserNavigatorCredentials;
        globalContext.PublicKeyCredential = BrowserPublicKeyCredential;
        globalContext.AuthenticatorAttestationResponse = BrowserAuthenticatorAttestationResponse;
      }

      clearWaitForFocus();
      void messenger.destroy();
    } catch {
      /** empty */
    }
  }

  /**
   * Sets up a listener to handle cleanup or reconnection when the extension's
   * context changes due to being reloaded or unloaded.
   */
  messenger.handler = (message) => {
    const type = message.type;

    // Handle cleanup for disconnect request
    if (type === MessageTypes.DisconnectRequest) {
      destroy();
    }
  };
})(globalThis);
