import { ChangeDetectionStrategy, Component } from "@angular/core";
import { ComponentFixture, TestBed } from "@angular/core/testing";
import { ControlValueAccessor, NG_VALUE_ACCESSOR } from "@angular/forms";
import { provideRouter } from "@angular/router";
import { mock, MockProxy } from "jest-mock-extended";
import { BehaviorSubject, throwError } from "rxjs";

import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { UserVerificationService } from "@bitwarden/common/auth/abstractions/user-verification/user-verification.service.abstraction";
import { translate } from "@bitwarden/common/billing/keykeeper/plan-messages.spec-util";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { PlatformUtilsService } from "@bitwarden/common/platform/abstractions/platform-utils.service";
import { SyncService } from "@bitwarden/common/platform/sync";
import { mockAccountServiceWith } from "@bitwarden/common/spec";
import { UserId } from "@bitwarden/common/types/guid";
import { CipherService } from "@bitwarden/common/vault/abstractions/cipher.service";
import { DIALOG_DATA, DialogRef, ToastService } from "@bitwarden/components";

import { UserVerificationModule } from "../../auth/shared/components/user-verification";

import { PurgeVaultComponent } from "./purge-vault.component";

// jsdom has none, and the dialog watches its scrolling with one.
Object.defineProperty(window, "IntersectionObserver", {
  writable: true,
  configurable: true,
  value: jest.fn().mockImplementation(() => ({
    observe: jest.fn(),
    unobserve: jest.fn(),
    disconnect: jest.fn(),
  })),
});

const ORG = "22222222-2222-4222-8222-222222222222";

/** Stands in for the master password field. */
@Component({
  selector: "app-user-verification",
  template: "",
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [{ provide: NG_VALUE_ACCESSOR, useExisting: NoVerificationComponent, multi: true }],
})
class NoVerificationComponent implements ControlValueAccessor {
  writeValue() {}
  registerOnChange() {}
  registerOnTouched() {}
}

const item = (files: number, more: object = {}) => ({
  attachments: Array.from({ length: files }, () => ({})),
  ...more,
});

/** Keykeeper: the files that go with all items (DESIGN.md, "Attached files and exports"). */
describe("PurgeVaultComponent", () => {
  let ciphers$: BehaviorSubject<Record<string, object>>;
  let cipherService: MockProxy<CipherService>;
  let apiService: MockProxy<ApiService>;

  async function filesLost(data: { organizationId: string } | null) {
    // Ours from brand/messages.en.json (a key that isn't there fails), upstream's as their keys.
    const t = (key: string, ...values: string[]) =>
      key?.startsWith("keykeeper") ? translate(key, ...values) : key;
    await TestBed.configureTestingModule({
      imports: [PurgeVaultComponent],
      providers: [
        { provide: AccountService, useValue: mockAccountServiceWith("user" as UserId) },
        { provide: ApiService, useValue: apiService },
        { provide: CipherService, useValue: cipherService },
        { provide: DIALOG_DATA, useValue: data },
        { provide: DialogRef, useValue: mock<DialogRef>() },
        { provide: I18nService, useValue: { t } },
        { provide: PlatformUtilsService, useValue: mock<PlatformUtilsService>() },
        provideRouter([]),
        { provide: SyncService, useValue: mock<SyncService>() },
        { provide: ToastService, useValue: mock<ToastService>() },
        { provide: UserVerificationService, useValue: mock<UserVerificationService>() },
      ],
    })
      .overrideComponent(PurgeVaultComponent, {
        remove: { imports: [UserVerificationModule] },
        add: { imports: [NoVerificationComponent] },
      })
      .compileComponents();
    const fixture: ComponentFixture<PurgeVaultComponent> =
      TestBed.createComponent(PurgeVaultComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return (fixture.nativeElement as HTMLElement)
      .querySelector('[data-testid="files-lost"]')
      ?.textContent?.trim();
  }

  beforeEach(() => {
    ciphers$ = new BehaviorSubject<Record<string, object>>({
      a: item(2),
      trashed: item(4, { deletedDate: "2026-12-25T10:00:00.000Z" }),
      shared: item(8, { organizationId: ORG }),
    });
    cipherService = mock<CipherService>();
    cipherService.ciphers$.mockReturnValue(ciphers$ as never);
    apiService = mock<ApiService>();
  });

  it("says how many files go with the person's own items, in the words of Delete account", async () => {
    expect(await filesLost(null)).toBe(
      "Your vault has 2 attached files. Of the export formats, only .zip includes them.",
    );
    expect(apiService.getCiphersOrganization).not.toHaveBeenCalled();
  });

  it("says how many go with an organization's items, and that no export has them", async () => {
    apiService.getCiphersOrganization.mockResolvedValue({ data: [item(2), item(1)] } as never);
    expect(await filesLost({ organizationId: ORG })).toBe(
      "The organization's items have 3 attached files. An export of the organization doesn't include them. To keep them, download each one from its item first.",
    );
    expect(apiService.getCiphersOrganization).toHaveBeenCalledWith(ORG);
  });

  it("says it of one file", async () => {
    apiService.getCiphersOrganization.mockResolvedValue({ data: [item(1)] } as never);
    expect(await filesLost({ organizationId: ORG })).toBe(
      "The organization's items have 1 attached file. An export of the organization doesn't include it. To keep it, download it from its item first.",
    );
  });

  it("says nothing when there are none", async () => {
    apiService.getCiphersOrganization.mockResolvedValue({ data: [item(0)] } as never);
    expect(await filesLost({ organizationId: ORG })).toBeUndefined();
  });

  it("says it without a number when they can't be counted", async () => {
    apiService.getCiphersOrganization.mockRejectedValue(new Error("offline"));
    expect(await filesLost({ organizationId: ORG })).toBe(
      "Couldn't check this organization's items for attached files. An export doesn't include them, so download any you want to keep from their items first.",
    );
    TestBed.resetTestingModule();
    cipherService.ciphers$.mockReturnValue(throwError(() => new Error("no")));
    expect(await filesLost(null)).toBe(
      "If items in your vault have attached files, only the .zip export includes them.",
    );
  });
});
