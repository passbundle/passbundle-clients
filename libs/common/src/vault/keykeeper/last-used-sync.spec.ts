// Keykeeper: the account's last-used days, to and from the server (DESIGN.md,
// "When a login was last used"): two devices' uses end up on both, a second
// use the same day writes nothing, and nothing goes to the server but the
// account's encrypted map.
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

import { LAST_USED_TYPE } from "./last-used";
import { KEYKEEPER_LAST_USED, noteKeykeeperUse } from "./last-used-state";
import { KeykeeperLastUsedSync } from "./last-used-sync";

const userId = "user" as UserId;
const NOW = new Date(2026, 11, 17, 12, 0);
const TODAY = "2026-12-17";

/** A stand-in for encryption: readable, but only with "the" key. */
const key = new SymmetricCryptoKey(new Uint8Array(64)) as UserKey;
const encryptService = mock<EncryptService>();
encryptService.encryptString.mockImplementation(
  async (plain) =>
    new EncString(`2.AAAA|${Buffer.from(plain).toString("base64")}|AAAA`) as EncString,
);
encryptService.decryptString.mockImplementation(async (enc) => {
  const [, data, mac] = enc.encryptedString!.slice(2).split("|");
  if (mac !== "AAAA") {
    throw new Error("wrong key");
  }
  return Buffer.from(data, "base64").toString();
});
const opened = (data: string) => JSON.parse(Buffer.from(data.split("|")[1], "base64").toString());

/** One device of the account: its own storage, the shared server. */
class Device {
  readonly state: FakeStateProvider;
  private readonly lastSync = new BehaviorSubject<Date | null>(new Date(1000));
  private running?: Subscription;

  constructor(
    private readonly api: ApiService,
    private readonly vault: string[],
  ) {
    this.state = new FakeStateProvider(mockAccountServiceWith(userId));
  }

  start() {
    const sync = new KeykeeperLastUsedSync(
      this.api,
      mockAccountServiceWith(userId),
      mock<AuthService>({ authStatusFor$: () => of(AuthenticationStatus.Unlocked) }),
      mock<SyncService>({ lastSync$: () => this.lastSync }),
      mock<KeyService>({ userKey$: () => of(key) }),
      encryptService,
      this.state,
      mock<CipherService>({
        ciphers$: () => of(Object.fromEntries(this.vault.map((id) => [id, {}])) as any),
      }),
      mock<LogService>(),
      5,
      1,
      () => NOW,
    );
    this.running = sync.start();
    return this;
  }

  stop() {
    this.running?.unsubscribe();
  }

  /** Uses a login here. */
  use(id: string, when = NOW) {
    return noteKeykeeperUse(this.state, userId, id, when);
  }

  /** What this device keeps. */
  days() {
    return firstValueFrom(this.state.getUser(userId, KEYKEEPER_LAST_USED).state$);
  }

  /** The vault synced again. */
  synced() {
    this.lastSync.next(new Date(this.lastSync.value!.getTime() + 1000));
  }
}

describe("KeykeeperLastUsedSync", () => {
  let server: { data: string | null; status?: number };
  let calls: { method: string; path: string; body: any }[];
  let api: ApiService;
  let devices: Device[];

  const device = (vault = ["work-email", "bank", "router"]) => {
    const made = new Device(api, vault);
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

  it("writes at most once a day per item: a second use the same day changes nothing", async () => {
    const laptop = device().start();
    await awaitAsync(10);
    // The first sync started the counting.
    expect(puts()).toEqual([{ type: LAST_USED_TYPE, since: TODAY, items: {} }]);
    expect(await laptop.use("bank")).toBe(true);
    await awaitAsync(30);
    expect(puts()).toHaveLength(2);

    expect(await laptop.use("bank")).toBe(false);
    await awaitAsync(30);
    laptop.synced();
    await awaitAsync(30);
    expect(puts()).toHaveLength(2);

    // The next day is a change again.
    expect(await laptop.use("bank", new Date(2026, 11, 18, 8))).toBe(true);
  });

  it("starts counting at the first sync, and sends nothing at a sync when nothing's new", async () => {
    const laptop = device().start();
    await awaitAsync(30);
    const started = { type: LAST_USED_TYPE, since: TODAY, items: {} };
    expect(puts()).toEqual([started]);
    expect(await laptop.days()).toEqual(started);
    laptop.synced();
    await awaitAsync(30);
    expect(puts()).toHaveLength(1);

    await laptop.use("bank");
    await awaitAsync(30);
    laptop.synced();
    await awaitAsync(30);
    expect(puts()).toHaveLength(2);
    expect(puts()[1]).toEqual({ ...started, items: { bank: TODAY } });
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

  it("stops asking a server that doesn't keep last-used days", async () => {
    server.status = 404;
    const laptop = device().start();
    await awaitAsync(30);
    await laptop.use("bank");
    laptop.synced();
    await awaitAsync(30);
    expect(calls).toHaveLength(1);
    expect((await laptop.days())?.items).toEqual({ bank: TODAY });
  });
});
