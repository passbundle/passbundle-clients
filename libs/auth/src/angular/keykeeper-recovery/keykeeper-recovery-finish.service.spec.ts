// Keykeeper: after the wait (DESIGN.md, "The recovery code (D47.1)", "Using
// it", steps 6 to 8, and "Finishing"), against Ben's first code in
// docs/vectors/recovery-code-v1.json (its copy in libs/key-management): the
// wrap opens with his words and with no other code's, the user key must open
// the account's private key and hybrid private form, and finishing sends the
// new values with a "finish" signature the server's check accepts over the
// latest session's challenge.

import { TestBed } from "@angular/core/testing";
import { mock, MockProxy } from "jest-mock-extended";
import { of } from "rxjs";

import {
  KeykeeperRecoveryCodeLoginCredentials,
  KeykeeperRecoveryFinish,
  LoginStrategyServiceAbstraction,
} from "@bitwarden/auth/common";
import { MasterPasswordPolicyOptions } from "@bitwarden/common/admin-console/models/domain/master-password-policy-options";
import { KeykeeperRecoveryRelease } from "@bitwarden/common/auth/keykeeper/recovery-release";
import { AuthResult } from "@bitwarden/common/auth/models/domain/auth-result";
import { MasterPasswordServiceAbstraction } from "@bitwarden/common/key-management/master-password/abstractions/master-password.service.abstraction";
import {
  MasterKeyWrappedUserKey,
  MasterPasswordAuthenticationHash,
  MasterPasswordSalt,
  MasterPasswordUnlockData,
} from "@bitwarden/common/key-management/master-password/types/master-password.types";
import { UserId } from "@bitwarden/common/types/guid";
import { UserKey } from "@bitwarden/common/types/key";
import {
  kdfSettingsText,
  newMasterPasswordValuesHash,
  readRecoveryCode,
  userKeyProofChecks,
  userKeySigningKey,
} from "@bitwarden/key-management";
// eslint-disable-next-line no-restricted-imports
import {
  Argon2KdfConfig,
  CryptoFunctionService,
  EncryptService,
  KdfType,
  PBKDF2KdfConfig,
  SymmetricCryptoKey,
} from "@bitwarden/legacy-crypto";

// The recovery code's vectors, read as data from their one copy in this repo.
// eslint-disable-next-line no-restricted-imports
import * as vectors from "../../../../key-management/src/keykeeper/recovery/recovery-code-v1.vectors.json";
import { PasswordInputResult } from "../input-password/password-input-result";

import {
  KeykeeperRecoveryFinishService,
  KeykeeperRecoveryNotOpenedError,
  KeykeeperRecoveryWrapGoneError,
  keykeeperRecoveryKdfConfig,
} from "./keykeeper-recovery-finish.service";
import { KeykeeperRecoveryService } from "./keykeeper-recovery.service";
import { RECOVERY_ID, RECOVERY_TOKEN } from "./keykeeper-recovery.spec-util";

const hex = (s: string) => new Uint8Array((s.match(/../g) ?? []).map((b) => parseInt(b, 16)));
const fromB64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

const BEN = vectors.codes[0];
const BEN_LATER = vectors.codes[1];
const EMAIL = "ben@example.test";
const SESSION = "c2Vzc2lvbi10b2tlbi1mb3ItdGhlLXJlY292ZXJ5LTE";
const CHALLENGE = "Y2hhbGxlbmdlLWJ5dGVzLWZvci10aGUtcmVjb3Zlcnk=";
const FRESH_SESSION = "YS1mcmVzaC1zZXNzaW9uLWZvci10aGUtcmVjb3Zlcnk";
const FRESH_CHALLENGE = "ZnJlc2gtY2hhbGxlbmdlLWZvci10aGUtcmVjb3Zlcnk=";
const PRIVATE_KEY = "2.cHJpdmF0ZS1pdg==|cHJpdmF0ZS1rZXk=|cHJpdmF0ZS1tYWM=";
const KEM_PRIVATE_KEY = "2.a2VtLWl2|a2VtLWZvcm0=|a2VtLW1hYw==";
const NEW_PASSWORD = "seven owls hum softly at dawn";
const NEW_HASH = "bmV3LW1hc3Rlci1wYXNzd29yZC1oYXNo" as MasterPasswordAuthenticationHash;
const NEW_KEY = "2.bmV3LWl2|bmV3LWtleQ==|bmV3LW1hYw==" as MasterKeyWrappedUserKey;

/** The words as typed back: canonical text, as the page passes them. */
const canonical = (code: string) => {
  const reading = readRecoveryCode(code);
  if (!("canonical" in reading)) {
    throw new Error("Not a code.");
  }
  return reading.canonical;
};

/** Ben's first release, after his wait. */
function benReleased(overrides: Partial<KeykeeperRecoveryRelease> = {}): AuthResult {
  const result = new AuthResult();
  result.keykeeperRecoveryRelease = {
    kind: "code",
    session: { token: SESSION, expiresIn: 900, challenge: CHALLENGE },
    masterPasswordPolicy: null,
    userId: BEN.userId,
    privateKey: PRIVATE_KEY,
    kemPrivateKey: null,
    kdf: { kdfType: 0, iterations: 600000 },
    wrap: BEN.wrap,
    ...overrides,
  } as KeykeeperRecoveryRelease;
  return result;
}

function freshSession(masterPasswordPolicy: MasterPasswordPolicyOptions | null = null): AuthResult {
  const result = new AuthResult();
  result.keykeeperRecoveryRelease = {
    kind: "session",
    session: { token: FRESH_SESSION, expiresIn: 900, challenge: FRESH_CHALLENGE },
    masterPasswordPolicy,
  };
  return result;
}

/** An organization's policy: at least 20 characters and a number. */
function orgPolicy(): MasterPasswordPolicyOptions {
  const policy = new MasterPasswordPolicyOptions();
  policy.minLength = 20;
  policy.requireNumbers = true;
  return policy;
}

/** A hybrid private form: format 1, the KEM's id, a 32-byte seed. */
const hybridForm = () => new Uint8Array([0x01, 0x00, 0x51, ...new Uint8Array(32).fill(1)]);

describe("KeykeeperRecoveryFinishService", () => {
  let loginStrategyService: MockProxy<LoginStrategyServiceAbstraction>;
  let masterPasswordService: MockProxy<MasterPasswordServiceAbstraction>;
  let encryptService: MockProxy<EncryptService>;
  let cryptoFunctionService: MockProxy<CryptoFunctionService>;
  let service: KeykeeperRecoveryFinishService;
  /** What finishing handed the login strategy. */
  let finished: KeykeeperRecoveryFinish | null;
  /** The signatures it made while finishing, by challenge, as the strategy asks for them. */
  let signatures: Record<string, string>;

  const request = { email: EMAIL, id: RECOVERY_ID, token: RECOVERY_TOKEN };
  const password: PasswordInputResult = {
    newPassword: NEW_PASSWORD,
    newPasswordHint: "",
    salt: EMAIL as MasterPasswordSalt,
  };

  beforeEach(() => {
    loginStrategyService = mock<LoginStrategyServiceAbstraction>();
    masterPasswordService = mock<MasterPasswordServiceAbstraction>();
    masterPasswordService.emailToSalt.mockReturnValue(EMAIL as MasterPasswordSalt);
    masterPasswordService.makeMasterPasswordAuthenticationData.mockImplementation(
      async (_password, kdf, salt) => ({ salt, kdf, masterPasswordAuthenticationHash: NEW_HASH }),
    );
    masterPasswordService.makeMasterPasswordUnlockData.mockImplementation(
      async (_password, kdf, salt) => new MasterPasswordUnlockData(salt, kdf, NEW_KEY),
    );
    encryptService = mock<EncryptService>();
    encryptService.unwrapDecapsulationKey.mockResolvedValue(new Uint8Array([48, 130, 4, 189]));
    encryptService.decryptBytes.mockResolvedValue(hybridForm());
    cryptoFunctionService = mock<CryptoFunctionService>();
    cryptoFunctionService.rsaExtractPublicKey.mockResolvedValue(new Uint8Array([48, 130, 1, 34]));

    finished = null;
    signatures = {};
    loginStrategyService.logInKeykeeperRecoveryFinish.mockImplementation(async (finish) => {
      finished = finish;
      for (const challenge of [CHALLENGE, FRESH_CHALLENGE]) {
        signatures[challenge] = await finish.sign(challenge);
      }
      const signedIn = new AuthResult();
      signedIn.userId = BEN.userId as UserId;
      signedIn.masterPassword = finish.masterPassword;
      return signedIn;
    });

    TestBed.configureTestingModule({
      providers: [
        { provide: LoginStrategyServiceAbstraction, useValue: loginStrategyService },
        { provide: MasterPasswordServiceAbstraction, useValue: masterPasswordService },
        { provide: EncryptService, useValue: encryptService },
        { provide: CryptoFunctionService, useValue: cryptoFunctionService },
      ],
    });
    service = TestBed.inject(KeykeeperRecoveryFinishService);
  });

  afterEach(() => {
    TestBed.resetTestingModule();
  });

  /** The user key a check was handed, as bytes. */
  const keyOf = (key: unknown) => (key as SymmetricCryptoKey).toEncoded();

  describe("coming back", () => {
    it("sends the proof from the words again, with the request's id and token", async () => {
      loginStrategyService.logIn.mockResolvedValue(benReleased());

      await service.comeBack(request, canonical(BEN.code));

      const credentials = loginStrategyService.logIn.mock
        .lastCall![0] as KeykeeperRecoveryCodeLoginCredentials;
      expect(credentials).toBeInstanceOf(KeykeeperRecoveryCodeLoginCredentials);
      expect(credentials.email).toBe(EMAIL);
      expect(credentials.proof).toBe(BEN.proof);
      expect(credentials.recovery).toEqual({ id: RECOVERY_ID, token: RECOVERY_TOKEN });
    });

    it("opens Ben's wrap with his words, and checks his user key opens the private key", async () => {
      loginStrategyService.logIn.mockResolvedValue(benReleased());

      expect(await service.comeBack(request, canonical(BEN.code))).toEqual({ opened: true });

      expect(service.userKey()?.toEncoded()).toEqual(hex(BEN.userKey));
      expect(service.email()).toBe(EMAIL);
      const [privateKey, userKey] = encryptService.unwrapDecapsulationKey.mock.lastCall!;
      expect(privateKey.encryptedString).toBe(PRIVATE_KEY);
      expect(keyOf(userKey)).toEqual(hex(BEN.userKey));
      expect(cryptoFunctionService.rsaExtractPublicKey).toHaveBeenCalledWith(
        new Uint8Array([48, 130, 4, 189]),
      );
      // No hybrid private form on this account: nothing to open.
      expect(encryptService.decryptBytes).not.toHaveBeenCalled();
    });

    it("opens the hybrid private form too, where the account has one", async () => {
      loginStrategyService.logIn.mockResolvedValue(
        benReleased({ kemPrivateKey: KEM_PRIVATE_KEY } as Partial<KeykeeperRecoveryRelease>),
      );

      expect(await service.comeBack(request, canonical(BEN.code))).toEqual({ opened: true });

      const [form, userKey] = encryptService.decryptBytes.mock.lastCall!;
      expect(form.encryptedString).toBe(KEM_PRIVATE_KEY);
      expect(keyOf(userKey)).toEqual(hex(BEN.userKey));
    });

    it("refuses another code's words: the wrap's MAC doesn't check, and nothing is kept", async () => {
      loginStrategyService.logIn.mockResolvedValue(benReleased());

      await expect(service.comeBack(request, canonical(BEN_LATER.code))).rejects.toThrow(
        new KeykeeperRecoveryNotOpenedError(),
      );

      expect(new KeykeeperRecoveryNotOpenedError().message).toBe(
        "Your recovery code didn't open your vault.",
      );
      expect(service.userKey()).toBeNull();
      expect(encryptService.unwrapDecapsulationKey).not.toHaveBeenCalled();
    });

    it.each([
      [
        "a private key that doesn't open",
        () => encryptService.unwrapDecapsulationKey.mockRejectedValue(new Error("MAC mismatch")),
        {},
      ],
      [
        "a private key that isn't an RSA key",
        () => cryptoFunctionService.rsaExtractPublicKey.mockRejectedValue(new Error("not PKCS #8")),
        {},
      ],
      [
        "a private key that isn't a type 2 string",
        (): void => undefined,
        { privateKey: "0.abc|def" },
      ],
      [
        "a hybrid private form that doesn't open",
        () => encryptService.decryptBytes.mockRejectedValue(new Error("MAC mismatch")),
        { kemPrivateKey: KEM_PRIVATE_KEY },
      ],
      [
        "a hybrid private form that isn't one",
        () => encryptService.decryptBytes.mockResolvedValue(new Uint8Array([1, 2, 3])),
        { kemPrivateKey: KEM_PRIVATE_KEY },
      ],
    ])("refuses %s, and keeps nothing", async (_, arrange, overrides) => {
      arrange();
      loginStrategyService.logIn.mockResolvedValue(
        benReleased(overrides as Partial<KeykeeperRecoveryRelease>),
      );

      await expect(service.comeBack(request, canonical(BEN.code))).rejects.toBeInstanceOf(
        KeykeeperRecoveryNotOpenedError,
      );

      expect(service.userKey()).toBeNull();
      expect(service.kdfConfig()).toBeNull();
      await expect(
        service.finish(password, {
          userKey: new SymmetricCryptoKey(hex(BEN.userKey)) as UserKey,
          proofHash: BEN_LATER.proofHash,
          wrap: BEN_LATER.wrap,
        }),
      ).rejects.toThrow();
      expect(loginStrategyService.logInKeykeeperRecoveryFinish).not.toHaveBeenCalled();
    });

    it("gives back the wait when it isn't over yet", async () => {
      const waiting = new AuthResult();
      waiting.keykeeperRecovery = {
        stage: "waiting",
        id: RECOVERY_ID,
        token: null,
        kind: "code",
        startedAt: null,
        endsAt: "2026-12-25T10:42:00.000000Z",
        endsTwoStep: false,
      };
      loginStrategyService.logIn.mockResolvedValue(waiting);

      expect(await service.comeBack(request, canonical(BEN.code))).toEqual({
        waiting: waiting.keykeeperRecovery,
      });
      expect(service.userKey()).toBeNull();
    });

    it("goes on with a fresh session and the wrap this page kept, after leaving partway", async () => {
      loginStrategyService.logIn.mockResolvedValueOnce(benReleased());
      await service.comeBack(request, canonical(BEN.code));

      loginStrategyService.logIn.mockResolvedValueOnce(freshSession());
      expect(await service.comeBack(request, canonical(BEN.code))).toEqual({ opened: true });

      expect(service.userKey()?.toEncoded()).toEqual(hex(BEN.userKey));
      await service.finish(password, {
        userKey: service.userKey()!,
        proofHash: BEN_LATER.proofHash,
        wrap: BEN_LATER.wrap,
      });
      expect(finished?.session).toEqual({
        token: FRESH_SESSION,
        expiresIn: 900,
        challenge: FRESH_CHALLENGE,
      });
    });

    it("keeps what the release gave with the request, for a page closed before finishing", async () => {
      const keepRelease = jest.spyOn(TestBed.inject(KeykeeperRecoveryService), "keepRelease");
      loginStrategyService.logIn.mockResolvedValueOnce(benReleased());
      await service.comeBack(request, canonical(BEN.code));

      expect(keepRelease).toHaveBeenCalledWith(EMAIL, {
        wrap: BEN.wrap,
        userId: BEN.userId,
        privateKey: PRIVATE_KEY,
        kemPrivateKey: null,
        kdf: { kdfType: 0, iterations: 600000 },
      });
    });

    it("after the page was closed, goes on with a fresh session and the release kept with the request", async () => {
      const recovery = TestBed.inject(KeykeeperRecoveryService);
      jest.spyOn(recovery, "kept$").mockReturnValue(
        of({
          id: RECOVERY_ID,
          token: RECOVERY_TOKEN,
          kind: "code",
          endsAt: null,
          endsTwoStep: false,
          released: {
            wrap: BEN.wrap,
            userId: BEN.userId,
            privateKey: PRIVATE_KEY,
            kemPrivateKey: null,
            kdf: { kdfType: 0, iterations: 600000 },
            releasedAt: new Date(Date.now() - 60_000).toISOString(),
            endsAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000 - 60_000).toISOString(),
          },
        }),
      );
      loginStrategyService.logIn.mockResolvedValueOnce(freshSession());

      expect(await service.comeBack(request, canonical(BEN.code))).toEqual({ opened: true });
      expect(service.userKey()?.toEncoded()).toEqual(hex(BEN.userKey));
      await service.finish(password, {
        userKey: service.userKey()!,
        proofHash: BEN_LATER.proofHash,
        wrap: BEN_LATER.wrap,
      });
      expect(finished?.session.token).toBe(FRESH_SESSION);
    });

    it("gives the organizations' master password policy from the release, then from each fresh session", async () => {
      loginStrategyService.logIn.mockResolvedValueOnce(
        benReleased({ masterPasswordPolicy: orgPolicy() }),
      );
      await service.comeBack(request, canonical(BEN.code));
      expect(service.masterPasswordPolicy()).toMatchObject({ minLength: 20, requireNumbers: true });

      // The policy may change before finishing: the latest answer's counts.
      loginStrategyService.logIn.mockResolvedValueOnce(freshSession(null));
      await service.comeBack(request, canonical(BEN.code));
      expect(service.masterPasswordPolicy()).toBeNull();

      loginStrategyService.logIn.mockResolvedValueOnce(freshSession(orgPolicy()));
      await service.comeBack(request, canonical(BEN.code));
      expect(service.masterPasswordPolicy()).toMatchObject({ minLength: 20, requireNumbers: true });

      service.clear();
      expect(service.masterPasswordPolicy()).toBeNull();
    });

    it("can't go on with a fresh session once this page lost the wrap", async () => {
      loginStrategyService.logIn.mockResolvedValue(freshSession());

      await expect(service.comeBack(request, canonical(BEN.code))).rejects.toBeInstanceOf(
        KeykeeperRecoveryWrapGoneError,
      );
      expect(service.userKey()).toBeNull();
    });

    it("throws the server's refusals as they came", async () => {
      const refusal = new Error("This request has ended. Start again.");
      loginStrategyService.logIn.mockRejectedValue(refusal);

      await expect(service.comeBack(request, canonical(BEN.code))).rejects.toBe(refusal);
    });

    it("keeps none of it in the browser's storage", async () => {
      localStorage.clear();
      sessionStorage.clear();
      loginStrategyService.logIn.mockResolvedValue(benReleased());

      await service.comeBack(request, canonical(BEN.code));
      await service.finish(password, {
        userKey: service.userKey()!,
        proofHash: BEN_LATER.proofHash,
        wrap: BEN_LATER.wrap,
      });

      expect(localStorage.length).toBe(0);
      expect(sessionStorage.length).toBe(0);
    });
  });

  describe("finishing", () => {
    beforeEach(async () => {
      loginStrategyService.logIn.mockResolvedValue(benReleased());
      await service.comeBack(request, canonical(BEN.code));
    });

    const newCode = () => ({
      userKey: service.userKey()!,
      proofHash: BEN_LATER.proofHash,
      wrap: BEN_LATER.wrap,
    });

    it("keeps the account's KDF settings and salts the new master password with the email", async () => {
      await service.finish(password, newCode());

      const kdf = new PBKDF2KdfConfig(600000);
      expect(masterPasswordService.emailToSalt).toHaveBeenCalledWith(EMAIL);
      expect(masterPasswordService.makeMasterPasswordAuthenticationData).toHaveBeenCalledWith(
        NEW_PASSWORD,
        kdf,
        EMAIL,
      );
      const [, unlockKdf, , userKey] =
        masterPasswordService.makeMasterPasswordUnlockData.mock.lastCall!;
      expect(unlockKdf).toEqual(kdf);
      expect(userKey.toEncoded()).toEqual(hex(BEN.userKey));
    });

    it("sends the new values, the request, and the latest session", async () => {
      const result = await service.finish(password, newCode());

      expect(result.userId).toBe(BEN.userId);
      expect(finished).toMatchObject({
        email: EMAIL,
        masterPassword: NEW_PASSWORD,
        recovery: { id: RECOVERY_ID, token: RECOVERY_TOKEN },
        proof: BEN.proof,
        session: { token: SESSION, expiresIn: 900, challenge: CHALLENGE },
        values: {
          masterPasswordHash: NEW_HASH,
          key: NEW_KEY,
          kdf: { kdfType: 0, iterations: 600000 },
          recoveryCodeProofHash: BEN_LATER.proofHash,
          recoveryCodeWrap: BEN_LATER.wrap,
        },
      });
    });

    it("signs the latest challenge and the values' hash with Ben's signing key, as the server checks", async () => {
      await service.finish(password, newCode());

      const signature = signatures[CHALLENGE];
      const valuesHash = await newMasterPasswordValuesHash({
        requestId: RECOVERY_ID,
        masterPasswordHash: NEW_HASH,
        key: NEW_KEY,
        kdf: kdfSettingsText({ kdfType: 0, iterations: 600000 }),
        recoveryCodeProofHash: BEN_LATER.proofHash,
        recoveryCodeWrap: BEN_LATER.wrap,
      });
      const { publicKey } = await userKeySigningKey(hex(BEN.userKey), BEN.userId);

      expect(
        await userKeyProofChecks(
          publicKey,
          "finish",
          BEN.userId,
          fromB64(CHALLENGE),
          valuesHash,
          signature,
        ),
      ).toBe(true);
      // Not over another challenge, nor for another purpose.
      expect(
        await userKeyProofChecks(
          publicKey,
          "finish",
          BEN.userId,
          fromB64(FRESH_CHALLENGE),
          valuesHash,
          signature,
        ),
      ).toBe(false);
      expect(
        await userKeyProofChecks(
          publicKey,
          "without-current",
          BEN.userId,
          fromB64(CHALLENGE),
          valuesHash,
          signature,
        ),
      ).toBe(false);
    });

    it("signs a fresh session's challenge, and keeps that session for the next try", async () => {
      await service.finish(password, newCode());

      const fresh = { token: FRESH_SESSION, expiresIn: 900, challenge: FRESH_CHALLENGE };
      finished!.renewed?.(fresh);
      const signature = signatures[FRESH_CHALLENGE];
      const { publicKey } = await userKeySigningKey(hex(BEN.userKey), BEN.userId);
      const valuesHash = await newMasterPasswordValuesHash({
        requestId: RECOVERY_ID,
        masterPasswordHash: NEW_HASH,
        key: NEW_KEY,
        kdf: "0:600000::",
        recoveryCodeProofHash: BEN_LATER.proofHash,
        recoveryCodeWrap: BEN_LATER.wrap,
      });
      expect(
        await userKeyProofChecks(
          publicKey,
          "finish",
          BEN.userId,
          fromB64(FRESH_CHALLENGE),
          valuesHash,
          signature,
        ),
      ).toBe(true);

      await service.finish(password, newCode());
      expect(finished?.session).toEqual(fresh);
    });

    it("wipes the signing key once finishing is over", async () => {
      await service.finish(password, newCode());

      await expect(finished!.sign(CHALLENGE)).rejects.toThrow();
    });

    it("refuses a new code that wraps another user key", async () => {
      await expect(
        service.finish(password, {
          userKey: new SymmetricCryptoKey(new Uint8Array(64).fill(7)) as UserKey,
          proofHash: BEN_LATER.proofHash,
          wrap: BEN_LATER.wrap,
        }),
      ).rejects.toThrow("The new recovery code isn't for the key that was opened.");
      expect(loginStrategyService.logInKeykeeperRecoveryFinish).not.toHaveBeenCalled();
    });

    it("forgets everything it held once cleared", async () => {
      service.clear();

      expect(service.userKey()).toBeNull();
      expect(service.kdfConfig()).toBeNull();
      expect(service.email()).toBeNull();
      await expect(service.finish(password, { ...newCode() })).rejects.toThrow();
    });
  });

  it("refuses a release's KDF settings an account can't have: no new master password is made with them", () => {
    expect(() => keykeeperRecoveryKdfConfig({ kdfType: 0, iterations: 5_000 })).toThrow(
      "This account's security settings are weaker than PassBundle allows (PBKDF2 needs at least 600,000 iterations).",
    );
    expect(() =>
      keykeeperRecoveryKdfConfig({ kdfType: 1, iterations: 1, memory: 64, parallelism: 4 }),
    ).toThrow("(Argon2id needs 2 to 10 iterations)");
  });

  it("refuses a release's KDF type that's neither PBKDF2 nor Argon2id, in the core's words", () => {
    expect(() => keykeeperRecoveryKdfConfig({ kdfType: 2 as KdfType, iterations: 600_000 })).toThrow(
      "This was made by a newer PassBundle app. Update this one.",
    );
  });

  it("gives the account's KDF settings as upstream's", () => {
    expect(keykeeperRecoveryKdfConfig({ kdfType: 0, iterations: 600000 })).toEqual(
      new PBKDF2KdfConfig(600000),
    );
    expect(
      keykeeperRecoveryKdfConfig({ kdfType: 1, iterations: 6, memory: 64, parallelism: 4 }),
    ).toEqual(new Argon2KdfConfig(6, 64, 4));
  });
});
