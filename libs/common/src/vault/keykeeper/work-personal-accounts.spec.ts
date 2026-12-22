import { mock } from "jest-mock-extended";
import { BehaviorSubject, of } from "rxjs";

import { ApiService } from "../../abstractions/api.service";
import { OrganizationService } from "../../admin-console/abstractions/organization/organization.service.abstraction";
import { PolicyService } from "../../admin-console/abstractions/policy/policy.service.abstraction";
import { PolicyType } from "../../admin-console/enums";
import { Collection, CollectionTypes } from "../../admin-console/models/collections/collection";
import { Organization } from "../../admin-console/models/domain/organization";
import { Policy } from "../../admin-console/models/domain/policy";
import { AccountInfo, AccountService } from "../../auth/abstractions/account.service";
import { AuthService } from "../../auth/abstractions/auth.service";
import { AuthenticationStatus } from "../../auth/enums/authentication-status";
import { CollectionId, OrganizationId, UserId } from "../../types/guid";
import { CipherService, EncryptionContext } from "../abstractions/cipher.service";
import { CipherType } from "../enums";
import { Cipher } from "../models/domain/cipher";
import { CipherView } from "../models/view/cipher.view";
import { LoginUriView } from "../models/view/login-uri.view";
import { LoginView } from "../models/view/login.view";

import { KeykeeperWorkPersonalAccounts } from "./work-personal-accounts";

const WORK = "work-user" as UserId;
const HOME = "home-user" as UserId;
const GONE = "gone-user" as UserId;
const ORG = "org-1" as OrganizationId;
const OWN = "own-folder" as CollectionId;

function account(email: string): AccountInfo {
  return { email, emailVerified: true, name: undefined, creationDate: undefined };
}

function policy(type: PolicyType, enabled: boolean): Policy {
  const p = new Policy();
  p.organizationId = ORG;
  p.type = type;
  p.enabled = enabled;
  return p;
}

function folder(type: number, email: string | undefined, id = OWN): Collection {
  return {
    id,
    organizationId: ORG,
    type,
    defaultUserCollectionEmail: email,
  } as unknown as Collection;
}

function login(username: string, uri: string, organizationId?: string): CipherView {
  const c = new CipherView();
  c.type = CipherType.Login;
  c.organizationId = organizationId;
  c.login = new LoginView();
  c.login.username = username;
  const u = new LoginUriView();
  u.uri = uri;
  c.login.uris = [u];
  return c;
}

describe("a work account and a personal account side by side (DESIGN.md, Work and personal)", () => {
  const accountService = mock<AccountService>();
  const authService = mock<AuthService>();
  const policyService = mock<PolicyService>();
  const organizationService = mock<OrganizationService>();
  const cipherService = mock<CipherService>();
  const collections = { encryptedCollections$: jest.fn() };
  const apiService = mock<ApiService>();
  let statuses: Record<UserId, AuthenticationStatus>;
  let sut: KeykeeperWorkPersonalAccounts;

  beforeEach(() => {
    jest.resetAllMocks();
    statuses = {
      [WORK]: AuthenticationStatus.Unlocked,
      [HOME]: AuthenticationStatus.Locked,
      [GONE]: AuthenticationStatus.LoggedOut,
    } as Record<UserId, AuthenticationStatus>;
    accountService.accounts$ = new BehaviorSubject({
      [WORK]: account("ana@harbor-dental.example"),
      [HOME]: account("ana.lopez@gmail.com"),
      [GONE]: account("old@example.test"),
    } as Record<UserId, AccountInfo>);
    authService.authStatuses$ = new BehaviorSubject(statuses);
    authService.authStatusFor$.mockImplementation((id) => of(statuses[id]));
    policyService.policies$.mockImplementation((id) =>
      of(
        id === WORK
          ? [policy(PolicyType.OrganizationDataOwnership, true)]
          : [policy(PolicyType.OrganizationDataOwnership, false)],
      ),
    );
    policyService.policiesByType$.mockImplementation((_type, id) =>
      of(id === WORK ? [policy(PolicyType.OrganizationDataOwnership, true)] : []),
    );
    policyService.policyAppliesToUser$.mockImplementation((_type, id) => of(id === WORK));
    collections.encryptedCollections$.mockReturnValue(
      of([
        folder(
          CollectionTypes.DefaultUserCollection,
          "bo@harbor-dental.example",
          "bos" as CollectionId,
        ),
        folder(CollectionTypes.DefaultUserCollection, undefined),
      ]),
    );
    sut = new KeykeeperWorkPersonalAccounts(
      accountService,
      authService,
      policyService,
      organizationService,
      cipherService,
      collections,
      apiService,
    );
  });

  it("reads an account's logins from its server, opened with its keys, and says when it can't", async () => {
    apiService.send.mockResolvedValue({
      data: [
        { id: "a", type: 1, revisionDate: "2026-12-21T10:00:00Z" },
        {
          id: "b",
          type: 1,
          revisionDate: "2026-12-21T10:00:00Z",
          deletedDate: "2026-12-21T11:00:00Z",
        },
      ],
    });
    cipherService.decrypt.mockImplementation(async (c) =>
      Object.assign(new CipherView(), { id: c.id, deletedDate: c.deletedDate }),
    );
    const items = await sut.freshItems(HOME);
    expect(apiService.send).toHaveBeenCalledWith("GET", "/ciphers", null, HOME, true);
    expect(cipherService.decrypt).toHaveBeenCalledWith(expect.anything(), HOME);
    expect(items.map((c) => c.id)).toEqual(["a"]);
    apiService.send.mockRejectedValue(new Error("Couldn't reach the server."));
    await expect(sut.freshItems(HOME)).rejects.toThrow("Couldn't reach the server.");
  });

  it("lists every signed-in account as work or personal, locked ones too", async () => {
    await expect(sut.accounts()).resolves.toEqual([
      { userId: WORK, email: "ana@harbor-dental.example", kind: "work", unlocked: true },
      { userId: HOME, email: "ana.lopez@gmail.com", kind: "personal", unlocked: false },
    ]);
  });

  it("tells the classifier the work account's domains, sites, usernames, and its organization's websites", async () => {
    const org = new Organization();
    org.id = ORG;
    org.keykeeperEmailDomains = ["harbor-dental.example"];
    org.keykeeperWorkSites = ["intuit.com"];
    organizationService.organizations$.mockReturnValue(of([org]));
    const deleted = login("old", "https://old.example.test/", ORG);
    deleted.deletedDate = new Date();
    cipherService.getAllDecrypted.mockResolvedValue([
      login("ana@harbor-dental.example", "https://portal.harbor-dental.example/", ORG),
      login("frontdesk", "https://scheduler.example.test/"),
      deleted,
    ]);
    await expect(sut.workSide(WORK)).resolves.toEqual({
      orgDomains: ["harbor-dental.example"],
      workSites: ["intuit.com"],
      sharedWebsites: ["https://portal.harbor-dental.example/"],
      email: "ana@harbor-dental.example",
      usernames: ["ana@harbor-dental.example", "frontdesk"],
    });
  });

  it("doesn't take a login in the person's own folder as the organization's word on its site", async () => {
    organizationService.organizations$.mockReturnValue(of([]));
    const mine = login("ana.lopez@gmail.com", "https://mail.google.com/", ORG);
    mine.collectionIds = [OWN];
    const both = login("front@harbor-dental.example", "https://scheduler.example.test/", ORG);
    both.collectionIds = [OWN, "team"];
    cipherService.getAllDecrypted.mockResolvedValue([mine, both]);
    const side = await sut.workSide(WORK);
    expect(side.sharedWebsites).toEqual(["https://scheduler.example.test/"]);
  });

  it("lets an item out only where its folder lets the person see its password, share it, and delete it", async () => {
    const grid = {
      seePasswords: true,
      create: true,
      edit: true,
      delete: true,
      export: false,
      share: true,
      print: true,
      viewHistory: true,
      manage: false,
    };
    const inFolder = (change: Partial<typeof grid>) =>
      collections.encryptedCollections$.mockReturnValue(
        of([
          Object.assign(folder(CollectionTypes.DefaultUserCollection, undefined), {
            keykeeper: { ...grid, ...change },
          }),
        ]),
      );
    const item = login("ana", "https://portal.harbor-dental.example/", ORG);
    item.collectionIds = [OWN];
    inFolder({});
    await expect(sut.mayTakeOut(WORK, item)).resolves.toBe(true);
    for (const change of [{ seePasswords: false }, { share: false }, { delete: false }]) {
      inFolder(change);
      await expect(sut.mayTakeOut(WORK, item)).resolves.toBe(false);
    }
    inFolder({});
    item.viewPassword = false;
    await expect(sut.mayTakeOut(WORK, item)).resolves.toBe(false);
    // The person's own.
    await expect(sut.mayTakeOut(HOME, login("ana", "https://x.example/"))).resolves.toBe(true);
  });

  it("gives only a locked account's email, never opening its items", async () => {
    await expect(sut.personalSide(HOME)).resolves.toEqual({
      email: "ana.lopez@gmail.com",
      usernames: [],
    });
    expect(cipherService.getAllDecrypted).not.toHaveBeenCalled();
  });

  it("finds the account's own folder, never someone else's, and none where the policy doesn't bind it", async () => {
    await expect(sut.ownFolder(WORK)).resolves.toEqual({ organizationId: ORG, collectionId: OWN });
    await expect(sut.ownFolder(HOME)).resolves.toBeNull();
    collections.encryptedCollections$.mockReturnValue(
      of([
        folder(CollectionTypes.DefaultUserCollection, "bo@harbor-dental.example"),
        folder(CollectionTypes.SharedCollection, undefined),
      ]),
    );
    await expect(sut.ownFolder(WORK)).resolves.toBeNull();
  });

  it("saves into a work account's own folder with that account's keys and session", async () => {
    cipherService.encrypt.mockImplementation(async (view, userId) => {
      const cipher = new Cipher();
      cipher.organizationId = view.organizationId;
      cipher.collectionIds = view.collectionIds;
      return { cipher, encryptedFor: userId } as EncryptionContext;
    });
    apiService.send.mockResolvedValue({ id: "new-1", type: 1, collectionIds: [OWN] });
    const view = login("ana@harbor-dental.example", "https://login.microsoftonline.com/");
    await expect(sut.saveInAccount(WORK, [view])).resolves.toEqual(["new-1"]);
    expect(cipherService.encrypt).toHaveBeenCalledWith(view, WORK);
    expect(view.organizationId).toBe(ORG);
    expect(view.collectionIds).toEqual([OWN]);
    expect(apiService.send).toHaveBeenCalledWith(
      "POST",
      "/ciphers/create",
      expect.objectContaining({ collectionIds: [OWN] }),
      WORK,
      true,
    );
    expect(cipherService.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ id: "new-1" }),
      WORK,
    );
  });

  it("saves into a personal account's Personal, and refuses while it's locked", async () => {
    await expect(sut.saveInAccount(HOME, [login("a", "https://a.example.test/")])).rejects.toThrow(
      "Unlock that account first",
    );
    expect(apiService.send).not.toHaveBeenCalled();
    statuses[HOME] = AuthenticationStatus.Unlocked;
    cipherService.encrypt.mockImplementation(async (view, userId) => {
      const cipher = new Cipher();
      cipher.collectionIds = view.collectionIds;
      return { cipher, encryptedFor: userId } as EncryptionContext;
    });
    apiService.send.mockResolvedValue({ id: "new-2", type: 1 });
    await expect(sut.saveInAccount(HOME, [login("a", "https://a.example.test/")])).resolves.toEqual(
      ["new-2"],
    );
    expect(apiService.send).toHaveBeenCalledWith("POST", "/ciphers", expect.anything(), HOME, true);
  });

  it("refuses a work account the policy binds that has no folder of its own yet", async () => {
    collections.encryptedCollections$.mockReturnValue(of([]));
    await expect(sut.saveInAccount(WORK, [login("a", "https://a.example.test/")])).rejects.toThrow(
      "isn't ready yet",
    );
    expect(apiService.send).not.toHaveBeenCalled();
  });
});
