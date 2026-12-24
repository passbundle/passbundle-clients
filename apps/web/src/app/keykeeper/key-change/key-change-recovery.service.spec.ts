import { TestBed } from "@angular/core/testing";
import { of } from "rxjs";

import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { Account } from "@bitwarden/common/auth/abstractions/account.service";
import { KeykeeperNewSheetNotSavedError } from "@bitwarden/common/auth/keykeeper/new-sheet";
import { ErrorResponse } from "@bitwarden/common/models/response/error.response";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { Utils } from "@bitwarden/common/platform/misc/utils";
import { UserId } from "@bitwarden/common/types/guid";
import { UserKey } from "@bitwarden/common/types/key";
import { DialogService } from "@bitwarden/components";
import {
  KeykeeperSigningKeyCheck,
  registerHash,
  userKeyProofChecks,
  userKeySigningKey,
} from "@bitwarden/key-management";
// eslint-disable-next-line no-restricted-imports
import { SymmetricCryptoKey } from "@bitwarden/legacy-crypto";

import * as brandMessages from "../../../../../../brand/messages.en.json";
import { useNodeWebCrypto } from "../webcrypto.spec-util";

import { KeykeeperKeyChangeCodeDialogComponent } from "./key-change-code-dialog.component";
import {
  keyChangeAsksForCode,
  KeykeeperKeyChangeRecovery,
  KeykeeperKeyChangeStoppedError,
} from "./key-change-recovery.service";

useNodeWebCrypto();

const MESSAGES = brandMessages as unknown as Record<string, { message: string }>;
const translate = (key: string) => MESSAGES[key]?.message ?? key;

const USER_ID = "4b8b6c2e-6a5f-4f0b-9a57-0c0b5f2f7a11" as UserId;
const USER = { id: USER_ID, email: "ana@example.test" } as Account;
const NEW_KEY_BYTES = new Uint8Array(64).fill(41);
const OLD_KEY_BYTES = new Uint8Array(64).fill(7);
const CHALLENGE = Utils.fromBufferToB64(new Uint8Array(32).fill(5));

describe("what a key change carries for getting back in", () => {
  let service: KeykeeperKeyChangeRecovery;
  let calls: string[];
  let profile: Record<string, unknown>;
  let challengeAnswer: unknown;
  let send: jest.Mock;

  const newUserKey = () => new SymmetricCryptoKey(NEW_KEY_BYTES) as UserKey;

  beforeEach(() => {
    calls = [];
    profile = { keykeeperRecoveryCode: true, keykeeperStrict: false };
    challengeAnswer = { challenge: CHALLENGE, object: "keykeeperChallenge" };
    send = jest.fn(async (method: string, path: string) => {
      calls.push(`${method} ${path}`);
      if (path === "/accounts/profile") {
        return profile;
      }
      if (path === "/config") {
        return { keykeeper: { sendsEmail: false, newDeviceCheck: true } };
      }
      if (path === "/keykeeper/user-key-signing-key/challenge") {
        return challengeAnswer;
      }
      throw new Error(`unexpected ${method} ${path}`);
    });
    TestBed.configureTestingModule({
      providers: [
        { provide: ApiService, useValue: { send } },
        { provide: DialogService, useValue: {} },
        { provide: I18nService, useValue: { t: translate } },
      ],
    });
    service = TestBed.inject(KeykeeperKeyChangeRecovery);
  });

  afterEach(() => {
    jest.restoreAllMocks();
    TestBed.resetTestingModule();
  });

  /** The sheet, closing with a code for whatever key it was given. */
  function sheetSaves() {
    return jest
      .spyOn(KeykeeperKeyChangeCodeDialogComponent, "open")
      .mockImplementation(async (_dialogs, data) => {
        calls.push("sheet");
        return { userKey: data.userKey, proofHash: "new-proof-hash", wrap: "2.new|code|wrap" };
      });
  }

  async function checksAsTheNewKeysRegistration(sent: {
    signingKey: string;
    challenge: string;
    signature: string;
  }) {
    const { publicKey } = await userKeySigningKey(NEW_KEY_BYTES, USER_ID);
    expect(sent.signingKey).toBe(Utils.fromBufferToB64(publicKey));
    expect(sent.challenge).toBe(CHALLENGE);
    const challengeBytes = Utils.fromB64ToArray(CHALLENGE);
    await expect(
      userKeyProofChecks(
        publicKey,
        "register",
        USER_ID,
        challengeBytes,
        await registerHash(publicKey),
        sent.signature,
      ),
    ).resolves.toBe(true);
    // Not the old key's: the signature is by the key being saved.
    const old = await userKeySigningKey(OLD_KEY_BYTES, USER_ID);
    await expect(
      userKeyProofChecks(
        old.publicKey,
        "register",
        USER_ID,
        challengeBytes,
        await registerHash(old.publicKey),
        sent.signature,
      ),
    ).resolves.toBe(false);
  }

  it("shows the new code's sheet for the new user key, then sends its proof hash and wrap with the new signing key", async () => {
    const sheet = sheetSaves();

    const sent = await service.forNewKey(USER, newUserKey());

    expect(sheet).toHaveBeenCalledTimes(1);
    const shown = sheet.mock.calls[0][1];
    expect(shown.email).toBe("ana@example.test");
    expect(shown.sendsEmail).toBe(false);
    expect(shown.userKey.toEncoded()).toEqual(NEW_KEY_BYTES);
    expect(sent.recoveryCodeProofHash).toBe("new-proof-hash");
    expect(sent.recoveryCodeWrap).toBe("2.new|code|wrap");
    await checksAsTheNewKeysRegistration(sent);
    // The challenge is asked for only once the sheet is saved: it lasts 5 minutes.
    expect(calls).toEqual([
      "GET /accounts/profile",
      "GET /config",
      "sheet",
      "POST /keykeeper/user-key-signing-key/challenge",
    ]);
  });

  it("registers the key the next unlock derives, so its check finds it the same", async () => {
    sheetSaves();
    const sent = await service.forNewKey(USER, newUserKey());

    // The next unlock with the master password, on the new user key, reads the stored key back.
    const profileSend = jest.fn(async () => ({ keykeeperSigningKey: sent.signingKey }));
    const check = new KeykeeperSigningKeyCheck(
      { send: profileSend } as unknown as ApiService,
      { userKey$: () => of(newUserKey()) } as never,
      {} as never,
      {} as never,
      { warning: jest.fn() } as never,
    );
    await expect(check.check(USER_ID, "the master password")).resolves.toBe("same");
    expect(profileSend).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["the code turned off", { keykeeperRecoveryCode: false, keykeeperStrict: false }],
    ["Strict on", { keykeeperRecoveryCode: false, keykeeperStrict: true }],
    [
      "Strict on, even if a code were listed",
      { keykeeperRecoveryCode: true, keykeeperStrict: true },
    ],
  ])("with %s, asks nothing and sends no code, only the new signing key", async (_, says) => {
    profile = says;
    const sheet = sheetSaves();

    const sent = await service.forNewKey(USER, newUserKey());

    expect(sheet).not.toHaveBeenCalled();
    expect(sent).not.toHaveProperty("recoveryCodeProofHash");
    expect(sent).not.toHaveProperty("recoveryCodeWrap");
    await checksAsTheNewKeysRegistration(sent);
  });

  it("stops when the sheet is closed, before asking for a challenge", async () => {
    jest.spyOn(KeykeeperKeyChangeCodeDialogComponent, "open").mockResolvedValue(null);

    const stopped = service.forNewKey(USER, newUserKey());

    await expect(stopped).rejects.toBeInstanceOf(KeykeeperKeyChangeStoppedError);
    await expect(stopped).rejects.toThrow(
      "Your encryption key wasn't changed, because the new recovery code wasn't saved.",
    );
    expect(calls).not.toContain("POST /keykeeper/user-key-signing-key/challenge");
  });

  it("stops when the sheet's code doesn't wrap the new key", async () => {
    jest.spyOn(KeykeeperKeyChangeCodeDialogComponent, "open").mockResolvedValue({
      userKey: new SymmetricCryptoKey(OLD_KEY_BYTES) as UserKey,
      proofHash: "hash",
      wrap: "2.a|b|c",
    });
    await expect(service.forNewKey(USER, newUserKey())).rejects.toThrow(
      "The new recovery code doesn't wrap the new encryption key.",
    );
  });

  it.each([
    ["no challenge", {}],
    ["a challenge that isn't 32 bytes", { challenge: Utils.fromBufferToB64(new Uint8Array(16)) }],
    ["base64url", { challenge: "-_" + CHALLENGE.slice(2) }],
  ])("refuses %s, with nothing sent", async (_, answer) => {
    profile = { keykeeperRecoveryCode: false, keykeeperStrict: false };
    challengeAnswer = answer;
    await expect(service.forNewKey(USER, newUserKey())).rejects.toThrow(
      "The server didn't answer as expected, so your encryption key wasn't changed. Try again.",
    );
  });

  it("says the new sheet wasn't saved and the old one still works when the challenge fails after the sheet", async () => {
    sheetSaves();
    challengeAnswer = {};

    const stopped = service.forNewKey(USER, newUserKey());

    await expect(stopped).rejects.toBeInstanceOf(KeykeeperNewSheetNotSavedError);
    await expect(stopped).rejects.toThrow(
      "The server didn't answer as expected, so your encryption key wasn't changed. Try again. " +
        "The recovery code you just wrote down wasn't saved. Your old sheet still works: keep it.",
    );
  });

  it("says nothing of sheets when the challenge fails and no sheet was shown", async () => {
    profile = { keykeeperRecoveryCode: false, keykeeperStrict: false };
    challengeAnswer = {};

    const stopped = service.forNewKey(USER, newUserKey());

    await expect(stopped).rejects.not.toBeInstanceOf(KeykeeperNewSheetNotSavedError);
    await expect(stopped).rejects.toThrow(
      "The server didn't answer as expected, so your encryption key wasn't changed. Try again.",
    );
  });

  describe("a key change refused or unanswered after the sheet", () => {
    const withCode = {
      recoveryCodeProofHash: "new-proof-hash",
      recoveryCodeWrap: "2.new|code|wrap",
      signingKey: "key",
      challenge: CHALLENGE,
      signature: "sig",
    };

    it("says the new sheet wasn't saved and the old one still works after a refusal", () => {
      const message = "The signature over the new key isn't right.";
      const refused = new ErrorResponse(
        { message, errorModel: { message, object: "error" }, object: "error" },
        400,
      );

      const thrown = service.sendFailed(withCode, refused);

      expect(thrown).toBeInstanceOf(KeykeeperNewSheetNotSavedError);
      expect((thrown as Error).message).toBe(
        "The signature over the new key isn't right. The recovery code you just wrote down wasn't saved. Your old sheet still works: keep it.",
      );
      expect((thrown as KeykeeperNewSheetNotSavedError).reason).toBe(refused);
    });

    it("says to keep both sheets when the server didn't answer", () => {
      const thrown = service.sendFailed(withCode, new TypeError("Failed to fetch"));

      expect((thrown as Error).message).toBe(
        "Couldn't reach the server. Check your internet connection, then try again. " +
          "The server didn't answer, so we can't tell whether the recovery code you just wrote down was saved. Keep it and your old sheet.",
      );
    });

    it("leaves the error as it was when no sheet was shown", () => {
      const offline = new TypeError("Failed to fetch");
      const noCode = {
        signingKey: withCode.signingKey,
        challenge: withCode.challenge,
        signature: withCode.signature,
      };

      expect(service.sendFailed(noCode, offline)).toBe(offline);
      expect(service.sendFailed(undefined, offline)).toBe(offline);
    });
  });

  it("stops when the profile can't be read, rather than letting the old code go unreplaced", async () => {
    send.mockRejectedValueOnce(new Error("offline"));
    await expect(service.forNewKey(USER, newUserKey())).rejects.toThrow("offline");
  });

  it("reads the profile's flags in either casing", () => {
    expect(keyChangeAsksForCode({ KeykeeperRecoveryCode: true, KeykeeperStrict: false })).toBe(
      true,
    );
    expect(keyChangeAsksForCode({ keykeeperRecoveryCode: true })).toBe(true);
    expect(keyChangeAsksForCode({})).toBe(false);
    expect(() => keyChangeAsksForCode(null)).toThrow("The server didn't return a profile.");
  });
});
