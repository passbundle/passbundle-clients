import { mock } from "jest-mock-extended";
import { BehaviorSubject, of } from "rxjs";

import { OrganizationService } from "@bitwarden/common/admin-console/abstractions/organization/organization.service.abstraction";
import { OrganizationUserStatusType } from "@bitwarden/common/admin-console/enums";
import {
  KEYKEEPER_OWN_PASSKEY_ASK_AGAIN,
  OwnPasskeyAskAgain,
  PasskeyAskAgain,
} from "@bitwarden/common/admin-console/keykeeper/passkey-ask-again";
import { Organization } from "@bitwarden/common/admin-console/models/domain/organization";
import { FakeStateProvider, mockAccountServiceWith } from "@bitwarden/common/spec";
import { UserId } from "@bitwarden/common/types/guid";
import { UserKey } from "@bitwarden/common/types/key";
import { KeyService } from "@bitwarden/key-management";
// eslint-disable-next-line no-restricted-imports
import { EncryptService } from "@bitwarden/legacy-crypto";

import { passkeyAskAgain } from "./passkey-ask-again";

// Keykeeper: what the extension asks before a passkey sign-in (DESIGN.md, "Asking again before a
// passkey sign-in (D38)"): the person's own setting, their sites decrypted with their account's
// key, and their organizations'.
describe("passkeyAskAgain", () => {
  const userId = "ana" as UserId;
  let state: FakeStateProvider;
  let orgs: BehaviorSubject<Organization[]>;
  let keyService: ReturnType<typeof mock<KeyService>>;
  let encryptService: ReturnType<typeof mock<EncryptService>>;
  let asks: (userId: UserId, rpId: string) => Promise<boolean>;

  const org = (setting: PasskeyAskAgain, status = OrganizationUserStatusType.Confirmed) =>
    ({
      id: "acme",
      name: "Acme Dental",
      status,
      enabled: true,
      keykeeperPasskeyAskAgain: setting,
    }) as Organization;

  const own = (setting: OwnPasskeyAskAgain) =>
    state.setUserState(KEYKEEPER_OWN_PASSKEY_ASK_AGAIN, setting, userId);

  beforeEach(() => {
    state = new FakeStateProvider(mockAccountServiceWith(userId));
    orgs = new BehaviorSubject<Organization[]>([]);
    const organizationService = mock<OrganizationService>();
    organizationService.organizations$.mockReturnValue(orgs);
    keyService = mock<KeyService>();
    keyService.userKey$.mockReturnValue(of({} as UserKey));
    encryptService = mock<EncryptService>();
    encryptService.decryptString.mockResolvedValue(JSON.stringify(["bank.test"]));
    asks = passkeyAskAgain(state, organizationService, keyService, encryptService);
  });

  it("asks nothing where nobody set it, as before", async () => {
    expect(await asks(userId, "bank.test")).toBe(false);
  });

  it("asks on every site where the person said so", async () => {
    await own({ mode: "everySite", encryptedSites: null });
    expect(await asks(userId, "mail.test")).toBe(true);
    expect(encryptService.decryptString).not.toHaveBeenCalled();
  });

  it("asks on the person's chosen sites, decrypted with their account's key, and nowhere else", async () => {
    await own({ mode: "chosenSites", encryptedSites: "2.a|b|c" });
    expect(await asks(userId, "login.bank.test")).toBe(true);
    expect(await asks(userId, "mail.test")).toBe(false);
    expect(keyService.userKey$).toHaveBeenCalledWith(userId);
  });

  it("asks on every site where the person's sites can't be decrypted", async () => {
    await own({ mode: "chosenSites", encryptedSites: "2.a|b|c" });
    encryptService.decryptString.mockRejectedValue(new Error("not this key"));
    expect(await asks(userId, "mail.test")).toBe(true);
  });

  it("asks where an organization they're a confirmed member of says so, and not for an invitation", async () => {
    orgs.next([org({ mode: "chosenSites", sites: ["mail.test"] })]);
    expect(await asks(userId, "mail.test")).toBe(true);
    expect(await asks(userId, "bank.test")).toBe(false);
    orgs.next([org({ mode: "everySite", sites: [] }, OrganizationUserStatusType.Invited)]);
    expect(await asks(userId, "mail.test")).toBe(false);
  });
});
