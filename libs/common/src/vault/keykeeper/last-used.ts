// Keykeeper: when each login was last used, the account's own record on every
// device (DESIGN.md, "When a login was last used", and Health's "Not used
// in the last 30, 90 or 180 days"). One map per account, of each item's id to the last day it was
// used, kept on the server encrypted with the account's key, so the server
// never learns which item was used. Merged across devices by the later day
// per item. Using a login is filling it, signing in with its passkey, copying
// its password or its one-time code, or opening its website from it; viewing
// it isn't.
//
// Days are the calendar day of the device that used the login, "YYYY-MM-DD".
// Everything here works on days as text, so it's the same in every time zone
// once the day is known (`dayOf`).

import { CipherType } from "../enums";

/** What the document says it is, so nothing else encrypted with the account's key passes for it. */
export const LAST_USED_TYPE = "passbundle.last-used";

/** The most the server keeps of the document, encrypted (DESIGN.md: 1 MB). */
export const LAST_USED_MAX_ENCRYPTED = 1024 * 1024;

/**
 * The text is padded with spaces to a whole number of these bytes before
 * it's encrypted, so the server can't tell from its length how many items
 * were used, or that a new one was.
 */
export const LAST_USED_PAD_BYTES = 4096;

/** An item a device's last sync didn't have goes once its day is more than this many days ago. */
export const LAST_USED_PRUNE_AFTER_DAYS = 7;

/** Up to this many days ago a login says "N days ago"; before that, its month. */
export const LAST_USED_DAYS_IN_WORDS = 30;

/** The spans the "Not used" report offers, in days. */
export const NOT_USED_SPANS = [30, 90, 180] as const;

/** One of the spans the "Not used" report offers. */
export type NotUsedSpan = (typeof NOT_USED_SPANS)[number];

/** The span the report starts on, each time it opens. */
export const NOT_USED_DEFAULT_SPAN: NotUsedSpan = 90;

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
 * The text that's encrypted: the document's text (`lastUsedText`), then
 * spaces up to the next whole `LAST_USED_PAD_BYTES`, which JSON reads past.
 * Every copy kept, on the server and on a device, is this, encrypted.
 */
export function lastUsedPaddedText(doc: LastUsedDocument): string {
  const text = lastUsedText(doc);
  const bytes = utf8Length(text);
  return text + " ".repeat(paddedLength(bytes) - bytes);
}

/** How long a text of this many bytes is once padded (`lastUsedPaddedText`). */
export function paddedLength(textBytes: number): number {
  return Math.max(1, Math.ceil(textBytes / LAST_USED_PAD_BYTES)) * LAST_USED_PAD_BYTES;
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
export function utf8Length(text: string): number {
  let bytes = 0;
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
  }
  return bytes;
}

/** How long a text of this many bytes is once encrypted as upstream encrypts with a user key: `2.<iv>|<data>|<mac>`. */
export function encryptedLength(textBytes: number): number {
  const sealed = 16 * (Math.floor(textBytes / 16) + 1);
  return 2 + 24 + 1 + 4 * Math.ceil(sealed / 3) + 1 + 44;
}

/** How long the document is once padded and encrypted, from its own text. */
export function lastUsedEncryptedLength(doc: LastUsedDocument): number {
  return encryptedLength(paddedLength(utf8Length(lastUsedText(doc))));
}

/**
 * What a device writes: without the items its last sync didn't have (deleted
 * for good, or no longer reachable) once their day is more than 7 days ago,
 * and, past the server's limit once padded and encrypted, first without the
 * keys some other app added, then without the oldest days. `inVault` is null
 * before the device has synced, when it leaves every item. The text itself is
 * measured at the end, so what's kept always fits.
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
  if (lastUsedEncryptedLength(pruned) <= maxEncrypted) {
    return pruned;
  }
  // Keys some other app added go before any of the person's own days.
  const own: LastUsedDocument = { type: LAST_USED_TYPE, since: doc.since, items };
  let bytes = utf8Length(lastUsedText(own));
  const fits = (textBytes: number) => encryptedLength(paddedLength(textBytes)) <= maxEncrypted;
  if (fits(bytes)) {
    return own;
  }
  // The oldest days go first (then by id, so every device drops the same ones).
  const byAge = Object.entries(items).sort(
    ([aId, aDay], [bId, bDay]) => compareText(aDay, bDay) || compareText(aId, bId),
  );
  const kept = { ...items };
  let left = byAge.length;
  let next = 0;
  while (next < byAge.length && !fits(bytes)) {
    const [id, day] = byAge[next++];
    delete kept[id];
    left -= 1;
    // `"id":"day"`, and the comma between it and another, unless it was the last.
    bytes -= utf8Length(`${JSON.stringify(id)}:${JSON.stringify(day)}`) + (left > 0 ? 1 : 0);
  }
  let result: LastUsedDocument = { ...own, items: kept };
  // The text decides: anything the count above missed goes too.
  while (next < byAge.length && lastUsedEncryptedLength(result) > maxEncrypted) {
    const [id] = byAge[next++];
    const rest = { ...result.items };
    delete rest[id];
    result = { ...result, items: rest };
  }
  return result;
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

/** A day in words without its year: "December 17". */
export function monthDayInWords(day: string, locale?: string): string {
  return safeFormat(locale, { month: "long", day: "numeric" }).format(new Date(utcOf(day)));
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

/** What the "Not used" lists need of an item. */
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

/**
 * How long counting runs before the "Not used" lists show anything: on the
 * first days, every login would be "not used since" then, which says
 * nothing.
 */
export const NOT_USED_SETTLING_DAYS = 7;

/**
 * How far back the "Not used" list looks, W: the later of the span's start
 * (today minus the span, in plain days) and where counting started. "full"
 * when counting reaches back the whole span; "partial" when it started
 * since, so the list is what hasn't been used since then; "settling" in the
 * first week of counting, when nothing is listed yet (`from` is the day the
 * list fills in).
 */
export type NotUsedWindow =
  | { kind: "full"; span: NotUsedSpan; from: string }
  | { kind: "partial"; span: NotUsedSpan; from: string; days: number }
  | { kind: "settling"; span: NotUsedSpan; since: string; from: string };

/** The window for a span, from where counting started; null before it has. */
export function notUsedWindow(
  today: string,
  span: NotUsedSpan,
  since: string | null,
): NotUsedWindow | null {
  if (since == null) {
    return null;
  }
  const counted = daysBetween(since, today);
  if (counted < NOT_USED_SETTLING_DAYS) {
    return { kind: "settling", span, since, from: addDays(since, NOT_USED_SETTLING_DAYS) };
  }
  const spanStart = addDays(today, -span);
  return since <= spanStart
    ? { kind: "full", span, from: spanStart }
    : { kind: "partial", span, from: since, days: counted };
}

/** "Counting started on December 17. This list fills in after a week." */
export function notUsedSettling(
  window: NotUsedWindow | null,
  t: LastUsedTranslate,
  locale?: string,
): string | null {
  return window?.kind === "settling"
    ? t("keykeeperNotUsedSettling", monthDayInWords(window.since, locale))
    : null;
}

/**
 * The rule, the same in the apps' core: a login is listed when its last use
 * is before the window's day, or it has none, and it was added on or before
 * that day. So one added since counting started shows only once it's older
 * than the span, and a use on the window's day itself counts.
 */
function notUsedBy(day: string | null, added: string | null, from: string): boolean {
  return (day == null || day < from) && added != null && added <= from;
}

/** The person's logins not used within the span. */
export type NotUsedResult<T> = {
  /** Null before anything was counted: nothing is listed then. */
  window: NotUsedWindow | null;
  /** Never used first; then the longest since it was used. */
  items: { item: T; day: string | null }[];
};

/**
 * Health's "Not used in the last 30, 90 or 180 days" for the person, from
 * their own last-used days (`notUsedBy`). Counted as Health counts a
 * person's own logins: outside the trash and the archive, and only items
 * they may edit.
 */
export function notUsedWithin<T extends LastUsedItem>(
  items: T[],
  doc: LastUsedDocument | null | undefined,
  today: string,
  span: NotUsedSpan,
): NotUsedResult<T> {
  const window = notUsedWindow(today, span, doc?.since ?? null);
  if (window == null || window.kind === "settling") {
    return { window, items: [] };
  }
  const found: { item: T; day: string | null }[] = [];
  for (const item of items) {
    if (!isLogin(item) || item.isDeleted || item.isArchived || item.edit !== true) {
      continue;
    }
    const day = doc?.items[item.id] ?? null;
    if (notUsedBy(day, addedOn(item), window.from)) {
      found.push({ item, day });
    }
  }
  return { window, items: found.sort(oldestFirst) };
}

/**
 * The list's heading: "Not used in the last 90 days" when counting reaches
 * back the whole span, otherwise "Not used since December 17, 2026 (12
 * days)", everything not used since counting started. None in its first
 * week, when the note says when the list fills in (`notUsedSettling`).
 */
export function notUsedHeading(
  window: NotUsedWindow,
  t: LastUsedTranslate,
  locale?: string,
): string | null {
  switch (window.kind) {
    case "full":
      return t("keykeeperNotUsedHeadingFull", String(window.span));
    case "partial":
      return t("keykeeperNotUsedHeadingDays", dayInWords(window.from, locale), String(window.days));
    default:
      return null;
  }
}

/**
 * The person's list says why it's empty before anything was counted, or in
 * counting's first week, when it fills in; null otherwise.
 */
export function notUsedNote(
  result: NotUsedResult<unknown>,
  t: LastUsedTranslate,
  locale?: string,
): string | null {
  if (result.window == null) {
    return t("keykeeperNotUsedNotCounting");
  }
  return notUsedSettling(result.window, t, locale);
}

/** Whether a list says nothing about its logins yet: nothing counted, or counting's first week. */
export function notUsedNotYet(window: NotUsedWindow | null): boolean {
  return window == null || window.kind === "settling";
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

/**
 * Each item's latest use in the organization's event log, by item id. A use
 * on a day after `today` is left out: no device's wrong clock, and no member,
 * keeps an item off the lists by dating its use ahead.
 */
export function orgUses(
  answer: OrgLastUsedAnswer | null | undefined,
  today: string,
): Map<string, OrgUse> {
  const uses = new Map<string, OrgUse>();
  for (const row of answer?.data ?? []) {
    const day = dayOfIso(row.date);
    if (row.cipherId == null || day == null || day > today) {
      continue;
    }
    const had = uses.get(row.cipherId);
    if (had == null || had.day < day) {
      uses.set(row.cipherId, { day, actingUserId: row.actingUserId ?? null });
    }
  }
  return uses;
}

/** The organization's logins nobody has used within the span, or why there's no list. */
export type OrgNotUsedResult<T> =
  | { state: "off" }
  | { state: "empty" }
  | {
      state: "ready";
      window: NotUsedWindow;
      /** How many days the server keeps the log, when that's less than the span. */
      shortRetention: number | null;
      items: { item: T; day: string | null; use: OrgUse | null }[];
    };

/**
 * Health's "Not used in the last 30, 90 or 180 days" for an organization's
 * owners and admins: its logins outside the trash nobody has used by its
 * event log (`notUsedBy`), counting from the log's oldest event. With no
 * event log, or nothing in it, there's no list.
 */
export function orgNotUsedWithin<T extends LastUsedItem>(
  items: T[],
  answer: OrgLastUsedAnswer | null | undefined,
  today: string,
  span: NotUsedSpan,
): OrgNotUsedResult<T> {
  if (answer?.on !== true) {
    return { state: "off" };
  }
  const window = notUsedWindow(today, span, dayOfIso(answer.since));
  if (window == null) {
    return { state: "empty" };
  }
  const uses = orgUses(answer, today);
  const found: { item: T; day: string | null; use: OrgUse | null }[] = [];
  // In counting's first week nothing is listed (`notUsedSettling`).
  for (const item of window.kind === "settling" ? [] : items) {
    if (!isLogin(item) || item.isDeleted) {
      continue;
    }
    const use = uses.get(item.id) ?? null;
    if (notUsedBy(use?.day ?? null, addedOn(item), window.from)) {
      found.push({ item, day: use?.day ?? null, use });
    }
  }
  const keptDays = answer.keptDays;
  return {
    state: "ready",
    window,
    shortRetention: keptDays != null && keptDays > 0 && keptDays < span ? keptDays : null,
    items: found.sort(oldestFirst),
  };
}

/**
 * What the organization's list says besides its heading: no log, an empty
 * one, counting's first week, or a short one.
 */
export function orgNotUsedNote(
  result: OrgNotUsedResult<unknown>,
  t: LastUsedTranslate,
  locale?: string,
): string | null {
  switch (result.state) {
    case "off":
      return t("keykeeperNotUsedNoLog");
    case "empty":
      return t("keykeeperNotUsedLogEmpty");
    default:
      if (result.window.kind === "settling") {
        return notUsedSettling(result.window, t, locale);
      }
      return result.shortRetention == null
        ? null
        : t("keykeeperNotUsedLogKeptDays", String(result.shortRetention));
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
  const use = answer?.on === true ? (orgUses(answer, today).get(cipherId) ?? null) : null;
  return lastUseByAnyoneWords(answer, use, members, today, t, locale);
}

/**
 * The same words for an item whose use was already found (`orgUses`, or an
 * entry of `orgNotUsedWithin`'s list), so a list reads the log once, not once
 * a row.
 */
export function lastUseByAnyoneWords(
  answer: OrgLastUsedAnswer | null | undefined,
  use: OrgUse | null,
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
