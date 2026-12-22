import { TestBed } from "@angular/core/testing";
import { Router } from "@angular/router";
import { mock } from "jest-mock-extended";
import { BehaviorSubject, of } from "rxjs";

import { CollectionService } from "@bitwarden/admin-console/common";
import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { OrganizationService } from "@bitwarden/common/admin-console/abstractions/organization/organization.service.abstraction";
import { PolicyService } from "@bitwarden/common/admin-console/abstractions/policy/policy.service.abstraction";
import { Organization } from "@bitwarden/common/admin-console/models/domain/organization";
import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { AuthService } from "@bitwarden/common/auth/abstractions/auth.service";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { CipherId, CollectionId, OrganizationId, UserId } from "@bitwarden/common/types/guid";
import { CipherService } from "@bitwarden/common/vault/abstractions/cipher.service";
import { CipherType } from "@bitwarden/common/vault/enums";
import {
  KeykeeperWorkPersonalAccounts,
  WorkPersonalAccount,
} from "@bitwarden/common/vault/keykeeper/work-personal-accounts";
import { CipherData } from "@bitwarden/common/vault/models/data/cipher.data";
import { CipherResponse } from "@bitwarden/common/vault/models/response/cipher.response";
import { AttachmentView } from "@bitwarden/common/vault/models/view/attachment.view";
import { CipherView } from "@bitwarden/common/vault/models/view/cipher.view";
import { Fido2CredentialView } from "@bitwarden/common/vault/models/view/fido2-credential.view";
import { DialogService, ToastService } from "@bitwarden/components";
import { PasswordRepromptService } from "@bitwarden/vault";

import { copyOf, KeykeeperSortFixComponent } from "./keykeeper-sort-fix.component";

const WORK = "work-user" as UserId;
const HOME = "home-user" as UserId;
const ORG = "org-1" as OrganizationId;
const DAY = 24 * 60 * 60 * 1000;
/** The revision of every login here, as the extension has it. */
const REV = new Date("2026-12-21T10:00:00.000Z");

const work: WorkPersonalAccount = {
  userId: WORK,
  email: "ana@harbor-dental.example",
  kind: "work",
  unlocked: true,
};
const home: WorkPersonalAccount = {
  userId: HOME,
  email: "ana.lopez@gmail.com",
  kind: "personal",
  unlocked: true,
};

// DESIGN.md, "Work and personal", "Fixing a sort".
describe("moving a login an import sorted to the other account, in the extension", () => {
  let active: BehaviorSubject<{ id: UserId }>;
  const cipherService = mock<CipherService>();
  const apiService = mock<ApiService>();
  const dialogService = mock<DialogService>();
  const toastService = mock<ToastService>();
  const router = mock<Router>();
  const organizationService = mock<OrganizationService>();
  const reprompt = mock<PasswordRepromptService>();
  let accounts: ReturnType<typeof mock<KeykeeperWorkPersonalAccounts>>;
  let sut: KeykeeperSortFixComponent;
  let stored: Record<string, CipherData>;

  function item(id: string, organizationId?: string): CipherView {
    const c = new CipherView();
    c.id = id;
    c.name = "Amazon";
    c.organizationId = organizationId;
    c.revisionDate = REV;
    if (organizationId != null) {
      c.collectionIds = ["own" as CollectionId];
    }
    return c;
  }

  function sorted(id: string, daysAgo: number) {
    stored[id] = new CipherData(
      new CipherResponse({
        id,
        type: 1,
        keykeeperSortedAt: new Date(Date.now() - daysAgo * DAY).toISOString(),
      }),
    );
  }

  beforeEach(() => {
    jest.resetAllMocks();
    stored = {};
    active = new BehaviorSubject({ id: WORK });
    const accountService = mock<AccountService>();
    (accountService as any).activeAccount$ = active;
    cipherService.ciphers$.mockImplementation(() => of(stored as Record<CipherId, CipherData>));
    organizationService.organizations$.mockReturnValue(
      of([Object.assign(new Organization(), { id: ORG, name: "Harbor Dental" })]),
    );
    router.navigate.mockResolvedValue(true);
    const i18n = mock<I18nService>();
    i18n.t.mockImplementation((key: string) => key);
    TestBed.configureTestingModule({
      providers: [
        { provide: AccountService, useValue: accountService },
        { provide: CipherService, useValue: cipherService },
        { provide: ApiService, useValue: apiService },
        { provide: OrganizationService, useValue: organizationService },
        { provide: DialogService, useValue: dialogService },
        { provide: ToastService, useValue: toastService },
        { provide: I18nService, useValue: i18n },
        { provide: Router, useValue: router },
        { provide: PasswordRepromptService, useValue: reprompt },
        { provide: AuthService, useValue: mock<AuthService>() },
        { provide: PolicyService, useValue: mock<PolicyService>() },
        { provide: CollectionService, useValue: mock<CollectionService>() },
      ],
    });
    sut = TestBed.runInInjectionContext(() => new KeykeeperSortFixComponent());
    accounts = mock<KeykeeperWorkPersonalAccounts>();
    accounts.accounts.mockResolvedValue([work, home]);
    accounts.mayTakeOut.mockResolvedValue(true);
    reprompt.passwordRepromptCheck.mockResolvedValue(true);
    accounts.ownFolder.mockResolvedValue({
      organizationId: ORG,
      collectionId: "own" as CollectionId,
    });
    (sut as any).accounts = accounts;
    // As stored: the revision the extension has, and no files.
    cipherService.get.mockImplementation(
      async (id: string) => ({ id, revisionDate: REV, attachments: [] }) as any,
    );
    cipherService.decrypt.mockImplementation(async (c: any) => item(c.id, ORG));
  });

  /**
   * The servers' answers: the move's question and marks answered, the move taken, unless `step`
   * answers otherwise for a path.
   */
  const answering = (step?: (path: string) => unknown) =>
    apiService.send.mockImplementation(async (_method: string, path: string) => {
      const answer = step?.(path);
      if (answer !== undefined) {
        return answer instanceof Function ? answer() : answer;
      }
      if (path.endsWith("/move-check")) {
        return { moved: false };
      }
      return path.endsWith("/sorted") ? { marked: ["copy-1"] } : { moved: true };
    });
  const paths = () => apiService.send.mock.calls.map(([, path]) => path);

  const offered = () => (sut as any).fix();
  const whyNot = () => (sut as any).whyNot();
  /** The server's answer to a refusal, as ApiService throws it. */
  const refusal = (message: string) => Object.assign(new Error(message), { statusCode: 400 });

  it("offers Move to Personal on a work login an import sorted, within 7 days", async () => {
    sorted("a", 6.9);
    await sut.load(item("a", ORG));
    expect(offered()).toEqual(expect.objectContaining({ to: "personal", other: home }));
  });

  it("offers nothing after 7 days, for a login no import sorted, or without the other account unlocked", async () => {
    sorted("a", 7.1);
    await sut.load(item("a", ORG));
    expect(offered()).toBeNull();
    await sut.load(item("b", ORG));
    expect(offered()).toBeNull();
    sorted("a", 1);
    accounts.accounts.mockResolvedValue([work, { ...home, unlocked: false }]);
    await sut.load(item("a", ORG));
    expect(offered()).toBeNull();
    accounts.accounts.mockResolvedValue([work]);
    await sut.load(item("a", ORG));
    expect(offered()).toBeNull();
  });

  it("offers Move to Work on a personal login an import sorted, and nothing on the work account's own Personal", async () => {
    active.next({ id: HOME });
    sorted("p", 1);
    await sut.load(item("p"));
    expect(offered()).toEqual(expect.objectContaining({ to: "work", other: work }));
    active.next({ id: WORK });
    await sut.load(item("p"));
    expect(offered()).toBeNull();
  });

  it("moves out of Work in order: its server's word, the copy saved, the server takes it out, then the mark", async () => {
    sorted("a", 2);
    const cipher = item("a", ORG);
    await sut.load(cipher);
    const fix = offered();
    const order: string[] = [];
    accounts.saveInAccount.mockImplementation(async () => {
      order.push("copy");
      return ["copy-1"];
    });
    answering((path) => {
      order.push(path);
      return undefined;
    });

    await sut.moveTo(fix, cipher, WORK);

    expect(accounts.saveInAccount).toHaveBeenCalledWith(HOME, [
      expect.objectContaining({ organizationId: undefined, collectionIds: [], id: "" }),
    ]);
    expect(order).toEqual([
      "/keykeeper/ciphers/a/move-check",
      "copy",
      "/keykeeper/ciphers/a/move-to-personal",
      "/keykeeper/ciphers/sorted",
    ]);
    const sent = (path: string) => apiService.send.mock.calls.find(([, p]) => p === path)[2];
    expect(sent("/keykeeper/ciphers/a/move-check")).toEqual({ revisionDate: REV.toISOString() });
    expect(sent("/keykeeper/ciphers/a/move-to-personal")).toEqual({
      revisionDate: REV.toISOString(),
    });
    expect(sent("/keykeeper/ciphers/sorted")).toEqual({
      ids: ["copy-1"],
      sortedAt: fix.sortedAt.toISOString(),
    });
    expect(cipherService.delete).toHaveBeenCalledWith("a", WORK);
  });

  it("writes nothing anywhere when its server says no first", async () => {
    sorted("a", 2);
    const cipher = item("a", ORG);
    await sut.load(cipher);
    const words = "Someone else at your organization has changed this item, so it stays in Work.";
    answering((path) =>
      path.endsWith("/move-check")
        ? () => {
            throw refusal(words);
          }
        : undefined,
    );

    await expect(sut.moveTo(offered(), cipher, WORK)).rejects.toThrow(words);

    expect(accounts.saveInAccount).not.toHaveBeenCalled();
    expect(paths()).toEqual(["/keykeeper/ciphers/a/move-check"]);
    expect(cipherService.delete).not.toHaveBeenCalled();
  });

  it("copies the login as it's stored now: one changed since it opened, or with a file now, stays", async () => {
    sorted("a", 2);
    const cipher = item("a", ORG);
    await sut.load(cipher);
    const fix = offered();
    answering();
    for (const now of [
      { revisionDate: new Date(REV.getTime() + 1000), attachments: [] },
      { revisionDate: REV, attachments: [{ id: "file" }] },
      null,
    ]) {
      cipherService.get.mockResolvedValue(now as any);
      await expect(sut.moveTo(fix, cipher, WORK)).rejects.toThrow("keykeeperMoveChanged");
    }
    expect(accounts.saveInAccount).not.toHaveBeenCalled();
    expect(apiService.send).not.toHaveBeenCalled();
  });

  it("deletes the copy again when the work account's server refuses the move", async () => {
    sorted("a", 2);
    const cipher = item("a", ORG);
    await sut.load(cipher);
    accounts.saveInAccount.mockResolvedValue(["copy-1"]);
    answering((path) =>
      path.endsWith("/move-to-personal")
        ? () => {
            throw refusal(
              "Items in Work can be moved to Personal only in the 7 days after an import sorted them.",
            );
          }
        : undefined,
    );

    await expect(sut.moveTo(offered(), cipher, WORK)).rejects.toThrow("only in the 7 days");

    expect(apiService.send).toHaveBeenCalledWith("DELETE", "/ciphers/copy-1", null, HOME, false);
    expect(cipherService.delete).toHaveBeenCalledWith("copy-1", HOME);
    expect(cipherService.delete).not.toHaveBeenCalledWith("a", WORK);
    expect(paths()).not.toContain("/keykeeper/ciphers/sorted");
  });

  it("moves into Work: the copy saved in the own folder, the personal one taken out by its server, then the mark", async () => {
    active.next({ id: HOME });
    sorted("p", 1);
    const cipher = item("p");
    await sut.load(cipher);
    accounts.saveInAccount.mockResolvedValue(["copy-2"]);
    answering();

    await sut.moveTo(offered(), cipher, HOME);

    expect(accounts.saveInAccount).toHaveBeenCalledWith(WORK, [expect.any(CipherView)]);
    expect(apiService.send).toHaveBeenCalledWith(
      "POST",
      "/keykeeper/ciphers/p/move-to-work",
      { revisionDate: REV.toISOString() },
      HOME,
      true,
    );
    expect(apiService.send).toHaveBeenCalledWith(
      "POST",
      "/keykeeper/ciphers/sorted",
      expect.objectContaining({ ids: ["copy-2"] }),
      WORK,
      true,
    );
    expect(cipherService.delete).toHaveBeenCalledWith("p", HOME);
    expect(cipherService.softDeleteWithServer).not.toHaveBeenCalled();
    expect(cipherService.deleteWithServer).not.toHaveBeenCalled();
  });

  it("offers nothing for a login in another folder too", async () => {
    sorted("a", 1);
    const cipher = item("a", ORG);
    cipher.collectionIds = ["own" as CollectionId, "team" as CollectionId];
    await sut.load(cipher);
    expect(offered()).toBeNull();
    accounts.ownFolder.mockResolvedValue(null);
    await sut.load(item("a", ORG));
    expect(offered()).toBeNull();
  });

  it("says why instead of offering it: hidden or not to be shared, with attachments, or not opened whole", async () => {
    sorted("a", 1);
    const cases: [string, string, (c: CipherView) => void][] = [
      [
        "not allowed",
        "keykeeperMoveNotAllowed",
        () => accounts.mayTakeOut.mockResolvedValue(false),
      ],
      [
        "attachments",
        "keykeeperMoveHasAttachments",
        (c) => (c.attachments = [new AttachmentView()]),
      ],
      ["didn't open", "keykeeperMoveNotAllOpens", (c) => (c.decryptionFailure = true)],
      [
        "a passkey that didn't open",
        "keykeeperMoveNotAllOpens",
        () => (stored["a"].login = { fido2Credentials: [{}] } as any),
      ],
    ];
    for (const [, why, change] of cases) {
      accounts.mayTakeOut.mockResolvedValue(true);
      sorted("a", 1);
      const cipher = item("a", ORG);
      change(cipher);
      await sut.load(cipher);
      expect(offered()).toBeNull();
      expect(whyNot()).toBe(why);
      // Nor when it changed after it was offered: nothing is copied.
      const fix = { to: "personal", other: home, sortedAt: new Date() } as any;
      await expect(sut.moveTo(fix, cipher, WORK)).rejects.toThrow(why);
    }
    expect(accounts.saveInAccount).not.toHaveBeenCalled();
    expect(apiService.send).not.toHaveBeenCalled();
  });

  it("offers nothing, and says nothing, for an item that isn't a login", async () => {
    sorted("a", 1);
    const card = item("a", ORG);
    card.type = CipherType.Card;
    await sut.load(card);
    expect(offered()).toBeNull();
    expect(whyNot()).toBeNull();
  });

  it("copies one that asks for the master password only once it's given", async () => {
    sorted("a", 1);
    const cipher = item("a", ORG);
    (sut as any).cipher = () => cipher;
    await sut.load(cipher);
    dialogService.openSimpleDialog.mockResolvedValue(true);
    reprompt.passwordRepromptCheck.mockResolvedValue(false);
    await (sut as any).move();
    expect(reprompt.passwordRepromptCheck).toHaveBeenCalledWith(cipher);
    expect(accounts.saveInAccount).not.toHaveBeenCalled();
  });

  it("goes on when only the mark fails, so no copy is left behind", async () => {
    sorted("a", 1);
    const cipher = item("a", ORG);
    await sut.load(cipher);
    accounts.saveInAccount.mockResolvedValue(["copy-1"]);
    answering((path) =>
      path.endsWith("/sorted")
        ? () => {
            throw refusal("Not here.");
          }
        : undefined,
    );
    await sut.moveTo(offered(), cipher, WORK);
    expect(cipherService.delete).toHaveBeenCalledWith("a", WORK);
  });

  it("never deletes the only copy when the answer is lost: its server says whether it moved", async () => {
    sorted("a", 1);
    const cipher = item("a", ORG);
    await sut.load(cipher);
    const fix = offered();
    accounts.saveInAccount.mockResolvedValue(["copy-1"]);
    const deleted = () =>
      apiService.send.mock.calls.filter(([method]) => method === "DELETE").length;
    const status = (statusCode: number) =>
      Object.assign(new Error(`status ${statusCode}`), { statusCode });
    const lost = (asked: () => unknown, failed: unknown = new TypeError("Failed to fetch")) => {
      let questions = 0;
      answering((path) => {
        if (path.endsWith("/move-to-personal")) {
          return () => {
            throw failed;
          };
        }
        // The first question passes; the one after the lost answer is `asked`.
        return path.endsWith("/move-check") && questions++ > 0 ? asked : undefined;
      });
    };

    // It moved: the server's receipt.
    lost(() => ({ moved: true }));
    await expect(sut.moveTo(fix, cipher, WORK)).resolves.toBeUndefined();
    expect(deleted()).toBe(0);
    // Nobody can say: both stay, and it says so, whatever the lookup answers.
    for (const lookup of [
      new TypeError("Failed to fetch"),
      status(429),
      status(401),
      status(403),
      status(500),
    ]) {
      for (const failed of [
        new TypeError("Failed to fetch"),
        status(500),
        status(404),
        status(401),
      ]) {
        apiService.send.mockClear();
        lost(() => {
          throw lookup;
        }, failed);
        await expect(sut.moveTo(fix, cipher, WORK)).rejects.toThrow("keykeeperMoveUnclear");
        expect(deleted()).toBe(0);
      }
    }
    // It didn't: the copy goes again.
    apiService.send.mockClear();
    lost(() => ({ moved: false }));
    await expect(sut.moveTo(fix, cipher, WORK)).rejects.toThrow("Failed to fetch");
    expect(deleted()).toBe(1);
    // A server failing with its own words is no refusal: it asks.
    apiService.send.mockClear();
    lost(() => ({ moved: true }), Object.assign(new Error("Busy."), { statusCode: 503 }));
    await expect(sut.moveTo(fix, cipher, WORK)).resolves.toBeUndefined();
    expect(deleted()).toBe(0);
  });

  it("asks first, in the design's words, and moves nothing on Cancel", async () => {
    sorted("a", 2);
    const cipher = item("a", ORG);
    (sut as any).cipher = () => cipher;
    await sut.load(cipher);
    dialogService.openSimpleDialog.mockResolvedValue(false);
    await (sut as any).move();
    expect(dialogService.openSimpleDialog).toHaveBeenCalledWith(
      expect.objectContaining({
        content: {
          key: "keykeeperMoveToPersonalConfirm",
          placeholders: ["Amazon", "Harbor Dental"],
        },
        acceptButtonText: { key: "keykeeperMove" },
      }),
    );
    expect(accounts.saveInAccount).not.toHaveBeenCalled();
  });

  it("copies everything an item has but its id, owner, folders, and key", () => {
    const original = item("a", ORG);
    const passkey = new Fido2CredentialView();
    original.login.fido2Credentials = [passkey];
    original.passwordHistory = [{ password: "before", lastUsedDate: new Date() } as any];
    original.reprompt = 1;
    original.favorite = true;
    const kept = ["login", "passwordHistory", "fields", "reprompt", "favorite", "notes"] as const;
    original.collectionIds = ["own"];
    original.folderId = "f";
    const copy = copyOf(original);
    expect(copy).not.toBe(original);
    expect(copy.id).toBe("");
    expect(copy.organizationId).toBeUndefined();
    expect(copy.collectionIds).toEqual([]);
    expect(copy.folderId).toBeUndefined();
    expect(copy.name).toBe("Amazon");
    for (const part of kept) {
      expect(copy[part]).toEqual(original[part]);
    }
    expect(copy.login.fido2Credentials).toEqual([passkey]);
    expect(original.organizationId).toBe(ORG);
  });
});
