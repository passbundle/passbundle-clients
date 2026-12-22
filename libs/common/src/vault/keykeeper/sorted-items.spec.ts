import { mock } from "jest-mock-extended";
import { of } from "rxjs";

import { ApiService } from "../../abstractions/api.service";
import { CipherId, UserId } from "../../types/guid";
import { CipherService } from "../abstractions/cipher.service";
import { CipherData } from "../models/data/cipher.data";
import { CipherResponse } from "../models/response/cipher.response";

import {
  SORT_FIX_DAYS,
  markSorted,
  mayMoveSorted,
  moveCheck,
  sortedAtOf,
  takeOut,
} from "./sorted-items";

const USER = "user-1" as UserId;
const DAY = 24 * 60 * 60 * 1000;

describe("logins an import sorted (DESIGN.md, Work and personal, Fixing a sort)", () => {
  it("are marked on the account's own server, with the date when one is given", async () => {
    const api = mock<ApiService>();
    api.send.mockResolvedValue({ marked: ["a", "b", 7] });
    const when = new Date("2026-12-17T10:00:00Z");
    await expect(markSorted(api, USER, ["a", "b", "c"], when)).resolves.toEqual(["a", "b"]);
    expect(api.send).toHaveBeenCalledWith(
      "POST",
      "/keykeeper/ciphers/sorted",
      { ids: ["a", "b", "c"], sortedAt: "2026-12-17T10:00:00.000Z" },
      USER,
      true,
    );
  });

  it("are marked as of now when no date is given, and nothing is sent for none", async () => {
    const api = mock<ApiService>();
    api.send.mockResolvedValue({});
    await expect(markSorted(api, USER, ["a"])).resolves.toEqual([]);
    expect(api.send).toHaveBeenCalledWith(
      "POST",
      "/keykeeper/ciphers/sorted",
      { ids: ["a"] },
      USER,
      true,
    );
    api.send.mockClear();
    await expect(markSorted(api, USER, [])).resolves.toEqual([]);
    expect(api.send).not.toHaveBeenCalled();
  });

  it("are marked a few at a time, since the server takes at most 1,000", async () => {
    const api = mock<ApiService>();
    api.send.mockImplementation(async (_method, _path, body: any) => ({ marked: body.ids }));
    const ids = Array.from({ length: 1100 }, (_v, i) => `item-${i}`);
    await expect(markSorted(api, USER, ids)).resolves.toEqual(ids);
    const sizes = api.send.mock.calls.map(([, , body]) => (body as any).ids.length);
    expect(sizes).toEqual([250, 250, 250, 250, 100]);
  });

  it("are marked in every part even when one part fails, and the failure is still said", async () => {
    const api = mock<ApiService>();
    api.send.mockImplementation(async (_method, _path, body: any) => {
      if (body.ids[0] === "item-250") {
        throw new Error("Busy.");
      }
      return { marked: body.ids };
    });
    const ids = Array.from({ length: 600 }, (_v, i) => `item-${i}`);
    await expect(markSorted(api, USER, ids)).rejects.toThrow("Busy.");
    expect(api.send).toHaveBeenCalledTimes(3);
  });

  it("move only with their server's word, at the revision this app has", async () => {
    const api = mock<ApiService>();
    api.send.mockResolvedValue({ moved: false });
    await expect(moveCheck(api, USER, "item 1", "2026-12-21T10:00:00.000Z")).resolves.toBe(false);
    expect(api.send).toHaveBeenCalledWith(
      "POST",
      "/keykeeper/ciphers/item%201/move-check",
      { revisionDate: "2026-12-21T10:00:00.000Z" },
      USER,
      true,
    );
    api.send.mockResolvedValue({ moved: true });
    await expect(moveCheck(api, USER, "item 1", "2026-12-21T10:00:00.000Z")).resolves.toBe(true);
    // Only `true` itself is a receipt.
    api.send.mockResolvedValue({ moved: "yes" });
    await expect(moveCheck(api, USER, "item 1", "2026-12-21T10:00:00.000Z")).resolves.toBe(false);
  });

  it("are taken out of their account by its server: out of Work, or out of Personal", async () => {
    const api = mock<ApiService>();
    api.send.mockResolvedValue({ moved: true });
    await takeOut(api, USER, "item 1", false, "2026-12-21T10:00:00.000Z");
    await takeOut(api, USER, "item 2", true, "2026-12-21T10:00:00.000Z");
    expect(api.send).toHaveBeenCalledWith(
      "POST",
      "/keykeeper/ciphers/item%201/move-to-personal",
      { revisionDate: "2026-12-21T10:00:00.000Z" },
      USER,
      true,
    );
    expect(api.send).toHaveBeenCalledWith(
      "POST",
      "/keykeeper/ciphers/item%202/move-to-work",
      { revisionDate: "2026-12-21T10:00:00.000Z" },
      USER,
      true,
    );
  });

  it("may be moved for 7 days after the import, and not after", () => {
    const now = new Date("2026-12-17T12:00:00Z");
    expect(SORT_FIX_DAYS).toBe(7);
    expect(mayMoveSorted(now, now)).toBe(true);
    expect(mayMoveSorted(new Date(now.getTime() - 7 * DAY + 1000), now)).toBe(true);
    expect(mayMoveSorted(new Date(now.getTime() - 7 * DAY), now)).toBe(false);
    expect(mayMoveSorted(new Date(now.getTime() - 30 * DAY), now)).toBe(false);
    expect(mayMoveSorted(null, now)).toBe(false);
    expect(mayMoveSorted(undefined, now)).toBe(false);
    expect(mayMoveSorted(new Date("not a date"), now)).toBe(false);
  });

  it("say when they were sorted from the stored item, which every decrypt path keeps", async () => {
    const cipherService = mock<CipherService>();
    const sorted = new CipherData(
      new CipherResponse({ id: "a", type: 1, keykeeperSortedAt: "2026-12-15T09:30:00Z" }),
    );
    const plain = new CipherData(new CipherResponse({ id: "b", type: 1 }));
    cipherService.ciphers$.mockReturnValue(
      of({ ["a" as CipherId]: sorted, ["b" as CipherId]: plain } as Record<CipherId, CipherData>),
    );
    await expect(sortedAtOf(cipherService, USER, "a")).resolves.toEqual(
      new Date("2026-12-15T09:30:00Z"),
    );
    await expect(sortedAtOf(cipherService, USER, "b")).resolves.toBeNull();
    await expect(sortedAtOf(cipherService, USER, "missing")).resolves.toBeNull();
  });

  it("are read from the server's answer only when it's text", () => {
    expect(new CipherResponse({ id: "a", keykeeperSortedAt: 5 }).keykeeperSortedAt).toBeUndefined();
    expect(new CipherResponse({ id: "a" }).keykeeperSortedAt).toBeUndefined();
  });
});
