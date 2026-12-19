import { mock } from "jest-mock-extended";
import { firstValueFrom } from "rxjs";

import { FakeGlobalStateProvider } from "@bitwarden/common/spec";
import { UserId } from "@bitwarden/common/types/guid";
import {
  KeykeeperWorkPersonalAccounts,
  WorkPersonalAccount,
} from "@bitwarden/common/vault/keykeeper/work-personal-accounts";

import { KeykeeperWorkPersonalNudges, NUDGE_NO_SITES } from "./work-personal-nudge";

const WORK = "work-user" as UserId;
const HOME = "home-user" as UserId;

const work: WorkPersonalAccount = {
  userId: WORK,
  email: "ana@harbor-dental.example",
  kind: "work",
  unlocked: true,
};
const home: WorkPersonalAccount = {
  userId: HOME,
  email: "ana.lopez@gmail.com",
  kind: "personal",
  unlocked: true,
};

// DESIGN.md, "Work and personal", "Nudges both ways".
describe("the save prompt's offer to save in the other account", () => {
  let accounts: ReturnType<typeof mock<KeykeeperWorkPersonalAccounts>>;
  let state: FakeGlobalStateProvider;
  let sut: KeykeeperWorkPersonalNudges;

  beforeEach(() => {
    accounts = mock<KeykeeperWorkPersonalAccounts>();
    accounts.accounts.mockResolvedValue([work, home]);
    accounts.workSide.mockResolvedValue({
      orgDomains: ["harbor-dental.example"],
      workSites: [],
      sharedWebsites: [],
      email: work.email,
      usernames: [],
    });
    accounts.personalSide.mockResolvedValue({ email: home.email, usernames: [] });
    state = new FakeGlobalStateProvider();
    sut = new KeykeeperWorkPersonalNudges(accounts, state);
  });

  it("offers Work for a login that looks like work, saved into the personal account", async () => {
    await expect(
      sut.offer(HOME, {
        username: "ana@harbor-dental.example",
        uri: "https://www.shop.example.test/",
      }),
    ).resolves.toEqual({ to: "work", account: work, site: "shop.example.test" });
    expect(accounts.workSide).toHaveBeenCalledWith(WORK);
    expect(accounts.personalSide).toHaveBeenCalledWith(HOME);
  });

  it("offers Personal for a login that looks personal, saved into the work account", async () => {
    await expect(
      sut.offer(WORK, { username: "ana.lopez@gmail.com", uri: "https://netflix.example.test/" }),
    ).resolves.toEqual({ to: "personal", account: home, site: "netflix.example.test" });
  });

  it("offers nothing for a login that already looks like it belongs where it's going, or unsure", async () => {
    await expect(
      sut.offer(WORK, { username: "ana@harbor-dental.example", uri: "https://shop.example.test/" }),
    ).resolves.toBeNull();
    await expect(
      sut.offer(WORK, { username: "ana", uri: "https://forum.example.test/" }),
    ).resolves.toBeNull();
  });

  it("offers nothing without both accounts, or while the other one is locked", async () => {
    accounts.accounts.mockResolvedValue([work]);
    await expect(
      sut.offer(WORK, { username: "ana.lopez@gmail.com", uri: "https://netflix.example.test/" }),
    ).resolves.toBeNull();
    accounts.accounts.mockResolvedValue([work, { ...home, unlocked: false }]);
    await expect(
      sut.offer(WORK, { username: "ana.lopez@gmail.com", uri: "https://netflix.example.test/" }),
    ).resolves.toBeNull();
    accounts.accounts.mockResolvedValue([home, { ...home, userId: "other" as UserId }]);
    await expect(
      sut.offer(HOME, { username: "ana@harbor-dental.example", uri: "https://shop.example.test/" }),
    ).resolves.toBeNull();
  });

  it("remembers No for the site on this device, either way, and asks nothing about it", async () => {
    await sut.rememberNo("netflix.example.test");
    await expect(firstValueFrom(state.getFake(NUDGE_NO_SITES).state$)).resolves.toEqual([
      "netflix.example.test",
    ]);
    accounts.accounts.mockClear();
    await expect(
      sut.offer(WORK, {
        username: "ana.lopez@gmail.com",
        uri: "https://www.netflix.example.test/",
      }),
    ).resolves.toBeNull();
    expect(accounts.accounts).not.toHaveBeenCalled();
    // Another site still offers.
    await expect(
      sut.offer(WORK, { username: "ana.lopez@gmail.com", uri: "https://music.example.test/" }),
    ).resolves.not.toBeNull();
  });

  it("offers nothing for a login with no website", async () => {
    await expect(sut.offer(WORK, { username: "ana.lopez@gmail.com", uri: "" })).resolves.toBeNull();
  });
});
