// Keykeeper: what this device keeps of an account recovery, and that what a
// release gave never outlives its request: 7 days after the release, swept at
// every app start and recovery page, and forgotten at a sign-in to that
// account and its sign-out (DESIGN.md, "The recovery code (D47.1)", "Using
// it", step 5, and "The recovery session").

import { BehaviorSubject, firstValueFrom } from "rxjs";

import { FakeGlobalStateProvider, mockAccountServiceWith } from "../../../spec";
import { Environment } from "../../platform/abstractions/environment.service";
import { UserId } from "../../types/guid";

import {
  KEYKEEPER_RECOVERY_REQUESTS,
  KEYKEEPER_RELEASE_KEPT_MS,
  KeykeeperKeptRecoveries,
  keykeeperLiveKeptRecoveries,
  keykeeperRecoveryKey,
  KeykeeperReleaseToKeep,
  keykeeperStampRelease,
} from "./kept-recovery";

const SERVER = "https://vault.example.test/api";
const NOW = Date.parse("2026-12-22T12:00:00.000Z");
const DAY = 24 * 60 * 60 * 1000;
const ANA = "00000000-0000-0000-0000-000000000001" as UserId;

const release: KeykeeperReleaseToKeep = {
  wrap: "2.AAAAAAAAAAAAAAAAAAAAAA==|" + "A".repeat(108) + "|" + "A".repeat(43) + "=",
  userId: ANA,
  privateKey: "2.iv==|data==|mac==",
  kemPrivateKey: null,
  kdf: { kdfType: 0, iterations: 600000 },
};

function request(released?: unknown) {
  return {
    id: "6f1c2a9e-1b2c-4d5e-8f90-1234567890ab",
    token: "Qm9vYmFyYmF6cXV4cXV1eHF1dXhxdXV4cXV1eHF1dXg",
    kind: "code",
    endsAt: "2026-12-20T12:00:00.000000Z",
    endsTwoStep: false,
    ...(released !== undefined ? { released } : {}),
  };
}

const releasedDaysAgo = (days: number) => keykeeperStampRelease(release, NOW - days * DAY);

describe("what a device keeps of an account recovery", () => {
  it("stamps a release with when it came and an end 7 days after", () => {
    const stamped = keykeeperStampRelease(release, NOW);

    expect(stamped.releasedAt).toBe("2026-12-22T12:00:00.000Z");
    expect(stamped.endsAt).toBe("2026-12-29T12:00:00.000Z");
    expect(Date.parse(stamped.endsAt) - Date.parse(stamped.releasedAt)).toBe(
      KEYKEEPER_RELEASE_KEPT_MS,
    );
  });

  it("keeps a release until its end", () => {
    const live = keykeeperLiveKeptRecoveries({ a: request(releasedDaysAgo(6)) }, NOW);

    expect(live.a.released?.wrap).toBe(release.wrap);
  });

  it("drops a request whose release has ended: it can no longer finish", () => {
    expect(keykeeperLiveKeptRecoveries({ a: request(releasedDaysAgo(7)) }, NOW)).toEqual({});
    expect(keykeeperLiveKeptRecoveries({ a: request(releasedDaysAgo(30)) }, NOW)).toEqual({});
  });

  it.each([
    ["no end", { ...release, releasedAt: new Date(NOW).toISOString() }],
    ["no release time", { ...release, endsAt: new Date(NOW + DAY).toISOString() }],
    [
      "an end more than 7 days after it",
      {
        ...release,
        releasedAt: new Date(NOW - DAY).toISOString(),
        endsAt: new Date(NOW + 7 * DAY).toISOString(),
      },
    ],
    [
      "an end before it",
      {
        ...release,
        releasedAt: new Date(NOW).toISOString(),
        endsAt: new Date(NOW - DAY).toISOString(),
      },
    ],
  ])("drops a release with %s, and keeps the request's id and token", (_, released) => {
    const live = keykeeperLiveKeptRecoveries({ a: request(released) }, NOW);

    expect(live.a).toEqual(request());
    expect(live.a.released).toBeUndefined();
  });

  // Review RW-R3: a request released a month ago, long past its 7 days, read
  // back from storage as the branch kept it then (no end), must not give its
  // wrap back.
  it("drops a kept release once its request can no longer finish, as storage gives it back", () => {
    const daysAgo = (days: number) =>
      new Date(Date.now() - days * DAY).toISOString().replace("Z", "000Z");
    const kept = KEYKEEPER_RECOVERY_REQUESTS.deserializer({
      "https://vault.example.test/api ana@x.test": {
        ...request(release),
        // The wait ended 30 days ago; a released request ends 7 days after.
        endsAt: daysAgo(30),
      },
    } as never);

    const entry = Object.values(kept ?? {})[0];
    expect(entry?.released).toBeUndefined();
  });

  it("drops what isn't a whole request", () => {
    expect(keykeeperLiveKeptRecoveries({ a: { id: "x" }, b: null, c: request() }, NOW)).toEqual({
      c: request(),
    });
    expect(keykeeperLiveKeptRecoveries(null, NOW)).toEqual({});
  });
});

describe("KeykeeperKeptRecoveries", () => {
  let states: FakeGlobalStateProvider;
  let kept: KeykeeperKeptRecoveries;
  const env = { getApiUrl: () => SERVER } as unknown as Environment;
  const stored = () => firstValueFrom(states.get(KEYKEEPER_RECOVERY_REQUESTS).state$);

  beforeEach(() => {
    states = new FakeGlobalStateProvider();
    kept = new KeykeeperKeptRecoveries(
      states,
      { environment$: new BehaviorSubject(env) },
      mockAccountServiceWith(ANA, { email: "Ana@Example.test" }),
    );
  });

  async function store(value: Record<string, unknown>) {
    await states.get(KEYKEEPER_RECOVERY_REQUESTS).update(() => value as never);
  }

  it("sweeps a request past its release's end out of storage at app start, and keeps the rest", async () => {
    await store({
      ended: request(releasedDaysAgo(8)),
      open: request(releasedDaysAgo(1)),
      waiting: request(),
    });

    await kept.sweep(NOW);

    const after = await stored();
    expect(Object.keys(after ?? {}).sort()).toEqual(["open", "waiting"]);
    expect(JSON.stringify(after)).not.toContain(releasedDaysAgo(8).releasedAt);
  });

  it("rewrites storage even when a read already leaves the old release out", async () => {
    await store({});
    const state = states.getFake(KEYKEEPER_RECOVERY_REQUESTS);

    await kept.sweep(NOW);

    expect(state.nextMock).toHaveBeenCalled();
  });

  it("writes nothing when nothing is stored", async () => {
    const state = states.getFake(KEYKEEPER_RECOVERY_REQUESTS);

    await kept.sweep(NOW);

    expect(state.nextMock).not.toHaveBeenCalled();
  });

  it("forgets the request kept for an account's email on this server at its sign-in or sign-out", async () => {
    await store({
      [keykeeperRecoveryKey(SERVER, "ana@example.test")]: request(releasedDaysAgo(1)),
      [keykeeperRecoveryKey(SERVER, "bo@example.test")]: request(),
      [keykeeperRecoveryKey("https://other.example.test/api", "ana@example.test")]: request(),
    });

    await kept.forgetAccount(ANA);

    expect(Object.keys((await stored()) ?? {}).sort()).toEqual([
      keykeeperRecoveryKey("https://other.example.test/api", "ana@example.test"),
      keykeeperRecoveryKey(SERVER, "bo@example.test"),
    ]);
  });

  it("forgets nothing for an account it doesn't know", async () => {
    await store({ [keykeeperRecoveryKey(SERVER, "ana@example.test")]: request() });

    await kept.forgetAccount("00000000-0000-0000-0000-000000000002" as UserId);

    expect(Object.keys((await stored()) ?? {})).toHaveLength(1);
  });
});
