import { ChangeDetectionStrategy, Component, model } from "@angular/core";
import { ComponentFixture, TestBed } from "@angular/core/testing";
import { ControlValueAccessor, NG_VALUE_ACCESSOR } from "@angular/forms";
import { mock, MockProxy } from "jest-mock-extended";
import { BehaviorSubject, throwError } from "rxjs";

// This import has been flagged as unallowed for this class. It may be involved in a circular dependency loop.
// eslint-disable-next-line no-restricted-imports
import { UserVerificationFormInputComponent } from "@bitwarden/auth/angular";
import { AccountApiService } from "@bitwarden/common/auth/abstractions/account-api.service";
import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { translate } from "@bitwarden/common/billing/keykeeper/plan-messages.spec-util";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { mockAccountServiceWith } from "@bitwarden/common/spec";
import { UserId } from "@bitwarden/common/types/guid";
import { CipherService } from "@bitwarden/common/vault/abstractions/cipher.service";
import { DialogRef, ToastService } from "@bitwarden/components";

import { DeleteAccountDialogComponent } from "./delete-account-dialog.component";

/** Stands in for the master password field. */
@Component({
  selector: "app-user-verification-form-input",
  template: "",
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [{ provide: NG_VALUE_ACCESSOR, useExisting: NoVerificationComponent, multi: true }],
})
class NoVerificationComponent implements ControlValueAccessor {
  readonly invalidSecret = model(false);
  writeValue() {}
  registerOnChange() {}
  registerOnTouched() {}
}

const item = (files: number, more: object = {}) => ({
  attachments: Array.from({ length: files }, () => ({})),
  ...more,
});

describe("DeleteAccountDialogComponent", () => {
  let fixture: ComponentFixture<DeleteAccountDialogComponent>;
  let ciphers$: BehaviorSubject<Record<string, object>>;
  let cipherService: MockProxy<CipherService>;

  const filesLost = () => {
    fixture = TestBed.createComponent(DeleteAccountDialogComponent);
    fixture.detectChanges();
    return (fixture.nativeElement as HTMLElement)
      .querySelector('[data-testid="files-lost"]')
      ?.textContent?.trim();
  };

  beforeEach(async () => {
    ciphers$ = new BehaviorSubject<Record<string, object>>({});
    cipherService = mock<CipherService>();
    cipherService.ciphers$.mockReturnValue(ciphers$ as never);
    // Ours from brand/messages.en.json (a key that isn't there fails), upstream's as their keys.
    const t = (key: string, ...values: string[]) =>
      key?.startsWith("keykeeper") ? translate(key, ...values) : key;
    await TestBed.configureTestingModule({
      imports: [DeleteAccountDialogComponent],
      providers: [
        { provide: AccountApiService, useValue: mock<AccountApiService>() },
        { provide: AccountService, useValue: mockAccountServiceWith("user" as UserId) },
        { provide: CipherService, useValue: cipherService },
        { provide: DialogRef, useValue: mock<DialogRef>() },
        { provide: I18nService, useValue: { t } },
        { provide: ToastService, useValue: mock<ToastService>() },
      ],
    })
      .overrideComponent(DeleteAccountDialogComponent, {
        remove: { imports: [UserVerificationFormInputComponent] },
        add: { imports: [NoVerificationComponent] },
      })
      .compileComponents();
  });

  it("says how many files go with the person's own items, and which export has them", () => {
    ciphers$.next({
      a: item(2),
      b: item(1),
      trashed: item(4, { deletedDate: "2026-12-25T10:00:00.000Z" }),
      shared: item(8, { organizationId: "org" }),
    });
    expect(filesLost()).toBe(
      "Your vault has 3 attached files. Of the export formats, only .zip includes them.",
    );
    ciphers$.next({ a: item(1) });
    expect(filesLost()).toBe(
      "Your vault has 1 attached file. Of the export formats, only .zip includes it.",
    );
  });

  it("says nothing about files when there are none", () => {
    ciphers$.next({ a: item(0), b: {} });
    expect(filesLost()).toBeUndefined();
  });

  it("says it without a number when they can't be counted", () => {
    cipherService.ciphers$.mockReturnValue(throwError(() => new Error("no")));
    expect(filesLost()).toBe(
      "If items in your vault have attached files, only the .zip export includes them.",
    );
  });
});
