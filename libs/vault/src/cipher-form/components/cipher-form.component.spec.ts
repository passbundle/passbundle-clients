import { ChangeDetectorRef } from "@angular/core";
import { ComponentFixture, TestBed } from "@angular/core/testing";
import { ReactiveFormsModule } from "@angular/forms";
import { mock } from "jest-mock-extended";
import { EmptyError, Observable, of } from "rxjs";

import { ViewCacheService } from "@bitwarden/angular/platform/view-cache";
import { OrganizationService } from "@bitwarden/common/admin-console/abstractions/organization/organization.service.abstraction";
import { Account, AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { ErrorResponse } from "@bitwarden/common/models/response/error.response";
import { ConfigService } from "@bitwarden/common/platform/abstractions/config/config.service";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { CipherArchiveService } from "@bitwarden/common/vault/abstractions/cipher-archive.service";
import { FieldType } from "@bitwarden/common/vault/enums";
import { Cipher } from "@bitwarden/common/vault/models/domain/cipher";
import { AttachmentView } from "@bitwarden/common/vault/models/view/attachment.view";
import { CipherView } from "@bitwarden/common/vault/models/view/cipher.view";
import { Fido2CredentialView } from "@bitwarden/common/vault/models/view/fido2-credential.view";
import { FieldView } from "@bitwarden/common/vault/models/view/field.view";
import { PasswordHistoryView } from "@bitwarden/common/vault/models/view/password-history.view";
import { ToastService } from "@bitwarden/components";

import { CipherFormConfig } from "../abstractions/cipher-form-config.service";
import { CipherFormService } from "../abstractions/cipher-form.service";
import { CipherFormCacheService } from "../services/default-cipher-form-cache.service";

import { CipherFormComponent } from "./cipher-form.component";

describe("CipherFormComponent", () => {
  let component: CipherFormComponent;
  let fixture: ComponentFixture<CipherFormComponent>;

  const decryptCipher = jest.fn().mockResolvedValue(new CipherView());

  const mockAccountService = mock<AccountService>();
  const mockCipherArchiveService = mock<CipherArchiveService>();
  const mockAddEditFormService = { saveCipher: jest.fn(), decryptCipher };
  const organizationService = mock<OrganizationService>();

  beforeEach(async () => {
    decryptCipher.mockClear();

    await TestBed.configureTestingModule({
      imports: [CipherFormComponent, ReactiveFormsModule],
      providers: [
        { provide: ChangeDetectorRef, useValue: {} },
        { provide: I18nService, useValue: { t: (key: string) => key } },
        { provide: ToastService, useValue: { showToast: jest.fn() } },
        { provide: CipherFormService, useValue: mockAddEditFormService },
        {
          provide: CipherFormCacheService,
          useValue: { init: jest.fn(), getCachedCipherView: jest.fn(), clearCache: jest.fn() },
        },
        {
          provide: ViewCacheService,
          useValue: {
            signal: jest.fn(() => {
              const signalFn = (): any => null;
              signalFn.set = jest.fn();
              return signalFn;
            }),
          },
        },
        { provide: ConfigService, useValue: mock<ConfigService>() },
        { provide: AccountService, useValue: mockAccountService },
        { provide: OrganizationService, useValue: organizationService },
        { provide: CipherArchiveService, useValue: mockCipherArchiveService },
      ],
    }).compileComponents();
  });

  beforeEach(() => {
    fixture = TestBed.createComponent(CipherFormComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it("should create the component", () => {
    expect(component).toBeTruthy();
  });

  describe("submit", () => {
    beforeEach(() => {
      component.config = {
        mode: "edit",
        organizationDataOwnershipDisabled: true,
      } as CipherFormConfig;

      component["updatedCipherView"] = new CipherView();
      component["updatedCipherView"].archivedDate = new Date();
    });

    it("should remove archivedDate when user cannot archive and cipher is archived", async () => {
      mockAccountService.activeAccount$ = of({ id: "user-id" }) as Observable<Account | null>;
      mockCipherArchiveService.userCanArchive$.mockReturnValue(of(false));
      mockAddEditFormService.saveCipher = jest.fn().mockResolvedValue(new CipherView());

      const originalArchivedDate = component["updatedCipherView"]?.archivedDate;
      expect(originalArchivedDate).not.toBeNull();

      await component.submit();

      expect(component["updatedCipherView"]?.archivedDate).toBeNull();
      expect(mockCipherArchiveService.userCanArchive$).toHaveBeenCalledWith("user-id");
    });

    it("shows an error toast and aborts when the policy applies but there are no eligible orgs", async () => {
      component.config = {
        mode: "add",
        organizationDataOwnershipDisabled: false,
        organizations: [],
      } as unknown as CipherFormConfig;

      const toastService = TestBed.inject(ToastService);
      const showToast = jest.spyOn(toastService, "showToast");
      mockAddEditFormService.saveCipher = jest.fn();
      const cipherSavedSpy = jest.fn();
      component.cipherSaved.subscribe(cipherSavedSpy);

      await component.submit();

      expect(showToast).toHaveBeenCalledWith({
        variant: "error",
        message: "cannotSaveItemNoConfirmedOrgs",
      });
      expect(mockAddEditFormService.saveCipher).not.toHaveBeenCalled();
      expect(cipherSavedSpy).not.toHaveBeenCalled();
    });

    // Keykeeper: a save that got no answer says so in plain words, in the
    // web vault and the extension alike (DESIGN.md, "Errors in plain words").
    describe("with no answer from the server", () => {
      beforeEach(() => {
        mockAccountService.activeAccount$ = of({ id: "user-id" }) as Observable<Account | null>;
        mockCipherArchiveService.userCanArchive$.mockReturnValue(of(true));
      });

      it("says the server couldn't be reached, not 'Failed to fetch', and keeps the item open", async () => {
        const showToast = jest.spyOn(TestBed.inject(ToastService), "showToast");
        mockAddEditFormService.saveCipher = jest
          .fn()
          .mockRejectedValue(new TypeError("Failed to fetch"));
        const cipherSavedSpy = jest.fn();
        component.cipherSaved.subscribe(cipherSavedSpy);

        await expect(component.submit()).resolves.toBeUndefined();

        expect(showToast).toHaveBeenCalledWith({
          variant: "error",
          title: null,
          message: "Couldn't reach the server. Check your internet connection, then try again.",
        });
        expect(cipherSavedSpy).not.toHaveBeenCalled();
      });

      it("says the server took too long when the request timed out", async () => {
        const showToast = jest.spyOn(TestBed.inject(ToastService), "showToast");
        mockAddEditFormService.saveCipher = jest
          .fn()
          .mockRejectedValue(
            Object.assign(new Error("signal timed out"), { name: "TimeoutError" }),
          );

        await component.submit();

        expect(showToast).toHaveBeenCalledWith({
          variant: "error",
          title: null,
          message: "The server took too long to answer. Try again in a minute.",
        });
      });

      it("leaves the server's own answers to upstream's handling", async () => {
        const refused = new Error("The client copy of this cipher is out of date.");
        mockAddEditFormService.saveCipher = jest.fn().mockRejectedValue(refused);

        await expect(component.submit()).rejects.toBe(refused);
      });
    });
  });

  // Keykeeper: removed from the company, or no longer let to change the item,
  // while its form was open. What they typed stays there.
  describe("a shared item the company no longer lets them change", () => {
    const HARBOR = { id: "harbor", name: "Harbor Print Co" };
    const refusal = new ErrorResponse({ message: "Cipher is not write accessible" }, 400);
    let showToast: jest.SpyInstance;

    const saves = async (error: unknown, organizations: object[], organizationId?: string) => {
      organizationService.organizations$.mockReturnValue(of(organizations) as never);
      component.config = {
        mode: "edit",
        organizationDataOwnershipDisabled: true,
        organizations: [HARBOR],
        originalCipher: { organizationId },
      } as unknown as CipherFormConfig;
      component["updatedCipherView"] = Object.assign(new CipherView(), { organizationId });
      mockAddEditFormService.saveCipher = jest.fn().mockRejectedValue(error);
      await component.submit();
    };

    beforeEach(() => {
      mockAccountService.activeAccount$ = of({ id: "user-id" }) as Observable<Account | null>;
      mockCipherArchiveService.userCanArchive$.mockReturnValue(of(true));
      const translated = TestBed.inject(I18nService);
      jest
        .spyOn(translated, "t")
        .mockImplementation((key, ...values) => [key, ...values].join(" "));
      showToast = jest.spyOn(TestBed.inject(ToastService), "showToast");
    });

    it("says they're no longer in it, whatever the save stopped at", async () => {
      for (const error of [new EmptyError(), refusal]) {
        showToast.mockClear();
        await saves(error, [{ id: "another" }], HARBOR.id);
        expect(showToast).toHaveBeenCalledWith({
          variant: "error",
          title: null,
          message: "keykeeperNotSavedNotInOrganization Harbor Print Co",
        });
      }
    });

    it("says they can't change it, when they're still in it and the server refuses", async () => {
      await saves(refusal, [HARBOR], HARBOR.id);
      expect(showToast).toHaveBeenCalledWith({
        variant: "error",
        title: null,
        message: "keykeeperNotSavedCannotChange Harbor Print Co",
      });
    });

    it("says nothing it doesn't know: other errors, and items of their own", async () => {
      await expect(saves(new EmptyError(), [HARBOR], HARBOR.id)).rejects.toBeInstanceOf(EmptyError);
      await expect(saves(refusal, [])).rejects.toBe(refusal);
      expect(showToast).not.toHaveBeenCalled();
    });
  });

  describe("website", () => {
    it("should return null if updatedCipherView is null", () => {
      component["updatedCipherView"] = null as any;
      expect(component.website).toBeNull();
    });

    it("should return null if updatedCipherView.login is undefined", () => {
      component["updatedCipherView"] = new CipherView();
      component["updatedCipherView"].login = undefined as any;
      expect(component.website).toBeNull();
    });

    it("should return null if updatedCipherView.login is null", () => {
      component["updatedCipherView"] = new CipherView();
      component["updatedCipherView"].login = null as any;
      expect(component.website).toBeNull();
    });

    it("should return null if updatedCipherView.login.uris is undefined", () => {
      component["updatedCipherView"] = new CipherView();
      component["updatedCipherView"].login = { uris: undefined } as any;
      expect(component.website).toBeNull();
    });

    it("should return null if updatedCipherView.login.uris is null", () => {
      component["updatedCipherView"] = new CipherView();
      component["updatedCipherView"].login = { uris: null } as any;
      expect(component.website).toBeNull();
    });

    it("should return null if updatedCipherView.login.uris is an empty array", () => {
      component["updatedCipherView"] = new CipherView();
      component["updatedCipherView"].login = { uris: [] } as any;
      expect(component.website).toBeNull();
    });

    it("should return updatedCipherView if login.uris contains at least one URI", () => {
      component["updatedCipherView"] = new CipherView();
      component["updatedCipherView"].login = { uris: [{ uri: "https://example.com" }] } as any;
      expect(component.website).toEqual("https://example.com");
    });
  });

  describe("clone", () => {
    const cipherView = new CipherView();
    cipherView.id = "test-id";
    cipherView.key = "existingCipherKey" as any;
    cipherView.login.fido2Credentials = [new Fido2CredentialView()];
    cipherView.attachments = [new AttachmentView()];

    beforeEach(() => {
      component.config = {
        mode: "clone",
        originalCipher: new Cipher(),
      } as CipherFormConfig;

      decryptCipher.mockResolvedValue(cipherView);
    });

    it("clears id on updatedCipherView", async () => {
      await component.ngOnInit();

      expect(component["updatedCipherView"]?.id).toBeNull();
    });

    it("clears key on updatedCipherView so a new cipher key is generated", async () => {
      await component.ngOnInit();

      expect(component["updatedCipherView"]?.key).toBeUndefined();
    });

    it("clears fido2Credentials on updatedCipherView", async () => {
      await component.ngOnInit();

      expect(component["updatedCipherView"]?.login.fido2Credentials).toBeNull();
    });

    it("clears attachments on updatedCipherView", async () => {
      await component.ngOnInit();

      expect(component["updatedCipherView"]?.attachments).toEqual([]);
    });

    it("Keykeeper: leaves out every secret the source hides from the person", async () => {
      const hiddenSource = () => {
        const view = new CipherView();
        view.id = "test-id";
        view.viewPassword = false;
        view.login.password = "hidden-password";
        view.login.totp = "JBSWY3DPEHPK3PXP";
        const field = new FieldView();
        field.name = "PIN";
        field.value = "4421";
        field.type = FieldType.Hidden;
        const text = new FieldView();
        text.name = "Site";
        text.value = "Main office";
        text.type = FieldType.Text;
        view.fields = [field, text];
        const old = new PasswordHistoryView();
        old.password = "older-password";
        view.passwordHistory = [old];
        return view;
      };
      decryptCipher.mockImplementation(async () => hiddenSource());

      await component.ngOnInit();

      const copy = component["updatedCipherView"]!;
      expect(copy.login.password).toBeUndefined();
      expect(copy.login.totp).toBeUndefined();
      // Built up from the plain values: the hidden field isn't there at all.
      expect(copy.fields.map((f) => f.name)).toEqual(["Site"]);
      expect(copy.passwordHistory).toEqual([]);
      decryptCipher.mockResolvedValue(cipherView);
    });

    it("does not clear archiveDate on updatedCipherView", async () => {
      cipherView.archivedDate = new Date();
      decryptCipher.mockResolvedValue(cipherView);

      await component.ngOnInit();

      expect(component["updatedCipherView"]?.archivedDate).toBe(cipherView.archivedDate);
    });
  });

  describe("enableFormFields", () => {
    beforeEach(() => {
      // disable the form so enabling occurs
      component.disableFormFields();
    });

    it("only enables the form when it is disabled", () => {
      jest.spyOn(component["cipherForm"], "enable");
      component.enableFormFields();

      expect(component["cipherForm"].enable).toHaveBeenCalled();

      component.enableFormFields();
      component.enableFormFields();

      // enable is only called once
      expect(component["cipherForm"].enable).toHaveBeenCalledTimes(1);
    });

    it("emits formStatusChange$", (done) => {
      component.formStatusChange$.subscribe((status) => {
        expect(status).toBe("enabled");
        done();
      });

      component.enableFormFields();
    });
  });
});
