// FIXME: Update this file to be type safe and remove this and next line
// @ts-strict-ignore
import { firstValueFrom, Subscription } from "rxjs";
import { parse } from "tldts";

import { AuthService } from "../../../auth/abstractions/auth.service";
import { AuthenticationStatus } from "../../../auth/enums/authentication-status";
import { DomainSettingsService } from "../../../autofill/services/domain-settings.service";
import { VaultSettingsService } from "../../../vault/abstractions/vault-settings/vault-settings.service";
import { ConfigService } from "../../abstractions/config/config.service";
import {
  Fido2ActiveRequestEvents,
  Fido2ActiveRequestManager,
} from "../../abstractions/fido2/fido2-active-request-manager.abstraction";
import {
  Fido2AuthenticatorError,
  Fido2AuthenticatorErrorCode,
  Fido2AuthenticatorGetAssertionParams,
  Fido2AuthenticatorGetAssertionResult,
  Fido2AuthenticatorMakeCredentialsParams,
  Fido2AuthenticatorService,
  PublicKeyCredentialDescriptor,
} from "../../abstractions/fido2/fido2-authenticator.service.abstraction";
import {
  AssertCredentialParams,
  AssertCredentialResult,
  CreateCredentialParams,
  CreateCredentialResult,
  FallbackRequestedError,
  Fido2ClientService as Fido2ClientServiceAbstraction,
  PublicKeyCredentialParam,
  UserRequestedFallbackAbortReason,
} from "../../abstractions/fido2/fido2-client.service.abstraction";
import { LogService } from "../../abstractions/log.service";
import { Utils } from "../../misc/utils";
import { ScheduledTaskNames } from "../../scheduling/scheduled-task-name.enum";
import { TaskSchedulerService } from "../../scheduling/task-scheduler.service";

import { isOwnRpId } from "./domain-utils";
import { Fido2Utils } from "./fido2-utils";
import { guidToRawFormat } from "./guid-utils";

/**
 * Bitwarden implementation of the Web Authentication API as described by W3C
 * https://www.w3.org/TR/webauthn-3/#sctn-api
 *
 * It is highly recommended that the W3C specification is used a reference when reading this code.
 */
export class Fido2ClientService<
  ParentWindowReference,
> implements Fido2ClientServiceAbstraction<ParentWindowReference> {
  private timeoutAbortController: AbortController;
  private readonly TIMEOUTS = {
    NO_VERIFICATION: {
      DEFAULT: 120000,
      MIN: 30000,
      MAX: 180000,
    },
    WITH_VERIFICATION: {
      DEFAULT: 300000,
      MIN: 30000,
      MAX: 600000,
    },
  };

  constructor(
    private authenticator: Fido2AuthenticatorService<ParentWindowReference>,
    private configService: ConfigService,
    private authService: AuthService,
    private vaultSettingsService: VaultSettingsService,
    private domainSettingsService: DomainSettingsService,
    private taskSchedulerService: TaskSchedulerService,
    private requestManager: Fido2ActiveRequestManager,
    private logService?: LogService,
  ) {
    this.taskSchedulerService.registerTaskHandler(ScheduledTaskNames.fido2ClientAbortTimeout, () =>
      this.timeoutAbortController?.abort(),
    );
  }

  async isFido2FeatureEnabled(hostname: string, origin: string): Promise<boolean> {
    const isUserLoggedIn =
      (await this.authService.getAuthStatus()) !== AuthenticationStatus.LoggedOut;
    if (!isUserLoggedIn) {
      return false;
    }

    const blockedInteractionsUris = await firstValueFrom(
      this.domainSettingsService.blockedInteractionsUris$,
    );
    const isBlockedDomain = blockedInteractionsUris != null && hostname in blockedInteractionsUris;
    if (isBlockedDomain) {
      return false;
    }

    const neverDomains = await firstValueFrom(this.domainSettingsService.neverDomains$);

    const isExcludedDomain = neverDomains != null && hostname in neverDomains;
    if (isExcludedDomain) {
      return false;
    }

    const serverConfig = await firstValueFrom(this.configService.serverConfig$);
    const isOriginEqualBitwardenVault = origin === serverConfig.environment?.vault;
    if (isOriginEqualBitwardenVault) {
      return false;
    }

    return await firstValueFrom(this.vaultSettingsService.enablePasskeys$);
  }

  async createCredential(
    params: CreateCredentialParams,
    window: ParentWindowReference,
    abortController = new AbortController(),
  ): Promise<CreateCredentialResult> {
    const parsedOrigin = parse(params.origin, { allowPrivateDomains: true });

    const enableFido2VaultCredentials = await this.isFido2FeatureEnabled(
      parsedOrigin.hostname,
      params.origin,
    );

    if (!enableFido2VaultCredentials) {
      this.logService?.warning(`[Fido2Client] Fido2VaultCredential is not enabled`);
      throw new FallbackRequestedError(true);
    }

    // Keykeeper: every refusal below, before PassBundle's window opens, hands the request to
    // the browser's own WebAuthn, as when no one is signed in, instead of an error of ours: a
    // page that asks for something we refuse can't tell signed in from signed out, or locked
    // from unlocked, and the browser still does what it would do without us (DESIGN.md, "What a
    // web page learns from the extension").
    if (!params.sameOriginWithAncestors) {
      this.logService?.warning(
        `[Fido2Client] Invalid 'sameOriginWithAncestors' value: ${params.sameOriginWithAncestors}`,
      );
      throw new FallbackRequestedError(true);
    }

    const userId = Fido2Utils.stringToArray(params.user.id);
    if (userId.byteLength < 1 || userId.byteLength > 64) {
      this.logService?.warning(
        `[Fido2Client] Invalid 'user.id' length: ${params.user.id} (${userId.byteLength})`,
      );
      throw new FallbackRequestedError(true);
    }

    params.rp.id = params.rp.id ?? parsedOrigin.hostname;
    if (
      parsedOrigin.hostname == undefined ||
      (!params.origin.startsWith("https://") && parsedOrigin.hostname !== "localhost")
    ) {
      this.logService?.warning(`[Fido2Client] Invalid https origin: ${params.origin}`);
      throw new FallbackRequestedError(true);
    }

    // Keykeeper: only an rp.id that's the page's own domain or a parent of it. Upstream then
    // fetched the named site's list of related origins from the extension, which a page could
    // watch for on its own server (or time) to learn someone is signed in; the browser checks
    // related origins itself.
    if (!isOwnRpId(params.rp.id, params.origin)) {
      this.logService?.warning(
        `[Fido2Client] 'rp.id' cannot be used with the current origin: rp.id = ${params.rp.id}; origin = ${params.origin}`,
      );
      throw new FallbackRequestedError(true);
    }

    let credTypesAndPubKeyAlgs: PublicKeyCredentialParam[];
    if (params.pubKeyCredParams?.length > 0) {
      // Filter out all unsupported algorithms
      credTypesAndPubKeyAlgs = params.pubKeyCredParams.filter(
        (kp) => kp.alg === -7 && kp.type === "public-key",
      );
    } else {
      // Assign default algorithms
      credTypesAndPubKeyAlgs = [
        { alg: -7, type: "public-key" },
        { alg: -257, type: "public-key" },
      ];
    }

    // Keykeeper: PassBundle makes ES256 passkeys only; the browser can make the others (a
    // security key's Ed25519 or RS256, say).
    if (credTypesAndPubKeyAlgs.length === 0) {
      const requestedAlgorithms = (params.pubKeyCredParams ?? []).map((p) => p.alg).join(", ");
      this.logService?.warning(
        `[Fido2Client] No compatible algorithms found, RP requested: ${requestedAlgorithms}`,
      );
      throw new FallbackRequestedError(true);
    }

    const collectedClientData = {
      type: "webauthn.create",
      challenge: params.challenge,
      origin: params.origin,
      crossOrigin: !params.sameOriginWithAncestors,
      // tokenBinding: {} // Not currently supported
    };
    const clientDataJSON = JSON.stringify(collectedClientData);
    const clientDataJSONBytes = Utils.fromByteStringToArray(clientDataJSON);
    const clientDataHash = await crypto.subtle.digest({ name: "SHA-256" }, clientDataJSONBytes);
    const makeCredentialParams = mapToMakeCredentialParams({
      params,
      credTypesAndPubKeyAlgs,
      clientDataHash: new Uint8Array(clientDataHash),
    });

    // Set timeout before invoking authenticator
    if (abortController.signal.aborted) {
      this.logService?.info(`[Fido2Client] Aborted with AbortController`);
      // Keykeeper: stopped before the window opened; the browser answers it as it would.
      throw new FallbackRequestedError(true);
    }
    const timeoutSubscription = this.setAbortTimeout(
      abortController,
      makeCredentialParams.requireUserVerification,
      params.timeout,
    );

    let makeCredentialResult;
    try {
      makeCredentialResult = await this.authenticator.makeCredential(
        makeCredentialParams,
        window,
        abortController,
      );
    } catch (error) {
      if (
        abortController.signal.aborted &&
        abortController.signal.reason === UserRequestedFallbackAbortReason
      ) {
        this.logService?.info(`[Fido2Client] Aborting because user requested fallback`);
        throw new FallbackRequestedError();
      }

      // Keykeeper: the authenticator says this only when the vault has a passkey the site named
      // (excludeCredentials), so the site hears that, in words of its own.
      if (
        error instanceof Fido2AuthenticatorError &&
        error.errorCode === Fido2AuthenticatorErrorCode.InvalidState
      ) {
        this.logService?.info(`[Fido2Client] Excluded credential: ${error}`);
        throw new DOMException(
          "A passkey the site named is already saved for this account.",
          "InvalidStateError",
        );
      }

      this.logService?.info(`[Fido2Client] Aborted by user: ${error}`);
      throw new DOMException(
        "The operation either timed out or was not allowed.",
        "NotAllowedError",
      );
    }

    if (abortController.signal.aborted) {
      this.logService?.info(`[Fido2Client] Aborted with AbortController`);
      throw new DOMException("The operation either timed out or was not allowed.", "AbortError");
    }

    let credProps;
    if (params.extensions?.credProps) {
      credProps = {
        rk: makeCredentialParams.requireResidentKey,
      };
    }

    timeoutSubscription?.unsubscribe();

    return {
      credentialId: Fido2Utils.arrayToString(makeCredentialResult.credentialId),
      attestationObject: Fido2Utils.arrayToString(makeCredentialResult.attestationObject),
      authData: Fido2Utils.arrayToString(makeCredentialResult.authData),
      clientDataJSON: Fido2Utils.arrayToString(clientDataJSONBytes),
      publicKey: Fido2Utils.arrayToString(makeCredentialResult.publicKey),
      publicKeyAlgorithm: makeCredentialResult.publicKeyAlgorithm,
      transports: ["internal", "hybrid"],
      extensions: { credProps },
    };
  }

  async assertCredential(
    params: AssertCredentialParams,
    window: ParentWindowReference,
    abortController = new AbortController(),
  ): Promise<AssertCredentialResult> {
    const parsedOrigin = parse(params.origin, { allowPrivateDomains: true });
    const enableFido2VaultCredentials = await this.isFido2FeatureEnabled(
      parsedOrigin.hostname,
      params.origin,
    );

    // Keykeeper: as in createCredential, a refusal before PassBundle's window opens hands the
    // request to the browser; a conditional (autofill) request we won't take part in instead
    // waits until the page stops it, as a signed-in one with nothing to offer does, so the
    // browser's own runs beside it (handOver).
    const conditional = params.mediation === "conditional";
    if (!enableFido2VaultCredentials) {
      this.logService?.warning(`[Fido2Client] Fido2VaultCredential is not enabled`);
      return await this.handOver(conditional, window, abortController);
    }

    params.rpId = params.rpId ?? parsedOrigin.hostname;

    if (
      parsedOrigin.hostname == undefined ||
      (!params.origin.startsWith("https://") && parsedOrigin.hostname !== "localhost")
    ) {
      this.logService?.warning(`[Fido2Client] Invalid https origin: ${params.origin}`);
      return await this.handOver(conditional, window, abortController);
    }

    // Keykeeper: the page's own domain or a parent of it only (isOwnRpId, createCredential).
    if (!isOwnRpId(params.rpId, params.origin)) {
      this.logService?.warning(
        `[Fido2Client] 'rp.id' cannot be used with the current origin: rp.id = ${params.rpId}; origin = ${params.origin}`,
      );
      return await this.handOver(conditional, window, abortController);
    }

    const collectedClientData = {
      type: "webauthn.get",
      challenge: params.challenge,
      origin: params.origin,
      crossOrigin: !params.sameOriginWithAncestors,
      // tokenBinding: {} // Not currently supported
    };
    const clientDataJSON = JSON.stringify(collectedClientData);
    const clientDataJSONBytes = Utils.fromByteStringToArray(clientDataJSON);

    if (params.mediation === "conditional") {
      return this.handleMediatedConditionalRequest(
        params,
        window,
        abortController,
        clientDataJSONBytes,
      );
    }

    const clientDataHash = await crypto.subtle.digest({ name: "SHA-256" }, clientDataJSONBytes);
    if (
      params.allowedCredentials.length > 0 &&
      params.allowedCredentials.every(
        (c) =>
          c.transports != null && c.transports.length > 0 && !c.transports.includes("internal"),
      )
    ) {
      // Spec reference: https://www.w3.org/TR/webauthn-3/#sctn-discover-from-external-source step 20.
      // The spec says the client should determine if "no authenticator will become available" by
      // examining transports. Since Bitwarden is an internal-only authenticator, if all
      // allowCredentials entries specify only non-internal transports, we cannot satisfy the
      // request. We throw FallbackRequestedError (instead of the spec's NotAllowedError) to let
      // the browser's native WebAuthn handler contact the hardware authenticator.
      this.logService?.info(
        `[Fido2Client] All allowCredentials entries specify non-internal transports only — falling back to browser.`,
      );
      throw new FallbackRequestedError(true);
    }

    const getAssertionParams = mapToGetAssertionParams({ params, clientDataHash });

    if (abortController.signal.aborted) {
      this.logService?.info(`[Fido2Client] Aborted with AbortController`);
      // Keykeeper: stopped before the window opened; the browser answers it as it would.
      throw new FallbackRequestedError(true);
    }

    const timeoutSubscription = this.setAbortTimeout(
      abortController,
      getAssertionParams.requireUserVerification,
      params.timeout,
    );

    let getAssertionResult;
    try {
      getAssertionResult = await this.authenticator.getAssertion(
        getAssertionParams,
        window,
        abortController,
      );
    } catch (error) {
      if (
        abortController.signal.aborted &&
        abortController.signal.reason === UserRequestedFallbackAbortReason
      ) {
        this.logService?.info(`[Fido2Client] Aborting because user requested fallback`);
        throw new FallbackRequestedError();
      }

      if (
        error instanceof Fido2AuthenticatorError &&
        error.errorCode === Fido2AuthenticatorErrorCode.InvalidState
      ) {
        this.logService?.warning(`[Fido2Client] Unknown error: ${error}`);
        throw new DOMException("Unknown error occured.", "InvalidStateError");
      }

      this.logService?.info(`[Fido2Client] Aborted by user: ${error}`);
      throw new DOMException(
        "The operation either timed out or was not allowed.",
        "NotAllowedError",
      );
    }

    if (abortController.signal.aborted) {
      this.logService?.info(`[Fido2Client] Aborted with AbortController`);
      throw new DOMException("The operation either timed out or was not allowed.", "AbortError");
    }

    timeoutSubscription?.unsubscribe();

    return this.generateAssertCredentialResult(getAssertionResult, clientDataJSONBytes);
  }

  /**
   * Keykeeper: hands a request PassBundle won't take part in to the browser. A modal one falls
   * back at once, as when no one is signed in. A conditional (autofill) one waits until the page
   * stops it, as a signed-in one with nothing to offer does, and ends the same way, so the page
   * can't tell the two apart; the browser's own runs beside it in the page script all along.
   */
  private async handOver(
    conditional: boolean,
    tab: ParentWindowReference,
    abortController: AbortController,
  ): Promise<never> {
    if (!conditional) {
      throw new FallbackRequestedError(true);
    }
    await this.handleMediatedConditionalRequest(null, tab, abortController, null, true);
    // Unreachable: with nothing to offer it ends only when stopped, and then throws.
    throw conditionalAbortError();
  }

  private async handleMediatedConditionalRequest(
    params: AssertCredentialParams,
    tab: ParentWindowReference,
    abortController: AbortController,
    clientDataJSONBytes: Uint8Array<ArrayBuffer>,
    // Keykeeper: a request PassBundle won't take part in (handOver).
    nothingToOffer = false,
  ): Promise<AssertCredentialResult> {
    let getAssertionResult;
    let assumeUserPresence = false;
    while (!getAssertionResult) {
      const authStatus = await firstValueFrom(this.authService.activeAccountStatus$);
      const availableCredentials =
        !nothingToOffer && authStatus === AuthenticationStatus.Unlocked
          ? await this.authenticator.silentCredentialDiscovery(params.rpId)
          : [];
      this.logService?.info(
        `[Fido2Client] started mediated request, available credentials: ${availableCredentials.length}`,
      );
      const requestResult = await this.requestManager.newActiveRequest(
        // TODO: This isn't correct, but this.requestManager.newActiveRequest expects a number,
        // while this class is currently generic over ParentWindowReference.
        // Consider moving requestManager into browser and adding support for ParentWindowReference => tab.id
        (tab as any).id,
        availableCredentials,
        abortController,
      );

      if (requestResult.type === Fido2ActiveRequestEvents.Refresh) {
        continue;
      }

      if (requestResult.type === Fido2ActiveRequestEvents.Abort) {
        break;
      }

      // Keykeeper: nothing was offered, so nothing can be chosen.
      if (nothingToOffer) {
        continue;
      }

      params.allowedCredentials = [
        { id: Fido2Utils.arrayToString(guidToRawFormat(requestResult.credentialId)) },
      ];
      assumeUserPresence = true;

      const clientDataHash = await crypto.subtle.digest({ name: "SHA-256" }, clientDataJSONBytes);
      const getAssertionParams = mapToGetAssertionParams({
        params,
        clientDataHash,
        assumeUserPresence,
      });

      try {
        getAssertionResult = await this.authenticator.getAssertion(getAssertionParams, tab);
      } catch (e) {
        this.logService?.info(`[Fido2Client] Aborted by user: ${e}`);
      }

      if (abortController.signal.aborted) {
        this.logService?.info(`[Fido2Client] Aborted with AbortController`);
      }
    }

    // Keykeeper: stopped before anything was chosen. Upstream went on with no result and threw
    // a TypeError; this is WebAuthn's answer, the same in every state (handOver).
    if (!getAssertionResult) {
      throw conditionalAbortError();
    }

    return this.generateAssertCredentialResult(getAssertionResult, clientDataJSONBytes);
  }

  private generateAssertCredentialResult(
    getAssertionResult: Fido2AuthenticatorGetAssertionResult,
    clientDataJSONBytes: Uint8Array<ArrayBuffer>,
  ): AssertCredentialResult {
    return {
      authenticatorData: Fido2Utils.arrayToString(getAssertionResult.authenticatorData),
      clientDataJSON: Fido2Utils.arrayToString(clientDataJSONBytes),
      credentialId: Fido2Utils.arrayToString(getAssertionResult.selectedCredential.id),
      userHandle:
        getAssertionResult.selectedCredential.userHandle !== undefined
          ? Fido2Utils.arrayToString(getAssertionResult.selectedCredential.userHandle)
          : undefined,
      signature: Fido2Utils.arrayToString(getAssertionResult.signature),
    };
  }

  private setAbortTimeout = (
    abortController: AbortController,
    requireUserVerification: boolean,
    timeout?: number,
  ): Subscription => {
    let clampedTimeout: number;

    const { WITH_VERIFICATION, NO_VERIFICATION } = this.TIMEOUTS;
    if (requireUserVerification) {
      timeout = timeout ?? WITH_VERIFICATION.DEFAULT;
      clampedTimeout = Math.max(WITH_VERIFICATION.MIN, Math.min(timeout, WITH_VERIFICATION.MAX));
    } else {
      timeout = timeout ?? NO_VERIFICATION.DEFAULT;
      clampedTimeout = Math.max(NO_VERIFICATION.MIN, Math.min(timeout, NO_VERIFICATION.MAX));
    }

    this.timeoutAbortController = abortController;
    return this.taskSchedulerService.setTimeout(
      ScheduledTaskNames.fido2ClientAbortTimeout,
      clampedTimeout,
    );
  };
}

/** Keykeeper: how a conditional request that was stopped ends, in every state (handOver). */
function conditionalAbortError() {
  return new DOMException("The operation either timed out or was not allowed.", "AbortError");
}

/**
 * Convert data gathered by the WebAuthn Client to a format that can be used by the authenticator.
 */
function mapToMakeCredentialParams({
  params,
  credTypesAndPubKeyAlgs,
  clientDataHash,
}: {
  params: CreateCredentialParams;
  credTypesAndPubKeyAlgs: PublicKeyCredentialParam[];
  clientDataHash: Uint8Array<ArrayBuffer>;
}): Fido2AuthenticatorMakeCredentialsParams {
  const excludeCredentialDescriptorList: PublicKeyCredentialDescriptor[] =
    params.excludeCredentials?.map((credential) => ({
      id: Fido2Utils.stringToArray(credential.id),
      transports: credential.transports,
      type: credential.type,
    })) ?? [];

  /**
   * Quirk: Accounts for the fact that some RP's mistakenly submits 'requireResidentKey' as a string
   */
  const requireResidentKey =
    params.authenticatorSelection?.residentKey === "required" ||
    params.authenticatorSelection?.residentKey === "preferred" ||
    (params.authenticatorSelection?.residentKey === undefined &&
      (params.authenticatorSelection?.requireResidentKey === true ||
        (params.authenticatorSelection?.requireResidentKey as unknown as string) === "true"));

  const requireUserVerification =
    params.authenticatorSelection?.userVerification === "required" ||
    params.authenticatorSelection?.userVerification === "preferred" ||
    params.authenticatorSelection?.userVerification === undefined;

  return {
    requireResidentKey,
    requireUserVerification,
    enterpriseAttestationPossible: params.attestation === "enterprise",
    excludeCredentialDescriptorList,
    credTypesAndPubKeyAlgs,
    hash: clientDataHash,
    rpEntity: {
      id: params.rp.id,
      name: params.rp.name,
    },
    userEntity: {
      id: Fido2Utils.stringToArray(params.user.id),
      displayName: params.user.displayName,
      name: params.user.name,
    },
    fallbackSupported: params.fallbackSupported,
  };
}

/**
 * Convert data gathered by the WebAuthn Client to a format that can be used by the authenticator.
 */
function mapToGetAssertionParams({
  params,
  clientDataHash,
  assumeUserPresence,
}: {
  params: AssertCredentialParams;
  clientDataHash: ArrayBuffer;
  assumeUserPresence?: boolean;
}): Fido2AuthenticatorGetAssertionParams {
  const allowCredentialDescriptorList: PublicKeyCredentialDescriptor[] =
    params.allowedCredentials.map((c) => ({
      id: Fido2Utils.stringToArray(c.id),
      type: "public-key",
    }));

  const requireUserVerification =
    params.userVerification === "required" ||
    params.userVerification === "preferred" ||
    params.userVerification === undefined;

  return {
    rpId: params.rpId,
    requireUserVerification,
    hash: clientDataHash,
    allowCredentialDescriptorList,
    extensions: {},
    fallbackSupported: params.fallbackSupported,
    assumeUserPresence,
  };
}
