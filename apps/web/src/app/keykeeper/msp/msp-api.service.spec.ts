import { webcrypto } from "node:crypto";

import { mock } from "jest-mock-extended";
import { BehaviorSubject } from "rxjs";

import {
  KeykeeperJoiningMemory,
  KeykeeperJoinSeals,
  MspDetails,
  MspJoining,
  parseJoiningSeal,
} from "@bitwarden/admin-console/common";
import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { SyncService } from "@bitwarden/common/platform/sync";
import { FakeStateProvider, mockAccountServiceWith } from "@bitwarden/common/spec";
import { OrganizationId, UserId } from "@bitwarden/common/types/guid";
import { OrgKey } from "@bitwarden/common/types/key";
import { KeyService } from "@bitwarden/key-management";
// eslint-disable-next-line no-restricted-imports
import {
  CryptoFunctionService,
  EncryptService,
  LegacyCompatKeyService,
  SymmetricCryptoKey,
} from "@bitwarden/legacy-crypto";

import { KeykeeperJoinSealer } from "../joining/join-sealer.service";

import {
  KeykeeperMspApiService,
  NO_JOINED_CLIENT_KEY_YET,
  STAFF_EMAIL_CHANGED,
  UNTRUSTED_CLIENT,
} from "./msp-api.service";

// Keykeeper: what an MSP admin's browser seals for the clients a server lists.
// A hacked server could list any organization the admin belongs to as a
// client, or as following the MSP's default; these check that nothing goes
// further than the clients whose client seal checks out, and the setting the
// admin saw. See DESIGN.md, "Joins a hacked server can't forge".

const MSP = "6a7b8c9d-0e1f-4a2b-8c3d-4e5f6a7b8c9d";
const DENTAL = "8f9a7c1e-3b2d-4e5f-9a8b-7c6d5e4f3a2b";
const LAW = "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d";
/** The admin's own family organization: they hold its key, but it isn't a client. */
const FAMILY = "2b3c4d5e-6f7a-4b8c-9d0e-1f2a3b4c5d6e";

const seals = new KeykeeperJoinSeals(webcrypto.subtle as unknown as SubtleCrypto);
const keyOf = (n: number) =>
  new SymmetricCryptoKey(new Uint8Array(64).map((_, i) => (i + n) & 0xff)) as OrgKey;
const keys: Record<string, OrgKey> = { [DENTAL]: keyOf(1), [LAW]: keyOf(2), [FAMILY]: keyOf(3) };
const joinKey = (org: string) => seals.joinKey(keys[org].toEncoded());

const clientSeal = async (org: string) => seals.clientSeal(await joinKey(org), org, MSP);
/** When the seals in the server's answers were made: a while before these tests run. */
const SEALED = 1_793_059_200;
const joiningSeal = async (
  org: string,
  autoConfirm: boolean,
  domains: string[] = [],
  source: "own" | "default" = "default",
  sealedAt = SEALED,
) => seals.joiningSeal(await joinKey(org), org, autoConfirm, domains, source, sealedAt);
/** Whether a joining seal the browser made says this, from this source, and when it was sealed. */
const says = async (
  seal: string | undefined,
  org: string,
  autoConfirm: boolean,
  domains: string[] = [],
  source: "own" | "default" = "default",
) =>
  seal != null &&
  seals.checkJoiningSeal(seal, await joinKey(org), org, autoConfirm, domains, source);
const sealedAt = (seal: string | undefined) => parseJoiningSeal(seal)?.sealedAt;
const now = () => Math.floor(Date.now() / 1000);

const client = (id: string, seal: string | null) => ({
  id,
  name: id,
  createdAt: "",
  preset: null as "business" | null,
  members: { confirmed: 1, accepted: 0, invited: 0, revoked: 0 },
  you: { memberId: `me-${id}`, status: 2, type: 0 },
  seal,
});

function setUp(msp: MspDetails, mspJoining?: MspJoining) {
  const apiService = mock<ApiService>();
  const sent: { method: string; path: string; body: any }[] = [];
  apiService.send.mockImplementation(async (method: string, path: string, body: any) => {
    sent.push({ method, path, body });
    if (method === "GET" && path === `/keykeeper/msp/${MSP}`) {
      return msp;
    }
    if (method === "GET" && path === `/keykeeper/msp/${MSP}/joining`) {
      return mspJoining;
    }
    if (method === "POST" && path === `/keykeeper/msp/${MSP}/staff`) {
      return { invited: false, email: body.email, role: body.role };
    }
    if (method === "PUT" && path.endsWith("/access")) {
      return body;
    }
    return {};
  });
  const accountService = { activeAccount$: new BehaviorSubject({ id: "admin" }) } as any;
  const stateProvider = new FakeStateProvider(mockAccountServiceWith("admin" as UserId));
  const keyService = mock<KeyService>();
  keyService.orgKeys$.mockReturnValue(
    new BehaviorSubject(keys as Record<OrganizationId, OrgKey>) as any,
  );
  const sealer = new KeykeeperJoinSealer(
    accountService as AccountService,
    keyService,
    mock<EncryptService>(),
    mock<CryptoFunctionService>(),
    apiService,
    stateProvider,
    mock<LegacyCompatKeyService>(),
  );
  // The sealer's own seals use the browser's crypto; these use Node's, which is the same.
  (sealer as any).seals = seals;
  const memory = new KeykeeperJoiningMemory(stateProvider, seals);
  const api = new KeykeeperMspApiService(
    apiService,
    accountService as AccountService,
    mock<LegacyCompatKeyService>(),
    mock<EncryptService>(),
    mock<I18nService>(),
    mock<SyncService>(),
    sealer,
    mock<KeyService>(),
  );
  return { api, sent, memory };
}

const mspWith = async (...clients: ReturnType<typeof client>[]): Promise<MspDetails> => ({
  id: MSP,
  name: "Northwind IT",
  role: "admin",
  staff: [],
  invites: [],
  clients,
});

describe("Which clients an MSP admin's browser trusts", () => {
  it("only those with this MSP's client seal, made with their key", async () => {
    const msp = await mspWith(
      client(DENTAL, await clientSeal(DENTAL)),
      client(LAW, null),
      // The server lists the family organization with Dental's seal.
      client(FAMILY, await clientSeal(DENTAL)),
    );
    const { api } = setUp(msp);
    expect([...(await api.trustedClientIds(MSP))]).toEqual([DENTAL]);
  });

  it("seals a staff member's place only in those", async () => {
    const msp = await mspWith(client(DENTAL, await clientSeal(DENTAL)), client(FAMILY, null));
    const { api, sent } = setUp(msp);
    await api.addStaff(MSP, "tech@northwind.example", "admin");
    const put = sent.find((s) => s.method === "PUT" && s.path === `/keykeeper/msp/${MSP}/seals`);
    expect(put!.body.staff.map((s: { organizationId: string }) => s.organizationId)).toEqual([
      DENTAL,
    ]);
  });

  it("confirms a client by name with a client seal made with its key", async () => {
    const msp = await mspWith(client(LAW, null));
    const { api, sent } = setUp(msp);
    await api.confirmClient(MSP, LAW);
    const put = sent.find((s) => s.method === "PUT" && s.path === `/keykeeper/msp/${MSP}/seals`);
    expect(put!.body.clients).toEqual([{ organizationId: LAW, seal: await clientSeal(LAW) }]);
  });

  it("says a client that joined with a code waits for its own owner to confirm you, and seals nothing", async () => {
    const joined = "3c4d5e6f-7a8b-4c9d-8e0f-1a2b3c4d5e6f";
    const msp = await mspWith({
      ...client(joined, null),
      name: "Alpine Dental",
      joinedWithCode: true,
    });
    const { api, sent } = setUp(msp);
    await expect(api.confirmClient(MSP, joined)).rejects.toThrow(
      NO_JOINED_CLIENT_KEY_YET("Alpine Dental"),
    );
    expect(sent.filter((s) => s.method === "PUT")).toEqual([]);
  });

  it("seals the places of the staff who reach a client it confirms, so the console lets them in as usual", async () => {
    // A client that joined with a code: its own owner confirmed this admin,
    // and the rest of the staff wait without a staff seal (DESIGN.md, "An
    // organization that already uses PassBundle").
    const msp: MspDetails = {
      ...(await mspWith(client(LAW, null), client(DENTAL, await clientSeal(DENTAL)))),
      staff: [
        {
          userId: "u-admin",
          email: "admin@northwind.example",
          name: null,
          role: "admin",
          access: null,
        },
        {
          userId: "u-all",
          email: "all@northwind.example",
          name: null,
          role: "technician",
          access: { allClients: true, clients: [], custom: null, installCommands: true },
        },
        {
          userId: "u-law",
          email: "law@northwind.example",
          name: null,
          role: "technician",
          access: { allClients: false, clients: [LAW], custom: null, installCommands: true },
        },
        {
          userId: "u-dental",
          email: "dental@northwind.example",
          name: null,
          role: "technician",
          access: { allClients: false, clients: [DENTAL], custom: null, installCommands: true },
        },
      ],
    };
    const { api, sent } = setUp(msp);
    await api.confirmClient(MSP, LAW);
    const puts = sent.filter((s) => s.method === "PUT" && s.path === `/keykeeper/msp/${MSP}/seals`);
    expect(puts).toHaveLength(2);
    expect(puts[0].body.clients).toEqual([{ organizationId: LAW, seal: await clientSeal(LAW) }]);
    const staff = puts[1].body.staff as { organizationId: string; email: string; seal: string }[];
    expect(staff.map((s) => [s.organizationId, s.email])).toEqual([
      [LAW, "admin@northwind.example"],
      [LAW, "all@northwind.example"],
      [LAW, "law@northwind.example"],
    ]);
    for (const s of staff) {
      expect(await seals.checkStaffSeal(s.seal, await joinKey(LAW), LAW, s.email, new Date())).toBe(
        true,
      );
    }
  });
});

describe("Sealing a staff member's place after a change in the console", () => {
  const row = { userId: "u-tech", email: "tech@northwind.example" };
  const access = { allClients: true, clients: [], custom: null, installCommands: true };
  const withStaff = async (email: string) => ({
    ...(await mspWith(client(DENTAL, await clientSeal(DENTAL)))),
    staff: [{ userId: row.userId, email, name: null, role: "technician" as const, access }],
  });
  const sealsPut = (sent: { method: string; path: string; body: any }[]) =>
    sent.filter((s) => s.method === "PUT" && s.path === `/keykeeper/msp/${MSP}/seals`);

  it("seals the email in the row the admin acted on", async () => {
    const { api, sent } = setUp(await withStaff("TECH@northwind.example"));
    await api.setAccess(MSP, row, access);
    await api.changeRole(MSP, row, "admin");
    const puts = sealsPut(sent);
    expect(puts).toHaveLength(2);
    for (const put of puts) {
      expect(put.body.staff.map((s: { email: string }) => s.email)).toEqual([row.email]);
    }
  });

  it("changes and seals nothing when the server now gives that person another email", async () => {
    const { api, sent } = setUp(await withStaff("mallory@evil.example"));
    await expect(api.setAccess(MSP, row, access)).rejects.toThrow(STAFF_EMAIL_CHANGED(row.email));
    await expect(api.changeRole(MSP, row, "admin")).rejects.toThrow(STAFF_EMAIL_CHANGED(row.email));
    expect(sent.filter((s) => s.method === "PUT")).toEqual([]);
  });

  it("refuses a person the server no longer lists", async () => {
    const { api, sent } = setUp(await mspWith(client(DENTAL, await clientSeal(DENTAL))));
    await expect(api.setAccess(MSP, row, access)).rejects.toThrow(STAFF_EMAIL_CHANGED(row.email));
    expect(sent.filter((s) => s.method === "PUT")).toEqual([]);
  });
});

describe("Saving the MSP's default for how people join", () => {
  const joiningPut = (sent: { method: string; path: string; body: any }[]) =>
    sent.find((s) => s.method === "PUT" && s.path === `/keykeeper/msp/${MSP}/joining`)!.body;

  it("reseals only trusted clients whose seal says they follow the default the admin saw", async () => {
    const msp = await mspWith(
      client(DENTAL, await clientSeal(DENTAL)),
      client(LAW, await clientSeal(LAW)),
      client(FAMILY, null),
    );
    // The admin saw "an admin approves each one" and turns on letting people in.
    const seen = { autoConfirm: false, inviteHours: 120 };
    const { api, sent } = setUp(msp, {
      default: seen,
      ownSettings: [],
      following: [
        // Follows the default the admin saw.
        {
          organizationId: DENTAL,
          domains: ["acme.example"],
          seal: await joiningSeal(DENTAL, false, ["acme.example"]),
        },
        // Says it follows, but its seal says it lets people in already: not what the admin saw.
        { organizationId: LAW, domains: [], seal: await joiningSeal(LAW, true) },
        // Not a client at all, though its seal is sound.
        { organizationId: FAMILY, domains: [], seal: await joiningSeal(FAMILY, false) },
      ],
    });

    await api.saveMspJoining(MSP, { autoConfirm: true, inviteHours: 120 }, seen);

    const body = joiningPut(sent);
    expect(Object.keys(body.seals)).toEqual([DENTAL]);
    expect(await says(body.seals[DENTAL], DENTAL, true, ["acme.example"])).toBe(true);
    expect(sealedAt(body.seals[DENTAL])).toBeGreaterThanOrEqual(now() - 5);
  });

  it("never reseals a client on an older seal than this browser has seen for it", async () => {
    const msp = await mspWith(client(DENTAL, await clientSeal(DENTAL)));
    // Dental followed a default of approval, then chose approval as its own
    // setting; the server shows the older seal again, as following.
    const seen = { autoConfirm: false, inviteHours: 120 };
    const { api, sent, memory } = setUp(msp, {
      default: seen,
      ownSettings: [],
      following: [{ organizationId: DENTAL, domains: [], seal: await joiningSeal(DENTAL, false) }],
    });
    await memory.remember(
      "admin" as UserId,
      DENTAL,
      await joiningSeal(DENTAL, false, [], "own", SEALED + 60),
    );

    await api.saveMspJoining(MSP, { autoConfirm: true, inviteHours: 120 }, seen);

    expect(joiningPut(sent).seals).toEqual({});
  });

  it("seals just after the newest seal seen, and remembers what the server took", async () => {
    const msp = await mspWith(client(DENTAL, await clientSeal(DENTAL)));
    const seen = { autoConfirm: false, inviteHours: 120 };
    // Sealed by a device whose clock runs an hour ahead of this one.
    const ahead = now() + 3_600;
    const { api, sent, memory } = setUp(msp, {
      default: seen,
      ownSettings: [],
      following: [
        {
          organizationId: DENTAL,
          domains: [],
          seal: await joiningSeal(DENTAL, false, [], "default", ahead),
        },
      ],
    });

    await api.saveMspJoining(MSP, { autoConfirm: true, inviteHours: 120 }, seen);

    const resealed = joiningPut(sent).seals[DENTAL];
    expect(sealedAt(resealed)).toBe(ahead + 1);
    expect((await memory.newest("admin" as UserId))[DENTAL]).toEqual({
      sealedAt: ahead + 1,
      nonce: parseJoiningSeal(resealed)!.nonce,
    });
  });

  it("never reseals a client that chose approval when the server lists it as following", async () => {
    const msp = await mspWith(client(DENTAL, await clientSeal(DENTAL)));
    // The default lets people in; Dental chose approval, sealed as such.
    const seen = { autoConfirm: true, inviteHours: 120 };
    const { api, sent } = setUp(msp, {
      default: seen,
      ownSettings: [],
      following: [{ organizationId: DENTAL, domains: [], seal: await joiningSeal(DENTAL, false) }],
    });

    await api.saveMspJoining(MSP, { autoConfirm: true, inviteHours: 24 }, seen);

    expect(joiningPut(sent).seals).toEqual({});
  });

  it("never reseals a client whose own setting is the same as the default the admin saw", async () => {
    const msp = await mspWith(client(DENTAL, await clientSeal(DENTAL)));
    // Dental chose approval itself while the default was approval too; the
    // server lists it as following, and the admin turns on letting people in.
    const seen = { autoConfirm: false, inviteHours: 120 };
    const { api, sent } = setUp(msp, {
      default: seen,
      ownSettings: [],
      following: [
        { organizationId: DENTAL, domains: [], seal: await joiningSeal(DENTAL, false, [], "own") },
      ],
    });

    await api.saveMspJoining(MSP, { autoConfirm: true, inviteHours: 120 }, seen);

    expect(joiningPut(sent).seals).toEqual({});
  });

  it("changes nothing when the default isn't what the admin saw", async () => {
    const msp = await mspWith(client(DENTAL, await clientSeal(DENTAL)));
    const { api, sent } = setUp(msp, {
      default: { autoConfirm: true, inviteHours: 120 },
      ownSettings: [],
      following: [{ organizationId: DENTAL, domains: [], seal: await joiningSeal(DENTAL, true) }],
    });

    await expect(
      api.saveMspJoining(
        MSP,
        { autoConfirm: true, inviteHours: 120 },
        { autoConfirm: false, inviteHours: 120 },
      ),
    ).rejects.toThrow("changed since this page loaded");
    expect(sent.some((s) => s.method === "PUT")).toBe(false);
  });
});

describe("Use default", () => {
  function withOrgJoining(defaultAutoConfirm: boolean, msp?: MspDetails) {
    const setUpWith = setUp(msp ?? ({ clients: [] } as unknown as MspDetails));
    const { api, sent } = setUpWith;
    const send = (api as any).apiService.send as jest.Mock;
    const original = send.getMockImplementation()!;
    send.mockImplementation(async (method: string, path: string, body: any) =>
      method === "GET" && path === `/keykeeper/organizations/${DENTAL}/joining`
        ? {
            autoConfirm: false,
            inviteHours: 120,
            source: "own",
            default: { autoConfirm: defaultAutoConfirm, inviteHours: 120 },
            domains: [],
            seal: await joiningSeal(DENTAL, false, [], "own"),
          }
        : original(method, path, body),
    );
    return { api, sent };
  }

  it("seals the default the person saw", async () => {
    const { api, sent } = withOrgJoining(true);
    await api.useDefaultJoining(DENTAL, true);
    const reset = sent.find((s) => s.method === "DELETE")!;
    expect(await says(reset.body.seal, DENTAL, true)).toBe(true);
    expect(sealedAt(reset.body.seal)).toBeGreaterThan(SEALED);
  });

  it("seals the organization's own setting as its own, and new domains as the old seal says", async () => {
    const { api, sent } = withOrgJoining(true);
    await api.setOrgJoining(DENTAL, { autoConfirm: true, inviteHours: 120 });
    const own = sent.find((s) => s.method === "PUT" && s.path.endsWith("/joining"))!;
    expect(await says(own.body.seal, DENTAL, true, [], "own")).toBe(true);

    await api.setOrgEnrollmentDomains(DENTAL, ["acme.example"]);
    const domains = sent.find((s) => s.path.endsWith("/enrollment/domains"))!;
    expect(await says(domains.body.seal, DENTAL, false, ["acme.example"], "own")).toBe(true);
    // Each change is sealed after the one before it, on this device.
    expect(sealedAt(domains.body.seal)).toBeGreaterThan(sealedAt(own.body.seal)!);
  });

  it("keeps nothing from an older setting than this browser has seen", async () => {
    // The server shows Dental's older setting, letting people in with domains,
    // after this browser saw it choose approval.
    const { api, sent, memory } = setUp({ clients: [] } as unknown as MspDetails);
    const send = (api as any).apiService.send as jest.Mock;
    const original = send.getMockImplementation()!;
    send.mockImplementation(async (method: string, path: string, body: any) =>
      method === "GET" && path === `/keykeeper/organizations/${DENTAL}/joining`
        ? {
            autoConfirm: true,
            inviteHours: 120,
            source: "own",
            default: { autoConfirm: true, inviteHours: 120 },
            domains: ["acme.example"],
            seal: await joiningSeal(DENTAL, true, ["acme.example"], "own"),
          }
        : original(method, path, body),
    );
    await memory.remember(
      "admin" as UserId,
      DENTAL,
      await joiningSeal(DENTAL, false, [], "own", SEALED + 60),
    );

    await api.setOrgJoining(DENTAL, { autoConfirm: true, inviteHours: 120 });
    const own = sent.find((s) => s.method === "PUT" && s.path.endsWith("/joining"))!;
    // The domains aren't kept: the older seal doesn't vouch for them.
    expect(await says(own.body.seal, DENTAL, true, [], "own")).toBe(true);

    await api.setOrgEnrollmentDomains(DENTAL, ["contoso.example"]);
    const domains = sent.find((s) => s.path.endsWith("/enrollment/domains"))!;
    // Nor "let people in": the new domains are sealed with approval.
    expect(await says(domains.body.seal, DENTAL, false, ["contoso.example"], "own")).toBe(true);
  });

  it("changes nothing when the server's default isn't the one the person saw", async () => {
    const { api, sent } = withOrgJoining(true);
    await expect(api.useDefaultJoining(DENTAL, false)).rejects.toThrow(
      "changed since this page loaded",
    );
    expect(sent.some((s) => s.method === "DELETE")).toBe(false);
  });

  it("from the MSP console, only for a trusted client", async () => {
    const { api, sent } = withOrgJoining(true, await mspWith(client(DENTAL, null)));
    await expect(api.useDefaultJoining(DENTAL, true, MSP)).rejects.toThrow(UNTRUSTED_CLIENT);
    expect(sent.some((s) => s.method === "DELETE")).toBe(false);
  });
});
