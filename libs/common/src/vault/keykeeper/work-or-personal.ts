// Keykeeper: whether a login looks like work, looks personal, or the signals
// don't say (DESIGN.md, "Work and personal", "One classifier"). The save
// prompt's nudge and the imports' sorting ask it, on the device: nothing it
// reads or decides is sent anywhere. The apps' core answers the same
// (passbundle-apps, core/src/work_or_personal.rs), and both answer the meta
// repo's docs/vectors/work-or-personal-v1.json, copied here as
// work-or-personal-v1.vectors.json.

export type WorkOrPersonal = "work" | "personal" | "unsure";

/** The login being saved or imported: its username and its websites. */
export type LoginToSort = {
  username?: string | null;
  uris?: readonly (string | null | undefined)[] | null;
};

/** What the work account knows, all of it already on the device. */
export type WorkSide = {
  /** Its organizations' email domains (`keykeeperEmailDomains`). */
  orgDomains: readonly string[];
  /** The work sites its organizations' owners and admins listed (`keykeeperWorkSites`). */
  workSites: readonly string[];
  /** The websites of the logins in its organizations' folders the person reaches. */
  sharedWebsites: readonly string[];
  /** The work account's own email. */
  email: string | null | undefined;
  /** The usernames of the work account's logins. */
  usernames: readonly string[];
};

/** What the personal account signed in on the same device knows. */
export type PersonalSide = {
  email: string | null | undefined;
  usernames: readonly string[];
};

export type WorkSignal =
  | "work site"
  | "organization's login"
  | "organization's website"
  | "work email"
  | "organization's email domain"
  | "used in work";

export type PersonalSignal = "personal email" | "personal email provider" | "used in personal";

/** The answer, with the signals that gave it (the review pre-sorts by them). */
export type Sorting = {
  answer: WorkOrPersonal;
  work: WorkSignal[];
  personal: PersonalSignal[];
};

/** A short list of personal email providers, the same in every app (the vectors' `personalProviders`). */
export const PERSONAL_PROVIDERS: readonly string[] = [
  "aol.com",
  "fastmail.com",
  "gmail.com",
  "gmx.com",
  "gmx.de",
  "gmx.net",
  "googlemail.com",
  "hey.com",
  "hotmail.co.uk",
  "hotmail.com",
  "icloud.com",
  "live.com",
  "mac.com",
  "mail.com",
  "me.com",
  "msn.com",
  "outlook.com",
  "pm.me",
  "proton.me",
  "protonmail.com",
  "tuta.io",
  "tutanota.com",
  "web.de",
  "yahoo.co.uk",
  "yahoo.com",
  "yandex.com",
  "ymail.com",
  "zoho.com",
];

const PROVIDERS = new Set(PERSONAL_PROVIDERS);

/**
 * A domain as typed, compared: trimmed, lower case, without a leading "@" or trailing dots, and
 * with other letters than ASCII in its `xn--` form (`asciiName`). Empty for one that has no such
 * form.
 */
export function normalizeDomain(value: string | null | undefined): string {
  return asciiName(trimmedName(value)) ?? "";
}

function trimmedName(value: string | null | undefined): string {
  let d = (value ?? "").trim().toLowerCase();
  if (d.startsWith("@")) {
    d = d.slice(1);
  }
  while (d.endsWith(".")) {
    d = d.slice(0, -1);
  }
  return d;
}

/**
 * A name as browsers read a website's host (WHATWG URL's domain to ASCII), the same in the apps'
 * core and the vectors' checker: ASCII as it is; with other letters, its `xn--` form
 * ("bücher.example" is "xn--bcher-kva.example"). Null for a name it refuses ("a⒈.example"): a
 * login at such a website goes to the review (`sortLogin`).
 */
function asciiName(name: string): string | null {
  // eslint-disable-next-line no-control-regex
  if (/^[\x00-\x7f]*$/.test(name)) {
    return name;
  }
  try {
    return new URL(`http://${name}/`).hostname;
  } catch {
    return null;
  }
}

function normalizeUsername(value: string | null | undefined): string {
  return (value ?? "").trim().toLowerCase();
}

/** The domain of a username that is an email address, or null. */
export function emailDomain(username: string | null | undefined): string | null {
  const name = normalizeUsername(username);
  const at = name.indexOf("@");
  if (at <= 0 || at !== name.lastIndexOf("@")) {
    return null;
  }
  const d = normalizeDomain(name.slice(at + 1));
  if (!d.includes(".") || d.startsWith(".") || /\s/.test(d)) {
    return null;
  }
  return d;
}

/**
 * A website's host, or null for anything that isn't a website: with "://", only http and https;
 * without, the whole text is the address, as long as any ":" in its name comes after a domain and
 * before a port ("example.com:8443"), so "mailto:", "tel:", and "javascript:" aren't. The host is
 * what comes before the first "/", "\\", "?", or "#" (browsers read a backslash there as a slash),
 * without anything up to an "@" and without a ":port"; an IPv6 address keeps its brackets. Then as
 * a domain is (`normalizeDomain`), so a name with other letters than ASCII is in its `xn--` form;
 * null for one that has no such form (`unresolvable`). No URL parser for the rest, so every app
 * reads it the same.
 */
export function websiteHost(uri: string | null | undefined): string | null {
  const host = hostText(uri);
  const ascii = host == null ? null : asciiName(host);
  return ascii == null || ascii === "" ? null : ascii;
}

/**
 * Whether a website's host has letters other than ASCII and no `xn--` form: nothing can say which
 * site it is, so its login goes to the review.
 */
export function unresolvable(uri: string | null | undefined): boolean {
  const host = hostText(uri);
  return host != null && asciiName(host) == null;
}

/** `websiteHost`'s reading of the address, before the name's `xn--` form. */
function hostText(uri: string | null | undefined): string | null {
  let rest = (uri ?? "").trim();
  const marker = rest.indexOf("://");
  if (marker >= 0) {
    const scheme = rest.slice(0, marker).toLowerCase();
    if (scheme !== "http" && scheme !== "https") {
      return null;
    }
    rest = rest.slice(marker + 3);
  } else if (!rest.startsWith("[")) {
    const before = rest.split(/[/\\?#]/)[0];
    const colon = before.indexOf(":");
    if (colon >= 0) {
      const name = before.slice(0, colon).split("@").pop() ?? "";
      if (!name.includes(".") || !/^[0-9]*$/.test(before.slice(colon + 1))) {
        return null;
      }
    }
  }
  const end = rest.search(/[/\\?#]/);
  let host = end >= 0 ? rest.slice(0, end) : rest;
  const at = host.lastIndexOf("@");
  if (at >= 0) {
    host = host.slice(at + 1);
  }
  // An IPv6 address has colons of its own, inside its brackets.
  const bracket = host.startsWith("[") ? host.indexOf("]") : -1;
  const port = bracket >= 0 ? bracket + 1 : host.indexOf(":");
  if (port >= 0) {
    host = host.slice(0, port);
  }
  host = trimmedName(host);
  return host === "" ? null : host;
}

/** A host without one leading "www.", as the organization's logins and "No" per site go by. */
export function bareHost(host: string): string {
  return host.startsWith("www.") ? host.slice(4) : host;
}

/** The site a "No" to the nudge is remembered for: the first website's host, without "www.". */
export function nudgeSite(login: LoginToSort): string | null {
  for (const uri of login.uris ?? []) {
    const host = websiteHost(uri);
    if (host != null) {
      return bareHost(host);
    }
  }
  return null;
}

function atOrUnder(host: string, domain: string): boolean {
  return host === domain || host.endsWith(`.${domain}`);
}

/** Whether a login looks like work, looks personal, or the signals don't say, and why. */
export function sortLogin(
  login: LoginToSort,
  work: WorkSide,
  personal: PersonalSide | null | undefined,
): Sorting {
  // A website nothing can name: the review asks.
  if ((login.uris ?? []).some((u) => unresolvable(u))) {
    return { answer: "unsure", work: [], personal: [] };
  }
  const hosts = (login.uris ?? []).map((u) => websiteHost(u)).filter((h): h is string => h != null);

  // The organization's own sites: work, whatever the username.
  const workSites = work.workSites.map(normalizeDomain).filter((d) => d !== "");
  if (hosts.some((h) => workSites.some((d) => atOrUnder(h, d)))) {
    return { answer: "work", work: ["work site"], personal: [] };
  }
  const shared = new Set(
    work.sharedWebsites
      .map((u) => websiteHost(u))
      .filter((h): h is string => h != null)
      .map(bareHost),
  );
  if (hosts.some((h) => shared.has(bareHost(h)))) {
    return { answer: "work", work: ["organization's login"], personal: [] };
  }

  const name = normalizeUsername(login.username);
  const workEmail = normalizeUsername(work.email);
  const orgDomains = new Set(work.orgDomains.map(normalizeDomain).filter((d) => d !== ""));
  const workEmailDomain = emailDomain(workEmail);
  if (workEmailDomain != null && !PROVIDERS.has(workEmailDomain)) {
    orgDomains.add(workEmailDomain);
  }
  const workNames = new Set(work.usernames.map(normalizeUsername).filter((u) => u !== ""));
  const personalEmail = normalizeUsername(personal?.email);
  const personalNames = new Set(
    (personal?.usernames ?? []).map(normalizeUsername).filter((u) => u !== ""),
  );

  const workSignals: WorkSignal[] = [];
  const personalSignals: PersonalSignal[] = [];
  if (hosts.some((h) => [...orgDomains].some((d) => atOrUnder(h, d)))) {
    workSignals.push("organization's website");
  }
  if (name !== "") {
    const domain = emailDomain(name);
    if (workEmail !== "" && name === workEmail) {
      workSignals.push("work email");
    }
    if (domain != null && orgDomains.has(domain)) {
      workSignals.push("organization's email domain");
    }
    if (workNames.has(name) && !personalNames.has(name)) {
      workSignals.push("used in work");
    }
    if (personalEmail !== "" && name === personalEmail) {
      personalSignals.push("personal email");
    }
    if (domain != null && PROVIDERS.has(domain) && !orgDomains.has(domain)) {
      personalSignals.push("personal email provider");
    }
    if (personalNames.has(name) && !workNames.has(name)) {
      personalSignals.push("used in personal");
    }
  }
  let answer: WorkOrPersonal = "unsure";
  if (workSignals.length > 0 && personalSignals.length === 0) {
    answer = "work";
  } else if (personalSignals.length > 0 && workSignals.length === 0) {
    answer = "personal";
  }
  return { answer, work: workSignals, personal: personalSignals };
}

/** Whether a login looks like work, looks personal, or the signals don't say. */
export function workOrPersonal(
  login: LoginToSort,
  work: WorkSide,
  personal: PersonalSide | null | undefined,
): WorkOrPersonal {
  return sortLogin(login, work, personal).answer;
}

/**
 * Where the import's review starts an unsure row: Work where the signals
 * disagree (one of them was the organization's), Skip where there were none.
 */
export function reviewStart(sorting: Sorting): "work" | "skip" {
  return sorting.work.length > 0 ? "work" : "skip";
}
