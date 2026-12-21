import { mock } from "jest-mock-extended";

import {
  CollectionTypes,
  CollectionView,
} from "@bitwarden/common/admin-console/models/collections";
import { CollectionId, OrganizationId, UserId } from "@bitwarden/common/types/guid";
import { CipherType } from "@bitwarden/common/vault/enums";
import { CipherView } from "@bitwarden/common/vault/models/view/cipher.view";
import { LoginView } from "@bitwarden/common/vault/models/view/login.view";
import { DialogService } from "@bitwarden/components";

import { ImportResult } from "../../models/import-result";
import { ImportServiceAbstraction } from "../../services";
import { ImportComponent } from "../import.component";

import { KeykeeperSortedImport, SortTarget } from "./sorted-import";
import { mayImportInto } from "./work-personal-import";

function login(username: string): CipherView {
  const cipher = new CipherView();
  cipher.type = CipherType.Login;
  cipher.login = new LoginView();
  cipher.login.username = username;
  cipher.login.password = "pw";
  return cipher;
}

// DESIGN.md, "Work and personal", "Imports sort before saving": nothing goes
// into the person's own folder in a work account without being sorted, or,
// where an importer saves the items itself, without saying so first.
describe("every way into a work account's own folder on the import page", () => {
  const importService = mock<ImportServiceAbstraction>();
  const dialogService = mock<DialogService>();
  const save = jest.fn(async (_t: SortTarget, _w: ImportResult, _p: CipherView[]) => ({}));
  const onePassword = { submitDirect: jest.fn(async (): Promise<void> => undefined) };
  let destination: CollectionView;
  let sut: any;

  beforeEach(() => {
    jest.resetAllMocks();
    destination = new CollectionView({
      id: "own" as CollectionId,
      organizationId: "harbor" as OrganizationId,
      name: "My items",
    });
    destination.type = CollectionTypes.DefaultUserCollection;
    const target = {
      userId: "ana" as UserId,
      organization: { id: "harbor", name: "Harbor Dental" },
      ownFolder: destination,
      work: {
        orgDomains: ["harbor-dental.example"],
        workSites: [],
        sharedWebsites: [],
        email: "ana@harbor-dental.example",
        usernames: [],
      },
      personalAccount: {
        userId: "home" as UserId,
        email: "ana.lopez@gmail.com",
        kind: "personal",
        unlocked: true,
      },
      personal: { email: "ana.lopez@gmail.com", usernames: [] },
    } as SortTarget;
    // The page itself, without what only its form and template need.
    sut = Object.create(ImportComponent.prototype);
    Object.assign(sut, {
      importService,
      dialogService,
      logService: { error: jest.fn() },
      syncService: { fullSync: jest.fn(async () => true) },
      i18nService: { t: (key: string) => key },
      onSuccessfulImport: { emit: jest.fn() },
      returnTo: () => null as string | null,
      formGroup: { controls: { targetSelector: { value: destination } } },
      keykeeperSorter: {
        target: async () => target,
        save,
        scorer: () => null as null,
      } as unknown as KeykeeperSortedImport,
      importOnePassword: onePassword,
      validateImport: async () => true,
      getSelectedFileBytes: jest.fn(async () => new Uint8Array([1])),
      collectSdkCredentials: jest.fn(async () => ({ kind: "none" })),
    });
  });

  it("sorts what Keeper's own sign-in brings, and saves none of it unsorted", async () => {
    const result = new ImportResult();
    result.success = true;
    result.ciphers = [login("ana@harbor-dental.example"), login("ana.lopez@gmail.com")];

    await sut.performDirectImport(result);

    expect(importService.importImportResult).not.toHaveBeenCalled();
    const [, work, personal] = save.mock.calls[0];
    expect(work.ciphers.map((c) => c.login.username)).toEqual(["ana@harbor-dental.example"]);
    expect(personal.map((c) => c.login.username)).toEqual(["ana.lopez@gmail.com"]);
  });

  it.each([
    ["a KeePass file", () => sut.performSdkImport(), () => importService.importWithSdk],
    ["1Password", () => sut.performOnePasswordImport(), () => onePassword.submitDirect],
  ])(
    "says %s can't be sorted, and who will see it, before it's read or sent",
    async (_n, run, sent) => {
      dialogService.openSimpleDialog.mockResolvedValue(false);
      await run();
      expect(dialogService.openSimpleDialog).toHaveBeenCalledWith(
        expect.objectContaining({
          content:
            "PassBundle can't sort this kind of import into work and personal. Everything in it goes to My items in Harbor Dental, where Harbor Dental's owners and admins can see it. To sort it first, export a CSV file from the other password manager and import that instead.",
        }),
      );
      expect(sut.getSelectedFileBytes).not.toHaveBeenCalled();
      expect(sent()).not.toHaveBeenCalled();

      dialogService.openSimpleDialog.mockResolvedValue(true);
      await run();
      expect(sent()).toHaveBeenCalledTimes(1);
    },
  );

  it("says so too for another organization's own folder, which the sorting doesn't know", async () => {
    sut.formGroup.controls.targetSelector.value = Object.assign(
      new CollectionView({
        id: "own-2" as CollectionId,
        organizationId: "clinic" as OrganizationId,
        name: "My items",
      }),
      { type: CollectionTypes.DefaultUserCollection },
    );
    dialogService.openSimpleDialog.mockResolvedValue(false);
    const result = new ImportResult();
    result.success = true;
    result.ciphers = [login("ana.lopez@gmail.com")];
    await sut.performDirectImport(result);
    expect(dialogService.openSimpleDialog).toHaveBeenCalledTimes(1);
    expect(importService.importImportResult).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
  });

  it("is open to a member who manages no folder, for their own folder and nobody else's", () => {
    destination.manage = false;
    expect(mayImportInto(destination)).toBe(true);
    destination.defaultUserCollectionEmail = "bo@harbor-dental.example";
    expect(mayImportInto(destination)).toBe(false);
    const team = new CollectionView({
      id: "team" as CollectionId,
      organizationId: "harbor" as OrganizationId,
      name: "Front desk",
    });
    expect(mayImportInto(team)).toBe(false);
    team.manage = true;
    expect(mayImportInto(team)).toBe(true);
  });

  it("asks nothing of an import into another shared folder, which takes everything there", async () => {
    destination.type = CollectionTypes.SharedCollection;
    await sut.performSdkImport();
    expect(dialogService.openSimpleDialog).not.toHaveBeenCalled();
    expect(importService.importWithSdk).toHaveBeenCalledTimes(1);
  });
});
