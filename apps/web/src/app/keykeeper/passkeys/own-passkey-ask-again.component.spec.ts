import { TestBed } from "@angular/core/testing";
import { mock } from "jest-mock-extended";
import { of } from "rxjs";

import { OrganizationService } from "@bitwarden/common/admin-console/abstractions/organization/organization.service.abstraction";
import { OrganizationUserStatusType } from "@bitwarden/common/admin-console/enums";
import { Organization } from "@bitwarden/common/admin-console/models/domain/organization";
import { mockAccountServiceWith } from "@bitwarden/common/spec";
import { UserId } from "@bitwarden/common/types/guid";
import { UserKey } from "@bitwarden/common/types/key";
import { ToastService } from "@bitwarden/components";
import { KeyService } from "@bitwarden/key-management";
// eslint-disable-next-line no-restricted-imports
import { EncryptService, EncString } from "@bitwarden/legacy-crypto";

import { confirmChangeStandIn, PROOF } from "../confirm-change/confirm-change.test-helper";

import { KeykeeperOwnPasskeyAskAgainComponent } from "./own-passkey-ask-again.component";
import { KeykeeperPasskeyAskAgainApiService } from "./passkey-ask-again-api.service";

type View = {
  error: () => string | null;
  orgWords: () => string[];
  form: {
    controls: {
      mode: { value: string; setValue(v: string): void };
      sites: { value: string; setValue(v: string): void };
    };
  };
  save(): Promise<void>;
};

// Keykeeper: a person's own "Ask again before signing in with a passkey" (DESIGN.md, "Asking again
// before a passkey sign-in (D38)"): their sites decrypted to show, encrypted to send, and each
// organization that asks for more named.
describe("KeykeeperOwnPasskeyAskAgainComponent", () => {
  afterEach(() => jest.restoreAllMocks());

  async function setUp() {
    const api = mock<KeykeeperPasskeyAskAgainApiService>();
    api.getOwn.mockResolvedValue({ mode: "chosenSites", encryptedSites: "2.old|sites|here" });
    const organizationService = mock<OrganizationService>();
    organizationService.organizations$.mockReturnValue(
      of([
        {
          id: "acme",
          name: "Acme Dental",
          status: OrganizationUserStatusType.Confirmed,
          enabled: true,
          keykeeperPasskeyAskAgain: { mode: "everySite", sites: [] },
        } as Organization,
      ]),
    );
    const keyService = mock<KeyService>();
    keyService.userKey$.mockReturnValue(of({} as UserKey));
    const encryptService = mock<EncryptService>();
    encryptService.decryptString.mockResolvedValue(JSON.stringify(["bank.test", "mail.test"]));
    encryptService.encryptString.mockResolvedValue({
      encryptedString: "2.new|sites|here",
    } as EncString);
    const toastService = mock<ToastService>();
    const prompt = confirmChangeStandIn();
    const page = TestBed.runInInjectionContext(
      () =>
        new KeykeeperOwnPasskeyAskAgainComponent(
          api,
          mockAccountServiceWith("ana" as UserId),
          organizationService,
          keyService,
          encryptService,
          prompt.service,
          toastService,
        ),
    );
    // Its first read: the person's setting, then their organizations'.
    await new Promise((done) => setTimeout(done, 0));
    return { page: page as unknown as View, api, encryptService, toastService, prompt };
  }

  it("shows the person's sites, decrypted, and each organization that asks for more", async () => {
    const { page, encryptService } = await setUp();
    expect(encryptService.decryptString).toHaveBeenCalledWith(
      expect.objectContaining({ encryptedString: "2.old|sites|here" }),
      expect.anything(),
    );
    expect(page.form.controls.mode.value).toBe("chosenSites");
    expect(page.form.controls.sites.value).toBe("bank.test\nmail.test");
    expect(page.orgWords()).toEqual(["Acme Dental asks on every site."]);
  });

  it("encrypts the checked sites with the account's key and sends them with the master password", async () => {
    const { page, api, encryptService, toastService, prompt } = await setUp();
    prompt.confirms();
    api.setOwn.mockResolvedValue({ mode: "chosenSites", encryptedSites: "2.new|sites|here" });
    page.form.controls.sites.setValue("Bank.test\nhttps://login.mail.test/x");
    await page.save();
    expect(encryptService.encryptString).toHaveBeenCalledWith(
      JSON.stringify(["bank.test", "login.mail.test"]),
      expect.anything(),
    );
    expect(prompt.open.mock.calls[0][1].bodyText).toBe("keykeeperConfirmOwnPasskeyAskAgain");
    expect(api.setOwn).toHaveBeenCalledWith("chosenSites", "2.new|sites|here", PROOF);
    expect(toastService.showToast).toHaveBeenCalledWith(
      expect.objectContaining({
        variant: "success",
        message:
          "Saved. You'll confirm it's you before signing in with a passkey on the sites you chose.",
      }),
    );
  });

  it("sends no sites for every site, and nothing at all for a line that isn't a site", async () => {
    const { page, api, encryptService, prompt } = await setUp();
    page.form.controls.sites.setValue("not a site");
    await page.save();
    expect(page.error()).toBe("Line 1 isn't a site, such as example.com.");
    expect(api.setOwn).not.toHaveBeenCalled();

    prompt.confirms();
    api.setOwn.mockResolvedValue({ mode: "everySite", encryptedSites: null });
    page.form.controls.mode.setValue("everySite");
    await page.save();
    expect(page.error()).toBeNull();
    expect(encryptService.encryptString).not.toHaveBeenCalled();
    expect(api.setOwn).toHaveBeenCalledWith("everySite", null, PROOF);
  });
});
