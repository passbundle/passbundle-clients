import { ChangeDetectionStrategy, Component } from "@angular/core";
import { ComponentFixture, TestBed } from "@angular/core/testing";
import { ControlValueAccessor, NG_VALUE_ACCESSOR } from "@angular/forms";
import { mock, MockProxy } from "jest-mock-extended";
import { BehaviorSubject } from "rxjs";

import { OrganizationApiServiceAbstraction } from "@bitwarden/common/admin-console/abstractions/organization/organization-api.service.abstraction";
import { OrganizationService } from "@bitwarden/common/admin-console/abstractions/organization/organization.service.abstraction";
import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { UserVerificationService } from "@bitwarden/common/auth/abstractions/user-verification/user-verification.service.abstraction";
import { translate } from "@bitwarden/common/billing/keykeeper/plan-messages.spec-util";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { LogService } from "@bitwarden/common/platform/abstractions/log.service";
import { PlatformUtilsService } from "@bitwarden/common/platform/abstractions/platform-utils.service";
import { mockAccountServiceWith } from "@bitwarden/common/spec";
import { UserId } from "@bitwarden/common/types/guid";
import { CipherService } from "@bitwarden/common/vault/abstractions/cipher.service";
import { CipherType } from "@bitwarden/common/vault/enums";
import { CipherView } from "@bitwarden/common/vault/models/view/cipher.view";
import { DIALOG_DATA, DialogRef, ToastService } from "@bitwarden/components";

import { UserVerificationModule } from "../../../../auth/shared/components/user-verification";

import { DeleteOrganizationDialogComponent } from "./delete-organization-dialog.component";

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
const NOT_IN_AN_EXPORT =
  "An export of the organization doesn't include attached files. To keep them, download each one from its item first.";
const COULD_NOT_CHECK =
  "Couldn't check this organization's items for attached files. An export doesn't include them, so download any you want to keep from their items first.";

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

const item = (files: number, more: object = {}) =>
  ({
    type: CipherType.Login,
    deletedDate: null,
    attachments: Array.from({ length: files }, () => ({})),
    ...more,
  }) as unknown as CipherView;

describe("DeleteOrganizationDialogComponent", () => {
  let fixture: ComponentFixture<DeleteOrganizationDialogComponent>;
  let cipherService: MockProxy<CipherService>;
  let organizations$: BehaviorSubject<object[]>;

  const el = () => fixture.nativeElement as HTMLElement;
  const words = (e: Element | null) => e?.textContent?.replace(/\s+/g, " ").trim();
  const listed = () => Array.from(el().querySelectorAll("li")).map(words);
  const filesLost = () => words(el().querySelector('[data-testid="files-lost"]'));

  async function open() {
    fixture = TestBed.createComponent(DeleteOrganizationDialogComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  beforeEach(async () => {
    cipherService = mock<CipherService>();
    organizations$ = new BehaviorSubject<object[]>([{ id: ORG, name: "Northwind Traders" }]);
    const organizationService = mock<OrganizationService>();
    organizationService.organizations$.mockReturnValue(organizations$ as never);
    // Ours from brand/messages.en.json (a key that isn't there fails), upstream's as their keys.
    const t = (key: string, ...values: string[]) =>
      key?.startsWith("keykeeper") ? translate(key, ...values) : key;
    await TestBed.configureTestingModule({
      imports: [DeleteOrganizationDialogComponent],
      providers: [
        { provide: DIALOG_DATA, useValue: { organizationId: ORG, requestType: "RegularDelete" } },
        { provide: DialogRef, useValue: mock<DialogRef>() },
        { provide: I18nService, useValue: { t } },
        { provide: PlatformUtilsService, useValue: mock<PlatformUtilsService>() },
        { provide: UserVerificationService, useValue: mock<UserVerificationService>() },
        { provide: CipherService, useValue: cipherService },
        { provide: OrganizationService, useValue: organizationService },
        { provide: AccountService, useValue: mockAccountServiceWith("user" as UserId) },
        {
          provide: OrganizationApiServiceAbstraction,
          useValue: mock<OrganizationApiServiceAbstraction>(),
        },
        { provide: ToastService, useValue: mock<ToastService>() },
        { provide: LogService, useValue: mock<LogService>() },
      ],
    })
      .overrideComponent(DeleteOrganizationDialogComponent, {
        remove: { imports: [UserVerificationModule] },
        add: { imports: [NoVerificationComponent] },
      })
      .compileComponents();
  });

  it("counts the files of its items, those in the trash left out, and says an export doesn't have them", async () => {
    cipherService.getAllFromApiForOrganization.mockResolvedValue([
      item(2),
      item(1, { type: CipherType.SecureNote }),
      item(4, { deletedDate: new Date() }),
    ]);
    await open();
    expect(listed()).toEqual(["1 typeLogin", "1 typeSecureNote", "3 attached files"]);
    expect(filesLost()).toBe(NOT_IN_AN_EXPORT);
  });

  it("counts one file as one", async () => {
    cipherService.getAllFromApiForOrganization.mockResolvedValue([item(1), item(0)]);
    await open();
    expect(listed()).toEqual(["2 typeLoginPlural", "1 attached file"]);
    expect(filesLost()).toBe(NOT_IN_AN_EXPORT);
  });

  it("says nothing about files when there are none", async () => {
    cipherService.getAllFromApiForOrganization.mockResolvedValue([item(0)]);
    await open();
    expect(listed()).toEqual(["1 typeLogin"]);
    expect(filesLost()).toBeUndefined();
  });

  it("opens and says it couldn't check when the items can't be read", async () => {
    cipherService.getAllFromApiForOrganization.mockRejectedValue(new Error("offline"));
    await open();
    expect(fixture.componentInstance.loaded).toBe(true);
    expect(listed()).toEqual([]);
    expect(filesLost()).toBe(COULD_NOT_CHECK);
  });

  it("says it couldn't check when the plan closed the items to them", async () => {
    organizations$.next([
      {
        id: ORG,
        name: "Northwind Traders",
        keykeeperPlan: { enforced: true, sharedItemsOpen: false },
      },
    ]);
    cipherService.getAllFromApiForOrganization.mockResolvedValue([]);
    await open();
    expect(filesLost()).toBe(COULD_NOT_CHECK);
  });
});
