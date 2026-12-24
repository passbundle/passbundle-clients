import { createHash, webcrypto } from "node:crypto";

import { mock } from "jest-mock-extended";
import { BehaviorSubject, of } from "rxjs";

import {
  KEYKEEPER_RECOVERY_TRIED,
  NO_RECOVERY_PIN,
  OrganizationUserApiService,
} from "@bitwarden/admin-console/common";
import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { OrganizationService } from "@bitwarden/common/admin-console/abstractions/organization/organization.service.abstraction";
import { PolicyService } from "@bitwarden/common/admin-console/abstractions/policy/policy.service.abstraction";
import { OrganizationUserStatusType, PolicyType } from "@bitwarden/common/admin-console/enums";
import { Organization } from "@bitwarden/common/admin-console/models/domain/organization";
import { Policy } from "@bitwarden/common/admin-console/models/domain/policy";
import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { AuthService } from "@bitwarden/common/auth/abstractions/auth.service";
import { AuthenticationStatus } from "@bitwarden/common/auth/enums/authentication-status";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { LogService } from "@bitwarden/common/platform/abstractions/log.service";
import { Utils } from "@bitwarden/common/platform/misc/utils";
import { SyncService } from "@bitwarden/common/platform/sync";
import { FakeStateProvider, mockAccountServiceWith } from "@bitwarden/common/spec";
import { UserId } from "@bitwarden/common/types/guid";
import { UserKey } from "@bitwarden/common/types/key";
import { HybridKeyPair, KeyService, openRecoveryKey } from "@bitwarden/key-management";
// eslint-disable-next-line no-restricted-imports
import { EncryptService } from "@bitwarden/legacy-crypto";

import { extensionRecoveryAtUnlock, NOT_THE_PINNED_KEY } from "./recovery-at-unlock";

const USER = "user-1" as UserId;
const userKeyBytes = new Uint8Array(64).fill(0x42);
const USER_KEY = { toEncoded: () => userKeyBytes } as unknown as UserKey;

// Keykeeper: real quantum-safe organization keys, as the server serves them
// (`keykeeperKemPublicKey`, base64), beside a stand-in RSA key (`publicKey`),
// which is never read (DESIGN.md in the meta repo, "Account recovery (piece 2)").
let dental: HybridKeyPair;
let law: HybridKeyPair;
let swapped: HybridKeyPair;
let dentalKey: string;
let lawKey: string;
let swappedKey: string;
/** A stand-in RSA key (SPKI), base64, as the server keeps serving it in `publicKey`. */
const rsaKey = Utils.fromBufferToB64(new Uint8Array([0x30, 1, 2, 3, 4]).buffer);
/** The install command's fingerprint of a key: SHA-256 of all its bytes, base64url without padding. */
const fingerprintOf = (b64: string) =>
  createHash("sha256").update(Buffer.from(b64, "base64")).digest("base64url");

beforeAll(async () => {
  Object.defineProperty(window, "crypto", { value: webcrypto, configurable: true });
  [dental, law, swapped] = await Promise.all([
    HybridKeyPair.generate(),
    HybridKeyPair.generate(),
    HybridKeyPair.generate(),
  ]);
  [dentalKey, lawKey, swappedKey] = [dental, law, swapped].map((k) => k.publicKeyBase64());
});

/** The user key a wrap holds, opened as the organization's Recover account opens it. */
const opened = async (pair: HybridKeyPair, wrap: string, organizationId: string) =>
  Array.from(await openRecoveryKey(pair, wrap, organizationId, USER));

const membership = (id: string) =>
  ({
    id,
    name: `Org ${id}`,
    status: OrganizationUserStatusType.Confirmed,
    keykeeperFromMsp: false,
    resetPasswordEnrolled: false,
    usePolicies: true,
    useResetPassword: true,
    hasPublicAndPrivateKeys: true,
  }) as Organization;

const recoveryPolicy = (organizationId: string) =>
  ({
    organizationId,
    type: PolicyType.ResetPassword,
    enabled: true,
    data: { autoEnrollEnabled: true },
  }) as Policy;

/**
 * The extension's own wiring, upstream's enrollment included, over a
 * stand-in server that serves these quantum-safe public keys for these
 * organizations (`answer` changes what it serves).
 */
function setup(
  pin: string | null,
  served: Record<string, string>,
  answer: (key: string) => Record<string, string | null> = (key) => ({
    publicKey: rsaKey,
    keykeeperKemPublicKey: key,
  }),
) {
  const accountService = mock<AccountService>();
  accountService.activeAccount$ = new BehaviorSubject({ id: USER }) as any;
  const authStatus = new BehaviorSubject(AuthenticationStatus.Unlocked);
  const authService = mock<AuthService>();
  authService.authStatusFor$.mockReturnValue(authStatus);
  const organizationService = mock<OrganizationService>();
  organizationService.organizations$.mockReturnValue(
    of(Object.keys(served).map((id) => membership(id))),
  );
  const policyService = mock<PolicyService>();
  policyService.policies$.mockReturnValue(of(Object.keys(served).map(recoveryPolicy)));
  const syncService = mock<SyncService>();
  syncService.fullSync.mockResolvedValue(true);
  syncService.syncInProgress = false;
  const keyService = mock<KeyService>();
  keyService.userKey$.mockReturnValue(of(USER_KEY));
  // A member, not an owner or admin: no organization key to check the pair with.
  keyService.orgKeys$.mockReturnValue(of({}));
  const encryptService = mock<EncryptService>();
  const apiService = mock<ApiService>();
  apiService.send.mockImplementation(async (method, path) => {
    const match = /^\/organizations\/([^/]+)\/keys$/.exec(path);
    if (method === "GET" && match != null && served[match[1]] != null) {
      return { object: "organizationPublicKey", ...answer(served[match[1]]) };
    }
    throw new Error(`unexpected ${method} ${path}`);
  });
  const organizationUserApiService = mock<OrganizationUserApiService>();
  organizationUserApiService.putOrganizationUserResetPasswordEnrollment.mockResolvedValue(
    undefined,
  );
  const stateProvider = new FakeStateProvider(mockAccountServiceWith(USER));
  const logService = mock<LogService>();
  const recovery = extensionRecoveryAtUnlock({
    accountService,
    authService,
    organizationService,
    policyService,
    syncService,
    keyService,
    encryptService,
    apiService,
    organizationUserApiService,
    i18nService: mock<I18nService>(),
    stateProvider,
    logService,
    pin: async () => pin,
    settleMs: 0,
  });
  const enrolledIn = () =>
    organizationUserApiService.putOrganizationUserResetPasswordEnrollment.mock.calls.map(
      ([organizationId, userId]) => [organizationId, userId],
    );
  const wrapsSent = () =>
    organizationUserApiService.putOrganizationUserResetPasswordEnrollment.mock.calls.map(
      ([, , request]) => request.resetPasswordKey!,
    );
  const keysFetched = () => apiService.send.mock.calls.map(([, path]) => path);
  const lockAndUnlock = async () => {
    authStatus.next(AuthenticationStatus.Locked);
    await stateProvider.setUserState(KEYKEEPER_RECOVERY_TRIED, null, USER);
    authStatus.next(AuthenticationStatus.Unlocked);
  };
  return {
    recovery,
    encryptService,
    logService,
    syncService,
    enrolledIn,
    wrapsSent,
    keysFetched,
    lockAndUnlock,
  };
}

describe("enrolling in account recovery at unlock, in the extension", () => {
  it("enrolls where the server's key is the one the install command names, wrapping to exactly that key", async () => {
    const { recovery, encryptService, enrolledIn, wrapsSent } = setup(fingerprintOf(dentalKey), {
      dental: dentalKey,
    });

    expect(await recovery.run(USER)).toEqual([{ organizationId: "dental", enrolled: true }]);
    expect(enrolledIn()).toEqual([["dental", USER]]);
    // Keykeeper: a quantum-safe wrap (purpose 2) that only that organization's
    // key opens, for that organization and this account; never RSA.
    expect(await opened(dental, wrapsSent()[0], "dental")).toEqual(Array.from(userKeyBytes));
    await expect(opened(swapped, wrapsSent()[0], "dental")).rejects.toThrow();
    await expect(opened(dental, wrapsSent()[0], "law")).rejects.toThrow();
    expect(encryptService.encapsulateKeyUnsigned).not.toHaveBeenCalled();
  });

  it("enrolls nothing with an install command from before, whose pin names the organization's RSA key", async () => {
    const { recovery, enrolledIn } = setup(fingerprintOf(rsaKey), { dental: dentalKey });

    expect(await recovery.run(USER)).toEqual([
      { organizationId: "dental", enrolled: false, error: NOT_THE_PINNED_KEY },
    ]);
    expect(enrolledIn()).toEqual([]);
  });

  it("reads the organization's key only where the quantum-safe key goes, never the RSA key's field", async () => {
    // The pinned key in `publicKey`, and nothing where the hybrid key goes.
    const { recovery, enrolledIn } = setup(
      fingerprintOf(dentalKey),
      { dental: dentalKey },
      (key) => ({
        publicKey: key,
        keykeeperKemPublicKey: null,
      }),
    );

    expect(await recovery.run(USER)).toEqual([
      { organizationId: "dental", enrolled: false, error: NOT_THE_PINNED_KEY },
    ]);
    expect(enrolledIn()).toEqual([]);
  });

  it("refuses a different key for the organization (a hacked server's), sends nothing, says so in the log, and doesn't try again this unlock", async () => {
    const { recovery, encryptService, logService, enrolledIn, keysFetched } = setup(
      fingerprintOf(dentalKey),
      { dental: swappedKey },
    );

    expect(await recovery.run(USER)).toEqual([
      { organizationId: "dental", enrolled: false, error: NOT_THE_PINNED_KEY },
    ]);
    expect(encryptService.encapsulateKeyUnsigned).not.toHaveBeenCalled();
    expect(enrolledIn()).toEqual([]);
    expect(logService.warning).toHaveBeenCalledWith(
      `Account recovery at unlock in Org dental (dental): ${NOT_THE_PINNED_KEY}`,
    );

    expect(await recovery.run(USER)).toEqual([]);
    expect(keysFetched()).toEqual(["/organizations/dental/keys"]);
  });

  it("refuses an organization whose key the install command doesn't name, and still enrolls in the one it does", async () => {
    const { recovery, enrolledIn, logService } = setup(fingerprintOf(dentalKey), {
      dental: dentalKey,
      law: lawKey,
    });

    expect(await recovery.run(USER)).toEqual([
      { organizationId: "dental", enrolled: true },
      { organizationId: "law", enrolled: false, error: NOT_THE_PINNED_KEY },
    ]);
    expect(enrolledIn()).toEqual([["dental", USER]]);
    expect(logService.warning).toHaveBeenCalledWith(expect.stringContaining("Org law (law)"));
  });

  it("sends nothing without an install command's fingerprint, not even a request for the key, and starts no sync", async () => {
    const { recovery, encryptService, logService, syncService, enrolledIn, keysFetched } = setup(
      null,
      { dental: dentalKey },
    );

    expect(await recovery.run(USER)).toEqual([
      { organizationId: "dental", enrolled: false, error: NO_RECOVERY_PIN },
    ]);
    expect(keysFetched()).toEqual([]);
    expect(encryptService.encapsulateKeyUnsigned).not.toHaveBeenCalled();
    expect(enrolledIn()).toEqual([]);
    expect(logService.info).toHaveBeenCalledWith(expect.stringContaining(NO_RECOVERY_PIN));
    expect(syncService.fullSync).not.toHaveBeenCalled();
  });

  it("checks again at the next unlock, and enrolls once the server serves the named key", async () => {
    let served = swappedKey;
    const { recovery, enrolledIn, lockAndUnlock } = setup(fingerprintOf(dentalKey), {
      get dental() {
        return served;
      },
    });

    await recovery.run(USER);
    expect(enrolledIn()).toEqual([]);

    served = dentalKey;
    await lockAndUnlock();
    expect(await recovery.run(USER)).toEqual([{ organizationId: "dental", enrolled: true }]);
    expect(enrolledIn()).toEqual([["dental", USER]]);
  });
});
