// Keykeeper: "Sign in with a device" with quantum-safe keys (DESIGN.md in the
// meta repo, "Approving a sign-in from another device", "Quantum-safe
// requests"), against the meta repo's vectors, docs/vectors/device-approval-v2.json
// and device-signin-v2.json, copied here as keykeeper-device-approval-v2.vectors.json
// and keykeeper-device-signin-v2.vectors.json (Tier 1 checks the copies are
// the same, and Go's own HPKE checks every value in them). The phrase is
// upstream's own code; the approving and asking sides are AuthRequestService
// as the web vault, the extension, and the command-line tool use it.

import { mock } from "jest-mock-extended";
import { of } from "rxjs";

import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { PasswordlessAuthRequest } from "@bitwarden/common/auth/models/request/passwordless-auth.request";
import { AuthRequestResponse } from "@bitwarden/common/auth/models/response/auth-request.response";
import { FakeMasterPasswordService } from "@bitwarden/common/key-management/master-password/services/fake-master-password.service";
import { AppIdService } from "@bitwarden/common/platform/abstractions/app-id.service";
import { LogService } from "@bitwarden/common/platform/abstractions/log.service";
import { Utils } from "@bitwarden/common/platform/misc/utils";
import { FakeStateProvider, mockAccountServiceWith } from "@bitwarden/common/spec";
import { UserId } from "@bitwarden/common/types/guid";
import { UserKey } from "@bitwarden/common/types/key";
import {
  HybridKeyPair,
  HybridPurpose,
  HybridRefusal,
  KdfConfigService,
  KeyService,
} from "@bitwarden/key-management";
// eslint-disable-next-line no-restricted-imports
import {
  DefaultLegacyCompatKeyService,
  EncryptService,
  KeyGenerationService,
  SymmetricCryptoKey,
} from "@bitwarden/legacy-crypto";
// eslint-disable-next-line no-restricted-imports
import { NodeCryptoFunctionService } from "@bitwarden/legacy-crypto/node";
import { UnlockService } from "@bitwarden/unlock";

import { DefaultAuthRequestApiService } from "./auth-request-api.service";
import { AuthRequestService } from "./auth-request.service";
import * as approving from "./keykeeper-device-approval-v2.vectors.json";
import * as asking from "./keykeeper-device-signin-v2.vectors.json";
import {
  NOT_A_QUANTUM_SAFE_REQUEST,
  NOT_AN_APPROVAL_THAT_OPENS,
  newSignInRequestKey,
  openSignInApproval,
  signInRequestPublicKey,
  wrapUserKeyForSignInRequest,
} from "./keykeeper-sign-in-approval";

const unhex = (hex: string) => Uint8Array.from(hex.match(/../g) ?? [], (b) => parseInt(b, 16));
const fromSeed = (seed: string) => HybridKeyPair.fromSeed(unhex(seed));
const privateFormOf = async (seed: string) => (await fromSeed(seed)).privateForm();

describe("quantum-safe sign-in requests", () => {
  const userId = Utils.newGuid() as UserId;
  let accountService: ReturnType<typeof mockAccountServiceWith>;
  let keyService: ReturnType<typeof mock<KeyService>>;
  let apiService: ReturnType<typeof mock<ApiService>>;
  let unlockService: ReturnType<typeof mock<UnlockService>>;
  let authRequestService: AuthRequestService;

  beforeEach(() => {
    accountService = mockAccountServiceWith(userId, { email: approving.email });
    keyService = mock<KeyService>();
    apiService = mock<ApiService>();
    unlockService = mock<UnlockService>();
    apiService.putAuthRequest.mockImplementation(async (id, request) => {
      return new AuthRequestResponse({
        id,
        key: request.key,
        requestApproved: request.requestApproved,
      });
    });
    const appIdService = mock<AppIdService>();
    appIdService.getAppId.mockResolvedValue("approving-device");
    // Upstream makes the phrase in LegacyCompatKeyService (web-v2026.10.1):
    // the real hashing and HKDF; nothing else is used.
    const legacyCompatKeyService = new DefaultLegacyCompatKeyService(
      mock<KeyGenerationService>(),
      new NodeCryptoFunctionService(),
      mock<EncryptService>(),
      mock<LogService>(),
      accountService,
      mock<KdfConfigService>(),
      mock<KeyService>(),
    );
    authRequestService = new AuthRequestService(
      appIdService,
      new FakeMasterPasswordService(),
      keyService,
      legacyCompatKeyService,
      mock<EncryptService>(),
      apiService,
      new FakeStateProvider(accountService),
      mock<DefaultAuthRequestApiService>(),
      accountService,
      unlockService,
    );
  });

  describe("the fingerprint phrase, by upstream's code over the hybrid key", () => {
    const keys: Record<string, string> = {
      request: approving.request.publicKey,
      otherRequest: approving.otherRequest.publicKey,
    };
    it.each(approving.fingerprints.map((f) => [f.why, f]))("%s", async (_why, f) => {
      const phrase = await authRequestService.getFingerprintPhrase(
        f.email,
        Utils.fromB64ToArray(keys[f.key]),
      );
      expect(phrase).toBe(f.phrase);
      expect(phrase.split("-")).toEqual(f.words);
    });
    it.each(asking.fingerprints.map((f) => [f.why, f]))("asking: %s", async (_why, f) => {
      const publicKey = await signInRequestPublicKey(await privateFormOf(asking.request.seed));
      expect(await authRequestService.getFingerprintPhrase(f.email, publicKey)).toBe(f.phrase);
    });
  });

  describe("asking", () => {
    it("makes a new hybrid key pair for each request, and keeps only its private form", async () => {
      const first = await newSignInRequestKey();
      const second = await newSignInRequestKey();
      expect(first.publicKey.length).toBe(1668);
      expect(first.privateKey.length).toBe(35);
      expect(Array.from(first.privateKey.subarray(0, 3))).toEqual([1, 0x00, 0x51]);
      expect(Array.from(await signInRequestPublicKey(first.privateKey))).toEqual(
        Array.from(first.publicKey),
      );
      expect(Utils.fromBufferToB64(first.publicKey)).not.toBe(
        Utils.fromBufferToB64(second.publicKey),
      );
    });

    it("the vectors' private form makes the vectors' public key", async () => {
      const privateForm = await privateFormOf(asking.request.seed);
      expect(Array.from(privateForm)).toEqual(Array.from(unhex(asking.request.privateForm)));
      expect(Utils.fromBufferToB64(await signInRequestPublicKey(privateForm))).toBe(
        asking.request.publicKey,
      );
    });

    it("opens the vectors' approval to the user key, for this request and email only", async () => {
      const privateForm = await privateFormOf(asking.request.seed);
      const userKey = await authRequestService.decryptPubKeyEncryptedUserKey(
        asking.approval.key,
        privateForm,
        asking.request.id,
        "Dana@Example.TEST",
      );
      expect(Array.from(userKey.toEncoded())).toEqual(Array.from(unhex(asking.approval.userKey)));
      await expect(
        authRequestService.decryptPubKeyEncryptedUserKey(
          asking.approval.key,
          privateForm,
          approving.request.id,
          asking.email,
        ),
      ).rejects.toThrow(NOT_AN_APPROVAL_THAT_OPENS);
    });

    it.each(asking.refused.map((r) => [r.why, r]))(
      "refuses %s where it should",
      async (_why, r) => {
        const pair = await fromSeed(asking.request.seed);
        const context = (r as { context?: string[] }).context ?? asking.approval.context;
        let refusal: HybridRefusal | undefined;
        try {
          await pair.open(r.key, HybridPurpose.SignInApproval, context);
        } catch (e) {
          refusal = e as HybridRefusal;
        }
        expect(refusal).toBeInstanceOf(HybridRefusal);
        expect(refusal!.stage).toBe(r.refusedAt);
        expect(refusal!.newer).toBe(r.outcome === "newer");
        const opening = authRequestService.decryptPubKeyEncryptedUserKey(
          r.key,
          pair.privateForm(),
          context[0],
          context[1],
        );
        if (context[1] !== asking.email && context[1].toLowerCase() === asking.email) {
          // The email in capitals: AuthRequestService puts it in lower case, as
          // every side does, so it opens. The approving side that didn't is
          // what the vectors refuse.
          await expect(opening).resolves.toBeDefined();
        } else {
          await expect(opening).rejects.toThrow(NOT_AN_APPROVAL_THAT_OPENS);
        }
      },
    );

    it("unlocks with the approval's user key, bound to the request and the account's email", async () => {
      await authRequestService.setUserKeyAfterDecryptingSharedUserKey(
        new AuthRequestResponse({ id: asking.request.id, key: asking.approval.key }),
        await privateFormOf(asking.request.seed),
        userId,
      );
      const [, given] = unlockService.unlockWithDecryptedUserKey.mock.calls[0];
      expect(Array.from(given.toEncoded())).toEqual(Array.from(unhex(asking.approval.userKey)));

      // Another account's email: nothing unlocks.
      accountService.accountsSubject.next({ [userId]: { email: "lee@example.test" } } as any);
      unlockService.unlockWithDecryptedUserKey.mockClear();
      await expect(
        authRequestService.setUserKeyAfterDecryptingSharedUserKey(
          new AuthRequestResponse({ id: asking.request.id, key: asking.approval.key }),
          await privateFormOf(asking.request.seed),
          userId,
        ),
      ).rejects.toThrow(NOT_AN_APPROVAL_THAT_OPENS);
      expect(unlockService.unlockWithDecryptedUserKey).not.toHaveBeenCalled();
    });

    it("refuses a private key that isn't a request's private form", async () => {
      await expect(
        openSignInApproval(
          new Uint8Array(64),
          asking.approval.key,
          asking.request.id,
          asking.email,
        ),
      ).rejects.toThrow(NOT_AN_APPROVAL_THAT_OPENS);
    });
  });

  describe("approving", () => {
    const userKeyBytes = unhex(approving.approval.userKey);
    beforeEach(() => {
      keyService.userKey$.mockReturnValue(of(new SymmetricCryptoKey(userKeyBytes) as UserKey));
    });
    const request = (publicKey: string) =>
      new AuthRequestResponse({ id: approving.request.id, publicKey });
    const sent = () => apiService.putAuthRequest.mock.calls[0][1] as PasswordlessAuthRequest;

    it("wraps the user key to the request's key, purpose 4, for this request and the account's email", async () => {
      const answer = await authRequestService.approveOrDenyAuthRequest(
        true,
        request(approving.request.publicKey),
      );
      expect(answer.requestApproved).toBe(true);
      const [id, body] = apiService.putAuthRequest.mock.calls[0];
      expect(id).toBe(approving.request.id);
      expect(body.requestApproved).toBe(true);
      expect(body.deviceIdentifier).toBe("approving-device");
      expect(body.key).toMatch(/^pq1\./);
      expect(body.key.length).toBe(2384);
      expect(body.masterPasswordHash).toBeUndefined();

      const pair = await fromSeed(approving.request.seed);
      expect(
        Array.from(
          await pair.open(body.key, HybridPurpose.SignInApproval, approving.approval.context),
        ),
      ).toEqual(Array.from(userKeyBytes));
      // Not for another request, another account, another purpose, or
      // another request's key.
      for (const [purpose, context] of [
        [HybridPurpose.SignInApproval, [approving.otherRequest.id, approving.email]],
        [HybridPurpose.SignInApproval, [approving.request.id, "lee@example.test"]],
        [HybridPurpose.OrganizationKey, approving.approval.context],
      ] as const) {
        await expect(pair.open(body.key, purpose, [...context])).rejects.toBeInstanceOf(
          HybridRefusal,
        );
      }
      await expect(
        (await fromSeed(approving.otherRequest.seed)).open(
          body.key,
          HybridPurpose.SignInApproval,
          approving.approval.context,
        ),
      ).rejects.toBeInstanceOf(HybridRefusal);
      // And the vectors' own approval opens the same way.
      expect(
        Array.from(
          await pair.open(
            approving.approval.key,
            HybridPurpose.SignInApproval,
            approving.approval.context,
          ),
        ),
      ).toEqual(Array.from(userKeyBytes));
    });

    it.each(approving.refusedPublicKeys.map((r) => [r.why, r]))(
      "sends nothing to %s",
      async (_why, r) => {
        // An empty key never gets this far: upstream's own check refuses it
        // ("Auth request has no public key"), and nothing is sent either way.
        await expect(
          authRequestService.approveOrDenyAuthRequest(true, request(r.publicKey)),
        ).rejects.toThrow(r.publicKey === "" ? "no public key" : NOT_A_QUANTUM_SAFE_REQUEST);
        expect(apiService.putAuthRequest).not.toHaveBeenCalled();
        await expect(
          wrapUserKeyForSignInRequest(
            r.publicKey,
            approving.request.id,
            approving.email,
            userKeyBytes,
          ),
        ).rejects.toThrow(NOT_A_QUANTUM_SAFE_REQUEST);
      },
    );

    it("denies with no key at all, whatever the request's key", async () => {
      await authRequestService.approveOrDenyAuthRequest(
        false,
        request(approving.refusedPublicKeys[0].publicKey),
      );
      expect(sent().requestApproved).toBe(false);
      expect(sent().key).toBeUndefined();
      expect(keyService.userKey$).not.toHaveBeenCalled();
    });
  });
});
