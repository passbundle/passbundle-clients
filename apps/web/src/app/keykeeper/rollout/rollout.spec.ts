import { mock } from "jest-mock-extended";

import { ApiService } from "@bitwarden/common/abstractions/api.service";

import {
  barSegments,
  computersFromInventory,
  deviceWords,
  EXPLAIN,
  getMspComputers,
  getMspRollout,
  getOrgComputers,
  getOrgRollout,
  lastActionWords,
  lastActiveWords,
  OWNERS_AND_ADMINS,
  rolloutGroups,
  sortClients,
  sortPeople,
  statusWords,
  usingLine,
  wayBackWords,
} from "./rollout";
import { AS_OF, daysAgo, person, summary } from "./rollout.test-helper";

describe("last active, in words", () => {
  it("says today, yesterday, days, months, and years, from the server's time", () => {
    expect(lastActiveWords(null, AS_OF)).toBe("never");
    expect(lastActiveWords(daysAgo(0), AS_OF)).toBe("today");
    expect(lastActiveWords(daysAgo(1), AS_OF)).toBe("yesterday");
    expect(lastActiveWords(daysAgo(6), AS_OF)).toBe("6 days ago");
    expect(lastActiveWords(daysAgo(14), AS_OF)).toBe("14 days ago");
    expect(lastActiveWords(daysAgo(59), AS_OF)).toBe("59 days ago");
    expect(lastActiveWords(daysAgo(60), AS_OF)).toBe("2 months ago");
    expect(lastActiveWords(daysAgo(800), AS_OF)).toBe("2 years ago");
  });

  it("never says something happened in the future", () => {
    expect(lastActiveWords(daysAgo(-3), AS_OF)).toBe("today");
  });
});

describe("what someone last did, in words", () => {
  it("names the kind of action only", () => {
    expect(lastActionWords(1114)).toBe("Filled a login");
    expect(lastActionWords(1133)).toBe("Filled a login");
    expect(lastActionWords(1111)).toBe("Copied a password");
    expect(lastActionWords(1113)).toBe("Copied a secret");
    expect(lastActionWords(1129)).toBe("Copied a secret");
    expect(lastActionWords(1107)).toBe("Viewed an item");
    expect(lastActionWords(1108)).toBe("Showed a password");
    expect(lastActionWords(1110)).toBe("Showed a secret");
    expect(lastActionWords(1100)).toBe("Saved a new item");
    expect(lastActionWords(1101)).toBe("Edited an item");
    expect(lastActionWords(1000)).toBe("Signed in");
    expect(lastActionWords(4242)).toBe("Used it");
  });
});

describe("devices and ways back, in words", () => {
  it("names a device by its type only", () => {
    expect(deviceWords(2)).toBe("Chrome extension");
    expect(deviceWords(5)).toBe("Edge extension");
    expect(deviceWords(7)).toBe("Mac app");
    expect(deviceWords(6)).toBe("Windows app");
    expect(deviceWords(1)).toBe("iPhone");
    expect(deviceWords(0)).toBe("Android");
    expect(deviceWords(9)).toBe("Web vault in Chrome");
    expect(deviceWords(99)).toBe("Another device");
  });

  it("says each way back, the organization's first", () => {
    expect(wayBackWords({ organization: true, code: true, strict: false })).toBe(
      "The organization can recover it",
    );
    expect(wayBackWords({ organization: false, code: true, strict: false })).toBe(
      "Recovery code saved",
    );
    expect(wayBackWords({ organization: false, code: false, strict: true })).toBe(
      "Strict: no way back, by choice",
    );
    expect(wayBackWords({ organization: false, code: false, strict: false })).toBe(
      "No way back set up",
    );
  });
});

describe("the order of people and clients", () => {
  it("puts people who stopped and never started first, then waiting, then using it", () => {
    const people = [
      person({ name: "Zoe", status: "using" }),
      person({ name: "Yan", status: "waiting" }),
      person({ name: "Bo", status: "neverStarted" }),
      person({ name: null, email: "al@contoso.test", status: "using" }),
      person({ name: "Cy", status: "stopped" }),
      person({ name: "Ann", status: "invited" }),
      person({ name: "Ada", status: "stopped" }),
    ];
    expect(sortPeople(people).map((p) => p.name ?? p.email)).toEqual([
      "Ada",
      "Cy",
      "Bo",
      "Ann",
      "Yan",
      "al@contoso.test",
      "Zoe",
    ]);
    expect(statusWords("invited")).toEqual({
      words: "Waiting",
      detail: "Invited, hasn't joined yet",
    });
    expect(statusWords("waiting")).toEqual({ words: "Waiting", detail: "Waiting for approval" });
    expect(statusWords("stopped").words).toBe("Stopped using it");
    expect(statusWords("neverStarted").words).toBe("Never started");
  });

  it("puts the clients that need help first, and a client with nobody yet last", () => {
    const client = (
      name: string,
      using: number,
      stopped: number,
      neverStarted: number,
      waiting = 0,
    ) =>
      summary({
        organizationId: name,
        name,
        using: { activeWeek: using, using, stopped, neverStarted, waiting },
      });
    const sorted = sortClients([
      client("Healthy", 9, 1, 0),
      client("Empty", 0, 0, 0),
      // Half of each of these is using it: the more who stopped or never
      // started, the sooner, then by name.
      client("Half, mostly waiting", 5, 1, 0, 4),
      client("Half", 5, 4, 1),
      client("Bravo", 5, 5, 0),
      client("Struggling", 1, 6, 3),
    ]);
    expect(sorted.map((c) => c.name)).toEqual([
      "Struggling",
      "Bravo",
      "Half",
      "Half, mostly waiting",
      "Healthy",
      "Empty",
    ]);
  });
});

describe("the bar", () => {
  it("splits everyone into using it, stopped, never started, and waiting, leaving out the empty ones", () => {
    const s = summary({
      using: { activeWeek: 2, using: 6, stopped: 3, neverStarted: 0, waiting: 3 },
    });
    expect(barSegments(s).map(({ key, count, percent }) => [key, count, percent])).toEqual([
      ["using", 6, 50],
      ["stopped", 3, 25],
      ["waiting", 3, 25],
    ]);
    expect(usingLine(s)).toBe("6 of 12 using it");
  });

  it("has nothing to draw for a client with nobody yet", () => {
    const s = summary({
      people: { invited: 0, waiting: 0, joined: 0 },
      using: { activeWeek: 0, using: 0, stopped: 0, neverStarted: 0, waiting: 0 },
    });
    expect(barSegments(s)).toEqual([]);
    expect(usingLine(s)).toBe("Nobody invited yet.");
  });
});

describe("the card's numbers", () => {
  const values = (groups: ReturnType<typeof rolloutGroups>) =>
    groups.map((g) => [g.title, g.numbers.map((n) => [n.label, n.value]), g.note]);

  it("shows an owner or admin every group, with weak, reused, and computers", () => {
    const groups = rolloutGroups(summary(), { on: true, reporting: 9, withPasswordManager: 2 });
    expect(values(groups)).toEqual([
      [
        "People",
        [
          ["Invited", 1],
          ["Waiting for approval", 1],
          ["Joined", 10],
        ],
        null,
      ],
      [
        "Set up",
        [
          ["Extension", 8],
          ["Desktop app", 3],
          ["Phone", 2],
        ],
        null,
      ],
      ["Moved in", [["In shared folders", 42]], null],
      [
        "Using it",
        [
          ["Active this week", 5],
          ["Stopped using it", 3],
          ["Never started", 1],
        ],
        null,
      ],
      [
        "Safer",
        [
          ["Two-step login", 7],
          ["A way back", 9],
          ["Weak", 4],
          ["Reused", 5],
        ],
        "Weak and reused from the 6 of 10 joined people whose apps reported.",
      ],
      [
        "Computers",
        [
          ["Reporting", 9],
          ["Another password manager", 2],
        ],
        null,
      ],
    ]);
  });

  it("gives every number its one line", () => {
    const groups = rolloutGroups(
      summary({ movedIn: { sharedLogins: 1, ownFolderLogins: 2, imported: 3 } }),
      { on: true, reporting: 1, withPasswordManager: 0 },
    );
    const numbers = groups.flatMap((g) => g.numbers);
    expect(numbers.length).toBe(Object.keys(EXPLAIN).length);
    for (const n of numbers) {
      expect(n.explain).toBe(EXPLAIN[n.key]);
      expect(n.explain.length).toBeGreaterThan(10);
    }
  });

  it("shows own folders and imports once the server sends them", () => {
    const groups = rolloutGroups(
      summary({ movedIn: { sharedLogins: 4, ownFolderLogins: 12, imported: 3 } }),
      null,
    );
    expect(groups.find((g) => g.title === "Moved in")!.numbers.map((n) => n.label)).toEqual([
      "In shared folders",
      "In their own folders",
      "Imported",
    ]);
  });

  it("tells a custom role that owners and admins see weak, reused, and computers", () => {
    const groups = rolloutGroups(summary({ health: null }), null);
    const safer = groups.find((g) => g.title === "Safer")!;
    expect(safer.numbers.map((n) => n.label)).toEqual(["Two-step login", "A way back"]);
    expect(safer.note).toBe("Owners and admins also see weak and reused passwords.");
    expect(groups.find((g) => g.title === "Computers")).toEqual({
      title: "Computers",
      numbers: [],
      note: OWNERS_AND_ADMINS,
    });
  });

  it("says when Members' own passwords or the extension inventory is off, and leaves Computers out on a server without it", () => {
    const off = rolloutGroups(summary({ health: { on: false, reported: 0, weak: 0, reused: 0 } }), {
      on: false,
      reporting: 0,
      withPasswordManager: 0,
    });
    expect(off.find((g) => g.title === "Safer")!.note).toBe(
      "Members' own passwords is off, so weak and reused passwords aren't counted.",
    );
    expect(off.find((g) => g.title === "Computers")!.note).toBe(
      "Browser extensions on computers is off.",
    );
    expect(rolloutGroups(summary(), null).map((g) => g.title)).not.toContain("Computers");
  });
});

describe("the server's answers", () => {
  it("asks the organization's and the MSP's routes", async () => {
    const api = mock<ApiService>();
    api.send.mockResolvedValueOnce({ ...summary(), members: [] });
    await getOrgRollout(api, "contoso");
    expect(api.send).toHaveBeenCalledWith(
      "GET",
      "/keykeeper/organizations/contoso/rollout",
      null,
      true,
      true,
    );
    api.send.mockResolvedValueOnce({ object: "list", data: [summary()] });
    expect(await getMspRollout(api, "northwind")).toEqual([summary()]);
    expect(api.send).toHaveBeenLastCalledWith(
      "GET",
      "/keykeeper/msp/northwind/rollout",
      null,
      true,
      true,
    );
  });

  it("counts an organization's computers, and those with another password manager", () => {
    const ext = (...flags: string[]) => ({ flags });
    expect(
      computersFromInventory({
        on: true,
        computers: [
          { profiles: [{ extensions: [ext("allSites"), ext("passwordManager", "allSites")] }] },
          { profiles: [{ extensions: [ext()] }, { extensions: [ext("passwordManager")] }] },
          { profiles: [{ extensions: [ext("cookies")] }] },
          { profiles: [] },
        ],
      }),
    ).toEqual({ on: true, reporting: 4, withPasswordManager: 2 });
    expect(computersFromInventory({ on: false, computers: [] })).toEqual({
      on: false,
      reporting: 0,
      withPasswordManager: 0,
    });
    expect(computersFromInventory(null)).toBeNull();
  });

  it("has no computers from a server without the extension inventory", async () => {
    const api = mock<ApiService>();
    api.send.mockRejectedValue({ statusCode: 404 });
    expect(await getOrgComputers(api, "contoso")).toBeNull();
    expect(await getMspComputers(api, "northwind")).toBeNull();
    api.send.mockRejectedValue({ statusCode: 500 });
    await expect(getOrgComputers(api, "contoso")).rejects.toEqual({ statusCode: 500 });
  });

  it("reads each client's computers from the MSP's extension inventory", async () => {
    const api = mock<ApiService>();
    api.send.mockResolvedValue({
      data: [
        {
          organizationId: "contoso",
          on: true,
          computers: 14,
          flagged: 3,
          passwordManagers: 1,
          computersWithPasswordManagers: 5,
        },
      ],
    });
    const computers = await getMspComputers(api, "northwind");
    expect(computers?.get("contoso")).toEqual({ on: true, reporting: 14, withPasswordManager: 5 });
    expect(api.send).toHaveBeenCalledWith(
      "GET",
      "/keykeeper/msp/northwind/extension-inventory",
      null,
      true,
      true,
    );
  });
});
