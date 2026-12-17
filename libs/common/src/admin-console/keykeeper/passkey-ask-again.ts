// Keykeeper: asking again before a passkey sign-in (DESIGN.md, "Passkeys", "Asking again before a
// passkey sign-in (D38)", in the meta repo). An unlocked vault counts as verified, as upstream has
// it, unless the person's own setting, or an organization they're a confirmed member of, asks
// again on every site or on chosen sites. The stricter wins: any that asks for a passkey's relying
// party ID asks.
//
// The server sends an organization's setting with each organization in sync, and the person's on
// their profile, their chosen sites encrypted with their account's key (`encryptedSites`, a JSON
// list of sites once decrypted). A chosen site covers a passkey whose relying party ID is that
// domain or one under it. The site rules are the server's and the core's too, tested on the same
// cases.

import { KEYKEEPER_PASSKEYS_DISK, UserKeyDefinition } from "@bitwarden/state";

/** Off (an unlocked vault is enough), on every site, or on the sites chosen. */
export type PasskeyAskAgainMode = "off" | "everySite" | "chosenSites";

/** A setting whose sites can be read: an organization's, or a person's once decrypted. */
export type PasskeyAskAgain = {
  mode: PasskeyAskAgainMode;
  /** Empty unless the mode is "chosenSites". */
  sites: string[];
};

/** A person's own setting as their profile in sync carries it. */
export type OwnPasskeyAskAgain = {
  mode: PasskeyAskAgainMode;
  /** Their chosen sites, encrypted with their account's key; only with "chosenSites". */
  encryptedSites: string | null;
};

export const PASSKEY_ASK_AGAIN_OFF: PasskeyAskAgain = { mode: "off", sites: [] };

/** The most sites one setting names. */
export const MAX_PASSKEY_SITES = 100;

function modeFrom(value: unknown): PasskeyAskAgainMode | null {
  return value === "off" || value === "everySite" || value === "chosenSites" ? value : null;
}

/**
 * A site as a setting keeps it, or null if it isn't one: lowercased and trimmed, with anything up
 * to `://`, and from the first `/`, `?`, `#`, or `:` after it, taken off, and one dot at the end;
 * then a host name of letters, digits, and hyphens between dots, each part 1 to 63 characters that
 * doesn't start or end with a hyphen, at most 253 in all, whose last part isn't all digits.
 */
export function passkeySite(text: string): string | null {
  const lower = text.trim().toLowerCase();
  const scheme = lower.indexOf("://");
  const rest = scheme >= 0 ? lower.slice(scheme + 3) : lower;
  const end = rest.search(/[/?#:]/);
  let host = end >= 0 ? rest.slice(0, end) : rest;
  if (host.endsWith(".")) {
    host = host.slice(0, -1);
  }
  if (host.length === 0 || host.length > 253) {
    return null;
  }
  const parts = host.split(".");
  const good = (part: string) =>
    part.length >= 1 &&
    part.length <= 63 &&
    /^[a-z0-9-]+$/.test(part) &&
    !part.startsWith("-") &&
    !part.endsWith("-");
  if (!parts.every(good) || /^[0-9]+$/.test(parts[parts.length - 1])) {
    return null;
  }
  return host;
}

/**
 * Sites as typed, one per line: each checked, the same one kept once, in their order. Refused with
 * the first line that isn't a site (counting from 1), and with none or too many. Blank lines don't
 * count.
 */
export function chosenPasskeySites(lines: string[]): { sites: string[] } | { error: string } {
  const sites: string[] = [];
  let line = 0;
  for (const typed of lines) {
    line++;
    if (typed.trim() === "") {
      continue;
    }
    const site = passkeySite(typed);
    if (site == null) {
      return { error: `Line ${line} isn't a site, such as example.com.` };
    }
    if (!sites.includes(site)) {
      sites.push(site);
    }
  }
  if (sites.length === 0) {
    return { error: "Add at least one site, such as example.com." };
  }
  if (sites.length > MAX_PASSKEY_SITES) {
    return { error: `Choose at most ${MAX_PASSKEY_SITES} sites.` };
  }
  return { sites };
}

/** Whether a chosen site covers a passkey's relying party ID: the same domain, or one under it. */
export function coversRelyingParty(site: string, rpId: string): boolean {
  const id = rpId.trim().toLowerCase();
  return id === site || id.endsWith(`.${site}`);
}

/** Readable sites, from a list the server or the person's own decrypted list had. */
function sitesFrom(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const kept = chosenPasskeySites(value.filter((v): v is string => typeof v === "string"));
  return "sites" in kept ? kept.sites : [];
}

/**
 * An organization's setting as the server sent it, or off for anything else: an older server says
 * nothing, and chosen sites with none that are sites are off, so a setting that can't be read never
 * asks on sites nobody chose.
 */
export function orgPasskeyAskAgainFrom(value: unknown): PasskeyAskAgain {
  const v = (value ?? {}) as { mode?: unknown; sites?: unknown };
  const mode = modeFrom(v.mode);
  if (mode === "everySite") {
    return { mode, sites: [] };
  }
  if (mode === "chosenSites") {
    const sites = sitesFrom(v.sites);
    return sites.length > 0 ? { mode, sites } : PASSKEY_ASK_AGAIN_OFF;
  }
  return PASSKEY_ASK_AGAIN_OFF;
}

/** A person's own setting as the server sent it, or off for anything else. */
export function ownPasskeyAskAgainFrom(value: unknown): OwnPasskeyAskAgain {
  const v = (value ?? {}) as { mode?: unknown; encryptedSites?: unknown };
  const mode = modeFrom(v.mode);
  if (mode === "everySite") {
    return { mode, encryptedSites: null };
  }
  if (mode === "chosenSites" && typeof v.encryptedSites === "string" && v.encryptedSites !== "") {
    return { mode, encryptedSites: v.encryptedSites };
  }
  return { mode: "off", encryptedSites: null };
}

/**
 * A person's own setting once their sites are decrypted (`decrypted`, the JSON list, or null when
 * it couldn't be). Chosen sites that can't be read ask on every site: the person asked for more,
 * so a list that can't be read never asks for less.
 */
export function ownPasskeyAskAgainOpened(
  own: OwnPasskeyAskAgain,
  decrypted: string | null,
): PasskeyAskAgain {
  if (own.mode !== "chosenSites") {
    return { mode: own.mode, sites: [] };
  }
  let sites: string[] = [];
  try {
    sites = sitesFrom(JSON.parse(decrypted ?? "null"));
  } catch {
    sites = [];
  }
  return sites.length > 0 ? { mode: "chosenSites", sites } : { mode: "everySite", sites: [] };
}

/** What the person's own sites are encrypted as: a JSON list of sites. */
export function ownPasskeySitesText(sites: string[]): string {
  return JSON.stringify(sites);
}

/** One organization of the person's, for what it asks of them. */
export type PasskeyAskAgainOrg = {
  id: string;
  name: string;
  /** A confirmed member whose membership is on: an invited or revoked one never counts. */
  member: boolean;
  setting: PasskeyAskAgain;
};

function settingAsks(setting: PasskeyAskAgain, rpId: string): boolean {
  switch (setting.mode) {
    case "everySite":
      return true;
    case "chosenSites":
      return setting.sites.some((site) => coversRelyingParty(site, rpId));
    default:
      return false;
  }
}

/**
 * Whether PassBundle asks again before signing in with a passkey for this relying party ID: the
 * person's own setting or any organization that counts (the stricter wins).
 */
export function asksAgain(own: PasskeyAskAgain, orgs: PasskeyAskAgainOrg[], rpId: string): boolean {
  return settingAsks(own, rpId) || orgs.some((o) => o.member && settingAsks(o.setting, rpId));
}

/** The organizations that ask more than off of this person, for their own setting's screen. */
export function orgsAskingAgain(orgs: PasskeyAskAgainOrg[]): PasskeyAskAgainOrg[] {
  return orgs.filter((o) => o.member && o.setting.mode !== "off");
}

/** What an organization asks, in a sentence, for the person's own setting's screen. */
export function orgAskingAgainWords(org: PasskeyAskAgainOrg): string {
  return org.setting.mode === "everySite"
    ? `${org.name} asks on every site.`
    : `${org.name} asks on: ${org.setting.sites.join(", ")}.`;
}

/** A person's own setting as their last sync told it: off until a sync has said. */
export const KEYKEEPER_OWN_PASSKEY_ASK_AGAIN = new UserKeyDefinition<OwnPasskeyAskAgain>(
  KEYKEEPER_PASSKEYS_DISK,
  "ownAskAgain",
  {
    deserializer: (value) => ownPasskeyAskAgainFrom(value),
    clearOn: ["logout"],
  },
);
