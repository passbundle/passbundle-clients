import { TestBed } from "@angular/core/testing";
import { mock } from "jest-mock-extended";

import { ToastService } from "@bitwarden/components";

import { confirmChangeStandIn, PROOF } from "../confirm-change/confirm-change.test-helper";
import {
  KeykeeperPasskeyAskAgainApiService,
  OrgPasskeyAskAgainView,
} from "../passkeys/passkey-ask-again-api.service";

import { KeykeeperPasskeyAskAgainSettingComponent } from "./passkey-ask-again-setting.component";

const ORG = "11111111-2222-3333-4444-555555555555";

function setUp() {
  const api = mock<KeykeeperPasskeyAskAgainApiService>();
  api.getOrg.mockReturnValue(new Promise(() => {}));
  const toastService = mock<ToastService>();
  const prompt = confirmChangeStandIn();
  const card = TestBed.runInInjectionContext(
    () => new KeykeeperPasskeyAskAgainSettingComponent(api, prompt.service, toastService),
  );
  // The organization the card is for, as its page gives it.
  (card as unknown as { organizationId: () => string }).organizationId = () => ORG;
  return { card, api, toastService, prompt };
}

type View = {
  setting: () => OrgPasskeyAskAgainView | null;
  error: () => string | null;
  form: {
    disabled: boolean;
    controls: {
      mode: { value: string; setValue(v: string): void };
      sites: { value: string; setValue(v: string): void };
    };
  };
  show(s: OrgPasskeyAskAgainView): void;
  save(): Promise<void>;
};
const view = (card: KeykeeperPasskeyAskAgainSettingComponent) => card as unknown as View;

const off: OrgPasskeyAskAgainView = { mode: "off", sites: [], msp: null, requiredByMsp: false };

// Keykeeper: an organization's "Ask again before a passkey sign-in" (DESIGN.md, "Asking again
// before a passkey sign-in (D38)").
describe("KeykeeperPasskeyAskAgainSettingComponent", () => {
  afterEach(() => jest.restoreAllMocks());

  it("shows the organization's sites one per line, and saves checked sites with the master password", async () => {
    const { card, api, toastService, prompt } = setUp();
    const c = view(card);
    c.show({ ...off, mode: "chosenSites", sites: ["bank.test", "mail.test"] });
    expect(c.form.controls.mode.value).toBe("chosenSites");
    expect(c.form.controls.sites.value).toBe("bank.test\nmail.test");

    prompt.confirms();
    api.setOrg.mockResolvedValue({ ...off, mode: "chosenSites", sites: ["bank.test"] });
    c.form.controls.sites.setValue("https://Bank.test/login\n\n");
    await c.save();
    expect(prompt.open).toHaveBeenCalledTimes(1);
    expect(prompt.open.mock.calls[0][1].bodyText).toBe("keykeeperConfirmOrgPasskeyAskAgain");
    expect(api.setOrg).toHaveBeenCalledWith(ORG, "chosenSites", ["bank.test"], PROOF);
    expect(c.setting()?.sites).toEqual(["bank.test"]);
    expect(toastService.showToast).toHaveBeenCalledWith(
      expect.objectContaining({
        variant: "success",
        message:
          "Saved. This organization's people confirm it's them before signing in with a passkey on the sites you chose.",
      }),
    );
  });

  it("says which line isn't a site, and sends nothing", async () => {
    const { card, api, prompt } = setUp();
    const c = view(card);
    c.show(off);
    c.form.controls.mode.setValue("chosenSites");
    c.form.controls.sites.setValue("bank.test\nnot a site");
    await c.save();
    expect(c.error()).toBe("Line 2 isn't a site, such as example.com.");
    expect(prompt.open).not.toHaveBeenCalled();
    expect(api.setOrg).not.toHaveBeenCalled();
  });

  it("changes nothing when the person cancels the master password", async () => {
    const { card, api, toastService, prompt } = setUp();
    const c = view(card);
    c.show(off);
    prompt.cancels();
    c.form.controls.mode.setValue("everySite");
    await c.save();
    expect(api.setOrg).not.toHaveBeenCalled();
    expect(toastService.showToast).not.toHaveBeenCalled();
    expect(c.setting()?.mode).toBe("off");
  });

  it("locks the choice while the MSP requires its setting for every client", () => {
    const { card } = setUp();
    const c = view(card);
    const msp = { id: "msp", name: "Northwind IT" };
    c.show({ ...off, mode: "everySite", msp, requiredByMsp: true });
    expect(c.form.disabled).toBe(true);
    c.show({ ...off, mode: "everySite", msp, requiredByMsp: false });
    expect(c.form.disabled).toBe(false);
  });
});
