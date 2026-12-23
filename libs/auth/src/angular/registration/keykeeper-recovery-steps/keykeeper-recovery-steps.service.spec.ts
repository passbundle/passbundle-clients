import { TestBed } from "@angular/core/testing";
import { mock, MockProxy } from "jest-mock-extended";
import { BehaviorSubject } from "rxjs";

import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { ClientType } from "@bitwarden/common/enums";
import { MasterPasswordSalt } from "@bitwarden/common/key-management/master-password/types/master-password.types";
import {
  Environment,
  EnvironmentService,
} from "@bitwarden/common/platform/abstractions/environment.service";
import { PlatformUtilsService } from "@bitwarden/common/platform/abstractions/platform-utils.service";
import { MasterKey, UserKey } from "@bitwarden/common/types/key";
import {
  openRecoveryWrap,
  recoveryCodeSecrets,
  recoveryProofHash,
} from "@bitwarden/key-management";
// eslint-disable-next-line no-restricted-imports
import {
  DEFAULT_KDF_CONFIG,
  EncString,
  LegacyCompatKeyService,
  SymmetricCryptoKey,
} from "@bitwarden/legacy-crypto";

import { PasswordInputResult } from "../../input-password/password-input-result";

import {
  formatRecoverySheetDate,
  KeykeeperRecoveryStepsService,
  pickRecoveryCheckPositions,
  printableRecoverySheet,
  readSingleRecoveryWord,
  RECOVERY_CODE_CLIPBOARD_CLEAR_MS,
} from "./keykeeper-recovery-steps.service";

describe("KeykeeperRecoveryStepsService", () => {
  let service: KeykeeperRecoveryStepsService;
  let apiService: MockProxy<ApiService>;
  let legacyCompatKeyService: MockProxy<LegacyCompatKeyService>;
  let platformUtilsService: MockProxy<PlatformUtilsService>;
  let environment$: BehaviorSubject<Environment>;

  const passwordInputResult: PasswordInputResult = {
    newPassword: "seven owls hum softly at dawn",
    salt: "ana@example.test" as MasterPasswordSalt,
    kdfConfig: DEFAULT_KDF_CONFIG,
    newPasswordHint: "",
  };

  beforeEach(() => {
    apiService = mock<ApiService>();
    legacyCompatKeyService = mock<LegacyCompatKeyService>();
    platformUtilsService = mock<PlatformUtilsService>();
    environment$ = new BehaviorSubject({
      getWebVaultUrl: () => "https://vault.example.test",
    } as unknown as Environment);

    TestBed.configureTestingModule({
      providers: [
        KeykeeperRecoveryStepsService,
        { provide: ApiService, useValue: apiService },
        { provide: LegacyCompatKeyService, useValue: legacyCompatKeyService },
        { provide: PlatformUtilsService, useValue: platformUtilsService },
        { provide: EnvironmentService, useValue: { environment$ } },
      ],
    });
    service = TestBed.inject(KeykeeperRecoveryStepsService);
  });

  afterEach(() => {
    jest.useRealTimers();
    TestBed.resetTestingModule();
  });

  describe("fetchSendsEmail()", () => {
    it("asks GET /api/config unauthenticated and returns false when keykeeper.sendsEmail is false", async () => {
      apiService.send.mockResolvedValue({ keykeeper: { sendsEmail: false } });

      await expect(service.fetchSendsEmail()).resolves.toBe(false);
      expect(apiService.send).toHaveBeenCalledWith("GET", "/config", null, false, true);
    });

    it("returns true when keykeeper.sendsEmail is true, omitted, or when the request fails", async () => {
      apiService.send.mockResolvedValueOnce({ keykeeper: { sendsEmail: true } });
      await expect(service.fetchSendsEmail()).resolves.toBe(true);

      apiService.send.mockResolvedValueOnce({ object: "config" });
      await expect(service.fetchSendsEmail()).resolves.toBe(true);

      apiService.send.mockRejectedValueOnce(new Error("offline"));
      await expect(service.fetchSendsEmail()).resolves.toBe(true);
    });
  });

  describe("prepareRecoveryCode() and discardPreparedCode()", () => {
    it("makes the user key, wraps it in a 12-word code that opens back to that user key, and discards both", async () => {
      const masterKey = new SymmetricCryptoKey(new Uint8Array(32).fill(3)) as MasterKey;
      const userKeyBytes = new Uint8Array(64);
      for (let i = 0; i < 64; i++) {
        userKeyBytes[i] = i + 1;
      }
      const userKey = new SymmetricCryptoKey(userKeyBytes) as UserKey;
      const encryptedUserKey = new EncString("2.iv==|ct==|mac==");
      legacyCompatKeyService.makeMasterKey.mockResolvedValue(masterKey);
      legacyCompatKeyService.makeUserKey.mockResolvedValue([userKey, encryptedUserKey]);

      const prepared = await service.prepareRecoveryCode(passwordInputResult);

      expect(prepared.words).toHaveLength(12);
      expect(prepared.code).toBe(prepared.words.join(" "));
      expect(prepared.serverAddress).toBe("https://vault.example.test");
      expect(prepared.userKey).toBe(userKey);
      expect(prepared.encryptedUserKey).toBe(encryptedUserKey);
      expect(service.getPreparedCode()).toBe(prepared);

      const secrets = await recoveryCodeSecrets(prepared.code);
      await expect(recoveryProofHash(secrets.proof)).resolves.toBe(prepared.proofHash);
      const opened = await openRecoveryWrap(prepared.wrap, secrets.wrapKey);
      expect("userKey" in opened && opened.userKey).toEqual(userKeyBytes);

      service.discardPreparedCode();
      expect(service.getPreparedCode()).toBeNull();
    });

    // Keykeeper: the end of a recovery (DESIGN.md, "The recovery code (D47.1)",
    // "Using it", step 8) keeps the user key it opened.
    it("wraps a user key that's already made, makes none of its own, and holds nothing", async () => {
      const userKeyBytes = new Uint8Array(64).fill(9);
      const userKey = new SymmetricCryptoKey(userKeyBytes) as UserKey;

      const sheet = await service.prepareRecoveryCodeFor(userKey);

      expect(sheet.userKey).toBe(userKey);
      expect(sheet.words).toHaveLength(12);
      expect(sheet.serverAddress).toBe("https://vault.example.test");
      expect("encryptedUserKey" in sheet).toBe(false);
      expect(legacyCompatKeyService.makeMasterKey).not.toHaveBeenCalled();
      expect(legacyCompatKeyService.makeUserKey).not.toHaveBeenCalled();
      expect(service.getPreparedCode()).toBeNull();

      const secrets = await recoveryCodeSecrets(sheet.code);
      await expect(recoveryProofHash(secrets.proof)).resolves.toBe(sheet.proofHash);
      const opened = await openRecoveryWrap(sheet.wrap, secrets.wrapKey);
      expect("userKey" in opened && opened.userKey).toEqual(userKeyBytes);
    });
  });

  describe("pickRecoveryCheckPositions()", () => {
    it("picks two different positions from 1 to 12 in ascending order, and picks new ones on retry", () => {
      let previous: [number, number] | null = null;
      for (let i = 0; i < 30; i++) {
        const pair = pickRecoveryCheckPositions(previous);
        expect(pair[0]).toBeGreaterThanOrEqual(1);
        expect(pair[1]).toBeLessThanOrEqual(12);
        expect(pair[0]).toBeLessThan(pair[1]);
        if (previous != null) {
          expect(pair).not.toEqual(previous);
        }
        previous = pair;
      }
    });
  });

  describe("readSingleRecoveryWord() and verifyWords()", () => {
    const words = [
      "abacus",
      "banana",
      "felt-tip",
      "gentle",
      "harbor",
      "island",
      "jungle",
      "kernel",
      "lantern",
      "meadow",
      "nectar",
      "yo-yo",
    ];

    it("trims, lowercases A to Z, keeps hyphenated list words, and refuses non-ASCII or two words", () => {
      expect(readSingleRecoveryWord("  FELT-TIP ")).toBe("felt-tip");
      expect(readSingleRecoveryWord("3. Banana")).toBe("banana");
      expect(readSingleRecoveryWord("\u00a0banana")).toBeNull();
      expect(readSingleRecoveryWord("banana gentle")).toBeNull();
      expect(readSingleRecoveryWord("")).toBeNull();

      expect(service.verifyWords(words, [3, 12], "  Felt-Tip ", "YO-YO")).toBe(true);
      expect(service.verifyWords(words, [3, 12], "felt-tip", "wrong")).toBe(false);
    });
  });

  describe("copyRecoveryCode()", () => {
    it("copies with a 60-second clear option and clears the clipboard after 60 seconds", async () => {
      jest.useFakeTimers();
      const code =
        "abacus banana felt-tip gentle harbor island jungle kernel lantern meadow nectar yo-yo";
      platformUtilsService.readFromClipboard.mockResolvedValue(code);

      service.copyRecoveryCode(code);

      expect(platformUtilsService.copyToClipboard).toHaveBeenCalledTimes(1);
      expect(platformUtilsService.copyToClipboard).toHaveBeenCalledWith(
        code,
        expect.objectContaining({ clearMs: RECOVERY_CODE_CLIPBOARD_CLEAR_MS }),
      );

      jest.advanceTimersByTime(RECOVERY_CODE_CLIPBOARD_CLEAR_MS - 1);
      await Promise.resolve();
      expect(platformUtilsService.copyToClipboard).toHaveBeenCalledTimes(1);

      jest.advanceTimersByTime(1);
      await Promise.resolve();
      await Promise.resolve();
      expect(platformUtilsService.copyToClipboard).toHaveBeenLastCalledWith(
        "",
        expect.objectContaining({ clearing: true }),
      );
    });

    it("clears after 60 seconds where the clipboard can't be read", async () => {
      jest.useFakeTimers();
      const code =
        "abacus banana felt-tip gentle harbor island jungle kernel lantern meadow nectar yo-yo";
      platformUtilsService.readFromClipboard.mockRejectedValue(
        new Error("Cannot read from clipboard on web."),
      );

      service.copyRecoveryCode(code);
      jest.advanceTimersByTime(RECOVERY_CODE_CLIPBOARD_CLEAR_MS);
      await Promise.resolve();
      await Promise.resolve();

      expect(platformUtilsService.copyToClipboard).toHaveBeenLastCalledWith(
        "",
        expect.objectContaining({ clearing: true }),
      );
    });

    it("leaves newer clipboard contents alone when something else was copied before 60 seconds", async () => {
      jest.useFakeTimers();
      const code =
        "abacus banana felt-tip gentle harbor island jungle kernel lantern meadow nectar yo-yo";
      platformUtilsService.readFromClipboard.mockResolvedValue("something else");

      service.copyRecoveryCode(code);
      jest.advanceTimersByTime(RECOVERY_CODE_CLIPBOARD_CLEAR_MS);
      await Promise.resolve();
      await Promise.resolve();

      expect(platformUtilsService.copyToClipboard).toHaveBeenCalledTimes(1);
    });
  });

  // Review RW-R4: in the web vault a timer's clear never happens, so the
  // person's next action clears it instead.
  describe("copyRecoveryCode() and clearCopiedCode() in the web vault", () => {
    const code =
      "abacus banana felt-tip gentle harbor island jungle kernel lantern meadow nectar yo-yo";

    beforeEach(() => {
      platformUtilsService.getClientType.mockReturnValue(ClientType.Web);
    });

    it("copies with no 60-second clear, which can't happen there", () => {
      jest.useFakeTimers();

      service.copyRecoveryCode(code);
      jest.advanceTimersByTime(RECOVERY_CODE_CLIPBOARD_CLEAR_MS * 2);

      expect(service.copyClearsOnNextAction()).toBe(true);
      expect(platformUtilsService.copyToClipboard).toHaveBeenCalledTimes(1);
      expect(platformUtilsService.copyToClipboard).toHaveBeenCalledWith(code, {
        window: expect.anything(),
      });
      expect(platformUtilsService.readFromClipboard).not.toHaveBeenCalled();
    });

    it("clears with upstream's null character once, at the next action", () => {
      service.copyRecoveryCode(code);

      service.clearCopiedCode();
      service.clearCopiedCode();

      expect(platformUtilsService.copyToClipboard).toHaveBeenCalledTimes(2);
      expect(platformUtilsService.copyToClipboard).toHaveBeenLastCalledWith(
        "\u0000",
        expect.objectContaining({ clearing: true }),
      );
    });

    it("clears nothing when nothing was copied", () => {
      service.clearCopiedCode();

      expect(platformUtilsService.copyToClipboard).not.toHaveBeenCalled();
    });

    it("isn't how the extension clears", () => {
      platformUtilsService.getClientType.mockReturnValue(ClientType.Browser);

      expect(service.copyClearsOnNextAction()).toBe(false);
    });
  });

  describe("printableRecoverySheet() and printRecoverySheet()", () => {
    it("renders a standalone escaped sheet page and invokes the browser print dialog", () => {
      const words = [
        "abacus",
        "banana",
        "felt-tip",
        "gentle",
        "harbor",
        "island",
        "jungle",
        "kernel",
        "lantern",
        "meadow",
        "nectar",
        "yo-yo",
      ];
      const dateText = formatRecoverySheetDate(new Date("2026-12-22T12:00:00Z"));
      const sheet = {
        title: "PassBundle recovery code",
        words,
        accountLabel: "Account",
        email: "ana+<tag>@example.test",
        serverLabel: "Server",
        serverAddress: "https://vault.example.test",
        dateLabel: "Date",
        dateText,
        body: "With your email, this sheet can open your vault.",
      };

      const html = printableRecoverySheet(sheet);
      expect(html).toContain("<h1>PassBundle recovery code</h1>");
      expect(html).toContain("ana+&lt;tag&gt;@example.test");
      expect(html).not.toContain("<tag>");
      expect(html).toContain("1.</span> abacus");
      expect(html).toContain("6.</span> island");
      expect(html).toContain("7.</span> jungle");
      expect(html).toContain("12.</span> yo-yo");
      expect(html).toContain("https://vault.example.test");
      expect(html).toContain(dateText);

      const page = {
        document: {
          open: jest.fn(),
          write: jest.fn(),
          close: jest.fn(),
        },
        focus: jest.fn(),
        print: jest.fn(),
      };
      const win = { open: jest.fn().mockReturnValue(page) } as unknown as Window;

      service.printRecoverySheet(sheet, win);

      expect(win.open).toHaveBeenCalledWith("", "_blank");
      expect(page.document.write).toHaveBeenCalledWith(html);
      expect(page.print).toHaveBeenCalledTimes(1);
    });
  });
});
