// Keykeeper: the account's last-used days, to and from the server (DESIGN.md,
// "When a login was last used"): two devices' uses end up on both, a second
// use the same day writes nothing, nothing goes to the server but the
// account's encrypted map, padded, with each sync and before a lock and never
// when a login is used, and the device keeps only that ciphertext on disk.
import { mock } from "jest-mock-extended";
import { BehaviorSubject, firstValueFrom, of, Subscription } from "rxjs";

// eslint-disable-next-line no-restricted-imports
import { KeyService } from "@bitwarden/key-management";
// eslint-disable-next-line no-restricted-imports
import { EncryptService, EncString, SymmetricCryptoKey } from "@bitwarden/legacy-crypto";

import { awaitAsync, FakeStateProvider, mockAccountServiceWith } from "../../../spec";
import { ApiService } from "../../abstractions/api.service";
import { AuthService } from "../../auth/abstractions/auth.service";
import { AuthenticationStatus } from "../../auth/enums/authentication-status";
import { LogService } from "../../platform/abstractions/log.service";
import { SyncService } from "../../platform/sync";
import { UserId } from "../../types/guid";
import { UserKey } from "../../types/key";
import { CipherService } from "../abstractions/cipher.service";

import { LAST_USED_MAX_ENCRYPTED, LAST_USED_PAD_BYTES, LAST_USED_TYPE } from "./last-used";
import { KEYKEEPER_LAST_USED, KEYKEEPER_LAST_USED_OPEN, noteKeykeeperUse } from "./last-used-state";
import { KeykeeperLastUsedSync } from "./last-used-sync";

const userId = "user" as UserId;
const NOW = new Date(2026, 11, 17, 12, 0);
const TODAY = "2026-12-17";

/** A stand-in for encryption: readable, but only with "the" key. */
const key = new SymmetricCryptoKey(new Uint8Array(64)) as UserKey;
const fakeEncryption = () => {
  const made = mock<EncryptService>();
  made.encryptString.mockImplementation(
    async (plain) =>
      new EncString(`2.AAAA|${Buffer.from(plain).toString("base64")}|AAAA`) as EncString,
  );
  made.decryptString.mockImplementation(async (enc) => {
    const [, data, mac] = enc.encryptedString!.slice(2).split("|");
    if (mac !== "AAAA") {
      throw new Error("wrong key");
    }
    return Buffer.from(data, "base64").toString();
  });
  return made;
};
const plaintext = (data: string) => Buffer.from(data.split("|")[1], "base64").toString();
const opened = (data: string) => JSON.parse(plaintext(data));

/** One device of the account: its own storage, the shared server. */
class Device {
  readonly state: FakeStateProvider;
  private readonly lastSync: BehaviorSubject<Date | null>;
  sync?: KeykeeperLastUsedSync;
  private running?: Subscription;

  constructor(
    private readonly api: ApiService,
    private readonly vault: string[],
    synced: boolean,
    private readonly encryptService: EncryptService,
  ) {
    this.state = new FakeStateProvider(mockAccountServiceWith(userId));
    this.lastSync = new BehaviorSubject<Date | null>(synced ? new Date(1000) : null);
  }

  start(lockWaitMs = 50) {
    this.sync = new KeykeeperLastUsedSync(
      this.api,
      mockAccountServiceWith(userId),
      mock<AuthService>({ authStatusFor$: () => of(AuthenticationStatus.Unlocked) }),
      mock<SyncService>({ lastSync$: () => this.lastSync }),
      mock<KeyService>({ userKey$: () => of(key) }),
      this.encryptService,
      this.state,
      mock<CipherService>({
        ciphers$: () => of(Object.fromEntries(this.vault.map((id) => [id, {}])) as any),
      }),
      mock<LogService>(),
      1,
      () => NOW,
      lockWaitMs,
    );
    this.running = this.sync.start();
    return this;
  }

  stop() {
    this.running?.unsubscribe();
  }

  /** Locks: the map in memory is forgotten, as `clearOn: ["lock"]` does. */
  async lock() {
    await this.sync?.beforeLock(userId);
    this.stop();
    await this.state.getUser(userId, KEYKEEPER_LAST_USED_OPEN).update(() => null);
  }

  /** Uses a login here. */
  use(id: string, when = NOW) {
    return noteKeykeeperUse(this.state, userId, id, when);
  }

  /** What this device has, readable, while unlocked. */
  days() {
    return firstValueFrom(this.state.getUser(userId, KEYKEEPER_LAST_USED_OPEN).state$);
  }

  /** What this device keeps on disk. */
  kept() {
    return firstValueFrom(this.state.getUser(userId, KEYKEEPER_LAST_USED).state$);
  }

  /** The vault synced again. */
  synced() {
    this.lastSync.next(new Date((this.lastSync.value?.getTime() ?? 0) + 1000));
  }
}

describe("KeykeeperLastUsedSync", () => {
  let server: { data: string | null; status?: number; hang?: boolean };
  let calls: { method: string; path: string; body: any }[];
  let api: ApiService;
  let devices: Device[];

  const device = (
    vault = ["work-email", "bank", "router"],
    { synced = true, encryptService = fakeEncryption() } = {},
  ) => {
    const made = new Device(api, vault, synced, encryptService);
    devices.push(made);
    return made;
  };
  const puts = () => calls.filter((c) => c.method === "PUT").map((c) => opened(c.body.data));

  beforeEach(() => {
    server = { data: null };
    calls = [];
    devices = [];
    api = mock<ApiService>();
    (api.send as jest.Mock).mockImplementation(async (method: string, path: string, body: any) => {
      calls.push({ method, path, body });
      if (server.hang) {
        return new Promise(() => {});
      }
      if (server.status != null) {
        throw { statusCode: server.status };
      }
      if (method === "PUT") {
        server.data = body.data;
      }
      return { object: "keykeeperLastUsed", data: server.data };
    });
  });

  afterEach(() => devices.forEach((d) => d.stop()));

  it("merges two devices' uses: the later day per item ends up on the server and on both", async () => {
    const laptop = device();
    const phone = device();
    await laptop.use("work-email", new Date(2026, 11, 10, 9));
    await laptop.use("bank");
    await phone.use("work-email");
    await phone.use("router", new Date(2026, 11, 1, 9));

    laptop.start();
    await awaitAsync(30);
    phone.start();
    await awaitAsync(30);
    laptop.synced();
    await awaitAsync(30);

    const both = {
      type: LAST_USED_TYPE,
      since: "2026-12-01",
      items: { bank: TODAY, router: "2026-12-01", "work-email": TODAY },
    };
    expect(opened(server.data!)).toEqual(both);
    expect(await laptop.days()).toEqual(both);
    expect(await phone.days()).toEqual(both);
    // The laptop wrote its own, the phone the merge; the laptop's next sync had nothing new.
    expect(puts()).toHaveLength(2);
  });

  it("sends nothing when a login is used: its day goes with the next sync, once a day per item", async () => {
    const laptop = device().start();
    await awaitAsync(30);
    // The first sync started the counting.
    expect(puts()).toEqual([{ type: LAST_USED_TYPE, since: TODAY, items: {} }]);
    expect(await laptop.use("bank")).toBe(true);
    await awaitAsync(30);
    expect(calls).toHaveLength(2);

    laptop.synced();
    await awaitAsync(30);
    expect(puts()).toHaveLength(2);
    expect(puts()[1]).toEqual({ type: LAST_USED_TYPE, since: TODAY, items: { bank: TODAY } });

    expect(await laptop.use("bank")).toBe(false);
    laptop.synced();
    await awaitAsync(30);
    expect(puts()).toHaveLength(2);

    // The next day is a change again.
    expect(await laptop.use("bank", new Date(2026, 11, 18, 8))).toBe(true);
  });

  it("sends nothing at a sync when nothing's new", async () => {
    const laptop = device().start();
    await awaitAsync(30);
    const started = { type: LAST_USED_TYPE, since: TODAY, items: {} };
    expect(puts()).toEqual([started]);
    expect(await laptop.days()).toEqual(started);
    laptop.synced();
    await awaitAsync(30);
    expect(puts()).toHaveLength(1);
  });

  it("keeps on disk only the ciphertext the server keeps, and the map readable only in memory", async () => {
    const laptop = device();
    await laptop.use("bank");
    laptop.start();
    await awaitAsync(30);

    const kept = await laptop.kept();
    expect(kept).toBe(server.data);
    expect(kept).toMatch(/^2\.[^|]+\|[^|]+\|[^|]+$/);
    expect(kept).not.toContain("bank");
    expect(opened(kept!)).toEqual({ type: LAST_USED_TYPE, since: TODAY, items: { bank: TODAY } });
    expect((await laptop.days())?.items).toEqual({ bank: TODAY });

    // A sync that changes nothing keeps the server's ciphertext as it is.
    laptop.synced();
    await awaitAsync(30);
    expect(await laptop.kept()).toBe(server.data);
  });

  it("writes a use to disk, encrypted, at once, with nothing sent; unlocking again reads it back", async () => {
    // A device that hasn't synced: nothing goes to the server.
    const laptop = device(undefined, { synced: false }).start();
    await awaitAsync(30);
    await laptop.use("bank");
    await awaitAsync(30);
    expect(calls).toEqual([]);
    const kept = await laptop.kept();
    expect(kept).not.toContain("bank");
    expect(opened(kept!).items).toEqual({ bank: TODAY });

    // Locked: forgotten in memory; on disk, only the ciphertext.
    await laptop.lock();
    expect(await laptop.days()).toBeNull();
    expect(await laptop.kept()).toBe(kept);

    // A use noted at unlock, before the disk was read, is kept with it.
    await laptop.use("router");
    laptop.start();
    await awaitAsync(30);
    expect((await laptop.days())?.items).toEqual({ bank: TODAY, router: TODAY });
    expect(opened((await laptop.kept())!).items).toEqual({ bank: TODAY, router: TODAY });
  });

  it("sends this device's days before it locks, while the key is still here", async () => {
    const laptop = device().start();
    await awaitAsync(30);
    await laptop.use("bank");
    await awaitAsync(30);
    expect(puts()).toHaveLength(1);

    await laptop.lock();
    expect(puts()).toHaveLength(2);
    expect(puts()[1].items).toEqual({ bank: TODAY });
  });

  it("doesn't hold up a lock for a server that doesn't answer; the day is on disk all the same", async () => {
    const laptop = device(undefined, { synced: false }).start(20);
    await awaitAsync(30);
    await laptop.use("bank");
    server.hang = true;
    const started = Date.now();
    await laptop.lock();
    expect(Date.now() - started).toBeLessThan(1000);
    expect(opened((await laptop.kept())!).items).toEqual({ bank: TODAY });
  });

  it("pads what it encrypts to whole 4 KB, so the server can't tell how many items it holds", async () => {
    const laptop = device().start();
    await awaitAsync(30);
    const empty = plaintext(server.data!);
    await laptop.use("bank");
    await laptop.use("router");
    laptop.synced();
    await awaitAsync(30);
    const two = plaintext(server.data!);
    expect(Buffer.byteLength(empty)).toBe(LAST_USED_PAD_BYTES);
    expect(Buffer.byteLength(two)).toBe(LAST_USED_PAD_BYTES);
    expect(JSON.parse(two).items).toEqual({ bank: TODAY, router: TODAY });
  });

  it("never keeps or sends a copy past what the server takes", async () => {
    const huge = fakeEncryption();
    huge.encryptString.mockResolvedValue(
      new EncString(`2.AAAA|${"A".repeat(LAST_USED_MAX_ENCRYPTED)}|AAAA`) as EncString,
    );
    const laptop = device(undefined, { encryptService: huge }).start();
    await awaitAsync(30);
    await laptop.use("bank");
    laptop.synced();
    await awaitAsync(30);
    expect(puts()).toEqual([]);
    expect(await laptop.kept()).toBeNull();
  });

  it("tells the server nothing about an item but the account's encrypted map", async () => {
    const laptop = device();
    await laptop.use("bank");
    laptop.start();
    await awaitAsync(30);

    expect(calls.map((c) => c.path)).toEqual(calls.map(() => "/keykeeper/last-used"));
    const put = calls.find((c) => c.method === "PUT")!;
    expect(Object.keys(put.body)).toEqual(["data"]);
    expect(put.body.data).toMatch(/^2\.[^|]+\|[^|]+\|[^|]+$/);
    expect(JSON.stringify(put.body)).not.toContain("bank");
  });

  it("replaces a copy this account's key can't open with this device's", async () => {
    server.data = "2.AAAA|bm90IG91cnM=|WRONG";
    const laptop = device();
    await laptop.use("bank");
    laptop.start();
    await awaitAsync(30);
    expect(puts()).toEqual([{ type: LAST_USED_TYPE, since: TODAY, items: { bank: TODAY } }]);
  });

  it("leaves out an item the vault no longer has once its day is more than 7 days ago", async () => {
    server.data = `2.AAAA|${Buffer.from(
      JSON.stringify({
        type: LAST_USED_TYPE,
        since: "2026-01-01",
        items: { bank: "2026-12-01", deleted: "2026-11-01", deletedToday: TODAY },
      }),
    ).toString("base64")}|AAAA`;
    const laptop = device(["bank"]).start();
    await awaitAsync(30);
    expect(puts()).toEqual([
      {
        type: LAST_USED_TYPE,
        since: "2026-01-01",
        items: { bank: "2026-12-01", deletedToday: TODAY },
      },
    ]);
    expect((await laptop.days())?.items).toEqual({ bank: "2026-12-01", deletedToday: TODAY });
  });

  it("stops asking a server that doesn't keep last-used days, and keeps them here", async () => {
    server.status = 404;
    const laptop = device().start();
    await awaitAsync(30);
    await laptop.use("bank");
    laptop.synced();
    await awaitAsync(30);
    await laptop.lock();
    expect(calls).toHaveLength(1);
    expect(opened((await laptop.kept())!).items).toEqual({ bank: TODAY });
  });
});
