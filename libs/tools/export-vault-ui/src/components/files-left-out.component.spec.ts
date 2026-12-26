import { ComponentFixture, TestBed } from "@angular/core/testing";
import { mock, MockProxy } from "jest-mock-extended";
import { BehaviorSubject, NEVER, Subject, throwError } from "rxjs";

import { CollectionService } from "@bitwarden/admin-console/common";
import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { OrganizationService } from "@bitwarden/common/admin-console/abstractions/organization/organization.service.abstraction";
import { OrganizationUserStatusType } from "@bitwarden/common/admin-console/enums";
import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { translate } from "@bitwarden/common/billing/keykeeper/plan-messages.spec-util";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { LogService } from "@bitwarden/common/platform/abstractions/log.service";
import { mockAccountServiceWith } from "@bitwarden/common/spec";
import { OrganizationId, UserId } from "@bitwarden/common/types/guid";
import { CipherService } from "@bitwarden/common/vault/abstractions/cipher.service";
import { CipherType } from "@bitwarden/common/vault/enums";
import { RestrictedItemTypesService } from "@bitwarden/common/vault/services/restricted-item-types.service";

import { FilesLeftOutComponent } from "./files-left-out.component";

const USER = "11111111-1111-4111-8111-111111111111" as UserId;
const ORG = "22222222-2222-4222-8222-222222222222" as OrganizationId;
const OTHER_ORG = "33333333-3333-4333-8333-333333333333" as OrganizationId;

const files = (count: number) => Array.from({ length: count }, (_, i) => ({ id: `file-${i}` }));
const item = (count: number, more: object = {}) => ({
  type: CipherType.Login,
  attachments: files(count),
  ...more,
});
const grid = (allowed: boolean) => ({
  seePasswords: true,
  create: false,
  edit: false,
  delete: false,
  export: allowed,
  share: false,
  print: false,
  viewHistory: false,
  manage: false,
});

describe("FilesLeftOutComponent", () => {
  let fixture: ComponentFixture<FilesLeftOutComponent>;
  let ciphers$: BehaviorSubject<Record<string, object>>;
  let collections$: BehaviorSubject<object[]>;
  let organizations$: BehaviorSubject<object[]>;
  let accountService: ReturnType<typeof mockAccountServiceWith>;
  let apiService: MockProxy<ApiService>;
  let cipherService: MockProxy<CipherService>;
  let restricted$: BehaviorSubject<object[]>;

  const said = () => {
    fixture.detectChanges();
    return (fixture.nativeElement as HTMLElement).textContent?.replace(/\s+/g, " ").trim();
  };

  async function show(inputs: {
    organizationId?: OrganizationId;
    fromAdminConsole?: boolean;
    format?: string;
  }) {
    fixture = TestBed.createComponent(FilesLeftOutComponent);
    fixture.componentRef.setInput("format", "json");
    for (const [name, value] of Object.entries(inputs)) {
      fixture.componentRef.setInput(name, value);
    }
    fixture.detectChanges();
    await fixture.whenStable();
  }

  beforeEach(async () => {
    ciphers$ = new BehaviorSubject<Record<string, object>>({});
    collections$ = new BehaviorSubject<object[]>([]);
    organizations$ = new BehaviorSubject<object[]>([
      {
        id: ORG,
        status: OrganizationUserStatusType.Confirmed,
        canAccessExport: true,
        isAdmin: true,
      },
    ]);
    accountService = mockAccountServiceWith(USER);
    apiService = mock<ApiService>();
    cipherService = mock<CipherService>();
    cipherService.ciphers$.mockReturnValue(ciphers$ as never);
    const collectionService = mock<CollectionService>();
    collectionService.encryptedCollections$.mockReturnValue(collections$ as never);
    restricted$ = new BehaviorSubject<object[]>([]);
    const restrictedItemTypesService = new RestrictedItemTypesService(
      accountService,
      mock(),
      mock(),
    );
    Object.assign(restrictedItemTypesService, { restricted$ });
    const organizationService = mock<OrganizationService>();
    organizationService.organizations$.mockReturnValue(organizations$ as never);
    // Ours from brand/messages.en.json (a key that isn't there fails), upstream's as their keys.
    const t = (key: string, ...values: string[]) =>
      key?.startsWith("keykeeper") ? translate(key, ...values) : key;
    await TestBed.configureTestingModule({
      imports: [FilesLeftOutComponent],
      providers: [
        { provide: AccountService, useValue: accountService },
        { provide: ApiService, useValue: apiService },
        { provide: CipherService, useValue: cipherService },
        { provide: CollectionService, useValue: collectionService },
        { provide: I18nService, useValue: { t } },
        { provide: LogService, useValue: mock<LogService>() },
        { provide: OrganizationService, useValue: organizationService },
        { provide: RestrictedItemTypesService, useValue: restrictedItemTypesService },
      ],
    }).compileComponents();
  });

  describe("a person's own vault", () => {
    it("says how many files the format leaves out, and which format has them", async () => {
      ciphers$.next({
        a: item(2),
        b: item(1),
        trashed: item(4, { deletedDate: "2026-12-25T10:00:00.000Z" }),
        shared: item(8, { organizationId: ORG }),
      });
      await show({});
      expect(said()).toBe(
        "3 attached files aren't in this format. To export them too, choose .zip (with attachments).",
      );
      ciphers$.next({ a: item(1) });
      expect(said()).toBe(
        "1 attached file isn't in this format. To export it too, choose .zip (with attachments).",
      );
    });

    it("says nothing for the format that has them, or with no files", async () => {
      ciphers$.next({ a: item(2) });
      await show({ format: "zip" });
      expect(said()).toBe("");
      for (const format of ["csv", "encrypted_json", "json"]) {
        fixture.componentRef.setInput("format", format);
        expect(said()).toContain("2 attached files");
      }
      ciphers$.next({ a: item(0), b: {} });
      expect(said()).toBe("");
    });

    it("says it without a number when they can't be counted", async () => {
      cipherService.ciphers$.mockReturnValue(throwError(() => new Error("no")));
      await show({});
      expect(said()).toBe(
        "Files attached to items aren't in this format. To export them too, choose .zip (with attachments).",
      );
    });

    it("keeps going when the account signs out", async () => {
      ciphers$.next({ a: item(1) });
      await show({});
      accountService.activeAccountSubject.next(null);
      expect(said()).toContain("1 attached file");
    });
  });

  describe("the items a .csv has no place for", () => {
    const card = (more: object = {}) => item(0, { type: CipherType.Card, ...more });

    it("says how many there are, with .csv chosen and no other format", async () => {
      ciphers$.next({
        login: item(0),
        note: item(0, { type: CipherType.SecureNote }),
        a: card(),
        b: item(0, { type: CipherType.Identity }),
        trashed: card({ deletedDate: "2026-12-25T10:00:00.000Z" }),
        shared: card({ organizationId: ORG }),
      });
      await show({ format: "csv" });
      expect(said()).toBe(
        ".csv leaves out 2 items that aren't logins or secure notes; .json has them.",
      );
      for (const format of ["json", "encrypted_json", "zip"]) {
        fixture.componentRef.setInput("format", format);
        expect(said()).toBe("");
      }
      fixture.componentRef.setInput("format", "csv");
      ciphers$.next({ login: item(0), a: card() });
      expect(said()).toBe(
        ".csv leaves out 1 item that isn't a login or secure note; .json has it.",
      );
      ciphers$.next({ login: item(0) });
      expect(said()).toBe("");
    });

    it("comes after the files, when there are both", async () => {
      ciphers$.next({ a: item(1, { type: CipherType.Card }) });
      await show({ format: "csv" });
      const callouts = (fixture.nativeElement as HTMLElement).querySelectorAll("bit-callout");
      expect(Array.from(callouts).map((c) => c.textContent?.trim())).toEqual([
        "1 attached file isn't in this format. To export it too, choose .zip (with attachments).",
        ".csv leaves out 1 item that isn't a login or secure note; .json has it.",
      ]);
    });

    it("doesn't count what no format has: items of a type a policy hides", async () => {
      restricted$.next([{ cipherType: CipherType.Card, allowViewOrgIds: [] }]);
      ciphers$.next({ a: item(2, { type: CipherType.Card }), b: item(0) });
      await show({ format: "csv" });
      expect(said()).toBe("");
      restricted$.next([]);
      expect(said()).toContain("2 attached files");
      expect(said()).toContain("1 item that");
    });

    it("says it for an organization's export too", async () => {
      apiService.getCiphersOrganization.mockResolvedValue({
        data: [item(0), card({ organizationId: ORG }), card({ organizationId: ORG })],
      } as never);
      await show({ organizationId: ORG, fromAdminConsole: true, format: "csv" });
      expect(said()).toBe(
        ".csv leaves out 2 items that aren't logins or secure notes; .json has them.",
      );
    });

    it("says it without a number when they can't be counted", async () => {
      apiService.getCiphersOrganization.mockRejectedValue(new Error("offline"));
      await show({ organizationId: ORG, fromAdminConsole: true, format: "csv" });
      expect(said()).toContain(".csv has only logins and secure notes; .json has every item.");
    });
  });

  describe("an organization's own Export page", () => {
    const inputs = { organizationId: ORG, fromAdminConsole: true };

    it("counts the files of every item the organization has, the synced ones or not", async () => {
      apiService.getCiphersOrganization.mockResolvedValue({
        data: [
          item(2),
          item(1, { deletedDate: null }),
          item(4, { deletedDate: "2026-12-25T10:00:00.000Z" }),
        ],
      } as never);
      await show(inputs);
      expect(apiService.getCiphersOrganization).toHaveBeenCalledWith(ORG);
      expect(said()).toBe(
        "3 attached files aren't in this export. To keep them, download each one from its item.",
      );
    });

    it("says nothing until it knows, and nothing when there are none", async () => {
      const answer = new Subject<object>();
      apiService.getCiphersOrganization.mockReturnValue(
        new Promise((resolve) => answer.subscribe((v) => resolve(v as never))),
      );
      await show(inputs);
      expect(said()).toBe("");
      answer.next({ data: [item(0)] });
      await fixture.whenStable();
      expect(said()).toBe("");
    });

    it("says it without a number when the server doesn't answer", async () => {
      apiService.getCiphersOrganization.mockRejectedValue(new Error("offline"));
      await show(inputs);
      expect(said()).toBe(
        "Files attached to items aren't in this export. To keep any, download them from their items.",
      );
    });

    it("counts only the folders a custom role can export, when that's what it exports", async () => {
      organizations$.next([
        {
          id: ORG,
          status: OrganizationUserStatusType.Confirmed,
          canAccessExport: true,
          isAdmin: false,
          permissions: {},
        },
      ]);
      collections$.next([
        { id: "reports", organizationId: ORG, keykeeper: grid(true) },
        { id: "payroll", organizationId: ORG, keykeeper: grid(false) },
      ]);
      ciphers$.next({
        a: item(1, { organizationId: ORG, collectionIds: ["reports", "payroll"] }),
        b: item(2, { organizationId: ORG, collectionIds: ["payroll"] }),
      });
      await show(inputs);
      expect(apiService.getCiphersOrganization).not.toHaveBeenCalled();
      expect(said()).toBe(
        "1 attached file isn't in this export. To keep it, download it from its item.",
      );
    });
  });

  it("counts a shared vault's files in the folders the person can export, and follows the vault chosen", async () => {
    collections$.next([
      { id: "reports", organizationId: ORG, keykeeper: grid(true) },
      { id: "payroll", organizationId: ORG, keykeeper: grid(false) },
      { id: "elsewhere", organizationId: OTHER_ORG, keykeeper: grid(true) },
    ]);
    ciphers$.next({
      mine: item(5),
      a: item(2, { organizationId: ORG, collectionIds: ["reports"] }),
      b: item(1, { organizationId: ORG, collectionIds: ["payroll"] }),
      c: item(1, { organizationId: OTHER_ORG, collectionIds: ["elsewhere"] }),
      nowhere: item(1, { organizationId: ORG }),
    });
    await show({ organizationId: ORG });
    expect(said()).toContain("2 attached files aren't in this export.");
    fixture.componentRef.setInput("organizationId", OTHER_ORG);
    expect(said()).toContain("1 attached file isn't in this export.");
    fixture.componentRef.setInput("organizationId", undefined);
    expect(said()).toContain("5 attached files aren't in this format.");
    expect(apiService.getCiphersOrganization).not.toHaveBeenCalled();
  });

  it("says nothing while the items aren't there yet", async () => {
    cipherService.ciphers$.mockReturnValue(NEVER);
    await show({});
    expect(said()).toBe("");
  });
});
