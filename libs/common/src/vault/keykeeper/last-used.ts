// Keykeeper: when each login was last used, the account's own record on every
// device (DESIGN.md, "When a login was last used", and Health's "Not used in
// 6 months"). One map per account, of each item's id to the last day it was
// used, kept on the server encrypted with the account's key, so the server
// never learns which item was used. Merged across devices by the later day
// per item. Using a login is filling it, copying its password or its
// one-time code, or opening its website from it; viewing it isn't.
//
// Days are the calendar day of the device that used the login, "YYYY-MM-DD".
// Everything here works on days as text, so it's the same in every time zone
// once the day is known (`dayOf`).

import { CipherType } from "../enums";

/** What the document says it is, so nothing else encrypted with the account's key passes for it. */
export const LAST_USED_TYPE = "passbundle.last-used";

/** The most the server keeps of the document, encrypted (DESIGN.md: 1 MB). */
export const LAST_USED_MAX_ENCRYPTED = 1024 * 1024;

/** An item a device's last sync didn't have goes once its day is more than this many days ago. */
export const LAST_USED_PRUNE_AFTER_DAYS = 7;

/** Up to this many days ago a login says "N days ago"; before that, its month. */
export const LAST_USED_DAYS_IN_WORDS = 30;

/** "Not used in 6 months" counts calendar months. */
export const NOT_USED_MONTHS = 6;

/**
 * The document: the day it started counting, and each item's last day. Other
 * keys some other app adds are kept as they are.
 */
export type LastUsedDocument = {
  type: string;
  since: string | null;
  items: Record<string, string>;
  [other: string]: unknown;
};

/** A message key and its values in words, as I18nService.t takes them. */
export type LastUsedTranslate = (key: string, ...values: string[]) => string;

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
const MS_PER_DAY = 86_400_000;

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function partsOf(day: string): [number, number, number] | null {
  const found = DAY.exec(day);
  if (found == null) {
    return null;
  }
  const [year, month, date] = [Number(found[1]), Number(found[2]), Number(found[3])];
  if (year < 1970 || month < 1 || month > 12 || date < 1 || date > daysInMonth(year, month)) {
    return null;
  }
  return [year, month, date];
}

const pad = (n: number, width = 2) => String(n).padStart(width, "0");

/** Plain order of text, the same on every device (days sort as dates). */
const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function dayFromParts(year: number, month: number, date: number): string {
  return `${pad(year, 4)}-${pad(month)}-${pad(date)}`;
}

function utcOf(day: string): number {
  const [year, month, date] = partsOf(day) ?? [1970, 1, 1];
  return Date.UTC(year, month - 1, date);
}

/** Whether this is a calendar day as the document writes it. */
export function isDay(value: unknown): value is string {
  return typeof value === "string" && partsOf(value) != null;
}

/** The device's own calendar day for a time. */
export function dayOf(date: Date): string {
  return dayFromParts(date.getFullYear(), date.getMonth() + 1, date.getDate());
}

/** The day `n` days after this one (or before, for a negative `n`). */
export function addDays(day: string, n: number): string {
  const moved = new Date(utcOf(day) + n * MS_PER_DAY);
  return dayFromParts(moved.getUTCFullYear(), moved.getUTCMonth() + 1, moved.getUTCDate());
}

/** How many days from `from` to `to`. */
export function daysBetween(from: string, to: string): number {
  return Math.round((utcOf(to) - utcOf(from)) / MS_PER_DAY);
}

/**
 * The same day `months` calendar months later (or earlier, for a negative
 * number), held to the end of a shorter month: six months before August 31
 * is the end of February.
 */
export function addMonths(day: string, months: number): string {
  const [year, month, date] = partsOf(day) ?? [1970, 1, 1];
  const index = year * 12 + (month - 1) + months;
  const newYear = Math.floor(index / 12);
  const newMonth = (index % 12) + 1;
  return dayFromParts(newYear, newMonth, Math.min(date, daysInMonth(newYear, newMonth)));
}

/** The day 6 months ago: a login last used before it hasn't been used in 6 months. */
export function notUsedCutoff(today: string): string {
  return addMonths(today, -NOT_USED_MONTHS);
}

/** A document with nothing in it. */
export function emptyLastUsed(): LastUsedDocument {
  return { type: LAST_USED_TYPE, since: null, items: {} };
}

/** Whether a document holds nothing at all. */
export function isEmptyLastUsed(doc: LastUsedDocument): boolean {
  return doc.since == null && Object.keys(doc.items).length === 0;
}

/**
 * A document as one was saved or kept, checked: nothing unless it says it's
 * the last-used document. Days that aren't calendar days, or are later than
 * tomorrow by this device's clock, are left out, so one device with a wrong
 * clock can't pin an item's day in the future for everyone. With no `today`,
 * only days that aren't calendar days are (noting a use here keeps the rest
 * for the next sync to judge).
 */
export function normalizeLastUsed(value: unknown, today: string | null): LastUsedDocument | null {
  if (value == null || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }
  const raw = value as Record<string, unknown>;
  if (raw.type !== LAST_USED_TYPE) {
    return null;
  }
  const latest = today == null ? null : addDays(today, 1);
  const fits = (day: unknown): day is string => isDay(day) && (latest == null || day <= latest);
  const items: Record<string, string> = {};
  const rawItems = raw.items;
  if (rawItems != null && typeof rawItems === "object" && !Array.isArray(rawItems)) {
    for (const [id, day] of Object.entries(rawItems as Record<string, unknown>)) {
      if (id.length > 0 && fits(day)) {
        items[id] = day;
      }
    }
  }
  return { ...raw, type: LAST_USED_TYPE, since: fits(raw.since) ? raw.since : null, items };
}

/** The document from its text, or nothing if it isn't one. */
export function readLastUsed(
  text: string | null | undefined,
  today: string,
): LastUsedDocument | null {
  if (text == null) {
    return null;
  }
  try {
    return normalizeLastUsed(JSON.parse(text), today);
  } catch {
    return null;
  }
}

/** The document as text to encrypt: the same document always gives the same text. */
export function lastUsedText(doc: LastUsedDocument): string {
  const others: Record<string, unknown> = { ...doc };
  delete others.type;
  delete others.since;
  delete others.items;
  const sorted: Record<string, string> = {};
  for (const id of Object.keys(doc.items).sort()) {
    sorted[id] = doc.items[id];
  }
  return JSON.stringify({
    ...others,
    type: LAST_USED_TYPE,
    ...(doc.since == null ? {} : { since: doc.since }),
    items: sorted,
  });
}

/**
 * Notes that an item was used today: its day becomes today, and the document
 * starts counting today if it hadn't. Nothing (null) when that changes
 * nothing, as a second use the same day doesn't, so nothing is written.
 */
export function noteUse(
  doc: LastUsedDocument | null | undefined,
  id: string,
  today: string,
): LastUsedDocument | null {
  const base = doc ?? emptyLastUsed();
  const had = base.items[id];
  const since = base.since == null || base.since > today ? today : base.since;
  if (had != null && had >= today && since === base.since) {
    return null;
  }
  return {
    ...base,
    since,
    items: had != null && had >= today ? base.items : { ...base.items, [id]: today },
  };
}

function earlier(a: string | null, b: string | null): string | null {
  if (a == null) {
    return b;
  }
  return b == null || a <= b ? a : b;
}

/**
 * Two copies merged: for each item the later day, and the earlier start. The
 * order doesn't change the days, so any device merges any copies. Other keys
 * come from `base`, the copy read from the server.
 */
export function mergeLastUsed(base: LastUsedDocument, other: LastUsedDocument): LastUsedDocument {
  const items: Record<string, string> = { ...base.items };
  for (const [id, day] of Object.entries(other.items)) {
    const had = items[id];
    if (had == null || had < day) {
      items[id] = day;
    }
  }
  return { ...base, type: LAST_USED_TYPE, since: earlier(base.since, other.since), items };
}

/** Whether two copies hold the same start and days. */
export function sameLastUsed(a: LastUsedDocument, b: LastUsedDocument): boolean {
  if (a.since !== b.since) {
    return false;
  }
  const aIds = Object.keys(a.items);
  return (
    aIds.length === Object.keys(b.items).length && aIds.every((id) => a.items[id] === b.items[id])
  );
}

/** How many bytes a text is in UTF-8. */
function utf8Length(text: string): number {
  let bytes = 0;
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
  }
  return bytes;
}

/** How long the document's text is once encrypted as upstream encrypts with a user key: `2.<iv>|<data>|<mac>`. */
export function encryptedLength(textBytes: number): number {
  const sealed = 16 * (Math.floor(textBytes / 16) + 1);
  return 2 + 24 + 1 + 4 * Math.ceil(sealed / 3) + 1 + 44;
}

/**
 * What a device writes: without the items its last sync didn't have (deleted
 * for good, or no longer reachable) once their day is more than 7 days ago,
 * and, past the server's limit, without the oldest days. `inVault` is null
 * before the device has synced, when it leaves every item.
 */
export function pruneLastUsed(
  doc: LastUsedDocument,
  inVault: ReadonlySet<string> | null,
  today: string,
  maxEncrypted = LAST_USED_MAX_ENCRYPTED,
): LastUsedDocument {
  const items: Record<string, string> = {};
  for (const [id, day] of Object.entries(doc.items)) {
    if (
      inVault == null ||
      inVault.has(id) ||
      daysBetween(day, today) <= LAST_USED_PRUNE_AFTER_DAYS
    ) {
      items[id] = day;
    }
  }
  const pruned: LastUsedDocument = { ...doc, items };
  let bytes = utf8Length(lastUsedText(pruned));
  if (encryptedLength(bytes) <= maxEncrypted) {
    return pruned;
  }
  // The oldest days go first (then by id, so every device drops the same ones).
  const byAge = Object.entries(items).sort(
    ([aId, aDay], [bId, bDay]) => compareText(aDay, bDay) || compareText(aId, bId),
  );
  const kept = { ...items };
  for (const [id, day] of byAge) {
    if (encryptedLength(bytes) <= maxEncrypted) {
      break;
    }
    delete kept[id];
    bytes -= utf8Length(`${JSON.stringify(id)}:${JSON.stringify(day)},`);
  }
  return { ...doc, items: kept };
}

function safeFormat(locale: string | undefined, options: Intl.DateTimeFormatOptions) {
  try {
    return new Intl.DateTimeFormat(locale, { ...options, timeZone: "UTC" });
  } catch {
    return new Intl.DateTimeFormat("en-US", { ...options, timeZone: "UTC" });
  }
}

/** A day's month in words: "March 2026". */
export function monthInWords(day: string, locale?: string): string {
  return safeFormat(locale, { month: "long", year: "numeric" }).format(new Date(utcOf(day)));
}

/** A day in words: "March 3, 2026". */
export function dayInWords(day: string, locale?: string): string {
  return safeFormat(locale, { dateStyle: "long" }).format(new Date(utcOf(day)));
}

/**
 * A login's "Last used": "Today", "Yesterday", "3 days ago" (up to 30
 * days), then its month, "March 2026", or "Not used yet" with no day. A day
 * after today (another device's time zone) is today.
 */
export function lastUsedWords(
  day: string | null | undefined,
  today: string,
  t: LastUsedTranslate,
  locale?: string,
): string {
  if (day == null) {
    return t("keykeeperLastUsedNotYet");
  }
  const ago = daysBetween(day, today);
  if (ago <= 0) {
    return t("keykeeperLastUsedToday");
  }
  if (ago === 1) {
    return t("keykeeperLastUsedYesterday");
  }
  if (ago <= LAST_USED_DAYS_IN_WORDS) {
    return t("keykeeperLastUsedDaysAgo", String(ago));
  }
  return monthInWords(day, locale);
}

/** What the 6-month lists need of an item. */
export type LastUsedItem = {
  id: string;
  type: CipherType | number;
  creationDate?: Date | null;
  isDeleted?: boolean;
  isArchived?: boolean;
  edit?: boolean;
  organizationId?: string | null;
};

const isLogin = (item: LastUsedItem) => item.type === CipherType.Login;
const addedOn = (item: LastUsedItem): string | null =>
  item.creationDate instanceof Date && !isNaN(item.creationDate.getTime())
    ? dayOf(item.creationDate)
    : null;

/** Never used, first; then the longest since it was used. */
function oldestFirst<T>(a: { day: string | null; item: T }, b: { day: string | null; item: T }) {
  if (a.day == null || b.day == null) {
    return (a.day == null ? 0 : 1) - (b.day == null ? 0 : 1);
  }
  return compareText(a.day, b.day);
}

/** The person's logins not used in 6 months, and how long it has counted. */
export type NotUsedResult<T> = {
  /** The day 6 months ago. */
  cutoff: string;
  /** Never used and added before then, first; then the longest since it was used. */
  items: { item: T; day: string | null }[];
  /**
   * "none": nothing counted yet; "notYet": counting for less than 6 months,
   * so only what was last used before then is listed; "enough": every login.
   */
  counting: "none" | "notYet" | "enough";
  since: string | null;
  /** When logins never used since counting started will show, while it's "notYet". */
  neverUsedFrom: string | null;
};

/**
 * Health's "Not used in 6 months" for the person, from their own last-used
 * days: a login last used before the day 6 months ago, and, once counting
 * has gone on for 6 months, one never used since that was added before then.
 * Counted as Health counts a person's own logins: outside the trash and the
 * archive, and only items they may edit.
 */
export function notUsedIn6Months<T extends LastUsedItem>(
  items: T[],
  doc: LastUsedDocument | null | undefined,
  today: string,
): NotUsedResult<T> {
  const cutoff = notUsedCutoff(today);
  const since = doc?.since ?? null;
  const counted = since != null && since <= cutoff;
  const found: { item: T; day: string | null }[] = [];
  for (const item of items) {
    if (!isLogin(item) || item.isDeleted || item.isArchived || item.edit !== true) {
      continue;
    }
    const day = doc?.items[item.id] ?? null;
    if (day != null) {
      if (day < cutoff) {
        found.push({ item, day });
      }
      continue;
    }
    const added = addedOn(item);
    if (counted && added != null && added <= cutoff) {
      found.push({ item, day: null });
    }
  }
  return {
    cutoff,
    items: found.sort(oldestFirst),
    counting: since == null ? "none" : counted ? "enough" : "notYet",
    since,
    neverUsedFrom: since != null && !counted ? addMonths(since, NOT_USED_MONTHS) : null,
  };
}

/** The person's report says how long it has counted, while that's less than 6 months. */
export function notUsedNote(
  result: NotUsedResult<unknown>,
  t: LastUsedTranslate,
  locale?: string,
): string | null {
  switch (result.counting) {
    case "none":
      return t("keykeeperNotUsedNotCounting");
    case "notYet":
      return t(
        "keykeeperNotUsedCountingSince",
        dayInWords(result.since!, locale),
        dayInWords(result.neverUsedFrom!, locale),
      );
    default:
      return null;
  }
}

/** The server's answer for an organization (`/keykeeper/organizations/<id>/last-used`). */
export type OrgLastUsedAnswer = {
  on?: boolean;
  /** The oldest event the organization's log holds. */
  since?: string | null;
  /** How many days the server keeps the event log; null for always. */
  keptDays?: number | null;
  data?: { cipherId: string; date: string; actingUserId?: string | null }[];
};

/** An item's latest use in the event log: the reader's own day, and who. */
export type OrgUse = { day: string; actingUserId: string | null };

const dayOfIso = (date: string | null | undefined): string | null => {
  if (date == null) {
    return null;
  }
  const time = new Date(date);
  return isNaN(time.getTime()) ? null : dayOf(time);
};

/** Each item's latest use in the organization's event log, by item id. */
export function orgUses(answer: OrgLastUsedAnswer | null | undefined): Map<string, OrgUse> {
  const uses = new Map<string, OrgUse>();
  for (const row of answer?.data ?? []) {
    const day = dayOfIso(row.date);
    if (row.cipherId == null || day == null) {
      continue;
    }
    const had = uses.get(row.cipherId);
    if (had == null || had.day < day) {
      uses.set(row.cipherId, { day, actingUserId: row.actingUserId ?? null });
    }
  }
  return uses;
}

/** The organization's logins nobody has used in 6 months, or why it can't tell. */
export type OrgNotUsedResult<T> =
  | { state: "off" }
  | { state: "neverReaches"; keptDays: number }
  | { state: "empty" }
  | { state: "notYet"; since: string; from: string }
  | {
      state: "ready";
      since: string;
      cutoff: string;
      items: { item: T; day: string | null; use: OrgUse | null }[];
    };

/**
 * Health's "Not used in 6 months" for an organization's owners and admins:
 * its logins nobody has used in 6 months by its event log, added more than 6
 * months ago. When the log doesn't reach back 6 months, it says why instead
 * and lists nothing: no event log, a server that keeps it for fewer days,
 * nothing in it yet, or one that starts too recently (and when it can tell).
 */
export function orgNotUsedIn6Months<T extends LastUsedItem>(
  items: T[],
  answer: OrgLastUsedAnswer | null | undefined,
  today: string,
): OrgNotUsedResult<T> {
  if (answer?.on !== true) {
    return { state: "off" };
  }
  const cutoff = notUsedCutoff(today);
  const keptDays = answer.keptDays;
  if (keptDays != null && keptDays > 0 && keptDays < daysBetween(cutoff, today)) {
    return { state: "neverReaches", keptDays };
  }
  const since = dayOfIso(answer.since);
  if (since == null) {
    return { state: "empty" };
  }
  if (since > cutoff) {
    return { state: "notYet", since, from: addMonths(since, NOT_USED_MONTHS) };
  }
  const uses = orgUses(answer);
  const found: { item: T; day: string | null; use: OrgUse | null }[] = [];
  for (const item of items) {
    if (!isLogin(item) || item.isDeleted) {
      continue;
    }
    const added = addedOn(item);
    if (added == null || added > cutoff) {
      continue;
    }
    const use = uses.get(item.id) ?? null;
    if (use == null || use.day < cutoff) {
      found.push({ item, day: use?.day ?? null, use });
    }
  }
  return { state: "ready", since, cutoff, items: found.sort(oldestFirst) };
}

/** Why the organization's report lists nothing, in words; null when it can tell. */
export function orgNotUsedNote(
  result: OrgNotUsedResult<unknown>,
  t: LastUsedTranslate,
  locale?: string,
): string | null {
  switch (result.state) {
    case "off":
      return t("keykeeperNotUsedNoLog");
    case "neverReaches":
      return t("keykeeperNotUsedLogKeptDays", String(result.keptDays));
    case "empty":
      return t("keykeeperNotUsedLogEmpty");
    case "notYet":
      return t(
        "keykeeperNotUsedLogStartsLater",
        dayInWords(result.since, locale),
        dayInWords(result.from, locale),
      );
    default:
      return null;
  }
}

/** A member as the member list names them, by their account's id. */
export type LastUsedMember = {
  userId?: string | null;
  name?: string | null;
  email?: string | null;
};

/**
 * An organization's item's "Last used by anyone", from its event log, for its
 * owners and admins: "3 days ago, by Ana Diaz", "by someone no longer in the
 * organization", "Not in the event log, which starts on March 3, 2026", or
 * that there's no event log. Null when the answer couldn't be had.
 */
export function lastUsedByAnyoneWords(
  answer: OrgLastUsedAnswer | null | undefined,
  cipherId: string,
  members: LastUsedMember[],
  today: string,
  t: LastUsedTranslate,
  locale?: string,
): string | null {
  if (answer == null) {
    return null;
  }
  if (answer.on !== true) {
    return t("keykeeperLastUsedByAnyoneNoLog");
  }
  const use = orgUses(answer).get(cipherId);
  if (use != null) {
    const when = lastUsedWords(use.day, today, t, locale);
    const member =
      use.actingUserId == null ? undefined : members.find((m) => m.userId === use.actingUserId);
    const name = member?.name || member?.email;
    return name
      ? t("keykeeperLastUsedByAnyoneBy", when, name)
      : t("keykeeperLastUsedByAnyoneByFormer", when);
  }
  const since = dayOfIso(answer.since);
  return since == null
    ? t("keykeeperLastUsedByAnyoneEmptyLog")
    : t("keykeeperLastUsedByAnyoneNotInLog", dayInWords(since, locale));
}
