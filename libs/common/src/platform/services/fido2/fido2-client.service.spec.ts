import { mock, MockProxy } from "jest-mock-extended";
import { BehaviorSubject, of } from "rxjs";

import { AuthService } from "../../../auth/abstractions/auth.service";
import { AuthenticationStatus } from "../../../auth/enums/authentication-status";
import { DomainSettingsService } from "../../../autofill/services/domain-settings.service";
import { Utils } from "../../../platform/misc/utils";
import { VaultSettingsService } from "../../../vault/abstractions/vault-settings/vault-settings.service";
import { ConfigService } from "../../abstractions/config/config.service";
import {
  ActiveRequest,
  Fido2ActiveRequestEvents,
  Fido2ActiveRequestManager,
  RequestResult,
} from "../../abstractions/fido2/fido2-active-request-manager.abstraction";
import {
  Fido2AuthenticatorError,
  Fido2AuthenticatorErrorCode,
  Fido2AuthenticatorGetAssertionResult,
  Fido2AuthenticatorMakeCredentialResult,
} from "../../abstractions/fido2/fido2-authenticator.service.abstraction";
import {
  AssertCredentialParams,
  CreateCredentialParams,
  FallbackRequestedError,
  UserRequestedFallbackAbortReason,
} from "../../abstractions/fido2/fido2-client.service.abstraction";
import { TaskSchedulerService } from "../../scheduling/task-scheduler.service";

import * as DomainUtils from "./domain-utils";
import { Fido2AuthenticatorService } from "./fido2-authenticator.service";
import { Fido2ClientService } from "./fido2-client.service";
import { Fido2Utils } from "./fido2-utils";
import { guidToRawFormat } from "./guid-utils";

type ParentWindowReference = string;

const RpId = "bitwarden.com";
const Origin = "https://bitwarden.com";
const VaultUrl = "https://vault.bitwarden.com";

describe("FidoAuthenticatorService", () => {
  let authenticator!: MockProxy<Fido2AuthenticatorService<ParentWindowReference>>;
  let configService!: MockProxy<ConfigService>;
  let authService!: MockProxy<AuthService>;
  let vaultSettingsService: MockProxy<VaultSettingsService>;
  let domainSettingsService: MockProxy<DomainSettingsService>;
  let taskSchedulerService: MockProxy<TaskSchedulerService>;
  let activeRequest!: MockProxy<ActiveRequest>;
  let requestManager!: MockProxy<Fido2ActiveRequestManager>;
  let client!: Fido2ClientService<ParentWindowReference>;
  let windowReference!: ParentWindowReference;
  let isOwnRpId!: jest.SpyInstance;

  beforeEach(async () => {
    authenticator = mock<Fido2AuthenticatorService<ParentWindowReference>>();
    configService = mock<ConfigService>();
    authService = mock<AuthService>();
    vaultSettingsService = mock<VaultSettingsService>();
    domainSettingsService = mock<DomainSettingsService>();
    taskSchedulerService = mock<TaskSchedulerService>();
    activeRequest = mock<ActiveRequest>({
      subject: new BehaviorSubject<RequestResult>({
        type: Fido2ActiveRequestEvents.Continue,
        credentialId: "",
      }),
    });
    requestManager = mock<Fido2ActiveRequestManager>({
      getActiveRequest$: (tabId: number) => new BehaviorSubject(activeRequest),
      getActiveRequest: (tabId: number) => activeRequest,
    });

    isOwnRpId = jest.spyOn(DomainUtils, "isOwnRpId");

    configService.getFeatureFlag$.mockReturnValue(of(false));

    client = new Fido2ClientService(
      authenticator,
      configService,
      authService,
      vaultSettingsService,
      domainSettingsService,
      taskSchedulerService,
      requestManager,
    );
    configService.serverConfig$ = of({ environment: { vault: VaultUrl } } as any);
    vaultSettingsService.enablePasskeys$ = of(true);
    domainSettingsService.neverDomains$ = of({});
    domainSettingsService.blockedInteractionsUris$ = of({});
    authService.activeAccountStatus$ = of(AuthenticationStatus.Unlocked);
    windowReference = Utils.newGuid();
  });

  afterEach(() => {
    isOwnRpId.mockRestore();
  });

  describe("createCredential", () => {
    describe("Mapping params should handle variations in input formats", () => {
      it.each([
        [true, true],
        [false, false],
        ["false", false],
        ["", false],
        ["true", true],
      ])("requireResidentKey should handle %s as boolean %s", async (input, expected) => {
        const params = createParams({
          authenticatorSelection: { requireResidentKey: input as any },
          extensions: { credProps: true },
        });

        authenticator.makeCredential.mockResolvedValue(createAuthenticatorMakeResult());

        const result = await client.createCredential(params, windowReference);

        expect(result.extensions.credProps?.rk).toBe(expected);
      });
    });

    // Keykeeper: WebAuthn's spec answers each of these with an error, and the browser still does:
    // PassBundle hands every request it refuses before its window opens to the browser's own
    // WebAuthn (FallbackRequestedError), as when no one is signed in, so a page can't tell
    // signed in from signed out, or locked from unlocked, by what comes back (DESIGN.md, "What a
    // web page learns from the extension").
    describe("input parameters validation", () => {
      // Spec: If sameOriginWithAncestors is false, return a "NotAllowedError" DOMException.
      it("hands a request from a cross-origin frame to the browser", async () => {
        const params = createParams({ sameOriginWithAncestors: false });

        const result = async () => await client.createCredential(params, windowReference);

        await expect(result).rejects.toThrow(FallbackRequestedError);
      });

      // Spec: If the length of options.user.id is not between 1 and 64 bytes (inclusive) then return a TypeError.
      it("hands a request whose user.id is too small to the browser", async () => {
        const params = createParams({ user: { id: "", displayName: "displayName", name: "name" } });

        const result = async () => await client.createCredential(params, windowReference);

        await expect(result).rejects.toThrow(FallbackRequestedError);
      });

      // Spec: If the length of options.user.id is not between 1 and 64 bytes (inclusive) then return a TypeError.
      it("hands a request whose user.id is too large to the browser", async () => {
        const params = createParams({
          user: {
            id: "YWJzb2x1dGVseS13YXktd2F5LXRvby1sYXJnZS1iYXNlNjQtZW5jb2RlZC11c2VyLWlkLWJpbmFyeS1zZXF1ZW5jZQ",
            displayName: "displayName",
            name: "name",
          },
        });

        const result = async () => await client.createCredential(params, windowReference);

        await expect(result).rejects.toThrow(FallbackRequestedError);
      });

      // Spec: If callerOrigin is an opaque origin, return a DOMException whose name is "NotAllowedError", and terminate this algorithm.
      // Not sure how to check this, or if it matters.
      it.todo("should throw error if origin is an opaque origin");

      // Spec: Let effectiveDomain be the callerOrigin’s effective domain. If effective domain is not a valid domain, then return a DOMException whose name is "SecurityError" and terminate this algorithm.
      it("hands a request from an origin that isn't a valid domain name to the browser", async () => {
        const params = createParams({
          origin: "invalid-domain-name",
        });

        const result = async () => await client.createCredential(params, windowReference);

        await expect(result).rejects.toThrow(FallbackRequestedError);
      });

      // Spec: If options.rp.id is not a registrable domain suffix of and is not equal to effectiveDomain, return a DOMException whose name is "SecurityError", and terminate this algorithm.
      it("hands a request whose rp.id isn't the page's to the browser, and asks no site", async () => {
        const fetchSpy = jest.fn();
        (globalThis as any).fetch = fetchSpy;
        const params = createParams({
          origin: "https://passwordless.dev",
          rp: { id: "bitwarden.com", name: "Bitwarden" },
        });

        const result = async () => await client.createCredential(params, windowReference);

        await expect(result).rejects.toThrow(FallbackRequestedError);
        expect(fetchSpy).not.toHaveBeenCalled();
        delete (globalThis as any).fetch;
      });

      // Sanity check to make sure that we use `isOwnRpId` to validate the rp.id
      it("hands the request to the browser if isOwnRpId returns false", async () => {
        const params = createParams();
        authenticator.makeCredential.mockResolvedValue(createAuthenticatorMakeResult());
        // `params` actually has a valid rp.id, but we're mocking the function to return false
        isOwnRpId.mockReturnValue(false);

        const result = async () => await client.createCredential(params, windowReference);

        await expect(result).rejects.toThrow(FallbackRequestedError);
        expect(authenticator.makeCredential).not.toHaveBeenCalled();
      });

      it("should fallback if origin hostname is found in neverDomains", async () => {
        const params = createParams({
          origin: "https://bitwarden.com",
          rp: { id: "bitwarden.com", name: "Bitwarden" },
        });
        domainSettingsService.neverDomains$ = of({ "bitwarden.com": null });

        const result = async () => await client.createCredential(params, windowReference);

        await expect(result).rejects.toThrow(FallbackRequestedError);
      });

      it("hands a request from an origin that isn't https to the browser", async () => {
        const params = createParams({
          origin: "http://passwordless.dev",
          rp: { id: "bitwarden.com", name: "Bitwarden" },
        });

        const result = async () => await client.createCredential(params, windowReference);

        await expect(result).rejects.toThrow(FallbackRequestedError);
      });

      it("should not throw error if localhost is http", async () => {
        const params = createParams({
          origin: "http://localhost",
          rp: { id: undefined, name: "localhost" },
        });
        authenticator.makeCredential.mockResolvedValue(createAuthenticatorMakeResult());

        await client.createCredential(params, windowReference);
      });

      // Spec: If credTypesAndPubKeyAlgs is empty, return a DOMException whose name is "NotSupportedError", and terminate this algorithm.
      it("hands a request with no supported key algorithm to the browser", async () => {
        const params = createParams({
          pubKeyCredParams: [
            { alg: -9001, type: "public-key" },
            { alg: -7, type: "not-supported" as any },
          ],
        });

        const result = async () => await client.createCredential(params, windowReference);

        await expect(result).rejects.toThrow(FallbackRequestedError);
      });

      it.each([[-8], [-257], [-35]])(
        "hands a request for only algorithm %s, which a security key can make, to the browser",
        async (alg) => {
          const params = createParams({ pubKeyCredParams: [{ alg, type: "public-key" }] });

          const result = async () => await client.createCredential(params, windowReference);

          await expect(result).rejects.toThrow(FallbackRequestedError);
          expect(authenticator.makeCredential).not.toHaveBeenCalled();
        },
      );

      // Keykeeper: what a page sees for a request PassBundle refuses is the same signed out,
      // locked, and unlocked.
      it.each([
        ["a cross-origin frame", { sameOriginWithAncestors: false }],
        ["an empty user.id", { user: { id: "", displayName: "d", name: "n" } }],
        ["another site's rp.id", { rp: { id: "example.com", name: "Example" } }],
        ["only Ed25519", { pubKeyCredParams: [{ alg: -8, type: "public-key" }] }],
      ] as [string, Partial<CreateCredentialParams>][])(
        "gives a request from %s the same answer in every state",
        async (_name, overrides) => {
          const answers: boolean[] = [];
          for (const status of [
            AuthenticationStatus.LoggedOut,
            AuthenticationStatus.Locked,
            AuthenticationStatus.Unlocked,
          ]) {
            authService.getAuthStatus.mockResolvedValue(status);
            authService.activeAccountStatus$ = of(status);
            const error = await client
              .createCredential(createParams(overrides), windowReference)
              .then(
                (): unknown => null,
                (e: unknown) => e,
              );
            // Keykeeper: and handed over before any window, so the page script takes it to the
            // browser at once, with no wait for focus (fido2-page-script.ts).
            answers.push(
              error instanceof FallbackRequestedError && error.keykeeperNoWindow === true,
            );
          }

          expect(answers).toEqual([true, true, true]);
          expect(authenticator.makeCredential).not.toHaveBeenCalled();
        },
      );
    });

    describe("aborting", () => {
      // Spec: If the options.signal is present and its aborted flag is set to true, return a DOMException whose name is "AbortError" and terminate this algorithm.
      // Keykeeper: stopped before PassBundle's window opened, so the browser answers it.
      it("hands a request stopped before the window opened to the browser", async () => {
        const params = createParams({});
        const abortController = new AbortController();
        abortController.abort();

        const result = async () =>
          await client.createCredential(params, windowReference, abortController);

        await expect(result).rejects.toThrow(FallbackRequestedError);
        expect(authenticator.makeCredential).not.toHaveBeenCalled();
      });
    });

    describe("creating a new credential", () => {
      it("should call authenticator.makeCredential", async () => {
        const params = createParams({
          authenticatorSelection: { residentKey: "required", userVerification: "required" },
        });
        authenticator.makeCredential.mockResolvedValue(createAuthenticatorMakeResult());

        await client.createCredential(params, windowReference);

        expect(authenticator.makeCredential).toHaveBeenCalledWith(
          expect.objectContaining({
            requireResidentKey: true,
            requireUserVerification: true,
            rpEntity: expect.objectContaining({
              id: RpId,
            }),
            userEntity: expect.objectContaining({
              displayName: params.user.displayName,
            }),
          }),
          windowReference,
          expect.anything(),
        );
      });

      it("should return credProps.rk = true when creating a discoverable credential", async () => {
        const params = createParams({
          authenticatorSelection: { residentKey: "required", userVerification: "required" },
          extensions: { credProps: true },
        });
        authenticator.makeCredential.mockResolvedValue(createAuthenticatorMakeResult());

        const result = await client.createCredential(params, windowReference);

        expect(result.extensions.credProps?.rk).toBe(true);
      });

      it("should return credProps.rk = false when creating a non-discoverable credential", async () => {
        const params = createParams({
          authenticatorSelection: { residentKey: "discouraged", userVerification: "required" },
          extensions: { credProps: true },
        });
        authenticator.makeCredential.mockResolvedValue(createAuthenticatorMakeResult());

        const result = await client.createCredential(params, windowReference);

        expect(result.extensions.credProps?.rk).toBe(false);
      });

      it("should return credProps = undefined when the extension is not requested", async () => {
        const params = createParams({
          authenticatorSelection: { residentKey: "required", userVerification: "required" },
          extensions: {},
        });
        authenticator.makeCredential.mockResolvedValue(createAuthenticatorMakeResult());

        const result = await client.createCredential(params, windowReference);

        expect(result.extensions.credProps).toBeUndefined();
      });

      // Spec: If any authenticator returns an error status equivalent to "InvalidStateError", Return a DOMException whose name is "InvalidStateError" and terminate this algorithm.
      it("should throw error if authenticator throws InvalidState", async () => {
        const params = createParams();
        authenticator.makeCredential.mockRejectedValue(
          new Fido2AuthenticatorError(Fido2AuthenticatorErrorCode.InvalidState),
        );

        const result = async () => await client.createCredential(params, windowReference);

        const rejects = expect(result).rejects;
        await rejects.toMatchObject({ name: "InvalidStateError" });
        await rejects.toBeInstanceOf(DOMException);
      });

      // This keeps sensitive information form leaking
      it("should throw NotAllowedError if authenticator throws unknown error", async () => {
        const params = createParams();
        authenticator.makeCredential.mockRejectedValue(new Error("unknown error"));

        const result = async () => await client.createCredential(params, windowReference);

        const rejects = expect(result).rejects;
        await rejects.toMatchObject({ name: "NotAllowedError" });
        await rejects.toBeInstanceOf(DOMException);
      });

      // Keykeeper: the person chose the browser in PassBundle's window, which had taken focus.
      it("says a fallback the person chose in PassBundle's window came after a window", async () => {
        const params = createParams();
        authenticator.makeCredential.mockImplementation(async (_params, _window, controller) => {
          controller.abort(UserRequestedFallbackAbortReason);
          throw new Error("closed");
        });

        const error = await client.createCredential(params, windowReference).catch((e) => e);

        expect(error).toBeInstanceOf(FallbackRequestedError);
        expect(error.keykeeperNoWindow).toBe(false);
      });

      it("should throw FallbackRequestedError if passkeys state is not enabled", async () => {
        const params = createParams();
        vaultSettingsService.enablePasskeys$ = of(false);

        const result = async () => await client.createCredential(params, windowReference);

        const rejects = expect(result).rejects;
        await rejects.toThrow(FallbackRequestedError);
      });

      it("should throw FallbackRequestedError if user is logged out", async () => {
        const params = createParams();
        authService.getAuthStatus.mockResolvedValue(AuthenticationStatus.LoggedOut);

        const result = async () => await client.createCredential(params, windowReference);

        const rejects = expect(result).rejects;
        await rejects.toThrow(FallbackRequestedError);
      });

      it("should throw FallbackRequestedError if origin equals the bitwarden vault", async () => {
        const params = createParams({ origin: VaultUrl });

        const result = async () => await client.createCredential(params, windowReference);

        const rejects = expect(result).rejects;
        await rejects.toThrow(FallbackRequestedError);
      });
    });

    function createParams(params: Partial<CreateCredentialParams> = {}): CreateCredentialParams {
      return {
        origin: params.origin ?? "https://bitwarden.com",
        sameOriginWithAncestors: params.sameOriginWithAncestors ?? true,
        attestation: params.attestation,
        authenticatorSelection: params.authenticatorSelection,
        challenge: params.challenge ?? "MzItYnl0ZXMtYmFzZTY0LWVuY29kZS1jaGFsbGVuZ2U",
        excludeCredentials: params.excludeCredentials,
        extensions: params.extensions,
        pubKeyCredParams: params.pubKeyCredParams ?? [
          {
            alg: -7,
            type: "public-key",
          },
        ],
        rp: params.rp ?? {
          id: RpId,
          name: "Bitwarden",
        },
        user: params.user ?? {
          id: "YmFzZTY0LWVuY29kZWQtdXNlci1pZA",
          displayName: "User Name",
          name: "name",
        },
        fallbackSupported: params.fallbackSupported ?? false,
        timeout: params.timeout,
      };
    }

    function createAuthenticatorMakeResult(): Fido2AuthenticatorMakeCredentialResult {
      return {
        credentialId: guidToRawFormat(Utils.newGuid()),
        attestationObject: randomBytes(128),
        authData: randomBytes(64),
        publicKey: randomBytes(64),
        publicKeyAlgorithm: -7,
      };
    }
  });

  describe("assertCredential", () => {
    // Keykeeper: as in createCredential, a refusal before PassBundle's window opens hands the
    // request to the browser, in every state.
    describe("invalid params", () => {
      // Spec: If callerOrigin is an opaque origin, return a DOMException whose name is "NotAllowedError", and terminate this algorithm.
      // Not sure how to check this, or if it matters.
      it.todo("should throw error if origin is an opaque origin");

      // Spec: Let effectiveDomain be the callerOrigin’s effective domain. If effective domain is not a valid domain, then return a DOMException whose name is "SecurityError" and terminate this algorithm.
      it("hands a request from an origin that isn't a valid domain name to the browser", async () => {
        const params = createParams({
          origin: "invalid-domain-name",
        });

        const result = async () => await client.assertCredential(params, windowReference);

        await expect(result).rejects.toThrow(FallbackRequestedError);
      });

      // Spec: If options.rp.id is not a registrable domain suffix of and is not equal to effectiveDomain, return a DOMException whose name is "SecurityError", and terminate this algorithm.
      it("hands a request whose rp.id isn't the page's to the browser, and asks no site", async () => {
        const fetchSpy = jest.fn();
        (globalThis as any).fetch = fetchSpy;
        const params = createParams({
          origin: "https://passwordless.dev",
          rpId: "bitwarden.com",
        });

        const result = async () => await client.assertCredential(params, windowReference);

        await expect(result).rejects.toThrow(FallbackRequestedError);
        expect(fetchSpy).not.toHaveBeenCalled();
        delete (globalThis as any).fetch;
      });

      // Sanity check to make sure that we use `isOwnRpId` to validate the rp.id
      it("hands the request to the browser if isOwnRpId returns false", async () => {
        const params = createParams();
        authenticator.getAssertion.mockResolvedValue(createAuthenticatorAssertResult());
        // `params` actually has a valid rp.id, but we're mocking the function to return false
        isOwnRpId.mockReturnValue(false);

        const result = async () => await client.assertCredential(params, windowReference);

        await expect(result).rejects.toThrow(FallbackRequestedError);
        expect(authenticator.getAssertion).not.toHaveBeenCalled();
      });

      it("should fallback if origin hostname is found in neverDomains", async () => {
        const params = createParams({
          origin: "https://bitwarden.com",
        });

        domainSettingsService.neverDomains$ = of({ "bitwarden.com": null });

        const result = async () => await client.assertCredential(params, windowReference);

        await expect(result).rejects.toThrow(FallbackRequestedError);
      });

      it("hands a request from an origin that isn't https to the browser", async () => {
        const params = createParams({
          origin: "http://passwordless.dev",
          rpId: "bitwarden.com",
        });

        const result = async () => await client.assertCredential(params, windowReference);

        await expect(result).rejects.toThrow(FallbackRequestedError);
      });
    });

    describe("aborting", () => {
      // Spec: If the options.signal is present and its aborted flag is set to true, return a DOMException whose name is "AbortError" and terminate this algorithm.
      // Keykeeper: stopped before PassBundle's window opened, so the browser answers it.
      it("hands a request stopped before the window opened to the browser", async () => {
        const params = createParams({});
        const abortController = new AbortController();
        abortController.abort();

        const result = async () =>
          await client.assertCredential(params, windowReference, abortController);

        await expect(result).rejects.toThrow(FallbackRequestedError);
        expect(authenticator.getAssertion).not.toHaveBeenCalled();
      });
    });

    describe("assert credential", () => {
      // Spec: If any authenticator returns an error status equivalent to "InvalidStateError", Return a DOMException whose name is "InvalidStateError" and terminate this algorithm.
      it("should throw error if authenticator throws InvalidState", async () => {
        const params = createParams();
        authenticator.getAssertion.mockRejectedValue(
          new Fido2AuthenticatorError(Fido2AuthenticatorErrorCode.InvalidState),
        );

        const result = async () => await client.assertCredential(params, windowReference);

        const rejects = expect(result).rejects;
        await rejects.toMatchObject({ name: "InvalidStateError" });
        await rejects.toBeInstanceOf(DOMException);
      });

      // This keeps sensitive information form leaking
      it("should throw NotAllowedError if authenticator throws unknown error", async () => {
        const params = createParams();
        authenticator.getAssertion.mockRejectedValue(new Error("unknown error"));

        const result = async () => await client.assertCredential(params, windowReference);

        const rejects = expect(result).rejects;
        await rejects.toMatchObject({ name: "NotAllowedError" });
        await rejects.toBeInstanceOf(DOMException);
      });

      it("should throw FallbackRequestedError if passkeys state is not enabled", async () => {
        const params = createParams();
        vaultSettingsService.enablePasskeys$ = of(false);

        const result = async () => await client.assertCredential(params, windowReference);

        const rejects = expect(result).rejects;
        await rejects.toThrow(FallbackRequestedError);
      });

      it("should throw FallbackRequestedError if user is logged out", async () => {
        const params = createParams();
        authService.getAuthStatus.mockResolvedValue(AuthenticationStatus.LoggedOut);

        const result = async () => await client.assertCredential(params, windowReference);

        const rejects = expect(result).rejects;
        await rejects.toThrow(FallbackRequestedError);
      });

      it("should throw FallbackRequestedError if origin equals the bitwarden vault", async () => {
        const params = createParams({ origin: VaultUrl });

        const result = async () => await client.assertCredential(params, windowReference);

        const rejects = expect(result).rejects;
        await rejects.toThrow(FallbackRequestedError);
      });
    });

    describe("assert non-discoverable credential", () => {
      it("should call authenticator.assertCredential", async () => {
        const allowedCredentials = [
          { id: Fido2Utils.arrayToString(guidToRawFormat(Utils.newGuid())) },
          { id: Fido2Utils.arrayToString(guidToRawFormat(Utils.newGuid())) },
          { id: Fido2Utils.arrayToString(Utils.fromByteStringToArray("not-a-guid")) },
        ];
        const params = createParams({
          userVerification: "required",
          allowedCredentials,
        });
        authenticator.getAssertion.mockResolvedValue(createAuthenticatorAssertResult());

        await client.assertCredential(params, windowReference);

        expect(authenticator.getAssertion).toHaveBeenCalledWith(
          expect.objectContaining({
            requireUserVerification: true,
            rpId: RpId,
            allowCredentialDescriptorList: [
              expect.objectContaining({
                id: Fido2Utils.stringToArray(allowedCredentials[0].id),
              }),
              expect.objectContaining({
                id: Fido2Utils.stringToArray(allowedCredentials[1].id),
              }),
              expect.objectContaining({
                id: Fido2Utils.stringToArray(allowedCredentials[2].id),
              }),
            ],
          }),
          windowReference,
          expect.anything(),
        );
      });

      it("should not throw error if localhost is http", async () => {
        const params = createParams({
          origin: "http://localhost",
        });
        params.rpId = undefined;
        authenticator.getAssertion.mockResolvedValue(createAuthenticatorAssertResult());

        await client.assertCredential(params, windowReference);
      });
    });

    describe("fallback for hardware/roaming keys", () => {
      it("throws FallbackRequestedError when all allowCredentials have non-internal transports only", async () => {
        const params = createParams({
          allowedCredentials: [
            { id: "credId1", transports: ["usb"] },
            { id: "credId2", transports: ["nfc"] },
          ],
          fallbackSupported: true,
        });

        await expect(client.assertCredential(params, windowReference)).rejects.toMatchObject({
          fallbackRequested: true,
        });
        expect(authenticator.getAssertion).not.toHaveBeenCalled();
      });

      it("does not fall back early when at least one credential has internal transport", async () => {
        const params = createParams({
          allowedCredentials: [{ id: "credId1", transports: ["usb", "internal"] }],
          fallbackSupported: true,
        });
        authenticator.getAssertion.mockResolvedValue(createAuthenticatorAssertResult());

        await client.assertCredential(params, windowReference);

        expect(authenticator.getAssertion).toHaveBeenCalled();
      });

      it("does not fall back early when transports list is empty for a credential", async () => {
        const params = createParams({
          allowedCredentials: [{ id: "credId1", transports: [] }],
          fallbackSupported: true,
        });
        authenticator.getAssertion.mockResolvedValue(createAuthenticatorAssertResult());

        await client.assertCredential(params, windowReference);

        expect(authenticator.getAssertion).toHaveBeenCalled();
      });
    });

    describe("assert discoverable credential", () => {
      it("should call authenticator.assertCredential", async () => {
        const params = createParams({
          userVerification: "required",
          allowedCredentials: [],
        });
        authenticator.getAssertion.mockResolvedValue(createAuthenticatorAssertResult());

        await client.assertCredential(params, windowReference);

        expect(authenticator.getAssertion).toHaveBeenCalledWith(
          expect.objectContaining({
            requireUserVerification: true,
            rpId: RpId,
            allowCredentialDescriptorList: [],
          }),
          windowReference,
          expect.anything(),
        );
      });
    });

    describe("assert mediated conditional ui credential", () => {
      const params = createParams({
        userVerification: "required",
        mediation: "conditional",
        allowedCredentials: [],
      });

      beforeEach(() => {
        requestManager.newActiveRequest.mockResolvedValue({
          type: Fido2ActiveRequestEvents.Continue,
          credentialId: crypto.randomUUID(),
        });
        authenticator.getAssertion.mockResolvedValue(createAuthenticatorAssertResult());
      });

      it("creates an active mediated conditional request", async () => {
        await client.assertCredential(params, windowReference);

        expect(requestManager.newActiveRequest).toHaveBeenCalled();
        expect(authenticator.getAssertion).toHaveBeenCalledWith(
          expect.objectContaining({
            assumeUserPresence: true,
            rpId: RpId,
          }),
          windowReference,
        );
      });

      it("restarts the mediated conditional request if a user aborts the request", async () => {
        authenticator.getAssertion.mockRejectedValueOnce(new Error());

        await client.assertCredential(params, windowReference);

        expect(authenticator.getAssertion).toHaveBeenCalledTimes(2);
      });

      it("restarts the mediated conditional request if a the abort controller aborts the request", async () => {
        const abortController = new AbortController();
        abortController.abort();
        authenticator.getAssertion.mockRejectedValueOnce(new DOMException("AbortError"));

        await client.assertCredential(params, windowReference);

        expect(authenticator.getAssertion).toHaveBeenCalledTimes(2);
      });

      // Keykeeper: upstream went on with no result and threw a TypeError.
      it("ends with WebAuthn's AbortError when stopped before anything was chosen", async () => {
        requestManager.newActiveRequest.mockResolvedValue({
          type: Fido2ActiveRequestEvents.Abort,
        });

        const result = client.assertCredential(params, windowReference);

        await expect(result).rejects.toMatchObject({ name: "AbortError" });
        await expect(result).rejects.toBeInstanceOf(DOMException);
        expect(authenticator.getAssertion).not.toHaveBeenCalled();
      });

      // Keykeeper: a conditional request PassBundle won't take part in doesn't answer at once
      // (that told a page no one was signed in, and ended the browser's own autofill of
      // passkeys); it waits as a signed-in one with nothing to offer does, and ends the same way
      // (DESIGN.md, "What a web page learns from the extension").
      describe.each([
        [
          "no one is signed in",
          () => authService.getAuthStatus.mockResolvedValue(AuthenticationStatus.LoggedOut),
        ],
        [
          "the site is excluded",
          () => (domainSettingsService.neverDomains$ = of({ [RpId]: null })),
        ],
        ["the rp.id isn't the page's", () => isOwnRpId.mockReturnValue(false)],
      ])("when %s", (_name, arrange) => {
        beforeEach(() => {
          authService.getAuthStatus.mockResolvedValue(AuthenticationStatus.Unlocked);
          arrange();
        });

        it("waits with nothing offered, as a signed-in request with nothing to offer does", async () => {
          let settled = false;
          requestManager.newActiveRequest.mockReturnValue(new Promise(() => {}));

          void client.assertCredential(params, windowReference).then(
            () => (settled = true),
            () => (settled = true),
          );
          await new Promise((resolve) => setTimeout(resolve, 0));

          expect(settled).toBe(false);
          expect(requestManager.newActiveRequest).toHaveBeenCalledWith(
            (windowReference as any).id,
            [],
            expect.any(AbortController),
          );
          expect(authenticator.silentCredentialDiscovery).not.toHaveBeenCalled();
        });

        it("ends with the same AbortError when stopped, and never falls back", async () => {
          requestManager.newActiveRequest
            .mockResolvedValueOnce({ type: Fido2ActiveRequestEvents.Refresh })
            .mockResolvedValueOnce({
              type: Fido2ActiveRequestEvents.Continue,
              credentialId: crypto.randomUUID(),
            })
            .mockResolvedValueOnce({ type: Fido2ActiveRequestEvents.Abort });

          const result = client.assertCredential(params, windowReference);

          await expect(result).rejects.toMatchObject({ name: "AbortError" });
          await expect(result).rejects.toBeInstanceOf(DOMException);
          await expect(result).rejects.not.toBeInstanceOf(FallbackRequestedError);
          expect(authenticator.getAssertion).not.toHaveBeenCalled();
        });
      });
    });

    function createParams(params: Partial<AssertCredentialParams> = {}): AssertCredentialParams {
      return {
        allowedCredentials: params.allowedCredentials ?? [],
        challenge: params.challenge ?? Fido2Utils.arrayToString(randomBytes(16)),
        origin: params.origin ?? Origin,
        rpId: params.rpId ?? RpId,
        timeout: params.timeout,
        userVerification: params.userVerification,
        sameOriginWithAncestors: true,
        fallbackSupported: params.fallbackSupported ?? false,
        mediation: params.mediation,
      };
    }

    function createAuthenticatorAssertResult(): Fido2AuthenticatorGetAssertionResult {
      return {
        selectedCredential: {
          id: randomBytes(32),
          userHandle: randomBytes(32),
        },
        authenticatorData: randomBytes(64),
        signature: randomBytes(64),
      };
    }
  });

  describe("isFido2FeatureEnabled", () => {
    const hostname = "sub.example.com";
    const origin = "https://sub.example.com";

    it("returns false when the hostname exactly matches a `blockedInteractionsUris` entry", async () => {
      domainSettingsService.blockedInteractionsUris$ = of({ "sub.example.com": null });

      const result = await client.isFido2FeatureEnabled(hostname, origin);

      expect(result).toBe(false);
    });

    it("returns true when the hostname is a subdomain of a `blockedInteractionsUris` entry", async () => {
      domainSettingsService.blockedInteractionsUris$ = of({ "example.com": null });

      const result = await client.isFido2FeatureEnabled(hostname, origin);

      expect(result).toBe(true);
    });

    it("returns true when `blockedInteractionsUris` is empty", async () => {
      domainSettingsService.blockedInteractionsUris$ = of({});

      const result = await client.isFido2FeatureEnabled(hostname, origin);

      expect(result).toBe(true);
    });

    it("returns true when no `blockedInteractionsUris` entry matches the hostname", async () => {
      domainSettingsService.blockedInteractionsUris$ = of({ "bitwarden.com": null });

      const result = await client.isFido2FeatureEnabled(hostname, origin);

      expect(result).toBe(true);
    });

    it("rejects via `blockedInteractionsUris` regardless of `neverDomains` state", async () => {
      domainSettingsService.blockedInteractionsUris$ = of({ "sub.example.com": null });
      domainSettingsService.neverDomains$ = of({});

      const result = await client.isFido2FeatureEnabled(hostname, origin);

      expect(result).toBe(false);
    });
  });
});

/** This is a fake function that always returns the same byte sequence */
function randomBytes(length: number) {
  return new Uint8Array(Array.from({ length }, (_, k) => k % 255));
}
