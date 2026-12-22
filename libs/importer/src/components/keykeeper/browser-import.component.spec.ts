import { ComponentFixture, TestBed } from "@angular/core/testing";
import { mock } from "jest-mock-extended";
import { BehaviorSubject, of } from "rxjs";

import { PolicyService } from "@bitwarden/common/admin-console/abstractions/policy/policy.service.abstraction";
import { PolicyType } from "@bitwarden/common/admin-console/enums";
import { CollectionView } from "@bitwarden/common/admin-console/models/collections";
import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { ErrorResponse } from "@bitwarden/common/models/response/error.response";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { ValidationService } from "@bitwarden/common/platform/abstractions/validation.service";
import { CollectionId, OrganizationId, UserId } from "@bitwarden/common/types/guid";
import { CipherService } from "@bitwarden/common/vault/abstractions/cipher.service";
import { CipherView } from "@bitwarden/common/vault/models/view/cipher.view";
import { LoginUriView } from "@bitwarden/common/vault/models/view/login-uri.view";
import { DialogService } from "@bitwarden/components";

import { ChromeCsvImporter } from "../../importers/chrome-csv-importer";
import { ImportResult } from "../../models/import-result";
import { ImportServiceAbstraction } from "../../services";

import { KeykeeperBrowserImportComponent } from "./browser-import.component";
import { KeykeeperSortedImport, SortTarget } from "./sorted-import";

describe("KeykeeperBrowserImportComponent", () => {
  let fixture: ComponentFixture<KeykeeperBrowserImportComponent>;
  const importService = mock<ImportServiceAbstraction>();
  const cipherService = mock<CipherService>();
  let policyApplies: BehaviorSubject<boolean>;
  let target: SortTarget;
  const sorter = {
    target: jest.fn(async (): Promise<SortTarget | null> => target),
    workItems: jest.fn(async (): Promise<CipherView[]> => []),
    personalItems: jest.fn(async (): Promise<CipherView[]> => []),
    save: jest.fn(async (_t: SortTarget, _work: ImportResult, _personal: CipherView[]) => ({
      workIds: ["w"],
      personalIds: ["p"],
    })),
    scorer: jest.fn((): null => null),
  };
  let reviewAnswer: unknown;
  const dialogService = { open: jest.fn(() => ({ closed: of(reviewAnswer) })) };

  /** The sorter the app provides; none where it can't tell its accounts apart. */
  let sorterInUse: typeof sorter | null;
  const policyService = {
    policyAppliesToUser$: jest.fn((_type: PolicyType, _userId: string) => policyApplies),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    policyApplies = new BehaviorSubject(false);
    sorterInUse = null;
    importService.getImporter.mockReturnValue(new ChromeCsvImporter());
    cipherService.getAllDecrypted.mockResolvedValue([]);
    await TestBed.configureTestingModule({
      imports: [KeykeeperBrowserImportComponent],
      providers: [
        { provide: ImportServiceAbstraction, useValue: importService },
        { provide: CipherService, useValue: cipherService },
        { provide: AccountService, useValue: { activeAccount$: of({ id: "ana" }) } },
        { provide: PolicyService, useValue: policyService },
        { provide: KeykeeperSortedImport, useFactory: () => sorterInUse },
        { provide: DialogService, useFactory: () => dialogService },
        // For the component library's buttons.
        { provide: I18nService, useValue: { t: (key: string) => key } },
        { provide: ValidationService, useValue: mock<ValidationService>() },
      ],
    }).compileComponents();
  });

  async function render() {
    fixture = TestBed.createComponent(KeykeeperBrowserImportComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  /** Picks a file and imports it, as the person would. */
  async function importText(el: HTMLElement, text: string) {
    const input = el.querySelector<HTMLInputElement>('[data-testid="browser-import-file"]')!;
    const file = { name: "Chrome Passwords.csv", text: async () => text } as unknown as File;
    Object.defineProperty(input, "files", { value: [file], configurable: true });
    input.dispatchEvent(new Event("change"));
    fixture.detectChanges();
    await (
      fixture.componentInstance as unknown as { importFile: () => Promise<void> }
    ).importFile();
    fixture.detectChanges();
  }

  const error = (el: HTMLElement) =>
    el.querySelector('[data-testid="browser-import-error"]')?.textContent?.trim();

  it("says up front, and what to do, when an organization keeps items out of Personal and this app can't sort", async () => {
    policyApplies.next(true);
    const el = await render();

    expect(policyService.policyAppliesToUser$).toHaveBeenCalledWith(
      PolicyType.OrganizationDataOwnership,
      "ana",
    );
    expect(el.querySelector('[data-testid="browser-import-blocked"]')?.textContent).toContain(
      "Ask an admin for a shared folder you can add to",
    );
    expect(el.querySelector('[data-testid="browser-import-file"]')).toBeNull();
  });

  it("says an export with no passwords has none, rather than that it isn't an export", async () => {
    const el = await render();

    await importText(el, "name,url,username,password,note\n");

    expect(error(el)).toContain("That export has no passwords in it.");
    expect(importService.importImportResult).not.toHaveBeenCalled();
  });

  it("still says a file that isn't an export isn't one", async () => {
    const el = await render();

    await importText(el, "just some notes");

    expect(error(el)).toContain("doesn't look like a");
  });

  it("says why when the server refuses the import, in plain words", async () => {
    const el = await render();
    const message =
      "Due to an Enterprise Policy, you are restricted from saving items to your personal vault.";
    importService.importImportResult.mockRejectedValue(
      new ErrorResponse({ message, validationErrors: { "": [message] } }, 400),
    );

    await importText(
      el,
      "name,url,username,password,note\nbank.example.com,https://bank.example.com/,ana,pw,\n",
    );

    expect(error(el)).toContain(
      "Your organization keeps everyone's items in its shared folders, so this can't go in Personal. Choose one of its shared folders instead.",
    );
    expect(el.querySelector('[data-testid="browser-import-summary"]')).toBeNull();
  });

  // DESIGN.md, "Work and personal", "Imports sort before saving".
  describe("in a work account the policy binds", () => {
    const CHROME = [
      "name,url,username,password,note",
      "portal.harbor-dental.example,https://portal.harbor-dental.example/,ana@harbor-dental.example,work-pw,",
      "chase.com,https://www.chase.com/,ana.lopez@gmail.com,bank-pw,",
      "forum.example.org,https://forum.example.org/,ana,forum-pw,",
      "empty.example,https://empty.example/,ana,,",
    ].join("\n");

    function own(): CollectionView {
      return new CollectionView({
        id: "own" as CollectionId,
        organizationId: "harbor" as OrganizationId,
        name: "My items",
      });
    }

    beforeEach(() => {
      policyApplies.next(true);
      reviewAnswer = ["personal"];
      target = {
        userId: "ana" as UserId,
        organization: { id: "harbor", name: "Harbor Dental" },
        ownFolder: own(),
        work: {
          orgDomains: ["harbor-dental.example"],
          workSites: [],
          sharedWebsites: [],
          email: "ana@harbor-dental.example",
          usernames: [],
        },
        personalAccount: {
          userId: "ana-personal" as UserId,
          email: "ana.lopez@gmail.com",
          kind: "personal",
          unlocked: true,
        },
        personal: { email: "ana.lopez@gmail.com", usernames: [] },
      };
      sorterInUse = sorter;
    });

    const lines = (el: HTMLElement) =>
      [...el.querySelectorAll('[data-testid="browser-import-sorted-line"]')].map((l) =>
        l.textContent?.trim(),
      );

    it("sorts each login before saving: work to the own folder, personal to the personal account, the rest on the review", async () => {
      const el = await render();
      expect(el.querySelector('[data-testid="browser-import-blocked"]')).toBeNull();

      await importText(el, CHROME);

      expect(dialogService.open).toHaveBeenCalledTimes(1);
      const review = (dialogService.open.mock.calls[0] as unknown[])[1] as {
        data: { rows: { site: string; start: string }[]; personalOffered: boolean };
      };
      expect(review.data.rows).toEqual([
        expect.objectContaining({ site: "forum.example.org", username: "ana", start: "skip" }),
      ]);
      expect(review.data.personalOffered).toBe(true);
      const [, work, personal] = sorter.save.mock.calls[0];
      expect(work.ciphers.map((c) => c.login.username)).toEqual(["ana@harbor-dental.example"]);
      expect(personal.map((c) => c.login.username)).toEqual(["ana.lopez@gmail.com", "ana"]);
      // Nothing goes through the work account's own import but the sorter's.
      expect(importService.importImportResult).not.toHaveBeenCalled();
      expect(lines(el)).toEqual([
        "1 went to My items in Harbor Dental.",
        "2 went to your personal account (ana.lopez@gmail.com).",
        "1 had no password and was skipped.",
      ]);
    });

    it("counts the personal ones and says where they still are, with no personal account here", async () => {
      target.personalAccount = null;
      target.personal = null;
      reviewAnswer = ["work"];
      const el = await render();

      await importText(el, CHROME);

      const review = (dialogService.open.mock.calls[0] as unknown[])[1] as {
        data: { personalOffered: boolean };
      };
      expect(review.data.personalOffered).toBe(false);
      const [, work, personal] = sorter.save.mock.calls[0];
      expect(work.ciphers.map((c) => c.login.username)).toEqual([
        "ana@harbor-dental.example",
        "ana",
      ]);
      expect(personal).toEqual([]);
      expect(lines(el)).toContain(
        "1 personal login wasn't imported. It's still in Google Chrome. To bring them in, sign in to your personal account in the PassBundle app or the browser extension and import again.",
      );
    });

    it("says to unlock the personal account first when it's locked", async () => {
      target.personalAccount!.unlocked = false;
      target.personal = null;
      const el = await render();

      expect(el.querySelector('[data-testid="browser-import-unlock"]')?.textContent?.trim()).toBe(
        "Unlock ana.lopez@gmail.com to bring your personal logins in too.",
      );
    });

    it("goes by the accounts as they are at Import: one unlocked since takes its logins", async () => {
      const unlocked = target;
      target = {
        ...unlocked,
        personalAccount: { ...unlocked.personalAccount!, unlocked: false },
        personal: null,
      };
      const el = await render();
      target = unlocked;

      await importText(el, CHROME);

      const [, , personal] = sorter.save.mock.calls[0];
      expect(personal.map((c) => c.login.username)).toContain("ana.lopez@gmail.com");
      expect(el.querySelector('[data-testid="browser-import-unlock"]')).toBeNull();
    });

    it("reads nothing until the person's own folder is made", async () => {
      target.ownFolder = null;
      const el = await render();

      expect(
        el.querySelector('[data-testid="browser-import-not-ready"]')?.textContent?.trim(),
      ).toBe(
        "Your folder in Harbor Dental isn't ready yet. It's made the next time an owner or admin has PassBundle open. Try again later.",
      );
      expect(el.querySelector('[data-testid="browser-import-file"]')).toBeNull();
    });

    it("imports nothing when the review is closed", async () => {
      reviewAnswer = undefined;
      const el = await render();

      await importText(el, CHROME);

      expect(sorter.save).not.toHaveBeenCalled();
      expect(lines(el)).toEqual([]);
    });

    it("compares with what each account has on its server now: one saved since isn't brought in again", async () => {
      const there = new CipherView();
      there.type = 1;
      there.login.username = "ana.lopez@gmail.com";
      there.login.password = "bank-pw";
      there.login.uris = [Object.assign(new LoginUriView(), { uri: "https://www.chase.com/" })];
      sorter.personalItems.mockResolvedValueOnce([there]);
      const el = await render();

      await importText(el, CHROME);

      const [, , personal] = sorter.save.mock.calls[0];
      expect(personal.map((c) => c.login.username)).toEqual(["ana"]);
      expect(lines(el)).toContain("1 was already there.");
    });

    it("stops, saving nothing, when an account's logins can't be read", async () => {
      sorter.personalItems.mockRejectedValueOnce(
        new Error("PassBundle couldn't reach the server."),
      );
      const el = await render();

      await importText(el, CHROME);

      expect(sorter.save).not.toHaveBeenCalled();
      expect(error(el)).toContain("couldn't reach the server");
    });

    it("says why when saving fails, in plain words", async () => {
      sorter.save.mockRejectedValueOnce(new Error("Your organization's plan has ended."));
      const el = await render();

      await importText(el, CHROME);

      expect(error(el)).toContain("Your organization's plan has ended.");
    });
  });
});
