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
  historyNote,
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
import { personRow } from "./rollout-people.component";
import { AS_OF, daysAgo, pending, person, summary } from "./rollout.test-helper";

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

  it("counts whole days since, as the statuses do, so the words are the same in every time zone", () => {
    const hours = (n: number) => new Date(Date.parse(AS_OF) - n * 3_600_000).toISOString();
    // 13 days and 23 hours: still using it, and so "13 days ago" everywhere.
    expect(lastActiveWords(hours(13 * 24 + 23), AS_OF)).toBe("13 days ago");
    // Exactly 14 days, when someone stops.
    expect(lastActiveWords(hours(14 * 24), AS_OF)).toBe("14 days ago");
    // 23 hours ago is less than a day, across a midnight or not.
    expect(lastActiveWords(hours(23), AS_OF)).toBe("today");
    expect(lastActiveWords(hours(25), AS_OF)).toBe("yesterday");
    // Across the spring and fall clock changes, by elapsed time.
    expect(lastActiveWords("2026-03-07T12:00:00.000Z", "2026-03-09T12:00:00.000Z")).toBe(
      "2 days ago",
    );
    expect(lastActiveWords("2026-10-31T12:00:00.000Z", "2026-11-02T12:00:00.000Z")).toBe(
      "2 days ago",
    );
  });

  it("says what it was given for no date", () => {
    expect(lastActiveWords(null, AS_OF, "not recorded")).toBe("not recorded");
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
    expect(statusWords("noRecord").words).toBe("No recorded activity");
    expect(
      sortPeople([
        person({ name: "Using", status: "using" }),
        person({ name: "Gone quiet", status: "noRecord" }),
        person({ name: "Waiting", status: "waiting" }),
      ]).map((p) => p.name),
    ).toEqual(["Gone quiet", "Waiting", "Using"]);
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
        using: { activeWeek: using, using, stopped, neverStarted, noRecord: 0, waiting },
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
      using: { activeWeek: 2, using: 6, stopped: 3, neverStarted: 0, noRecord: 0, waiting: 3 },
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
      using: { activeWeek: 0, using: 0, stopped: 0, neverStarted: 0, noRecord: 0, waiting: 0 },
    });
    expect(barSegments(s)).toEqual([]);
    expect(usingLine(s)).toBe("Nobody invited yet.");
  });

  it("counts people with no recorded activity in everyone and in a segment of their own", () => {
    const s = summary({
      using: { activeWeek: 1, using: 1, stopped: 0, neverStarted: 0, noRecord: 2, waiting: 1 },
    });
    expect(barSegments(s).map(({ key, count }) => [key, count])).toEqual([
      ["using", 1],
      ["noRecord", 2],
      ["waiting", 1],
    ]);
    expect(usingLine(s)).toBe("1 of 4 using it");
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
      summary({
        movedIn: { sharedLogins: 1, ownFolderLogins: 2, imported: 3 },
        history: { eventLog: true, keptDays: 30, since: daysAgo(30) },
      }),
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

  it("counts each computer once, though two of its people report it, as the MSP console counts them", () => {
    const report = (deviceId: string, ...flags: string[]) => ({
      deviceId,
      profiles: [{ extensions: [{ flags }] }],
    });
    // Two accounts on one computer; only the second's report has the flag.
    expect(
      computersFromInventory({
        on: true,
        computers: [report("shared-pc"), report("shared-pc", "passwordManager")],
      }),
    ).toEqual({ on: true, reporting: 1, withPasswordManager: 1 });
    expect(
      computersFromInventory({
        on: true,
        computers: [report("a", "passwordManager"), report("b"), report("a")],
      }),
    ).toEqual({ on: true, reporting: 2, withPasswordManager: 1 });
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

describe("how far back the history goes", () => {
  it("says so where the log keeps some days or there's no log, and nothing where it has everything", () => {
    expect(historyNote({ eventLog: true, keptDays: null, since: null })).toBeNull();
    expect(historyNote({ eventLog: true, keptDays: 30, since: "2026-11-17T12:00:00.000Z" })).toBe(
      `The event log keeps 30 days, since ${new Intl.DateTimeFormat(undefined, {
        dateStyle: "medium",
      }).format(new Date("2026-11-17T12:00:00.000Z"))}. Anything older isn't counted.`,
    );
    expect(historyNote({ eventLog: false, keptDays: null, since: null })).toContain(
      "signed in or renewed their sessions",
    );
  });

  it("counts no recorded activity apart from never started, and puts the window under Using it", () => {
    const groups = rolloutGroups(
      summary({
        history: { eventLog: true, keptDays: 7, since: daysAgo(7) },
        using: { activeWeek: 1, using: 1, stopped: 0, neverStarted: 1, noRecord: 3, waiting: 0 },
      }),
      null,
    );
    const using = groups.find((g) => g.title === "Using it")!;
    expect(using.numbers.map((n) => [n.label, n.value])).toEqual([
      ["Active this week", 1],
      ["Stopped using it", 0],
      ["Never started", 1],
      ["No recorded activity", 3],
    ]);
    expect(using.note).toContain("The event log keeps 7 days");
  });

  it("explains activity as a device's sign-in or renewal on a server without an event log", () => {
    const groups = rolloutGroups(
      summary({ eventLog: false, history: { eventLog: false, keptDays: null, since: null } }),
      null,
    );
    const using = groups.find((g) => g.title === "Using it")!;
    const active = using.numbers.find((n) => n.key === "activeWeek")!;
    expect(active.explain).toBe(
      "A device of theirs signed in or renewed its session in the last 7 days.",
    );
    expect(using.note).toContain("signed in or renewed their sessions");
  });
});

describe("each person's row", () => {
  it("shows someone not let in yet by address and status, with everything else blank, never no", () => {
    const row = personRow(pending({ status: "waiting", email: "dee@contoso.test" }), AS_OF);
    expect(row).toMatchObject({
      name: "dee@contoso.test",
      email: null,
      joined: null,
      status: "Waiting",
      statusDetail: "Waiting for approval",
      lastActive: "",
      lastDid: "",
      devices: null,
      twoStep: "",
      wayBack: "",
    });
  });

  it("says an action isn't recorded on a server without an event log, though a device renewed today", () => {
    const row = personRow(
      person({
        status: "using",
        lastActiveAt: daysAgo(0),
        lastAction: null,
        devices: [{ type: 2, kind: "extension", lastSeenAt: daysAgo(0) }],
      }),
      AS_OF,
      false,
    );
    expect(row.status).toBe("Using it");
    expect(row.lastActive).toBe("today");
    expect(row.lastDid).toBe("Action not recorded");
  });

  it("says nothing is recorded, not never, where the history may be incomplete", () => {
    const row = personRow(
      person({ status: "noRecord", lastActiveAt: null, lastAction: null }),
      AS_OF,
    );
    expect(row.status).toBe("No recorded activity");
    expect(row.lastActive).toBe("not recorded");
    expect(row.lastDid).toBe("Nothing recorded");
    const never = personRow(
      person({ status: "neverStarted", lastActiveAt: null, lastAction: null }),
      AS_OF,
    );
    expect([never.lastActive, never.lastDid]).toEqual(["never", "Nothing yet"]);
  });
});
