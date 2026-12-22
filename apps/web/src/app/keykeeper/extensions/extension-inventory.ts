// Keykeeper: the browser extensions on an organization's computers (DESIGN.md,
// "Browser extension management"). Each member's desktop app reads the
// extensions in the browser profiles on their computer (every profile on a
// computer the install command set up, work profiles on others) and sends
// them to the server: id, name, version, where each came from, whether it's
// on, its permissions and host access, and its flags. A work profile comes
// with its name; any other only as "Another profile on this computer". Never
// what anyone does in the browser. This turns the server's answer into the
// admin console's two views and the MSP console's line per client. A computer
// two people report from (a shared one) is one computer, with each person's
// dated report; a read that couldn't be finished says so, never "No
// extensions".

import { ApiService } from "@bitwarden/common/abstractions/api.service";

/** The flags the server knows, in the order they're shown. */
export const EXTENSION_FLAGS = [
  "passwordManager",
  "allSites",
  "everyPage",
  "cookies",
  "managesExtensions",
  "capturesScreen",
  "sideloaded",
  "unpacked",
  "offStore",
] as const;

export type ExtensionFlag = (typeof EXTENSION_FLAGS)[number];

/** Each flag, as the pages say it. */
export const FLAG_WORDS: Readonly<Record<ExtensionFlag, string>> = {
  passwordManager: "Password manager",
  allSites: "All sites",
  everyPage: "Reads or changes every page",
  cookies: "Reads cookies",
  managesExtensions: "Manages other extensions",
  capturesScreen: "Captures the screen",
  sideloaded: "Sideloaded",
  unpacked: "Unpacked",
  offStore: "Taken down from its store",
};

export type ExtensionSource = "store" | "policy" | "unpacked" | "sideloaded";

/** Where an extension came from, as the pages say it. */
export const SOURCE_WORDS: Readonly<Record<ExtensionSource, string>> = {
  store: "Store",
  policy: "Installed by policy",
  unpacked: "Unpacked",
  sideloaded: "Sideloaded",
};

const BROWSER_NAMES: Readonly<Record<string, string>> = {
  chrome: "Chrome",
  edge: "Edge",
  brave: "Brave",
  vivaldi: "Vivaldi",
  opera: "Opera",
  chromium: "Chromium",
  firefox: "Firefox",
};

/** The desktop app's device types, by the computer's OS. */
const DEVICE_OS: Readonly<Record<number, string>> = { 6: "Windows", 7: "Mac", 8: "Linux" };

/** One extension in a profile, as a member's app reported it. */
export type InventoryExtension = {
  id: string;
  name: string;
  version: string;
  source: ExtensionSource | string;
  enabled: boolean;
  permissions: string[];
  hosts: string[];
  flags: string[];
};

/** One browser profile: a work profile has its name; any other has none. */
export type InventoryProfile = {
  browser: string;
  work: boolean;
  name?: string | null;
  extensions: InventoryExtension[];
};

/** One member's report from one computer, as the server sends it. */
export type InventoryComputer = {
  memberId: string;
  email: string;
  name: string | null;
  deviceId: string;
  deviceType: number;
  /** The computer's own name, where the app sent one. */
  computer: string | null;
  reportedAt: string;
  /**
   * Every profile and file was read, and nothing was left out for a limit.
   * Missing (an older server) counts as complete.
   */
  complete?: boolean;
  /** When the last complete read came; null if none has yet. */
  completeAt?: string | null;
  profiles: InventoryProfile[];
};

/** The organization's inventory, as `GET .../extension-inventory` answers it. */
export type ExtensionInventory = {
  /** Off, nothing is listed: the page says so and where to turn it on. */
  on: boolean;
  computers: InventoryComputer[];
};

/** Only the flags the pages know, in their own order, each once. */
export function knownFlags(flags: readonly string[] | null | undefined): ExtensionFlag[] {
  const given = new Set(flags ?? []);
  return EXTENSION_FLAGS.filter((flag) => given.has(flag));
}

/** An extension's flags, in words. */
export function flagWords(flags: readonly string[] | null | undefined): string[] {
  return knownFlags(flags).map((flag) => FLAG_WORDS[flag]);
}

/** Where an extension came from, in words. */
export function sourceWords(source: string): string {
  return SOURCE_WORDS[source as ExtensionSource] ?? "Sideloaded";
}

/** A browser's name, as people know it. */
export function browserName(browser: string): string {
  return BROWSER_NAMES[browser] ?? browser;
}

/**
 * A profile as the pages name it: a work profile by its name, any other only
 * as "Another profile on this computer", since the app sends nothing more.
 */
export function profileLabel(profile: InventoryProfile): string {
  if (!profile.work) {
    return "Another profile on this computer";
  }
  const name = profile.name?.trim();
  // A profile the browser calls "Work" needs no name after it.
  return name && name.toLowerCase() !== "work" ? `Work: ${name}` : "Work";
}

/** A computer by its own name, or by its OS where the app sent none. */
export function computerLabel(computer: InventoryComputer): string {
  const name = computer.computer?.trim();
  if (name) {
    return name;
  }
  const os = DEVICE_OS[computer.deviceType];
  return os ? `A ${os} computer` : "A computer";
}

/** Who a computer is, after its name: the person's name and email, or the email. */
export function personLabel(computer: InventoryComputer): string {
  const name = computer.name?.trim();
  return name && name !== computer.email ? `${name} (${computer.email})` : computer.email;
}

const byName = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: "base" });

/** Whether a report was a complete read. */
export function isComplete(report: InventoryComputer): boolean {
  return report.complete !== false;
}

/** One extension across the organization's computers. */
export type ExtensionRow = {
  id: string;
  /** The name it has on most of its computers (the first seen, on a tie). */
  name: string;
  /** Every flag it has anywhere, in the pages' order. */
  flags: ExtensionFlag[];
  /** The browsers it's in. */
  browsers: string[];
  /** Each computer it's on, once, with everyone whose report has it there. */
  computers: { deviceId: string; computer: string; people: string[] }[];
};

/**
 * The view by extension: each extension once, by id, with the computers it's
 * on, a shared computer once with each person who reported it there. Flagged
 * ones first, then the most computers, then by name.
 */
export function byExtension(computers: InventoryComputer[]): ExtensionRow[] {
  const rows = new Map<
    string,
    ExtensionRow & {
      names: Map<string, number>;
      devices: Map<string, { deviceId: string; computer: string; people: string[] }>;
      flagSet: Set<string>;
    }
  >();
  for (const computer of computers) {
    for (const profile of computer.profiles ?? []) {
      for (const extension of profile.extensions ?? []) {
        let row = rows.get(extension.id);
        if (row == null) {
          row = {
            id: extension.id,
            name: extension.name,
            flags: [],
            browsers: [],
            computers: [],
            names: new Map(),
            devices: new Map(),
            flagSet: new Set(),
          };
          rows.set(extension.id, row);
        }
        row.names.set(extension.name, (row.names.get(extension.name) ?? 0) + 1);
        for (const flag of extension.flags ?? []) {
          row.flagSet.add(flag);
        }
        const browser = browserName(profile.browser);
        if (!row.browsers.includes(browser)) {
          row.browsers.push(browser);
        }
        let place = row.devices.get(computer.deviceId);
        if (place == null) {
          place = { deviceId: computer.deviceId, computer: computerLabel(computer), people: [] };
          row.devices.set(computer.deviceId, place);
          row.computers.push(place);
        }
        const person = personLabel(computer);
        if (!place.people.includes(person)) {
          place.people.push(person);
        }
      }
    }
  }
  const out: ExtensionRow[] = [];
  for (const row of rows.values()) {
    let name = row.name;
    let most = 0;
    for (const [candidate, count] of row.names) {
      if (count > most) {
        name = candidate;
        most = count;
      }
    }
    out.push({
      id: row.id,
      name,
      flags: knownFlags([...row.flagSet]),
      browsers: row.browsers.sort(byName),
      computers: row.computers
        .map((place) => ({ ...place, people: [...place.people].sort(byName) }))
        .sort((a, b) => byName(a.computer, b.computer)),
    });
  }
  return out.sort((a, b) => {
    const aFlagged = a.flags.length > 0;
    const bFlagged = b.flags.length > 0;
    if (aFlagged !== bFlagged) {
      return aFlagged ? -1 : 1;
    }
    return b.computers.length - a.computers.length || byName(a.name, b.name);
  });
}

/** One profile on a computer, as the view by computer shows it. */
export type ProfileRow = {
  label: string;
  browser: string;
  work: boolean;
  /** Flagged ones first, then by name. */
  extensions: (InventoryExtension & { flagWords: string[]; sourceWords: string })[];
};

/** One person's report from a computer, as the view by computer shows it. */
export type MemberReport = {
  memberId: string;
  person: string;
  reportedAt: string;
  /** A read that couldn't be finished: its profiles may be missing some. */
  complete: boolean;
  /** When the last complete read came; null if none has yet. */
  completeAt: string | null;
  profiles: ProfileRow[];
};

/** One computer, as the view by computer shows it: a shared one once. */
export type ComputerRow = {
  deviceId: string;
  computer: string;
  /** Flagged extensions on it, each once, in anyone's report. */
  flagged: number;
  /** Someone's last read from it was incomplete. */
  incomplete: boolean;
  /** Each person's report from it, newest first. */
  reports: MemberReport[];
};

/** A report's profiles: work ones first, then the others, each with its extensions. */
function profileRows(computer: InventoryComputer): ProfileRow[] {
  return (computer.profiles ?? [])
    .map((profile): ProfileRow => ({
      label: profileLabel(profile),
      browser: browserName(profile.browser),
      work: profile.work,
      extensions: (profile.extensions ?? [])
        .map((extension) => ({
          ...extension,
          flagWords: flagWords(extension.flags),
          sourceWords: sourceWords(extension.source),
        }))
        .sort((a, b) => {
          const aFlagged = a.flagWords.length > 0;
          const bFlagged = b.flagWords.length > 0;
          if (aFlagged !== bFlagged) {
            return aFlagged ? -1 : 1;
          }
          return byName(a.name, b.name);
        }),
    }))
    .sort((a, b) => {
      if (a.work !== b.work) {
        return a.work ? -1 : 1;
      }
      return byName(a.browser, b.browser);
    });
}

/**
 * The view by computer: each computer once, however many people report from
 * it, with each person's report, when it came, and its profiles. Computers
 * with the most flagged extensions first, then by name.
 */
export function byComputer(computers: InventoryComputer[]): ComputerRow[] {
  const devices = new Map<string, InventoryComputer[]>();
  for (const report of computers) {
    devices.set(report.deviceId, [...(devices.get(report.deviceId) ?? []), report]);
  }
  const rows = [...devices.entries()].map(([deviceId, reports]): ComputerRow => {
    const newest = [...reports].sort((a, b) => b.reportedAt.localeCompare(a.reportedAt));
    const flaggedIds = new Set<string>();
    const shown = newest.map((report): MemberReport => {
      const profiles = profileRows(report);
      for (const profile of profiles) {
        for (const extension of profile.extensions) {
          if (extension.flagWords.length > 0) {
            flaggedIds.add(extension.id);
          }
        }
      }
      return {
        memberId: report.memberId,
        person: personLabel(report),
        reportedAt: report.reportedAt,
        complete: isComplete(report),
        completeAt: report.completeAt ?? null,
        profiles,
      };
    });
    return {
      deviceId,
      computer: computerLabel(newest[0]),
      flagged: flaggedIds.size,
      incomplete: shown.some((report) => !report.complete),
      reports: shown,
    };
  });
  return rows.sort((a, b) => b.flagged - a.flagged || byName(a.computer, b.computer));
}

/**
 * The page's summary line: how many computers (a shared one once), how many
 * flagged extensions, and how many computers' last read was incomplete.
 */
export function inventorySummary(computers: InventoryComputer[]): string {
  if (computers.length === 0) {
    return (
      "No computers have reported yet. A member's computer reports once PassBundle's desktop " +
      "app is open and unlocked there."
    );
  }
  const machines = byComputer(computers);
  const flagged = byExtension(computers).filter((row) => row.flags.length > 0).length;
  const reporting =
    machines.length === 1 ? "1 computer reports" : `${machines.length} computers report`;
  const what =
    flagged === 0
      ? "no flagged extensions"
      : flagged === 1
        ? "1 flagged extension"
        : `${flagged} flagged extensions`;
  const incomplete = machines.filter((machine) => machine.incomplete).length;
  const cut =
    incomplete === 0
      ? ""
      : incomplete === 1
        ? " 1 computer's last read was incomplete."
        : ` ${incomplete} computers' last reads were incomplete.`;
  return `${reporting}, with ${what}.${cut}`;
}

/** One client in the MSP console, as `GET /keykeeper/msp/<id>/extension-inventory` sends it. */
export type MspExtensionClient = {
  organizationId: string;
  /** The client has "Browser extensions on computers" on. Off, the numbers are 0. */
  on: boolean;
  /** Computers reporting, a shared one once. */
  computers: number;
  /** Of those, how many last sent an incomplete read (missing from an older server). */
  incomplete?: number;
  /** Extensions with any flag, each once. */
  flagged: number;
  /** Password managers other than PassBundle, each once. */
  passwordManagers: number;
  /** Computers with another password manager. */
  computersWithPasswordManagers: number;
};

/**
 * The clients whose browser extensions the person sees, by client id. Null
 * from a server without the route (404 or 405), where the console shows
 * nothing of it.
 */
export async function getMspExtensionInventory(
  apiService: ApiService,
  mspId: string,
): Promise<Map<string, MspExtensionClient> | null> {
  try {
    const response: { data?: MspExtensionClient[] } = await apiService.send(
      "GET",
      `/keykeeper/msp/${encodeURIComponent(mspId)}/extension-inventory`,
      null,
      true,
      true,
    );
    return new Map((response?.data ?? []).map((client) => [client.organizationId, client]));
  } catch (e) {
    const status = (e as { statusCode?: number })?.statusCode;
    if (status === 404 || status === 405) {
      return null;
    }
    throw e;
  }
}

/**
 * A client's cell in the MSP console's Browser extensions column: how many
 * computers report, how many flagged extensions, and on how many computers
 * another password manager is, or that it's off. Null where the person
 * doesn't see it.
 */
export function mspExtensionsLine(client: MspExtensionClient | undefined): string | null {
  if (client == null) {
    return null;
  }
  if (!client.on) {
    return "Off";
  }
  if (client.computers === 0) {
    return "No computers yet";
  }
  const parts = [
    client.computers === 1 ? "1 computer" : `${client.computers} computers`,
    client.flagged === 0 ? "nothing flagged" : `${client.flagged} flagged`,
  ];
  if (client.computersWithPasswordManagers > 0) {
    parts.push(`another password manager on ${client.computersWithPasswordManagers}`);
  }
  if ((client.incomplete ?? 0) > 0) {
    parts.push(`${client.incomplete} incomplete`);
  }
  return parts.join(", ");
}

/**
 * Keeps only the newest of overlapping requests' answers: a page that moves
 * to another organization or MSP while one is out ignores what comes back
 * for the old one, and a confirmation opened for the old one sends nothing.
 */
export class LatestRequest {
  private generation = 0;

  /** A new request: any started before it is stale from now on. */
  start(): () => boolean {
    const mine = ++this.generation;
    return () => mine === this.generation;
  }

  /** Whether no request has started since this moment. */
  current(): () => boolean {
    const now = this.generation;
    return () => now === this.generation;
  }
}

/** The admin's line, the same the apps tell their people. */
export const ADMIN_PRIVACY_LINE =
  "Your people's PassBundle apps report which browser extensions are on their computers: every profile on computers your install command set up, and work profiles on others. Never what anyone does in the browser.";
