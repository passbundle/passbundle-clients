// Keykeeper: the Rollout page (DESIGN.md, "Rollout"), in the MSP console for
// each client and in a company's own admin console: who's invited, waiting,
// and joined; who signed in on the extension, the desktop app, and a phone;
// who's active this week, who stopped, and who never started; and who has
// two-step login and a way back. The server works the numbers out from what
// it already keeps (`GET /keykeeper/organizations/<id>/rollout` and
// `GET /keykeeper/msp/<id>/rollout`); this turns them into the pages' words,
// their order, and each card's bar. Computers come from the extension
// inventory's own routes ("Browser extension management"), where the server
// has them.

import { ApiService } from "@bitwarden/common/abstractions/api.service";

/**
 * A person's status, as the server works it out. "noRecord" is someone let
 * in with nothing in the history the server still has, which may not go
 * back to when they joined.
 */
export type RolloutStatus =
  "using" | "stopped" | "neverStarted" | "noRecord" | "invited" | "waiting";

export type RolloutDevice = {
  /** Upstream's device type. */
  type: number;
  kind: "extension" | "desktop" | "phone" | "web" | "other";
  /** When it last checked in: a sign-in, a session renewal, or another update of the device. */
  lastSeenAt: string;
};

/**
 * One of an organization's own people. Until an owner or admin lets them in,
 * the server sends their address and status only: everything about their
 * account is null, which the page leaves blank.
 */
export type RolloutPerson = {
  memberId: string;
  name: string | null;
  email: string | null;
  status: RolloutStatus;
  /** When an owner or admin let them in, where the event log has it. */
  joinedAt: string | null;
  lastActiveAt: string | null;
  /** Upstream's event type of the newest thing they did, and when. */
  lastAction: { type: number; at: string } | null;
  devices: RolloutDevice[] | null;
  twoStep: boolean | null;
  wayBack: { organization: boolean; code: boolean; strict: boolean } | null;
  /** The logins in their own folder ("Work and personal"), once the server sends it. */
  ownLogins?: number | null;
};

/** How much of people's activity the server still has. */
export type RolloutHistory = {
  /** The server keeps an event log. Without one, activity is the devices' last check-in. */
  eventLog: boolean;
  /** The days the event log keeps, or null for all of it. */
  keptDays: number | null;
  /** Where the kept history starts, or null for all of it. */
  since: string | null;
};

/** One organization's numbers, as both routes send them. */
export type RolloutSummary = {
  organizationId: string;
  name: string;
  /** The server's time, which statuses and "today" are worked out from. */
  asOf: string;
  eventLog: boolean;
  history: RolloutHistory;
  people: { invited: number; waiting: number; joined: number };
  setUp: { extension: number; desktop: number; phone: number };
  /** Own folders and imports come with "Work and personal", once the server sends them. */
  movedIn: { sharedLogins: number; ownFolderLogins?: number; imported?: number };
  using: {
    activeWeek: number;
    using: number;
    stopped: number;
    neverStarted: number;
    noRecord: number;
    waiting: number;
  };
  safer: { twoStep: number; wayBack: number };
  /** "Members' own passwords" added up: for owners and admins only, null for anyone else. */
  health: { on: boolean; reported: number; weak: number; reused: number } | null;
};

/** An organization's page: its numbers and its people. */
export type RolloutPage = RolloutSummary & { members: RolloutPerson[] };

/** Computers that report their browser extensions, and those with another password manager. */
export type RolloutComputers = { on: boolean; reporting: number; withPasswordManager: number };

/** Each number's one line, under the pointer and to screen readers. */
export const EXPLAIN = {
  invited: "Invited, and haven't joined yet.",
  waiting: "Joined, and waiting for an owner or admin to let them in.",
  joined: "Joined and let in.",
  extension: "Joined people who signed in to the browser extension.",
  desktop: "Joined people who signed in to the desktop app.",
  phone: "Joined people who signed in on a phone.",
  sharedLogins: "Logins in the organization's shared folders.",
  ownFolderLogins: "Logins in people's own folders.",
  imported: "Joined people who imported logins into Work.",
  activeWeek: "Signed in, or used one of the organization's items, in the last 7 days.",
  stopped: "Used it before, and nothing for 14 days or more.",
  neverStarted: "Joined, and haven't used it yet.",
  noRecord: "Joined, and nothing in the history the server still has.",
  twoStep: "Joined people with two-step login on.",
  wayBack:
    "Joined people who can get back in if they forget their master password, or who chose Strict.",
  weak: "Weak passwords in people's own items, as their apps reported them.",
  reused: "Reused passwords in people's own items, as their apps reported them.",
  reporting: "Computers whose desktop app reports their browser extensions.",
  otherManager: "Computers that still have another password manager's extension.",
} as const;

/** The lines that say something else on a server without an event log, where activity is a device's check-in. */
const EXPLAIN_WITHOUT_LOG: Partial<Record<keyof typeof EXPLAIN, string>> = {
  activeWeek: "A device of theirs signed in or renewed its session in the last 7 days.",
  stopped: "A device of theirs signed in before, and nothing for 14 days or more.",
};

export type RolloutNumber = {
  key: keyof typeof EXPLAIN;
  label: string;
  value: number;
  explain: string;
};

export type RolloutGroup = { title: string; numbers: RolloutNumber[]; note: string | null };

/** Owners and admins see the numbers about people's own passwords and computers; others don't. */
export const OWNERS_AND_ADMINS = "Owners and admins see these.";

/** On a server without an event log, where each person's activity comes from. */
export const NO_EVENT_LOG =
  "This server doesn't keep an event log, so activity here is when each person's devices last signed in or renewed their sessions.";

/** A date for a title or a line: "Dec 17, 2026". */
export function dateWords(at: string): string {
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(new Date(at));
}

/**
 * What the page says about how far back its history goes, or null where the
 * server has all of it: on a server without an event log, where activity
 * comes from; where the log keeps some days, which.
 */
export function historyNote(history: RolloutHistory | undefined): string | null {
  if (history == null) {
    return null;
  }
  if (!history.eventLog) {
    return NO_EVENT_LOG;
  }
  if (history.keptDays != null) {
    const since = history.since == null ? "" : `, since ${dateWords(history.since)}`;
    return `The event log keeps ${history.keptDays} days${since}. Anything older isn't counted.`;
  }
  return null;
}

/**
 * A card's groups of numbers, in the page's order. Weak and reused, and
 * computers, are for owners and admins (the server sends `health` only to
 * them); a custom role's card says so in their place. Computers show only
 * where the server has the extension inventory (`computers` isn't null).
 */
export function rolloutGroups(
  s: RolloutSummary,
  computers: RolloutComputers | null,
): RolloutGroup[] {
  const eventLog = s.history?.eventLog ?? s.eventLog;
  const stat = (key: keyof typeof EXPLAIN, label: string, value: number): RolloutNumber => ({
    key,
    label,
    value,
    explain: (eventLog ? undefined : EXPLAIN_WITHOUT_LOG[key]) ?? EXPLAIN[key],
  });
  const movedIn = [stat("sharedLogins", "In shared folders", s.movedIn.sharedLogins)];
  if (typeof s.movedIn.ownFolderLogins === "number") {
    movedIn.push(stat("ownFolderLogins", "In their own folders", s.movedIn.ownFolderLogins));
  }
  if (typeof s.movedIn.imported === "number") {
    movedIn.push(stat("imported", "Imported", s.movedIn.imported));
  }
  const using = [
    stat("activeWeek", "Active this week", s.using.activeWeek),
    stat("stopped", "Stopped using it", s.using.stopped),
    stat("neverStarted", "Never started", s.using.neverStarted),
  ];
  // Where the history may not go back to when people joined, the ones with
  // nothing in it are counted apart from those who never started.
  const note = historyNote(s.history);
  if (note != null || (s.using.noRecord ?? 0) > 0) {
    using.push(stat("noRecord", "No recorded activity", s.using.noRecord ?? 0));
  }
  const safer = [
    stat("twoStep", "Two-step login", s.safer.twoStep),
    stat("wayBack", "A way back", s.safer.wayBack),
  ];
  let saferNote: string | null;
  if (s.health == null) {
    saferNote = "Owners and admins also see weak and reused passwords.";
  } else if (!s.health.on) {
    saferNote = "Members' own passwords is off, so weak and reused passwords aren't counted.";
  } else {
    safer.push(stat("weak", "Weak", s.health.weak), stat("reused", "Reused", s.health.reused));
    saferNote = `Weak and reused from the ${s.health.reported} of ${s.people.joined} joined people whose apps reported.`;
  }
  const groups: RolloutGroup[] = [
    {
      title: "People",
      numbers: [
        stat("invited", "Invited", s.people.invited),
        stat("waiting", "Waiting for approval", s.people.waiting),
        stat("joined", "Joined", s.people.joined),
      ],
      note: null,
    },
    {
      title: "Set up",
      numbers: [
        stat("extension", "Extension", s.setUp.extension),
        stat("desktop", "Desktop app", s.setUp.desktop),
        stat("phone", "Phone", s.setUp.phone),
      ],
      note: null,
    },
    { title: "Moved in", numbers: movedIn, note: null },
    { title: "Using it", numbers: using, note },
    { title: "Safer", numbers: safer, note: saferNote },
  ];
  if (s.health == null) {
    groups.push({ title: "Computers", numbers: [], note: OWNERS_AND_ADMINS });
  } else if (computers != null && !computers.on) {
    groups.push({
      title: "Computers",
      numbers: [],
      note: "Browser extensions on computers is off.",
    });
  } else if (computers != null) {
    groups.push({
      title: "Computers",
      numbers: [
        stat("reporting", "Reporting", computers.reporting),
        stat("otherManager", "Another password manager", computers.withPasswordManager),
      ],
      note: null,
    });
  }
  return groups;
}

/** Everyone the page counts: invited, waiting, and joined. */
export function peopleTotal(s: RolloutSummary): number {
  return (
    s.using.using +
    s.using.stopped +
    s.using.neverStarted +
    (s.using.noRecord ?? 0) +
    s.using.waiting
  );
}

/** The bar's line, in words, so its colors never need reading: "8 of 12 using it". */
export function usingLine(s: RolloutSummary): string {
  const total = peopleTotal(s);
  return total === 0 ? "Nobody invited yet." : `${s.using.using} of ${total} using it`;
}

type SegmentKey = "using" | "stopped" | "neverStarted" | "noRecord" | "waiting";

export type BarSegment = {
  key: SegmentKey;
  label: string;
  count: number;
  /** Its share of everyone, 0 to 100. */
  percent: number;
  /** The console's own color for it. */
  color: string;
};

const SEGMENTS: { key: SegmentKey; label: string; color: string }[] = [
  { key: "using", label: "Using it", color: "tw-bg-success-600" },
  { key: "stopped", label: "Stopped using it", color: "tw-bg-danger-600" },
  { key: "neverStarted", label: "Never started", color: "tw-bg-warning-600" },
  { key: "noRecord", label: "No recorded activity", color: "tw-bg-secondary-600" },
  { key: "waiting", label: "Waiting", color: "tw-bg-secondary-300" },
];

/** The bar: each status as wide as its share of everyone, leaving out the empty ones. */
export function barSegments(s: RolloutSummary): BarSegment[] {
  const total = peopleTotal(s);
  if (total === 0) {
    return [];
  }
  return SEGMENTS.map(({ key, label, color }) => ({
    key,
    label,
    color,
    count: s.using[key] ?? 0,
    percent: ((s.using[key] ?? 0) / total) * 100,
  })).filter((segment) => segment.count > 0);
}

/** The share of a client's people using it, or null for a client with nobody yet. */
function usingShare(s: RolloutSummary): number | null {
  const total = peopleTotal(s);
  return total === 0 ? null : s.using.using / total;
}

const byName = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: "base" });

/** Those who stopped, never started, or have nothing recorded: whom to go and help. */
const toHelp = (s: RolloutSummary) =>
  s.using.stopped + s.using.neverStarted + (s.using.noRecord ?? 0);

/**
 * The clients that need help first: the smallest share of their people using
 * it, then the most who stopped, never started, or have nothing recorded,
 * then by name. A client with nobody in it yet comes last.
 */
export function sortClients<T extends RolloutSummary>(cards: T[]): T[] {
  return [...cards].sort((a, b) => {
    const shareA = usingShare(a);
    const shareB = usingShare(b);
    if (shareA == null || shareB == null) {
      if (shareA == null && shareB == null) {
        return byName(a.name, b.name);
      }
      return shareA == null ? 1 : -1;
    }
    return shareA - shareB || toHelp(b) - toHelp(a) || byName(a.name, b.name);
  });
}

/** A person's name, or their email while they have none. */
export function personName(p: RolloutPerson): string {
  return p.name || p.email || "Someone";
}

const RANK: Readonly<Record<RolloutStatus, number>> = {
  stopped: 0,
  neverStarted: 1,
  noRecord: 1,
  invited: 2,
  waiting: 2,
  using: 3,
};

/** "Stopped using it" and "Never started" first, then "Waiting", then "Using it", each by name. */
export function sortPeople(people: RolloutPerson[]): RolloutPerson[] {
  return [...people].sort(
    (a, b) => RANK[a.status] - RANK[b.status] || byName(personName(a), personName(b)),
  );
}

/** A status, as the page says it, with what's under it for someone waiting. */
export function statusWords(status: RolloutStatus): { words: string; detail: string | null } {
  switch (status) {
    case "using":
      return { words: "Using it", detail: null };
    case "stopped":
      return { words: "Stopped using it", detail: null };
    case "neverStarted":
      return { words: "Never started", detail: null };
    case "noRecord":
      return { words: "No recorded activity", detail: null };
    case "invited":
      return { words: "Waiting", detail: "Invited, hasn't joined yet" };
    case "waiting":
      return { words: "Waiting", detail: "Waiting for approval" };
  }
}

const STATUS_COLORS: Readonly<Record<RolloutStatus, string>> = {
  using: "tw-bg-success-600",
  stopped: "tw-bg-danger-600",
  neverStarted: "tw-bg-warning-600",
  noRecord: "tw-bg-secondary-600",
  invited: "tw-bg-secondary-300",
  waiting: "tw-bg-secondary-300",
};

/** A status's color: the bar's for it. */
export function statusColor(status: RolloutStatus): string {
  return STATUS_COLORS[status];
}

/**
 * How long ago, in words, counted in whole days since, as the statuses
 * count them, so "14 days ago" is when someone stops and the words are the
 * same in every time zone: "today" (less than a day), "yesterday", "6 days
 * ago", "2 months ago". `none` is what's said with no date.
 */
export function lastActiveWords(at: string | null, asOf: string, none = "never"): string {
  if (at == null) {
    return none;
  }
  const days = Math.max(0, Math.floor((Date.parse(asOf) - Date.parse(at)) / 86_400_000));
  if (days === 0) {
    return "today";
  }
  if (days === 1) {
    return "yesterday";
  }
  if (days < 60) {
    return `${days} days ago`;
  }
  if (days < 730) {
    return `${Math.floor(days / 30)} months ago`;
  }
  return `${Math.floor(days / 365)} years ago`;
}

const ACTIONS: Readonly<Record<number, string>> = {
  1000: "Signed in",
  1100: "Saved a new item",
  1101: "Edited an item",
  1107: "Viewed an item",
  1108: "Showed a password",
  1111: "Copied a password",
  1114: "Filled a login",
  1133: "Filled a login",
};
const SHOWS = new Set([1109, 1110, 1117, 1121, 1122, 1124, 1126, 1128, 1130, 1132]);
const COPIES = new Set([1112, 1113, 1119, 1120, 1123, 1125, 1127, 1129, 1131]);

/** What someone last did, in words: the kind of action only, never which item. */
export function lastActionWords(type: number): string {
  if (ACTIONS[type] != null) {
    return ACTIONS[type];
  }
  if (SHOWS.has(type)) {
    return "Showed a secret";
  }
  if (COPIES.has(type)) {
    return "Copied a secret";
  }
  return "Used it";
}

const DEVICES: Readonly<Record<number, string>> = {
  0: "Android",
  1: "iPhone",
  2: "Chrome extension",
  3: "Firefox extension",
  4: "Opera extension",
  5: "Edge extension",
  6: "Windows app",
  7: "Mac app",
  8: "Linux app",
  9: "Web vault in Chrome",
  10: "Web vault in Firefox",
  11: "Web vault in Opera",
  12: "Web vault in Edge",
  13: "Web vault in Internet Explorer",
  14: "Web vault",
  15: "Android",
  16: "Windows app",
  17: "Web vault in Safari",
  18: "Web vault in Vivaldi",
  19: "Vivaldi extension",
  20: "Safari extension",
  23: "Command line on Windows",
  24: "Command line on the Mac",
  25: "Command line on Linux",
  26: "Web vault in DuckDuckGo",
};

/** A device, by its type only. */
export function deviceWords(type: number): string {
  return DEVICES[type] ?? "Another device";
}

/** Someone's way back if they forget their master password, in words. */
export function wayBackWords(wayBack: NonNullable<RolloutPerson["wayBack"]>): string {
  if (wayBack.organization) {
    return "The organization can recover it";
  }
  if (wayBack.code) {
    return "Recovery code saved";
  }
  if (wayBack.strict) {
    return "Strict: no way back, by choice";
  }
  return "No way back set up";
}

/** Whether an error is a server that doesn't have the route (404 or 405). */
function notThere(e: unknown): boolean {
  const status = (e as { statusCode?: number })?.statusCode;
  return status === 404 || status === 405;
}

/** An organization's page, for its owners, admins, and custom roles with Access reports. */
export async function getOrgRollout(apiService: ApiService, orgId: string): Promise<RolloutPage> {
  return apiService.send(
    "GET",
    `/keykeeper/organizations/${encodeURIComponent(orgId)}/rollout`,
    null,
    true,
    true,
  );
}

/** Each client of an MSP the person sees, with its numbers. */
export async function getMspRollout(
  apiService: ApiService,
  mspId: string,
): Promise<RolloutSummary[]> {
  const response: { data?: RolloutSummary[] } | null = await apiService.send(
    "GET",
    `/keykeeper/msp/${encodeURIComponent(mspId)}/rollout`,
    null,
    true,
    true,
  );
  return response?.data ?? [];
}

type InventoryAnswer = {
  on?: boolean;
  computers?: {
    deviceId?: string | null;
    profiles?: { extensions?: { flags?: string[] }[] }[];
  }[];
};

/**
 * An organization's computers, from its extension inventory's answer: each
 * computer once, by its device, though two of its people report it (two
 * accounts on one computer), and one with another password manager if any of
 * its reports has one, as the MSP console's numbers count them.
 */
export function computersFromInventory(answer: InventoryAnswer | null): RolloutComputers | null {
  if (answer == null || typeof answer.on !== "boolean") {
    return null;
  }
  const reporting = new Set<string>();
  const withPasswordManager = new Set<string>();
  (answer.computers ?? []).forEach((computer, i) => {
    const id = computer.deviceId ?? `report-${i}`;
    reporting.add(id);
    const flagged = (computer.profiles ?? []).some((profile) =>
      (profile.extensions ?? []).some((extension) =>
        (extension.flags ?? []).includes("passwordManager"),
      ),
    );
    if (flagged) {
      withPasswordManager.add(id);
    }
  });
  return {
    on: answer.on,
    reporting: reporting.size,
    withPasswordManager: withPasswordManager.size,
  };
}

/**
 * An organization's computers, for its owners and admins. Null from a server
 * without the extension inventory, or for anyone it refuses: the page shows
 * no Computers group then.
 */
export async function getOrgComputers(
  apiService: ApiService,
  orgId: string,
): Promise<RolloutComputers | null> {
  try {
    const answer: InventoryAnswer | null = await apiService.send(
      "GET",
      `/keykeeper/organizations/${encodeURIComponent(orgId)}/extension-inventory`,
      null,
      true,
      true,
    );
    return computersFromInventory(answer);
  } catch (e) {
    if (notThere(e)) {
      return null;
    }
    throw e;
  }
}

type MspInventoryClient = {
  organizationId: string;
  on: boolean;
  computers: number;
  computersWithPasswordManagers: number;
};

/**
 * Each client's computers, by client id, for the MSP's staff who manage it.
 * Null from a server without the extension inventory.
 */
export async function getMspComputers(
  apiService: ApiService,
  mspId: string,
): Promise<Map<string, RolloutComputers> | null> {
  try {
    const answer: { data?: MspInventoryClient[] } | null = await apiService.send(
      "GET",
      `/keykeeper/msp/${encodeURIComponent(mspId)}/extension-inventory`,
      null,
      true,
      true,
    );
    return new Map(
      (answer?.data ?? []).map((client) => [
        client.organizationId,
        {
          on: client.on,
          reporting: client.computers,
          withPasswordManager: client.computersWithPasswordManagers,
        },
      ]),
    );
  } catch (e) {
    if (notThere(e)) {
      return null;
    }
    throw e;
  }
}
