// Keykeeper: the recovery this device is following, kept by server address
// and email once the server gives its id and token, and forgotten when it's
// finished, canceled, or ended (DESIGN.md, "The recovery code (D47.1)",
// "Using it", step 5). What its release gave is kept only until 7 days after
// the release, and swept out of storage when a recovery page opens.

import { TestBed } from "@angular/core/testing";
import { mock } from "jest-mock-extended";
import { BehaviorSubject, firstValueFrom } from "rxjs";

import { ApiService } from "@bitwarden/common/abstractions/api.service";
import {
  Environment,
  EnvironmentService,
} from "@bitwarden/common/platform/abstractions/environment.service";
import { LogService } from "@bitwarden/common/platform/abstractions/log.service";
import { GlobalStateProvider } from "@bitwarden/common/platform/state";
import { FakeGlobalStateProvider } from "@bitwarden/common/spec";
import { DefaultGlobalStateProvider } from "@bitwarden/state-internal";
import { StorageServiceProvider } from "@bitwarden/storage-core";
import { FakeStorageService } from "@bitwarden/storage-test-utils";

import {
  KEYKEEPER_RECOVERY_REQUESTS,
  keykeeperRecoveryKey,
  KeykeeperRecoveryService,
  keykeeperRecoveryWhen,
} from "./keykeeper-recovery.service";
import { RECOVERY_ID, RECOVERY_TOKEN } from "./keykeeper-recovery.spec-util";

const EMAIL = "Ana@Example.test";
const SERVER = "https://vault.example.test/api";

describe("KeykeeperRecoveryService", () => {
  let service: KeykeeperRecoveryService;
  let state: FakeGlobalStateProvider;
  let environment$: BehaviorSubject<Environment>;
  let api: ReturnType<typeof mock<ApiService>>;

  const kept = async () => await firstValueFrom(state.get(KEYKEEPER_RECOVERY_REQUESTS).state$);

  beforeEach(() => {
    state = new FakeGlobalStateProvider();
    const env = mock<Environment>();
    env.getApiUrl.mockReturnValue(SERVER);
    environment$ = new BehaviorSubject<Environment>(env);
    api = mock<ApiService>();
    TestBed.configureTestingModule({
      providers: [
        { provide: GlobalStateProvider, useValue: state },
        { provide: EnvironmentService, useValue: { environment$ } },
        { provide: ApiService, useValue: api },
      ],
    });
    service = TestBed.inject(KeykeeperRecoveryService);
  });

  it("keeps nothing before the server gives the request's id and token", async () => {
    service.begin(EMAIL, "code");
    await service.record({ stage: "second-step", lostSecondStep: true });

    expect(service.inProgress()?.lostSecondStep).toBe(true);
    expect(await kept()).toBeFalsy();
  });

  it("keeps the request by server address and email once the email stage gives its id and token", async () => {
    service.begin(EMAIL, "code");
    await service.record({
      stage: "email",
      id: RECOVERY_ID,
      token: RECOVERY_TOKEN,
      kind: "code",
      emailTo: "an**@example.test",
      expiresAt: "2026-12-22T10:51:00.000000Z",
    });

    expect(await kept()).toEqual({
      [keykeeperRecoveryKey(SERVER, "ana@example.test")]: {
        id: RECOVERY_ID,
        token: RECOVERY_TOKEN,
        kind: "code",
        endsAt: null,
        endsTwoStep: false,
      },
    });
  });

  it("adds when it opens once the wait starts, keeping the email stage's token", async () => {
    service.begin(EMAIL, "code");
    await service.record({
      stage: "email",
      id: RECOVERY_ID,
      token: RECOVERY_TOKEN,
      kind: "code",
      emailTo: "an**@example.test",
      expiresAt: null,
    });
    await service.record({
      stage: "waiting",
      id: RECOVERY_ID,
      token: null,
      kind: "code",
      startedAt: "2026-12-22T10:42:00.000000Z",
      endsAt: "2026-12-25T10:42:00.000000Z",
      endsTwoStep: true,
    });

    expect(await firstValueFrom(service.kept$("ana@example.test"))).toEqual({
      id: RECOVERY_ID,
      token: RECOVERY_TOKEN,
      kind: "code",
      endsAt: "2026-12-25T10:42:00.000000Z",
      endsTwoStep: true,
    });
  });

  it("keeps a wait's own token on a server that sends no email", async () => {
    service.begin(EMAIL, "code");
    await service.record({
      stage: "waiting",
      id: RECOVERY_ID,
      token: RECOVERY_TOKEN,
      kind: "code",
      startedAt: null,
      endsAt: "2026-12-25T10:42:00.000000Z",
      endsTwoStep: false,
    });

    expect((await firstValueFrom(service.kept$(EMAIL)))?.token).toBe(RECOVERY_TOKEN);
  });

  it("finds nothing for another email or another server", async () => {
    service.begin(EMAIL, "code");
    await service.record({
      stage: "waiting",
      id: RECOVERY_ID,
      token: RECOVERY_TOKEN,
      kind: "code",
      startedAt: null,
      endsAt: "2026-12-25T10:42:00.000000Z",
      endsTwoStep: false,
    });

    expect(await firstValueFrom(service.kept$("someone@example.test"))).toBeNull();
    expect(await firstValueFrom(service.kept$(""))).toBeNull();

    const other = mock<Environment>();
    other.getApiUrl.mockReturnValue("https://other.example.test/api");
    environment$.next(other);
    expect(await firstValueFrom(service.kept$(EMAIL))).toBeNull();
  });

  it("follows a kept request again, and forgets it", async () => {
    await state.get(KEYKEEPER_RECOVERY_REQUESTS).update(() => ({
      [keykeeperRecoveryKey(SERVER, "ana@example.test")]: {
        id: RECOVERY_ID,
        token: RECOVERY_TOKEN,
        kind: "second-step",
        endsAt: "2026-12-29T10:42:00.000000Z",
        endsTwoStep: true,
      },
    }));

    expect(await service.resume("ana@example.test")).toBe(true);
    expect(service.inProgress()).toMatchObject({
      email: "ana@example.test",
      id: RECOVERY_ID,
      token: RECOVERY_TOKEN,
      kind: "second-step",
      endsAt: "2026-12-29T10:42:00.000000Z",
      endsTwoStep: true,
    });

    await service.forget();

    expect(service.inProgress()).toBeNull();
    expect(await kept()).toEqual({});
    expect(await service.resume("ana@example.test")).toBe(false);
  });

  describe("what a release gave", () => {
    const RELEASE = {
      wrap: "2.AAAAAAAAAAAAAAAAAAAAAA==|" + "A".repeat(108) + "|" + "A".repeat(43) + "=",
      userId: "00000000-0000-0000-0000-000000000001",
      privateKey: "2.iv==|data==|mac==",
      kemPrivateKey: null,
      kdf: { kdfType: 0, iterations: 600000 },
    };

    async function keptWithRelease() {
      service.begin(EMAIL, "code");
      await service.record({
        stage: "waiting",
        id: RECOVERY_ID,
        token: RECOVERY_TOKEN,
        kind: "code",
        startedAt: null,
        endsAt: "2026-12-25T10:42:00.000000Z",
        endsTwoStep: false,
      });
      await service.keepRelease(EMAIL, RELEASE);
    }

    afterEach(() => {
      jest.useRealTimers();
    });

    it("is kept with the request until 7 days after the release, and not after", async () => {
      jest.useFakeTimers({ now: Date.parse("2026-12-25T11:00:00.000Z") });
      await keptWithRelease();

      const released = (await firstValueFrom(service.kept$(EMAIL)))?.released;
      expect(released).toMatchObject({
        ...RELEASE,
        releasedAt: "2026-12-25T11:00:00.000Z",
        endsAt: "2027-01-01T11:00:00.000Z",
      });

      jest.setSystemTime(Date.parse("2027-01-01T10:59:00.000Z"));
      expect((await firstValueFrom(service.kept$(EMAIL)))?.released?.wrap).toBe(RELEASE.wrap);

      // Its end: the request can't finish any more, so nothing of it is given back.
      jest.setSystemTime(Date.parse("2027-01-01T11:00:00.000Z"));
      expect(await firstValueFrom(service.kept$(EMAIL))).toBeNull();
    });

    it("goes with the request when it's forgotten: canceled, ended, or finished", async () => {
      await keptWithRelease();

      await service.forget();

      expect(await kept()).toEqual({});
    });

    it("is swept out of storage when a recovery page opens, once its end has passed", async () => {
      jest.useFakeTimers({ now: Date.parse("2026-12-25T11:00:00.000Z") });
      await keptWithRelease();
      jest.setSystemTime(Date.parse("2027-01-02T00:00:00.000Z"));

      await service.sweep();

      expect(await kept()).toEqual({});
    });

    it("is swept out of storage that reads through the deserializer, as the web vault's does", async () => {
      // Local storage gives back what was saved, through the key's
      // deserializer: a read already leaves an ended release out, so the
      // sweep must write even then.
      const storage = new FakeStorageService();
      storage.internalUpdateValuesRequireDeserialization(true);
      const realState = new DefaultGlobalStateProvider(
        new StorageServiceProvider(storage, new FakeStorageService()),
        mock<LogService>(),
      );
      TestBed.resetTestingModule();
      TestBed.configureTestingModule({
        providers: [
          { provide: GlobalStateProvider, useValue: realState },
          { provide: EnvironmentService, useValue: { environment$ } },
          { provide: ApiService, useValue: api },
        ],
      });
      service = TestBed.inject(KeykeeperRecoveryService);
      jest.useFakeTimers({ now: Date.parse("2026-12-25T11:00:00.000Z") });
      await keptWithRelease();
      expect(JSON.stringify(storage.internalStore)).toContain(RELEASE.wrap);

      jest.setSystemTime(Date.parse("2027-01-02T00:00:00.000Z"));
      await service.sweep();

      expect(JSON.stringify(storage.internalStore)).not.toContain(RELEASE.wrap);
      expect(JSON.stringify(storage.internalStore)).not.toContain(RECOVERY_TOKEN);
    });
  });

  it("asks how the request stands with its id and token", async () => {
    service.begin(EMAIL, "code");
    await service.record({
      stage: "email",
      id: RECOVERY_ID,
      token: RECOVERY_TOKEN,
      kind: "code",
      emailTo: "",
      expiresAt: null,
    });
    api.send.mockResolvedValue({ id: RECOVERY_ID, kind: "code", stage: "waiting", message: null });

    const status = await service.status();

    expect(api.send).toHaveBeenCalledWith(
      "POST",
      `/keykeeper/recovery/requests/${RECOVERY_ID}/status`,
      { token: RECOVERY_TOKEN },
      false,
      true,
    );
    expect(status.stage).toBe("waiting");
  });

  it("asks GET /api/config whether the server sends email", async () => {
    api.send.mockResolvedValue({ keykeeper: { sendsEmail: false, newDeviceCheck: true } });

    expect(await service.sendsEmail()).toBe(false);
    expect(api.send).toHaveBeenCalledWith("GET", "/config", null, false, true);
  });
});

describe("keykeeperRecoveryWhen", () => {
  it("says the date and the time without seconds, in the locale and time zone", () => {
    const us = keykeeperRecoveryWhen("2026-12-18T10:41:59.123456Z", "en-US", "UTC");
    expect(us?.date).toBe("December 18");
    // ICU puts a narrow no-break space before "AM".
    expect(us?.time).toMatch(/^10:41\sAM$/);
    expect(keykeeperRecoveryWhen("2026-12-18T10:41:00.000000Z", "en-GB", "Europe/Berlin")).toEqual({
      date: "18 December",
      time: "11:41",
    });
  });

  it("is null without a date", () => {
    expect(keykeeperRecoveryWhen(null)).toBeNull();
    expect(keykeeperRecoveryWhen("soon")).toBeNull();
  });
});
