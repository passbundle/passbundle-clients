import { mock } from "jest-mock-extended";

import { ApiService } from "@bitwarden/common/abstractions/api.service";

import {
  byComputer,
  byExtension,
  computerLabel,
  flagWords,
  getMspExtensionInventory,
  InventoryComputer,
  InventoryExtension,
  inventorySummary,
  mspExtensionsLine,
  profileLabel,
  sourceWords,
} from "./extension-inventory";

const LASTPASS = "hdokiejnpimakedhajhdlcegeplioahd";
const UBLOCK = "ddkjiahejlhfcafbddmgiahcphecmpfh";
const DARK = "eimadpbcbfnmbkopoojfekhnkhdbieeh";

const extension = (
  id: string,
  name: string,
  flags: string[] = [],
  more: Partial<InventoryExtension> = {},
): InventoryExtension => ({
  id,
  name,
  version: "1.0.0",
  source: "store",
  enabled: true,
  permissions: [],
  hosts: [],
  flags,
  ...more,
});

const computer = (
  deviceId: string,
  name: string | null,
  email: string,
  profiles: InventoryComputer["profiles"],
  deviceType = 6,
): InventoryComputer => ({
  memberId: `m-${email}`,
  email,
  name: null,
  deviceId,
  deviceType,
  computer: name,
  reportedAt: "2026-12-17T10:00:00.000Z",
  profiles,
});

const ANA = computer("d-ana", "DESKTOP-ANA", "ana@acme.test", [
  {
    browser: "chrome",
    work: true,
    name: "Acme",
    extensions: [
      extension(UBLOCK, "uBlock Origin Lite"),
      extension(LASTPASS, "LastPass: Free Password Manager", ["passwordManager", "allSites"]),
    ],
  },
  {
    browser: "firefox",
    work: false,
    extensions: [extension(DARK, "Dark Reader", ["allSites", "everyPage"])],
  },
]);
const BEN = computer("d-ben", null, "ben@acme.test", [
  {
    browser: "edge",
    work: true,
    name: "Work",
    extensions: [
      extension(LASTPASS, "LastPass", ["passwordManager", "cookies"]),
      extension(UBLOCK, "uBlock Origin Lite"),
    ],
  },
  // The same extension in a second profile of the same computer counts once.
  {
    browser: "chrome",
    work: false,
    extensions: [extension(UBLOCK, "uBlock Origin Lite")],
  },
], 7);

describe("browser extensions on an organization's computers", () => {
  it("says each flag in words, in one order, and leaves out flags it doesn't know", () => {
    expect(flagWords(["cookies", "passwordManager", "somethingNew", "offStore"])).toEqual([
      "Password manager",
      "Reads cookies",
      "Taken down from its store",
    ]);
    expect(flagWords([])).toEqual([]);
    expect(flagWords(undefined)).toEqual([]);
    expect(sourceWords("policy")).toBe("Installed by policy");
    expect(sourceWords("store")).toBe("Store");
  });

  it("names a work profile by its name and any other only as another profile", () => {
    expect(profileLabel({ browser: "chrome", work: true, name: "Acme", extensions: [] })).toBe(
      "Work: Acme",
    );
    expect(profileLabel({ browser: "chrome", work: true, name: " ", extensions: [] })).toBe("Work");
    expect(profileLabel({ browser: "chrome", work: true, name: "Work", extensions: [] })).toBe(
      "Work",
    );
    expect(profileLabel({ browser: "chrome", work: false, extensions: [] })).toBe(
      "Another profile on this computer",
    );
    // Even if a name came along, another profile is never named.
    expect(profileLabel({ browser: "chrome", work: false, name: "Personal", extensions: [] })).toBe(
      "Another profile on this computer",
    );
  });

  it("names a computer by its own name, or by its OS", () => {
    expect(computerLabel(ANA)).toBe("DESKTOP-ANA");
    expect(computerLabel(BEN)).toBe("A Mac computer");
    expect(computerLabel({ ...BEN, deviceType: 99 })).toBe("A computer");
  });

  it("lists each extension once, flagged first, then by computers, with all its flags", () => {
    const rows = byExtension([ANA, BEN]);
    expect(rows.map((r) => r.id)).toEqual([LASTPASS, DARK, UBLOCK]);
    const lastPass = rows[0];
    expect(lastPass.flags).toEqual(["passwordManager", "allSites", "cookies"]);
    expect(lastPass.computers.map((c) => c.computer)).toEqual(["A Mac computer", "DESKTOP-ANA"]);
    expect(lastPass.browsers).toEqual(["Chrome", "Edge"]);
    // uBlock is in three profiles on two computers: two computers.
    const uBlock = rows[2];
    expect(uBlock.flags).toEqual([]);
    expect(uBlock.computers).toHaveLength(2);
    expect(uBlock.computers.map((c) => c.person)).toEqual(["ben@acme.test", "ana@acme.test"]);
  });

  it("shows each computer with its work profiles first and its flagged extensions first", () => {
    const rows = byComputer([BEN, ANA]);
    expect(rows.map((r) => r.computer)).toEqual(["DESKTOP-ANA", "A Mac computer"]);
    const ana = rows[0];
    expect(ana.flagged).toBe(2);
    expect(ana.profiles.map((p) => p.label)).toEqual([
      "Work: Acme",
      "Another profile on this computer",
    ]);
    expect(ana.profiles[0].extensions.map((e) => e.name)).toEqual([
      "LastPass: Free Password Manager",
      "uBlock Origin Lite",
    ]);
    expect(ana.profiles[0].extensions[0].flagWords).toEqual(["Password manager", "All sites"]);
    expect(ana.profiles[1].browser).toBe("Firefox");
    expect(ana.profiles[1].extensions[0].flagWords).toEqual([
      "All sites",
      "Reads or changes every page",
    ]);
  });

  it("sums up how many computers report and how many extensions are flagged", () => {
    expect(inventorySummary([ANA, BEN])).toBe("2 computers report, with 2 flagged extensions.");
    expect(inventorySummary([BEN])).toBe("1 computer reports, with 1 flagged extension.");
    expect(inventorySummary([computer("d", "X", "x@acme.test", [])])).toBe(
      "1 computer reports, with no flagged extensions.",
    );
    expect(inventorySummary([])).toContain("No computers have reported yet.");
  });

  it("says a client's line in the MSP console, or that it's off, or nothing", () => {
    const client = {
      organizationId: "contoso",
      on: true,
      computers: 12,
      flagged: 3,
      passwordManagers: 2,
      computersWithPasswordManagers: 4,
    };
    expect(mspExtensionsLine(client)).toBe(
      "12 computers, 3 flagged, another password manager on 4",
    );
    expect(
      mspExtensionsLine({
        ...client,
        computers: 1,
        flagged: 0,
        passwordManagers: 0,
        computersWithPasswordManagers: 0,
      }),
    ).toBe("1 computer, nothing flagged");
    expect(mspExtensionsLine({ ...client, computers: 0, flagged: 0 })).toBe("No computers yet");
    expect(mspExtensionsLine({ ...client, on: false })).toBe("Off");
    expect(mspExtensionsLine(undefined)).toBeNull();
  });

  it("asks the MSP's route for its clients, and nothing shows from a server without it", async () => {
    const api = mock<ApiService>();
    api.send.mockResolvedValue({
      data: [
        {
          organizationId: "contoso",
          on: true,
          computers: 2,
          flagged: 1,
          passwordManagers: 1,
          computersWithPasswordManagers: 1,
        },
      ],
    });
    const found = await getMspExtensionInventory(api, "msp 1");
    expect(api.send).toHaveBeenCalledWith(
      "GET",
      "/keykeeper/msp/msp%201/extension-inventory",
      null,
      true,
      true,
    );
    expect(found?.get("contoso")?.computers).toBe(2);

    api.send.mockRejectedValue({ statusCode: 404 });
    expect(await getMspExtensionInventory(api, "msp")).toBeNull();
    api.send.mockRejectedValue({ statusCode: 500 });
    await expect(getMspExtensionInventory(api, "msp")).rejects.toEqual({ statusCode: 500 });
  });
});
