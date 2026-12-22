// Keykeeper: when each login was last used (DESIGN.md, "When a login was last
// used", and Health's "Not used in the last 30, 90 or 180 days").
import { translate } from "../../billing/keykeeper/plan-messages.spec-util";
import { CipherType } from "../enums";

import {
  addDays,
  dayInWords,
  dayOf,
  emptyLastUsed,
  encryptedLength,
  isDay,
  LAST_USED_MAX_ENCRYPTED,
  LAST_USED_PAD_BYTES,
  LAST_USED_TYPE,
  LastUsedDocument,
  lastUsedByAnyoneWords,
  lastUsedEncryptedLength,
  lastUsedPaddedText,
  lastUsedText,
  lastUsedWords,
  mergeLastUsed,
  NOT_USED_DEFAULT_SPAN,
  NOT_USED_SPANS,
  noteUse,
  notUsedHeading,
  notUsedNote,
  notUsedNotYet,
  notUsedSettling,
  notUsedWindow,
  notUsedWithin,
  OrgLastUsedAnswer,
  orgNotUsedNote,
  orgNotUsedWithin,
  pruneLastUsed,
  readLastUsed,
  sameLastUsed,
  utf8Length,
} from "./last-used";

const TODAY = "2026-12-17";

const doc = (since: string | null, items: Record<string, string>): LastUsedDocument => ({
  type: LAST_USED_TYPE,
  since,
  items,
});

/** A login (or another kind) as the lists take it. */
const login = (
  id: string,
  added: string,
  extra: Partial<{
    type: number;
    isDeleted: boolean;
    isArchived: boolean;
    edit: boolean;
    organizationId: string;
  }> = {},
) => ({
  id,
  type: CipherType.Login as number,
  creationDate: new Date(`${added}T12:00:00`),
  isDeleted: false,
  isArchived: false,
  edit: true,
  ...extra,
});

describe("days", () => {
  it("are the device's own calendar day, and only real ones count", () => {
    expect(dayOf(new Date(2026, 11, 17, 23, 59))).toBe("2026-12-17");
    expect(dayOf(new Date(2026, 0, 1, 0, 0))).toBe("2026-01-01");
    expect(isDay("2026-02-28")).toBe(true);
    expect(isDay("2026-02-29")).toBe(false);
    expect(isDay("2028-02-29")).toBe(true);
    expect(isDay("2026-13-01")).toBe(false);
    expect(isDay("2026-1-01")).toBe(false);
    expect(isDay(20261217)).toBe(false);
  });

  it("are counted as plain days, across months and leap years", () => {
    expect(addDays("2026-12-17", -90)).toBe("2026-09-18");
    expect(addDays("2026-12-17", -30)).toBe("2026-11-17");
    expect(addDays("2026-12-17", -180)).toBe("2026-06-20");
    expect(addDays("2028-03-01", -1)).toBe("2028-02-29");
  });
});

describe("the map on one device", () => {
  it("notes a use once a day: a second use the same day changes nothing, so nothing is written", () => {
    const first = noteUse(null, "a", TODAY);
    expect(first).toEqual(doc(TODAY, { a: TODAY }));
    expect(noteUse(first, "a", TODAY)).toBeNull();
    const nextDay = noteUse(first, "a", "2026-12-18");
    expect(nextDay).toEqual(doc(TODAY, { a: "2026-12-18" }));
    // Another item the same day is a change.
    expect(noteUse(first, "b", TODAY)).toEqual(doc(TODAY, { a: TODAY, b: TODAY }));
  });

  it("reads only the last-used document, and leaves out days that can't be right", () => {
    expect(readLastUsed('{"type":"passbundle.settings","items":{}}', TODAY)).toBeNull();
    expect(readLastUsed("not json", TODAY)).toBeNull();
    expect(readLastUsed("[1]", TODAY)).toBeNull();
    expect(readLastUsed(null, TODAY)).toBeNull();
    const read = readLastUsed(
      JSON.stringify({
        type: LAST_USED_TYPE,
        since: "2026-12-01",
        items: {
          today: TODAY,
          tomorrow: "2026-12-18",
          // A device with a wrong clock.
          later: "2030-01-01",
          notADay: "2026-02-30",
          notText: 20261201,
        },
        otherApp: { kept: true },
      }),
      TODAY,
    );
    expect(read).toEqual({
      type: LAST_USED_TYPE,
      since: "2026-12-01",
      items: { today: TODAY, tomorrow: "2026-12-18" },
      otherApp: { kept: true },
    });
  });

  it("writes the same text for the same map, whatever order the items came in", () => {
    const a = doc("2026-12-01", { b: TODAY, a: "2026-12-02" });
    const b = doc("2026-12-01", { a: "2026-12-02", b: TODAY });
    expect(lastUsedText(a)).toBe(lastUsedText(b));
    expect(lastUsedText(a)).toBe(
      '{"type":"passbundle.last-used","since":"2026-12-01","items":{"a":"2026-12-02","b":"2026-12-17"}}',
    );
    expect(readLastUsed(lastUsedText(a), TODAY)).toEqual(b);
  });
});

describe("merging two devices' maps", () => {
  const laptop = doc("2026-11-01", { shared: "2026-12-10", onlyLaptop: "2026-11-20" });
  const phone = doc("2026-10-15", { shared: "2026-12-16", onlyPhone: "2026-12-01" });

  it("keeps the later day per item and the earlier start, in either order", () => {
    const one = mergeLastUsed(laptop, phone);
    const other = mergeLastUsed(phone, laptop);
    expect(one).toEqual(
      doc("2026-10-15", {
        shared: "2026-12-16",
        onlyLaptop: "2026-11-20",
        onlyPhone: "2026-12-01",
      }),
    );
    expect(sameLastUsed(one, other)).toBe(true);
    // Merging again changes nothing.
    expect(sameLastUsed(mergeLastUsed(one, laptop), one)).toBe(true);
    expect(sameLastUsed(mergeLastUsed(emptyLastUsed(), one), one)).toBe(true);
  });

  it("keeps the other keys of the copy read from the server", () => {
    const server = { ...laptop, otherApp: { kept: true } };
    expect(mergeLastUsed(server, phone).otherApp).toEqual({ kept: true });
  });
});

describe("what a device writes", () => {
  it("leaves out an item its last sync didn't have once its day is more than 7 days ago", () => {
    const map = doc("2026-01-01", {
      inVault: "2026-01-02",
      goneLongAgo: "2026-12-09",
      goneThisWeek: "2026-12-10",
    });
    expect(pruneLastUsed(map, new Set(["inVault"]), TODAY).items).toEqual({
      inVault: "2026-01-02",
      goneThisWeek: "2026-12-10",
    });
    // Before its first sync, it leaves every item.
    expect(pruneLastUsed(map, null, TODAY).items).toEqual(map.items);
  });

  /** A map of `count` items, ids long enough that it spans several pads, days spread over a year. */
  const many = (count: number, id = (i: number) => `item-${String(i).padStart(4, "0")}`) => {
    const items: Record<string, string> = {};
    for (let i = 0; i < count; i++) {
      items[id(i)] =
        `2026-${String((i % 12) + 1).padStart(2, "0")}-${String((i % 28) + 1).padStart(2, "0")}`;
    }
    return doc("2026-01-01", items);
  };

  /** The youngest day dropped would have pushed it past `max`: as many kept as fit. */
  const keptAsManyAsFit = (map: LastUsedDocument, pruned: LastUsedDocument, max: number) => {
    const dropped = Object.entries(map.items)
      .filter(([id]) => !(id in pruned.items))
      .sort(([aId, a], [bId, b]) => (a < b ? 1 : a > b ? -1 : aId < bId ? 1 : -1));
    if (dropped.length === 0) {
      return true;
    }
    const [id, day] = dropped[0];
    return lastUsedEncryptedLength({ ...pruned, items: { ...pruned.items, [id]: day } }) > max;
  };

  it("past the server's limit once padded and encrypted, leaves out the oldest days first", () => {
    const map = many(600);
    expect(utf8Length(lastUsedText(map))).toBeGreaterThan(3 * LAST_USED_PAD_BYTES);
    const max = encryptedLength(2 * LAST_USED_PAD_BYTES);
    const pruned = pruneLastUsed(map, null, TODAY, max);
    const kept = Object.values(pruned.items);
    expect(kept.length).toBeGreaterThan(0);
    expect(kept.length).toBeLessThan(600);
    expect(lastUsedEncryptedLength(pruned)).toBeLessThanOrEqual(max);
    expect(keptAsManyAsFit(map, pruned, max)).toBe(true);
    // Every day left is at least as late as every day dropped.
    const dropped = Object.entries(map.items)
      .filter(([id]) => !(id in pruned.items))
      .map(([, day]) => day);
    expect(Math.max(...dropped.map((d) => Date.parse(d)))).toBeLessThanOrEqual(
      Math.min(...kept.map((d) => Date.parse(d))),
    );
  });

  it("measures the text itself: escaped ids, letters past ASCII, and the comma of each but the last", () => {
    // Ids another app might use, with what JSON escapes and what UTF-8 takes more bytes for.
    const odd = many(300, (i) => `id "${i}" \\ é ☃ 🔑 ${i}`);
    for (const pads of [1, 2, 3, 4]) {
      const max = encryptedLength(pads * LAST_USED_PAD_BYTES);
      const pruned = pruneLastUsed(odd, null, TODAY, max);
      expect(lastUsedEncryptedLength(pruned)).toBeLessThanOrEqual(max);
      expect(keptAsManyAsFit(odd, pruned, max)).toBe(true);
    }
    // Down to its last item, and then none.
    const one = doc("2026-01-01", { only: "2026-12-01" });
    const bare = encryptedLength(LAST_USED_PAD_BYTES);
    expect(pruneLastUsed(one, null, TODAY, bare).items).toEqual({ only: "2026-12-01" });
    expect(pruneLastUsed(one, null, TODAY, bare - 1).items).toEqual({});
  });

  it("drops keys another app added before any of the person's own days, and never keeps more than the server takes", () => {
    const map = { ...many(30), extra: "x".repeat(786_289) } as LastUsedDocument;
    expect(lastUsedEncryptedLength(map)).toBeGreaterThan(LAST_USED_MAX_ENCRYPTED);
    const pruned = pruneLastUsed(map, null, TODAY);
    expect(pruned.extra).toBeUndefined();
    expect(pruned.items).toEqual(map.items);
    expect(lastUsedEncryptedLength(pruned)).toBeLessThanOrEqual(LAST_USED_MAX_ENCRYPTED);
    // Under the limit, they're kept as they are.
    const small = { ...many(3), extra: { from: "another app" } } as LastUsedDocument;
    expect(pruneLastUsed(small, null, TODAY)).toEqual(small);
  });

  it("pads the text with spaces to whole 4 KB, which JSON reads past", () => {
    const map = many(3);
    const padded = lastUsedPaddedText(map);
    expect(utf8Length(padded)).toBe(LAST_USED_PAD_BYTES);
    expect(padded.startsWith(lastUsedText(map))).toBe(true);
    expect(padded.slice(lastUsedText(map).length).trim()).toBe("");
    expect(readLastUsed(padded, TODAY)).toEqual(map);
    // A few more items, the same length: the server can't tell.
    expect(utf8Length(lastUsedPaddedText(many(20)))).toBe(LAST_USED_PAD_BYTES);
    // Past one pad, the next whole one; counted in bytes, not letters.
    const big = many(200);
    expect(utf8Length(lastUsedPaddedText(big)) % LAST_USED_PAD_BYTES).toBe(0);
    expect(utf8Length(lastUsedPaddedText(big))).toBeGreaterThan(LAST_USED_PAD_BYTES);
    const wide = doc("2026-01-01", { ["é".repeat(2100)]: "2026-12-01" });
    expect(utf8Length(lastUsedPaddedText(wide))).toBe(2 * LAST_USED_PAD_BYTES);
    // The most the server takes, counting the padding: 191 pads of plain text.
    expect(encryptedLength(191 * LAST_USED_PAD_BYTES)).toBeLessThanOrEqual(LAST_USED_MAX_ENCRYPTED);
    expect(encryptedLength(192 * LAST_USED_PAD_BYTES)).toBeGreaterThan(LAST_USED_MAX_ENCRYPTED);
  });

  it("reads a padded map the apps wrote (passbundle-apps core/src/last_used.rs)", () => {
    // The apps' test vector: the same document, padded the same way.
    const text =
      '{"type":"passbundle.last-used","since":"2026-12-01","items":{"bank":"2026-12-17"}}'.padEnd(
        LAST_USED_PAD_BYTES,
        " ",
      );
    expect(lastUsedPaddedText(doc("2026-12-01", { bank: "2026-12-17" }))).toBe(text);
    expect(readLastUsed(text, TODAY)).toEqual(doc("2026-12-01", { bank: "2026-12-17" }));
  });

  it("knows how long the encrypted text is, as the server measures it", () => {
    // "2." + 24 + "|" + base64 of the padded text + "|" + 44
    expect(encryptedLength(0)).toBe(2 + 24 + 1 + 24 + 1 + 44);
    expect(encryptedLength(16)).toBe(2 + 24 + 1 + 44 + 1 + 44);
  });
});

describe("a login's Last used, in words", () => {
  const words = (day: string | null) => lastUsedWords(day, TODAY, translate, "en-US");

  it("says today, yesterday, days ago up to 30, then the month, or not used yet", () => {
    expect(words(TODAY)).toBe("Today");
    // Another device's time zone, ahead of this one.
    expect(words("2026-12-18")).toBe("Today");
    expect(words("2026-12-16")).toBe("Yesterday");
    expect(words("2026-12-14")).toBe("3 days ago");
    expect(words("2026-11-17")).toBe("30 days ago");
    expect(words("2026-11-16")).toBe("November 2026");
    expect(words("2026-03-05")).toBe("March 2026");
    expect(words(null)).toBe("Not used yet");
  });

  it("names days in words", () => {
    expect(dayInWords("2026-03-03", "en-US")).toBe("March 3, 2026");
  });
});

describe("the span the report looks back", () => {
  it("offers 30, 90, and 180 days, starting on 90", () => {
    expect(NOT_USED_SPANS).toEqual([30, 90, 180]);
    expect(NOT_USED_DEFAULT_SPAN).toBe(90);
  });

  it("is the whole span once counting reaches back that far, and otherwise since counting started", () => {
    expect(notUsedWindow(TODAY, 90, "2026-01-10")).toEqual({
      kind: "full",
      span: 90,
      from: "2026-09-18",
    });
    // Counting started exactly at the span's start: the whole span.
    expect(notUsedWindow(TODAY, 90, "2026-09-18")?.kind).toBe("full");
    expect(notUsedWindow(TODAY, 90, "2026-12-05")).toEqual({
      kind: "partial",
      span: 90,
      from: "2026-12-05",
      days: 12,
    });
    expect(notUsedWindow(TODAY, 90, null)).toBeNull();
  });

  it("lists nothing in counting's first week, and says when it fills in", () => {
    // Started today, and six days ago: still the first week.
    for (const since of [TODAY, "2026-12-11"]) {
      const window = notUsedWindow(TODAY, 90, since);
      expect(window).toEqual({ kind: "settling", span: 90, since, from: addDays(since, 7) });
      expect(notUsedNotYet(window)).toBe(true);
      expect(notUsedHeading(window!, translate)).toBeNull();
    }
    expect(notUsedSettling(notUsedWindow(TODAY, 30, "2026-12-11"), translate, "en-US")).toBe(
      "Counting started on December 11. This list fills in after a week.",
    );
    // Seven days: the list fills in.
    expect(notUsedWindow(TODAY, 90, "2026-12-10")).toEqual({
      kind: "partial",
      span: 90,
      from: "2026-12-10",
      days: 7,
    });
    expect(notUsedNotYet(notUsedWindow(TODAY, 90, "2026-12-10"))).toBe(false);
    expect(notUsedNotYet(null)).toBe(true);
  });

  it("is said in the heading", () => {
    const heading = (since: string, span: 30 | 90 | 180 = 90) =>
      notUsedHeading(notUsedWindow(TODAY, span, since)!, translate, "en-US");
    expect(heading("2026-01-10")).toBe("Not used in the last 90 days");
    expect(heading("2026-01-10", 30)).toBe("Not used in the last 30 days");
    expect(heading("2026-01-10", 180)).toBe("Not used in the last 180 days");
    expect(heading("2026-12-05")).toBe("Not used since December 5, 2026 (12 days)");
    expect(heading("2026-12-10")).toBe("Not used since December 10, 2026 (7 days)");
  });
});

describe("the person's logins not used in the span", () => {
  const items = [
    login("used-recently", "2025-01-01"),
    login("used-long-ago", "2025-01-01"),
    login("never-used-old", "2025-01-01"),
    login("used-at-w", "2025-01-01"),
    login("created-at-w", "2026-09-18"),
    login("created-after-w", "2026-10-01"),
    login("created-after-since", "2026-12-10"),
    login("card", "2025-01-01", { type: CipherType.Card }),
    login("in-trash", "2025-01-01", { isDeleted: true }),
    login("archived", "2025-01-01", { isArchived: true }),
    login("cant-edit", "2025-01-01", { edit: false }),
  ];
  const days = {
    "used-recently": "2026-12-01",
    "used-long-ago": "2026-03-02",
    // The day the 90 days start: used within them.
    "used-at-w": "2026-09-18",
  };
  const listed = (since: string, span: 30 | 90 | 180) =>
    notUsedWithin(items, doc(since, days), TODAY, span).items.map(({ item, day }) => [
      item.id,
      day,
    ]);

  it("with counting reaching back the whole span: last used before it, or never and added by then", () => {
    expect(listed("2026-01-10", 90)).toEqual([
      ["never-used-old", null],
      // Added exactly on the span's first day, and never used.
      ["created-at-w", null],
      ["used-long-ago", "2026-03-02"],
    ]);
    const result = notUsedWithin(items, doc("2026-01-10", days), TODAY, 90);
    expect(notUsedHeading(result.window!, translate)).toBe("Not used in the last 90 days");
    expect(notUsedNote(result, translate)).toBeNull();
  });

  it("lists a login added since counting started only once it's older than the span", () => {
    expect(listed("2026-01-10", 90).map(([id]) => id)).not.toContain("created-after-w");
    expect(listed("2026-01-10", 30)).toEqual([
      ["never-used-old", null],
      ["created-at-w", null],
      ["created-after-w", null],
      ["used-long-ago", "2026-03-02"],
      ["used-at-w", "2026-09-18"],
    ]);
  });

  it("with counting started more recently: everything not used since then, added by then", () => {
    const result = notUsedWithin(items, doc("2026-12-05", days), TODAY, 90);
    expect(notUsedHeading(result.window!, translate, "en-US")).toBe(
      "Not used since December 5, 2026 (12 days)",
    );
    expect(listed("2026-12-05", 90)).toEqual([
      ["never-used-old", null],
      ["created-at-w", null],
      ["created-after-w", null],
      ["used-long-ago", "2026-03-02"],
      ["used-at-w", "2026-09-18"],
      ["used-recently", "2026-12-01"],
    ]);
  });

  it("in counting's first week, lists nothing and says when it fills in", () => {
    const result = notUsedWithin(items, doc("2026-12-14", days), TODAY, 90);
    expect(result.items).toEqual([]);
    expect(notUsedNote(result, translate, "en-US")).toBe(
      "Counting started on December 14. This list fills in after a week.",
    );
  });

  it("with nothing counted yet, lists nothing and says counting starts at the next sync", () => {
    const result = notUsedWithin(items, null, TODAY, 90);
    expect(result).toEqual({ window: null, items: [] });
    expect(notUsedNote(result, translate)).toBe(
      "Nothing has been counted yet. Counting starts when this vault next syncs.",
    );
  });
});

describe("an organization's logins nobody has used in the span, from a seeded event log", () => {
  const items = [
    login("used-by-ana", "2025-01-01", { organizationId: "org" }),
    login("used-long-ago", "2025-01-01", { organizationId: "org" }),
    login("never-used", "2025-01-01", { organizationId: "org" }),
    login("used-at-w", "2025-01-01", { organizationId: "org" }),
    login("created-at-w", "2026-09-18", { organizationId: "org" }),
    login("added-lately", "2026-10-01", { organizationId: "org" }),
    login("in-trash", "2025-01-01", { organizationId: "org", isDeleted: true }),
    login("card", "2025-01-01", { organizationId: "org", type: CipherType.Card }),
  ];
  const seeded: OrgLastUsedAnswer = {
    on: true,
    since: "2025-11-03T12:00:00.000000Z",
    keptDays: null,
    data: [
      { cipherId: "used-by-ana", date: "2026-12-14T12:00:00.000000Z", actingUserId: "ana" },
      { cipherId: "used-long-ago", date: "2026-02-20T12:00:00.000000Z", actingUserId: "ben" },
      { cipherId: "used-at-w", date: "2026-09-18T12:00:00.000000Z", actingUserId: "ana" },
    ],
  };
  const ids = (answer: OrgLastUsedAnswer, span: 30 | 90 | 180 = 90) => {
    const result = orgNotUsedWithin(items, answer, TODAY, span);
    return result.state === "ready"
      ? result.items.map(({ item, use }) => [item.id, use?.actingUserId ?? null])
      : result.state;
  };

  it("with a log reaching back the whole span: no use since its first day, and added by then", () => {
    expect(ids(seeded)).toEqual([
      ["never-used", null],
      ["created-at-w", null],
      ["used-long-ago", "ben"],
    ]);
    const result = orgNotUsedWithin(items, seeded, TODAY, 90);
    if (result.state !== "ready") {
      throw new Error(result.state);
    }
    expect(notUsedHeading(result.window, translate)).toBe("Not used in the last 90 days");
    expect(orgNotUsedNote(result, translate)).toBeNull();
  });

  it("leaves out a use dated after today: no wrong clock, and no member, keeps a login off the list", () => {
    const ahead: OrgLastUsedAnswer = {
      ...seeded,
      data: [
        ...(seeded.data ?? []),
        { cipherId: "never-used", date: "2099-12-31T23:59:59.000000Z", actingUserId: "mal" },
        { cipherId: "used-by-ana", date: "2099-12-31T23:59:59.000000Z", actingUserId: "mal" },
      ],
    };
    expect(ids(ahead)).toEqual(ids(seeded));
    for (const id of ["never-used", "used-by-ana"]) {
      expect(lastUsedByAnyoneWords(ahead, id, [], TODAY, translate, "en-US")).toBe(
        lastUsedByAnyoneWords(seeded, id, [], TODAY, translate, "en-US"),
      );
    }
    // Ana's own use still says hers.
    expect(lastUsedByAnyoneWords(ahead, "used-by-ana", [], TODAY, translate, "en-US")).toContain(
      "3 days ago",
    );
  });

  it("with a log that starts more recently: everything nobody has used since it starts", () => {
    const recent = { ...seeded, since: "2026-12-05T12:00:00.000000Z" };
    expect(ids(recent)).toEqual([
      ["never-used", null],
      ["created-at-w", null],
      ["added-lately", null],
      ["used-long-ago", "ben"],
      ["used-at-w", "ana"],
    ]);
    const result = orgNotUsedWithin(items, recent, TODAY, 90);
    if (result.state !== "ready") {
      throw new Error(result.state);
    }
    expect(notUsedHeading(result.window, translate, "en-US")).toBe(
      "Not used since December 5, 2026 (12 days)",
    );
  });

  it("says when the server keeps the log for fewer days than the span", () => {
    const short = orgNotUsedWithin(items, { ...seeded, keptDays: 30 }, TODAY, 90);
    expect(orgNotUsedNote(short, translate)).toBe("This server keeps the event log for 30 days.");
    // As long as the span, it's said nowhere.
    const enough = orgNotUsedWithin(items, { ...seeded, keptDays: 30 }, TODAY, 30);
    expect(orgNotUsedNote(enough, translate)).toBeNull();
  });

  it("lists nothing in its log's first week, and says when it fills in", () => {
    const recent = orgNotUsedWithin(
      items,
      { ...seeded, since: "2026-12-13T12:00:00.000000Z", keptDays: 30 },
      TODAY,
      90,
    );
    expect(recent.state === "ready" && recent.items).toEqual([]);
    expect(recent.state === "ready" && recent.window.kind).toBe("settling");
    // Its first week is all it says, retention aside.
    expect(orgNotUsedNote(recent, translate, "en-US")).toBe(
      "Counting started on December 13. This list fills in after a week.",
    );
  });

  it("lists nothing, and says why, with no event log or nothing in it", () => {
    const off = orgNotUsedWithin(items, { on: false, data: [] }, TODAY, 90);
    expect(off).toEqual({ state: "off" });
    expect(orgNotUsedNote(off, translate)).toBe("This organization has no event log.");
    expect(orgNotUsedWithin(items, null, TODAY, 90)).toEqual({ state: "off" });
    const empty = orgNotUsedWithin(items, { on: true, since: null, data: [] }, TODAY, 90);
    expect(empty).toEqual({ state: "empty" });
    expect(orgNotUsedNote(empty, translate)).toBe("The event log has nothing in it yet.");
  });
});

describe("Last used by anyone, in the admin console's item view", () => {
  const members = [
    { userId: "ana", name: "Ana Diaz", email: "ana@example.test" },
    { userId: "ben", name: null, email: "ben@example.test" },
  ];
  const answer: OrgLastUsedAnswer = {
    on: true,
    since: "2026-03-03T12:00:00.000000Z",
    data: [
      { cipherId: "by-ana", date: "2026-12-14T12:00:00.000000Z", actingUserId: "ana" },
      { cipherId: "by-ben", date: "2026-03-20T12:00:00.000000Z", actingUserId: "ben" },
      { cipherId: "by-former", date: "2026-12-16T12:00:00.000000Z", actingUserId: "gone" },
    ],
  };
  const words = (id: string, given: OrgLastUsedAnswer | null = answer) =>
    lastUsedByAnyoneWords(given, id, members, TODAY, translate, "en-US");

  it("names when and who, from the member list", () => {
    expect(words("by-ana")).toBe("3 days ago, by Ana Diaz");
    expect(words("by-ben")).toBe("March 2026, by ben@example.test");
    expect(words("by-former")).toBe("Yesterday, by someone no longer in the organization");
  });

  it("says plainly when the log has nothing for it, or there's no log", () => {
    expect(words("never")).toBe("Not in the event log, which starts on March 3, 2026");
    expect(words("never", { on: true, since: null, data: [] })).toBe(
      "Not in the event log, which has nothing in it yet",
    );
    expect(words("by-ana", { on: false })).toBe("This organization has no event log");
    expect(words("by-ana", null)).toBeNull();
  });
});
