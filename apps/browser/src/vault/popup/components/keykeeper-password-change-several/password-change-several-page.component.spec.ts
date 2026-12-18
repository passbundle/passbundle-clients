import { TestBed } from "@angular/core/testing";
import { ActivatedRoute, convertToParamMap } from "@angular/router";
import { mock, MockProxy } from "jest-mock-extended";
import { of } from "rxjs";

import { CollectionService } from "@bitwarden/admin-console/common";
import { AuditService } from "@bitwarden/common/abstractions/audit.service";
import { OrganizationService } from "@bitwarden/common/admin-console/abstractions/organization/organization.service.abstraction";
import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { LogService } from "@bitwarden/common/platform/abstractions/log.service";
import { PasswordStrengthServiceAbstraction } from "@bitwarden/common/tools/password-strength";
import { CipherService } from "@bitwarden/common/vault/abstractions/cipher.service";
import { FolderService } from "@bitwarden/common/vault/abstractions/folder/folder.service.abstraction";
import { CipherType } from "@bitwarden/common/vault/enums";
import { CipherView } from "@bitwarden/common/vault/models/view/cipher.view";
import { LoginUriView } from "@bitwarden/common/vault/models/view/login-uri.view";
import { LoginView } from "@bitwarden/common/vault/models/view/login.view";
import { ToastService } from "@bitwarden/components";
import { PasswordRepromptService } from "@bitwarden/vault";

import {
  BatchState,
  PASSWORD_CHANGE_BATCH,
  PASSWORD_CHANGE_BATCH_START,
  PASSWORD_CHANGE_WALK,
} from "../../../../autofill/keykeeper/password-change/password-change-messages";
import { BrowserApi } from "../../../../platform/browser/browser-api";
import BrowserPopupUtils from "../../../../platform/browser/browser-popup-utils";

import { KeykeeperPasswordChangeSeveralPageComponent } from "./password-change-several-page.component";

function login(id: string, password: string, more: Partial<CipherView> = {}): CipherView {
  const item = new CipherView();
  item.id = id;
  item.name = `Login ${id}`;
  item.type = CipherType.Login;
  item.edit = true;
  item.viewPassword = true;
  item.login = new LoginView();
  item.login.password = password;
  const website = new LoginUriView();
  website.uri = `https://${id}.example.test/login`;
  item.login.uris = [website];
  return Object.assign(item, more);
}

describe("KeykeeperPasswordChangeSeveralPageComponent", () => {
  let page: KeykeeperPasswordChangeSeveralPageComponent;
  let ciphers: CipherView[];
  let batch: BatchState | null;
  let answers: Record<string, unknown>;
  let send: jest.SpyInstance;
  let reprompt: MockProxy<PasswordRepromptService>;
  let toastService: MockProxy<ToastService>;

  beforeEach(async () => {
    ciphers = [
      login("weak1", "123456"),
      login("weak2", "123456"),
      login("strong", "a long unique password 2026!"),
      login("readonly", "123456", { edit: false }),
    ];
    batch = null;
    answers = {};
    send = jest
      .spyOn(BrowserApi, "sendMessageWithResponse")
      .mockImplementation(async (command: string) => ({
        result:
          command === PASSWORD_CHANGE_BATCH
            ? batch
            : command === PASSWORD_CHANGE_WALK
              ? null
              : answers[command],
      }));
    jest.spyOn(BrowserApi, "closePopup").mockImplementation(() => {});
    jest.spyOn(BrowserPopupUtils, "inPopup").mockReturnValue(true);
    reprompt = mock<PasswordRepromptService>();
    reprompt.enabled.mockResolvedValue(true);
    reprompt.showPasswordPrompt.mockResolvedValue(true);
    toastService = mock<ToastService>();
    const cipherService = mock<CipherService>();
    cipherService.getAllDecrypted.mockImplementation(async () => ciphers);
    const strength = mock<PasswordStrengthServiceAbstraction>();
    strength.getPasswordStrength.mockImplementation(
      (password: string) => ({ score: password === "123456" ? 0 : 4 }) as never,
    );

    TestBed.configureTestingModule({
      providers: [
        { provide: AccountService, useValue: { activeAccount$: of({ id: "user-1" }) } },
        { provide: AuditService, useValue: mock<AuditService>() },
        { provide: CipherService, useValue: cipherService },
        { provide: CollectionService, useValue: { decryptedCollections$: () => of([]) } },
        { provide: FolderService, useValue: { folderViews$: () => of([]) } },
        { provide: I18nService, useValue: { t: (key: string) => key } },
        { provide: LogService, useValue: mock<LogService>() },
        { provide: OrganizationService, useValue: { organizations$: () => of([]) } },
        { provide: PasswordRepromptService, useValue: reprompt },
        { provide: PasswordStrengthServiceAbstraction, useValue: strength },
        {
          provide: ActivatedRoute,
          useValue: { snapshot: { queryParamMap: convertToParamMap({}) } },
        },
        { provide: ToastService, useValue: toastService },
      ],
    });
    page = TestBed.runInInjectionContext(() => new KeykeeperPasswordChangeSeveralPageComponent());
    await page.load();
  });

  afterEach(() => {
    page.ngOnDestroy();
    jest.restoreAllMocks();
  });

  it("offers no source but the ones there are, and ticks nothing until one is picked: never everything", () => {
    expect(page["sources"]()).toEqual(["weak", "reused", "exposed", "folder", "pick"]);
    expect(page["source"]()).toBeNull();
    expect(page["ticked"]().size).toBe(0);
  });

  it("picks a source: only logins the person may change, ticked; picking one by one ticks nothing", async () => {
    await page["pickSource"]("weak");
    expect(page["offered"]().map((c) => c.id)).toEqual(["weak1", "weak2"]);
    expect([...page["ticked"]()]).toEqual(["weak1", "weak2"]);
    expect(page["counts"]()).toMatchObject({ total: 2, unknown: 2 });

    await page["pickSource"]("pick");
    expect(page["offered"]().map((c) => c.id)).toEqual(["weak1", "weak2", "strong"]);
    expect(page["ticked"]().size).toBe(0);
    page["toggle"]("strong");
    expect([...page["ticked"]()]).toEqual(["strong"]);
  });

  it("asks for the master password every time before starting, then the background starts the batch", async () => {
    await page["pickSource"]("weak");
    reprompt.showPasswordPrompt.mockResolvedValueOnce(false);
    await page["start"]();
    expect(send).not.toHaveBeenCalledWith(PASSWORD_CHANGE_BATCH_START, expect.anything());

    answers[PASSWORD_CHANGE_BATCH_START] = { started: true };
    await page["start"]();
    expect(reprompt.showPasswordPrompt).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenCalledWith(PASSWORD_CHANGE_BATCH_START, {
      ids: ["weak1", "weak2"],
      verified: true,
    });
    expect(BrowserApi.closePopup).toHaveBeenCalled();
  });

  it("starts nothing for an account without a master password", async () => {
    reprompt.enabled.mockResolvedValue(false);
    await page["pickSource"]("weak");
    await page["start"]();
    expect(reprompt.showPasswordPrompt).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalledWith(PASSWORD_CHANGE_BATCH_START, expect.anything());
    expect(toastService.showToast).toHaveBeenCalledWith(
      expect.objectContaining({ message: "keykeeperChangeSeveralNoMasterPassword" }),
    );
  });

  it("says why a batch didn't start", async () => {
    await page["pickSource"]("weak");
    answers[PASSWORD_CHANGE_BATCH_START] = { started: false, reason: "running" };
    await page["start"]();
    expect(toastService.showToast).toHaveBeenCalledWith(
      expect.objectContaining({ message: "keykeeperPasswordChangeNotStartedRunning" }),
    );
  });

  it("shows the batch: totals, and what waits for the person grouped by what they have to do", async () => {
    batch = {
      rows: [
        { cipherId: "weak1", result: "waiting", reason: "keykeeperChangeSeveralNeedCaptcha" },
        { cipherId: "weak2", result: "changed", reason: null },
        { cipherId: "strong", result: "waiting", reason: "keykeeperChangeSeveralNeedCaptcha" },
      ],
      done: true,
      stopped: false,
    };
    await page.refresh();
    expect(page["batchTotals"]()).toMatchObject({ waiting: 2, changed: 1 });
    expect(page["waiting"]()).toEqual([
      { need: "keykeeperChangeSeveralNeedCaptcha", ids: ["weak1", "strong"] },
    ]);
    expect(page["nameOf"]("weak1")).toBe("Login weak1");
  });
});
