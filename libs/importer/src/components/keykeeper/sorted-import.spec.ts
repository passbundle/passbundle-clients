import { TestBed } from "@angular/core/testing";
import { mock } from "jest-mock-extended";
import { BehaviorSubject, of } from "rxjs";

// eslint-disable-next-line no-restricted-imports
import { CollectionService } from "@bitwarden/admin-console/common";
import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { OrganizationService } from "@bitwarden/common/admin-console/abstractions/organization/organization.service.abstraction";
import { PolicyService } from "@bitwarden/common/admin-console/abstractions/policy/policy.service.abstraction";
import { PolicyType } from "@bitwarden/common/admin-console/enums";
import {
  CollectionTypes,
  CollectionView,
} from "@bitwarden/common/admin-console/models/collections";
import { Organization } from "@bitwarden/common/admin-console/models/domain/organization";
import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { SyncService } from "@bitwarden/common/platform/sync";
import { CollectionId, OrganizationId, UserId } from "@bitwarden/common/types/guid";
import { CipherService } from "@bitwarden/common/vault/abstractions/cipher.service";
import { CipherType, FieldType } from "@bitwarden/common/vault/enums";
import { markSorted } from "@bitwarden/common/vault/keykeeper/sorted-items";
import { PersonalSide, WorkSide } from "@bitwarden/common/vault/keykeeper/work-or-personal";
import {
  KeykeeperWorkPersonalAccounts,
  WorkPersonalAccount,
} from "@bitwarden/common/vault/keykeeper/work-personal-accounts";
import { CipherView } from "@bitwarden/common/vault/models/view/cipher.view";
import { FieldView } from "@bitwarden/common/vault/models/view/field.view";
import { LoginView } from "@bitwarden/common/vault/models/view/login.view";

import { ImportResult } from "../../models/import-result";
import { ImportServiceAbstraction } from "../../services";

import { KeykeeperSortedImport, SortTarget } from "./sorted-import";

jest.mock("@bitwarden/common/vault/keykeeper/sorted-items", () => ({
  markSorted: jest.fn(),
}));

const WORK = "ana-work" as UserId;
const PERSONAL = "ana-personal" as UserId;
const ORG = "harbor" as OrganizationId;
const OWN = "own-folder" as CollectionId;

function item(id: string | undefined, username: string, collectionIds: string[] = []): CipherView {
  const cipher = new CipherView();
  cipher.id = id as string;
  cipher.type = CipherType.Login;
  cipher.name = username;
  cipher.login = new LoginView();
  cipher.login.username = username;
  cipher.login.password = "pw";
  cipher.collectionIds = collectionIds;
  return cipher;
}

function ownFolder(): CollectionView {
  const view = new CollectionView({ id: OWN, organizationId: ORG, name: "My items" });
  view.type = CollectionTypes.DefaultUserCollection;
  return view;
}

describe("KeykeeperSortedImport", () => {
  let binds: BehaviorSubject<boolean>;
  const policyService = mock<PolicyService>();
  const organizationService = mock<OrganizationService>();
  const collectionService = mock<CollectionService>();
  const cipherService = mock<CipherService>();
  const importService = mock<ImportServiceAbstraction>();
  const syncService = mock<SyncService>();
  const apiService = mock<ApiService>();
  const accountService = { activeAccount$: of({ id: WORK }) } as unknown as AccountService;
  let signedIn: WorkPersonalAccount[];
  const accounts = {
    accounts: jest.fn(async () => signedIn),
    workSide: jest.fn(async (): Promise<WorkSide> => ({
      orgDomains: ["harbor-dental.example"],
      workSites: [],
      sharedWebsites: [],
      email: "ana@harbor-dental.example",
      usernames: [],
    })),
    personalSide: jest.fn(async (): Promise<PersonalSide> => ({
      email: "ana.lopez@gmail.com",
      usernames: [],
    })),
    ownFolder: jest.fn(
      async (): Promise<{ organizationId: string; collectionId: string } | null> => ({
        organizationId: ORG,
        collectionId: OWN,
      }),
    ),
    saveInAccount: jest.fn(async (_userId: UserId, ciphers: CipherView[]) =>
      ciphers.map((_c, i) => `personal-${i}`),
    ),
    freshItems: jest.fn(async (_userId: UserId): Promise<CipherView[]> => []),
  };

  function make(withAccounts = true): KeykeeperSortedImport {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: withAccounts
        ? [{ provide: KeykeeperWorkPersonalAccounts, useValue: accounts }]
        : [],
    });
    return TestBed.runInInjectionContext(
      () =>
        new KeykeeperSortedImport(
          accountService,
          policyService,
          organizationService,
          collectionService,
          cipherService,
          importService,
          syncService,
          apiService,
        ),
    );
  }

  beforeEach(() => {
    jest.clearAllMocks();
    binds = new BehaviorSubject(true);
    signedIn = [
      { userId: WORK, email: "ana@harbor-dental.example", kind: "work", unlocked: true },
      { userId: PERSONAL, email: "ana.lopez@gmail.com", kind: "personal", unlocked: true },
    ];
    policyService.policyAppliesToUser$.mockImplementation(() => binds);
    organizationService.organizations$.mockReturnValue(
      of([{ id: ORG, name: "Harbor Dental", enabled: true } as Organization]),
    );
    collectionService.decryptedCollections$.mockReturnValue(of([ownFolder()]));
    importService.importImportResult.mockResolvedValue(new ImportResult());
    syncService.fullSync.mockResolvedValue(true);
  });

  describe("where an import sorts to", () => {
    it("is nowhere when the policy doesn't bind the person: the import goes to Personal as before", async () => {
      binds.next(false);

      expect(await make().target()).toBeNull();
      expect(policyService.policyAppliesToUser$).toHaveBeenCalledWith(
        PolicyType.OrganizationDataOwnership,
        WORK,
      );
    });

    it("is nowhere in an app that can't tell its accounts apart", async () => {
      expect(await make(false).target()).toBeNull();
    });

    it("is the person's own folder, with the personal account unlocked here", async () => {
      const target = (await make().target())!;

      expect(target.organization).toEqual({ id: ORG, name: "Harbor Dental" });
      expect(target.ownFolder?.id).toBe(OWN);
      expect(target.personalAccount?.userId).toBe(PERSONAL);
      expect(target.personal).toEqual({ email: "ana.lopez@gmail.com", usernames: [] });
      expect(accounts.personalSide).toHaveBeenCalledWith(PERSONAL);
    });

    it("knows the personal account is there but tells the classifier nothing while it's locked", async () => {
      signedIn[1].unlocked = false;

      const target = (await make().target())!;

      expect(target.personalAccount?.email).toBe("ana.lopez@gmail.com");
      expect(target.personal).toBeNull();
      expect(accounts.personalSide).not.toHaveBeenCalled();
    });

    it("has no own folder until an owner's or admin's app makes it", async () => {
      accounts.ownFolder.mockResolvedValueOnce(null);

      const target = (await make().target())!;

      expect(target.ownFolder).toBeNull();
      expect(target.organization.name).toBe("Harbor Dental");
    });
  });

  describe("comparing", () => {
    it("reads each account's logins from its own server, and stops when one can't be read", async () => {
      const sut = make();
      const where = (await sut.target())!;
      const mine = [item("p1", "ana.lopez@gmail.com")];
      accounts.freshItems.mockImplementation(async (userId: UserId) =>
        userId === PERSONAL ? mine : [],
      );
      await expect(sut.personalItems(where)).resolves.toBe(mine);
      await expect(sut.workItems(where)).resolves.toEqual([]);
      expect(accounts.freshItems).toHaveBeenCalledWith(PERSONAL);
      expect(accounts.freshItems).toHaveBeenCalledWith(WORK);
      expect(cipherService.getAllDecrypted).not.toHaveBeenCalled();
      accounts.freshItems.mockRejectedValueOnce(new Error("Couldn't reach the server."));
      await expect(sut.personalItems(where)).rejects.toThrow("Couldn't reach the server.");
    });
  });

  describe("saving", () => {
    async function target(): Promise<SortTarget> {
      return (await make().target())!;
    }

    it("saves work ones into the own folder and personal ones into the personal account, and marks each as sorted", async () => {
      const sut = make();
      const where = (await sut.target())!;
      cipherService.getAllDecrypted
        .mockResolvedValueOnce([item("old", "frontdesk", [OWN])])
        .mockResolvedValueOnce([
          item("old", "frontdesk", [OWN]),
          item("new-1", "ana@harbor-dental.example", [OWN]),
          item("elsewhere", "someone", ["everyone"]),
        ]);
      const work = new ImportResult();
      work.success = true;
      work.ciphers = [item(undefined, "ana@harbor-dental.example")];
      const personal = [item(undefined, "ana.lopez@gmail.com")];

      const saved = await sut.save(where, work, personal);

      expect(importService.importImportResult).toHaveBeenCalledWith(work, ORG, where.ownFolder);
      expect(accounts.saveInAccount).toHaveBeenCalledWith(PERSONAL, personal);
      expect(saved).toEqual({ workIds: ["new-1"], personalIds: ["personal-0"] });
      expect(markSorted).toHaveBeenCalledWith(apiService, WORK, ["new-1"]);
      expect(markSorted).toHaveBeenCalledWith(apiService, PERSONAL, ["personal-0"]);
    });

    it("never sends a personal login to the work account's server", async () => {
      const sut = make();
      const where = (await sut.target())!;
      cipherService.getAllDecrypted.mockResolvedValue([]);
      const work = new ImportResult();
      work.ciphers = [item(undefined, "ana@harbor-dental.example")];
      const personal = [item(undefined, "ana.lopez@gmail.com")];

      await sut.save(where, work, personal);

      const sent = importService.importImportResult.mock.calls.flatMap(([r]) => r.ciphers);
      expect(sent.map((c) => c.login.username)).toEqual(["ana@harbor-dental.example"]);
      expect(markSorted).not.toHaveBeenCalledWith(apiService, WORK, ["personal-0"]);
    });

    it("plants none of our own fields in the personal account", async () => {
      const sut = make();
      const where = (await sut.target())!;
      const planted = item(undefined, "ana.lopez@gmail.com");
      const field = new FieldView();
      field.type = FieldType.Hidden;
      field.name = "keykeeper.fill";
      field.value = "{}";
      planted.fields = [field];

      await sut.save(where, new ImportResult(), [planted]);

      expect(accounts.saveInAccount.mock.calls[0][1][0].fields[0].name).toBe(
        "Imported keykeeper.fill",
      );
      expect(importService.importImportResult).not.toHaveBeenCalled();
    });

    it("saves nothing personal when the work part fails", async () => {
      const sut = make();
      const where = (await sut.target())!;
      cipherService.getAllDecrypted.mockResolvedValue([]);
      importService.importImportResult.mockRejectedValue(new Error("refused"));
      const work = new ImportResult();
      work.ciphers = [item(undefined, "ana@harbor-dental.example")];

      await expect(sut.save(where, work, [item(undefined, "ana.lopez@gmail.com")])).rejects.toThrow(
        "refused",
      );
      expect(accounts.saveInAccount).not.toHaveBeenCalled();
      expect(markSorted).not.toHaveBeenCalled();
    });

    it("saves nothing personal while the personal account is locked", async () => {
      signedIn[1].unlocked = false;
      const where = await target();

      const saved = await make().save(where, new ImportResult(), [item(undefined, "x@gmail.com")]);

      expect(saved.personalIds).toEqual([]);
      expect(accounts.saveInAccount).not.toHaveBeenCalled();
    });

    it("isn't stopped by a server that can't mark what was sorted", async () => {
      const sut = make();
      const where = (await sut.target())!;
      jest.mocked(markSorted).mockRejectedValueOnce(new Error("Not found"));

      await expect(
        sut.save(where, new ImportResult(), [item(undefined, "x@gmail.com")]),
      ).resolves.toEqual({
        workIds: [],
        personalIds: ["personal-0"],
      });
    });

    it("refuses work logins when there's no own folder to put them in", async () => {
      accounts.ownFolder.mockResolvedValueOnce(null);
      const sut = make();
      const where = (await sut.target())!;
      const work = new ImportResult();
      work.ciphers = [item(undefined, "ana@harbor-dental.example")];

      await expect(sut.save(where, work, [])).rejects.toThrow("isn't ready yet");
      expect(importService.importImportResult).not.toHaveBeenCalled();
    });
  });
});
