import { mock } from "jest-mock-extended";
import { BehaviorSubject, of, Subject } from "rxjs";

import { OrganizationService } from "@bitwarden/common/admin-console/abstractions/organization/organization.service.abstraction";
import {
  FOLDER_PRESETS,
  FolderGrid,
} from "@bitwarden/common/admin-console/keykeeper/folder-permissions";
import { Organization } from "@bitwarden/common/admin-console/models/domain/organization";
import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { AuthService } from "@bitwarden/common/auth/abstractions/auth.service";
import { AuthenticationStatus } from "@bitwarden/common/auth/enums/authentication-status";
import { ErrorResponse } from "@bitwarden/common/models/response/error.response";
import { SyncService } from "@bitwarden/common/platform/sync";
import { UserId } from "@bitwarden/common/types/guid";
import { CipherService } from "@bitwarden/common/vault/abstractions/cipher.service";
import { newTemplateDefinitionField } from "@bitwarden/common/vault/keykeeper/templates";
import { CipherView } from "@bitwarden/common/vault/models/view/cipher.view";

import { CollectionService } from "../collections";
import { OrganizationUserService } from "../organization-user";

import { KeykeeperJoinChecks } from "./join-checks";
import { KeykeeperMspRequests } from "./msp-requests";
import { KeykeeperTemplateSender } from "./msp-template-sender";
import { MspTemplates, PendingMember } from "./msp-types";
import { duplicateCopies, KeykeeperMspWork } from "./msp-work";

const USER = "user-1" as UserId;

function setup() {
  const requests = mock<KeykeeperMspRequests>();
  requests.organizationsWaiting.mockResolvedValue({ pending: [], joining: [] });
  const sender = mock<KeykeeperTemplateSender>();
  const accountService = mock<AccountService>();
  accountService.activeAccount$ = new BehaviorSubject({ id: USER } as any);
  const authService = mock<AuthService>();
  authService.getAuthStatus.mockResolvedValue(AuthenticationStatus.Unlocked);
  const cipherService = mock<CipherService>();
  cipherService.getAllDecrypted.mockResolvedValue([]);
  const organizationService = mock<OrganizationService>();
  const dental = {
    id: "dental",
    name: "Acme Dental",
    isOwner: true,
    isAdmin: true,
  } as Organization;
  organizationService.organizations$.mockReturnValue(of([dental]));
  const collectionService = mock<CollectionService>();
  collectionService.decryptedCollections$.mockReturnValue(of([]));
  const organizationUserService = mock<OrganizationUserService>();
  organizationUserService.buildConfirmRequest.mockImplementation((organization) =>
    of({ key: `org-key-of-${organization.id}`, defaultUserCollectionName: undefined }),
  );
  requests.confirmOnItsOwn.mockResolvedValue(undefined);
  // Read fresh after a refused confirm: nobody else confirmed them, unless a test says so.
  requests.isConfirmed.mockResolvedValue(false);
  const syncService = mock<SyncService>();
  // What the checks vouch for is join-checks.spec.ts's; here, whoever the server lets in automatically.
  const joinChecks = mock<KeykeeperJoinChecks>();
  joinChecks.onItsOwn.mockImplementation(async (_userId, pending) =>
    pending.filter((p) => p.autoConfirm),
  );
  // Which clients carry a client seal is join-checks.spec.ts's; here, all of them.
  joinChecks.trustedClients.mockImplementation(async (_userId, _mspId, clients) => clients);
  const work = new KeykeeperMspWork(
    requests,
    sender,
    accountService,
    authService,
    cipherService,
    organizationService,
    collectionService,
    organizationUserService,
    syncService,
    joinChecks,
  );
  return {
    work,
    requests,
    sender,
    authService,
    cipherService,
    organizationService,
    collectionService,
    organizationUserService,
    joinChecks,
  };
}

const member = (organizationId: string, memberId: string, autoConfirm = true): PendingMember => ({
  organizationId,
  memberId,
  userId: `user-${memberId}`,
  email: `${memberId}@example.test`,
  publicKey: "AAEC",
  keykeeperKemPublicKey: `hybrid-key-of-${memberId}`,
  autoConfirm,
});

describe("MSP background work", () => {
  it("confirms members waiting in clients the person has the key for, leaves the ones needing approval, and reports the ones it couldn't", async () => {
    const { work, requests, organizationUserService } = setup();
    requests.pending.mockResolvedValue([
      member("dental", "ana"),
      member("dental", "ben"),
      member("dental", "dee", false),
      member("unknown-org", "cy"),
    ]);
    requests.confirmOnItsOwn.mockImplementation(async (_org, memberId) => {
      if (memberId === "ben") {
        throw new Error("Already confirmed");
      }
    });
    const updated = jest.fn();
    work.updated$.subscribe(updated);

    const result = await work.confirmPending("msp-1");

    expect(result).toEqual({
      confirmed: 1,
      failed: ["ben@example.test in Acme Dental: Already confirmed"],
    });
    expect(requests.confirmOnItsOwn).toHaveBeenCalledTimes(2);
    expect(requests.confirmOnItsOwn.mock.calls.map((c) => c[1])).toEqual(["ana", "ben"]);
    // Upstream's request, made with the client's key, wrapped to the member's
    // own quantum-safe key and naming them.
    expect(requests.confirmOnItsOwn.mock.calls[0]).toEqual([
      "dental",
      "ana",
      { key: "org-key-of-dental", defaultUserCollectionName: undefined },
    ]);
    expect(organizationUserService.buildConfirmRequest.mock.calls[0][1]).toEqual({
      userId: "user-ana",
      keykeeperKemPublicKey: "hybrid-key-of-ana",
    });
    expect(updated).toHaveBeenCalledTimes(1);
  });

  it("confirms only those the checks let in, announces each on this device, and remembers the seal it used", async () => {
    const { work, requests, joinChecks } = setup();
    requests.pending.mockResolvedValue([member("dental", "ana"), member("dental", "ben")]);
    joinChecks.onItsOwn.mockImplementation(async (_userId, pending) =>
      pending.filter((p) => p.memberId === "ben"),
    );
    const letIn: unknown[] = [];
    work.letIn$.subscribe((l) => letIn.push(l));

    expect(await work.confirmPending("msp-1")).toEqual({ confirmed: 1, failed: [] });
    expect(requests.confirmOnItsOwn.mock.calls.map((c) => c[1])).toEqual(["ben"]);
    expect(letIn).toEqual([{ email: "ben@example.test", organizationName: "Acme Dental" }]);
    expect(joinChecks.markLetIn.mock.calls.map((c) => c[1].memberId)).toEqual(["ben"]);
  });

  it("never confirms in an organization where the person isn't an owner or admin, though they hold its key", async () => {
    const { work, requests, organizationService, joinChecks } = setup();
    organizationService.organizations$.mockReturnValue(
      of([
        { id: "dental", name: "Acme Dental", isOwner: false, isAdmin: true } as Organization,
        { id: "family", name: "Family", isOwner: false, isAdmin: false } as Organization,
      ]),
    );
    requests.organizationsWaiting.mockResolvedValue({
      pending: [member("dental", "ana"), member("family", "mallory")],
      joining: [],
    });
    requests.list.mockResolvedValue([]);

    expect(await work.run()).toEqual([]);
    expect(joinChecks.onItsOwn.mock.calls[0][1].map((p) => p.memberId)).toEqual(["ana"]);
    expect(requests.confirmOnItsOwn.mock.calls.map((c) => c[1])).toEqual(["ana"]);
  });

  it("does nothing while the vault is locked", async () => {
    const { work, requests, authService } = setup();
    authService.getAuthStatus.mockResolvedValue(AuthenticationStatus.Locked);
    expect(await work.run()).toEqual([]);
    expect(requests.list).not.toHaveBeenCalled();
  });

  it("runs one at a time, and once more when asked during a run", async () => {
    const { work, requests } = setup();
    let release!: () => void;
    requests.list.mockImplementationOnce(
      () => new Promise((resolve) => (release = () => resolve([]))),
    );
    requests.list.mockResolvedValue([]);

    const first = work.run();
    const second = work.run();
    // Let the first run reach the MSP list, where it waits.
    for (let i = 0; i < 50 && requests.list.mock.calls.length === 0; i++) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    expect(requests.list).toHaveBeenCalledTimes(1);
    release();
    await first;
    await second;
    // The request made during the first run starts a second one.
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(requests.list).toHaveBeenCalledTimes(2);
  });

  it("in the background, confirms where the organization does so automatically and leaves the rest for an admin", async () => {
    const { work, requests } = setup();
    requests.organizationsWaiting.mockResolvedValue({
      pending: [member("dental", "ana"), member("dental", "ben", false)],
      joining: [],
    });
    requests.list.mockResolvedValue([]);
    expect(await work.run()).toEqual([]);
    expect(requests.confirmOnItsOwn).toHaveBeenCalledTimes(1);
    expect(requests.confirmOnItsOwn.mock.calls[0][1]).toBe("ana");
  });

  it("checks every organization's joining seal on each run, whether or not anyone is waiting", async () => {
    const { work, requests, joinChecks } = setup();
    const joining = [
      { organizationId: "dental", autoConfirm: false, domains: [], seal: "v3.own.1.seal" },
    ];
    requests.organizationsWaiting.mockResolvedValue({ pending: [], joining });
    requests.list.mockResolvedValue([]);
    expect(await work.run()).toEqual([]);
    expect(joinChecks.learnJoining).toHaveBeenCalledWith(USER, joining);
    expect(requests.confirmOnItsOwn).not.toHaveBeenCalled();
  });

  it("doesn't ask who's waiting when the person isn't an owner or admin anywhere", async () => {
    const { work, requests, organizationService } = setup();
    organizationService.organizations$.mockReturnValue(
      of([{ id: "dental", name: "Acme Dental", isOwner: false, isAdmin: false } as Organization]),
    );
    requests.list.mockResolvedValue([]);
    await work.run();
    expect(requests.organizationsWaiting).not.toHaveBeenCalled();
  });

  describe("two devices confirming the same person at once", () => {
    /** The server's answer to the slower of two confirms, as upstream's API service throws it. */
    const crossed = () => new ErrorResponse({ message: "User in invalid state" }, 400);

    it("says nothing in the console when the server refused its confirm and a fresh read shows them confirmed", async () => {
      const { work, requests, joinChecks } = setup();
      requests.pending.mockResolvedValue([member("dental", "ana"), member("dental", "ben")]);
      requests.confirmOnItsOwn.mockImplementation(async (_org, memberId) => {
        if (memberId === "ben") {
          throw crossed();
        }
      });
      requests.isConfirmed.mockImplementation(async (_org, memberId) => memberId === "ben");
      const letIn: unknown[] = [];
      work.letIn$.subscribe((l) => letIn.push(l));

      expect(await work.confirmPending("msp-1")).toEqual({ confirmed: 1, failed: [] });
      // Read again only for the one refused.
      expect(requests.isConfirmed.mock.calls).toEqual([["dental", "ben"]]);
      // This device didn't let ben in, so it neither says so nor remembers a seal for him.
      expect(letIn).toEqual([{ email: "ana@example.test", organizationName: "Acme Dental" }]);
      expect(joinChecks.markLetIn.mock.calls.map((c) => c[1].memberId)).toEqual(["ana"]);
    });

    it("tells an open list to read again when another device let them in first, though this one let nobody in", async () => {
      const { work, requests } = setup();
      requests.organizationsWaiting.mockResolvedValue({
        pending: [member("dental", "ben")],
        joining: [],
      });
      requests.list.mockResolvedValue([]);
      requests.confirmOnItsOwn.mockRejectedValue(crossed());
      requests.isConfirmed.mockResolvedValue(true);
      const updated = jest.fn();
      work.updated$.subscribe(updated);

      expect(await work.run()).toEqual([]);
      expect(updated).toHaveBeenCalledTimes(1);
    });

    it("still says it couldn't confirm someone when a fresh read shows them not confirmed", async () => {
      const { work, requests } = setup();
      requests.pending.mockResolvedValue([member("dental", "ben")]);
      requests.confirmOnItsOwn.mockRejectedValue(crossed());
      const updated = jest.fn();
      work.updated$.subscribe(updated);

      expect(await work.confirmPending("msp-1")).toEqual({
        confirmed: 0,
        failed: ["ben@example.test in Acme Dental: User in invalid state"],
      });
      // It asked, and the answer wasn't "confirmed": the refusal alone settles nothing.
      expect(requests.isConfirmed).toHaveBeenCalledWith("dental", "ben");
      expect(updated).not.toHaveBeenCalled();
    });

    it("leaves a crossed confirm out of what the background work reports, and keeps any other refusal", async () => {
      const { work, requests } = setup();
      requests.organizationsWaiting.mockResolvedValue({
        pending: [member("dental", "ben"), member("dental", "cy")],
        joining: [],
      });
      requests.list.mockResolvedValue([]);
      requests.confirmOnItsOwn.mockImplementation(async (_org, memberId) => {
        throw memberId === "ben"
          ? crossed()
          : new ErrorResponse(
              { message: "Only Owners can confirm Managers, Admins or Owners" },
              400,
            );
      });
      requests.isConfirmed.mockImplementation(async (_org, memberId) => memberId === "ben");

      expect(await work.run()).toEqual([
        "cy@example.test in Acme Dental: Only Owners can confirm Managers, Admins or Owners",
      ]);
      expect(requests.isConfirmed.mock.calls).toEqual([
        ["dental", "ben"],
        ["dental", "cy"],
      ]);
    });

    it("reads again only after the server refused the confirm, not when this device failed before sending it", async () => {
      const { work, requests, organizationUserService } = setup();
      requests.pending.mockResolvedValue([member("dental", "ben")]);
      organizationUserService.buildConfirmRequest.mockImplementation(() => {
        throw new Error("This browser doesn't have the organization's key");
      });
      requests.isConfirmed.mockResolvedValue(true);

      expect(await work.confirmPending("msp-1")).toEqual({
        confirmed: 0,
        failed: [
          "ben@example.test in Acme Dental: This browser doesn't have the organization's key",
        ],
      });
      expect(requests.confirmOnItsOwn).not.toHaveBeenCalled();
      expect(requests.isConfirmed).not.toHaveBeenCalled();
    });
  });

  it("only MSP admins write templates", async () => {
    const { work, requests } = setup();
    requests.organizationsWaiting.mockResolvedValue({ pending: [], joining: [] });
    requests.list.mockResolvedValue([{ id: "msp-1", name: "Northwind IT", role: "technician" }]);
    await work.run();
    expect(requests.getTemplates).not.toHaveBeenCalled();
  });
});

describe("Keeping clients' templates current", () => {
  // An MSP admin whose template's item is in a shared folder of the MSP's own
  // organization, and one client that hasn't had it yet.
  function withTemplate(grid: FolderGrid) {
    const setUp = setup();
    const { requests, sender, cipherService, organizationService, collectionService } = setUp;
    requests.list.mockResolvedValue([{ id: "msp-1", name: "Northwind IT", role: "admin" }]);
    requests.get.mockResolvedValue({
      id: "msp-1",
      name: "Northwind IT",
      role: "admin",
      staff: [],
      invites: [],
      clients: [{ id: "dental", name: "Acme Dental", you: { status: 2 } }],
    } as any);
    requests.getTemplates.mockResolvedValue({
      templates: [{ templateId: "fw", sourceCipherId: "src", allClients: true, clients: [] }],
      copies: [],
      collections: {},
    } as any);
    const source = new CipherView();
    source.id = "src";
    source.name = "Firewall";
    source.organizationId = "msp-shared" as any;
    source.collectionIds = ["shared-folder"] as any;
    source.revisionDate = new Date("2026-10-01T00:00:00Z");
    source.fields = [newTemplateDefinitionField("note", "fw")];
    cipherService.getAllDecrypted.mockResolvedValue([source]);
    organizationService.organizations$.mockReturnValue(
      of([{ id: "msp-shared", name: "Northwind IT", canEditAllCiphers: false } as Organization]),
    );
    collectionService.decryptedCollections$.mockReturnValue(
      of([
        {
          id: "shared-folder",
          organizationId: "msp-shared",
          readOnly: !grid.edit,
          hidePasswords: !grid.seePasswords,
          manage: grid.manage,
          keykeeper: grid,
        } as any,
      ]),
    );
    sender.send.mockResolvedValue({ sent: [{ id: "dental", name: "Acme Dental" }], failed: [] });
    return setUp;
  }

  it("copies a template whose item the person can share", async () => {
    const { work, sender } = withTemplate({ ...FOLDER_PRESETS.edit });
    expect(await work.run()).toEqual([]);
    expect(sender.send).toHaveBeenCalledTimes(1);
    expect(sender.send.mock.calls[0][2]).toEqual([{ id: "dental", name: "Acme Dental" }]);
  });

  it("tells an open page when it moved a duplicate copy to the client's trash", async () => {
    const { work, requests, sender, cipherService } = withTemplate({ ...FOLDER_PRESETS.edit });
    const state = await requests.getTemplates("msp-1");
    const copy = (id: string) => {
      const view = new CipherView();
      view.id = id;
      view.organizationId = "dental" as any;
      view.fields = [newTemplateDefinitionField("note", "fw", "msp-1")];
      return view;
    };
    const items = await cipherService.getAllDecrypted(USER);
    cipherService.getAllDecrypted.mockResolvedValue([...items, copy("recorded"), copy("extra")]);
    requests.getTemplates.mockResolvedValue({
      ...state,
      copies: [
        {
          templateId: "fw",
          organizationId: "dental",
          cipherId: "recorded",
          sourceRevision: "2026-10-01T00:00:00.000Z",
        },
      ],
    } as any);
    const updated = jest.fn();
    work.updated$.subscribe(updated);

    expect(await work.run()).toEqual([]);
    expect(sender.send).not.toHaveBeenCalled();
    expect(sender.removeCopies.mock.calls[0][0]).toEqual(["extra"]);
    expect(updated).toHaveBeenCalledTimes(1);
  });

  it("tells an open page about the copies it wrote even when a later MSP can't be read", async () => {
    const { work, requests, sender } = withTemplate({ ...FOLDER_PRESETS.edit });
    const [first] = await requests.list();
    requests.list.mockResolvedValue([first, { ...first, id: "msp-2" }]);
    const msp = await requests.get("msp-1");
    requests.get.mockImplementation(async (id) => {
      if (id === "msp-2") {
        throw new Error("The server couldn't be reached");
      }
      return msp;
    });
    const updated = jest.fn();
    work.updated$.subscribe(updated);

    expect(await work.run()).toHaveLength(1);
    expect(sender.send).toHaveBeenCalledTimes(1);
    expect(updated).toHaveBeenCalledTimes(1);
  });

  it("never copies into an organization the server lists as a client without a client seal this device checks", async () => {
    const setUp = withTemplate({ ...FOLDER_PRESETS.edit });
    setUp.joinChecks.trustedClients.mockResolvedValue([]);
    expect(await setUp.work.run()).toEqual([]);
    expect(setUp.sender.send).not.toHaveBeenCalled();
    expect(setUp.joinChecks.trustedClients.mock.calls[0][1]).toBe("msp-1");
  });

  it("never copies a template from someone's own vault, whatever the server names as the source", async () => {
    const setUp = withTemplate({ ...FOLDER_PRESETS.edit });
    const [source] = await setUp.cipherService.getAllDecrypted(USER);
    source.organizationId = null;
    source.collectionIds = [];
    const failures = await setUp.work.run();
    expect(failures).toHaveLength(1);
    expect(failures[0]).toContain("Firewall: That template is in Personal.");
    expect(setUp.sender.send).not.toHaveBeenCalled();
  });

  it("skips and reports, once a session, a template whose item the person can't share", async () => {
    const { work, sender } = withTemplate({ ...FOLDER_PRESETS.view });
    expect(await work.run()).toEqual([
      "Firewall: You can't share that template's item, so it isn't copied to your clients.",
    ]);
    expect(await work.run()).toEqual([]);
    expect(sender.send).not.toHaveBeenCalled();
    // Asking again says it again, and still copies nothing.
    expect(await work.run(true)).toHaveLength(1);
    expect(sender.send).not.toHaveBeenCalled();
  });
});

describe("When it looks", () => {
  const MINUTE = 60 * 1000;

  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  /** An unlocked vault that looked once at the start, as after an unlock. */
  async function open(status = AuthenticationStatus.Unlocked) {
    const all = setup();
    all.authService.authStatusFor$.mockReturnValue(of(status));
    all.cipherService.ciphers$.mockReturnValue(of({}));
    const messages = new Subject<Record<string, unknown>>();
    all.work.start(messages);
    await jest.advanceTimersByTimeAsync(MINUTE);
    const looks = () => all.requests.organizationsWaiting.mock.calls.length;
    return { ...all, messages, looks, before: looks() };
  }

  it("looks seconds after the server says to, once for a burst", async () => {
    const { messages, looks, before } = await open();
    expect(before).toBe(1);

    for (let n = 0; n < 20; n++) {
      messages.next({ command: "keykeeperSyncSettings", userId: USER });
    }
    await jest.advanceTimersByTimeAsync(5000);

    expect(looks()).toBe(2);
  });

  it("tells an open list to read again once the server says someone joined, though another device let them in and nobody waits", async () => {
    const { work, messages, requests } = await open();
    const updated = jest.fn();
    work.updated$.subscribe(updated);

    messages.next({ command: "keykeeperSyncSettings", userId: USER });
    await jest.advanceTimersByTimeAsync(5000);

    expect(requests.confirmOnItsOwn).not.toHaveBeenCalled();
    expect(updated).toHaveBeenCalledTimes(1);

    // Its own look every few minutes, with nobody waiting, changes nothing.
    await jest.advanceTimersByTimeAsync(5 * MINUTE);
    expect(updated).toHaveBeenCalledTimes(1);
  });

  it("tells the open list after a look that follows the notice, not after one already under way", async () => {
    const { work, messages, requests, looks, before } = await open();
    const updated = jest.fn();
    work.updated$.subscribe(updated);
    let release!: () => void;
    requests.list.mockImplementationOnce(
      () => new Promise((resolve) => (release = () => resolve([]))),
    );

    const underWay = work.run();
    messages.next({ command: "keykeeperSyncSettings", userId: USER });
    await jest.advanceTimersByTimeAsync(5000);
    expect(looks()).toBe(before + 1);
    expect(updated).not.toHaveBeenCalled();

    release();
    await underWay;
    await jest.advanceTimersByTimeAsync(0);
    expect(looks()).toBe(before + 2);
    expect(updated).toHaveBeenCalledTimes(1);
  });

  it("doesn't look for another account's notice, or another message", async () => {
    const { messages, looks, before } = await open();

    messages.next({ command: "keykeeperSyncSettings", userId: "user-2" });
    messages.next({ command: "syncCompleted", userId: USER });
    await jest.advanceTimersByTimeAsync(5000);

    expect(looks()).toBe(before);
  });

  it("still looks every five minutes when no notice comes", async () => {
    const { looks, before } = await open();

    await jest.advanceTimersByTimeAsync(5 * MINUTE);

    expect(looks()).toBe(before + 1);
  });

  it("doesn't look while the vault is locked", async () => {
    const { messages, looks } = await open(AuthenticationStatus.Locked);

    messages.next({ command: "keykeeperSyncSettings", userId: USER });
    await jest.advanceTimersByTimeAsync(5000);

    expect(looks()).toBe(0);
  });
});

describe("Duplicate template copies", () => {
  const item = (id: string, organizationId: string | null, templateId: string, from?: string) => {
    const view = new CipherView();
    view.id = id;
    view.organizationId = organizationId as any;
    view.fields = [newTemplateDefinitionField("note", templateId, from)];
    return view;
  };
  const state: MspTemplates = {
    templates: [],
    copies: [
      { organizationId: "dental", templateId: "fw", cipherId: "kept", sourceRevision: "v1" },
    ],
    collections: {},
  };

  const trusted = new Set(["dental"]);

  it("are the MSP's copies in a client other than the recorded one", () => {
    const deleted = item("old", "dental", "fw", "Northwind IT");
    deleted.deletedDate = new Date();
    expect(
      duplicateCopies(
        state,
        [
          item("kept", "dental", "fw", "Northwind IT"),
          item("extra", "dental", "fw", "Northwind IT"),
          deleted,
          // Another client's copy, the client's own template, and the source.
          item("law-copy", "law", "fw", "Northwind IT"),
          item("own", "dental", "fw"),
          item("source", null, "fw"),
        ],
        trusted,
      ),
    ).toEqual(["extra"]);
  });

  it("are left alone when the recorded copy is gone", () => {
    expect(
      duplicateCopies(state, [item("extra", "dental", "fw", "Northwind IT")], trusted),
    ).toEqual([]);
  });

  it("are left alone in an organization this device doesn't trust as a client", () => {
    expect(
      duplicateCopies(
        state,
        [item("kept", "dental", "fw", "Northwind IT"), item("extra", "dental", "fw", "X")],
        new Set(),
      ),
    ).toEqual([]);
  });
});
