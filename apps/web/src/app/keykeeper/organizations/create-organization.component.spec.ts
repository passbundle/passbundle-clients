import { FormBuilder } from "@angular/forms";
import { Router } from "@angular/router";
import { mock, MockProxy } from "jest-mock-extended";

import { KeykeeperWayBackService } from "@bitwarden/angular/auth/keykeeper/way-back/way-back.service";
import { DialogService, ToastService } from "@bitwarden/components";

import { KeykeeperMspApiService } from "../msp/msp-api.service";
import { KeykeeperTwoStepDetour } from "../two-step-setup/two-step-detour";

import { KeykeeperCreateOrganizationComponent } from "./create-organization.component";

// Keykeeper: "New organization" tells the server what an organization is for.
// "A family or a group" sends `family`, which the server remembers, so the
// organization has the family invite link on any server, including one that
// doesn't enforce plans (DESIGN.md, "A family's invite link", "Made as a
// family").

describe("New organization", () => {
  let api: MockProxy<KeykeeperMspApiService>;
  let router: MockProxy<Router>;
  let detour: MockProxy<KeykeeperTwoStepDetour>;
  let dialogs: MockProxy<DialogService>;
  let wayBack: MockProxy<KeykeeperWayBackService>;
  let page: any;

  beforeEach(() => {
    api = mock<KeykeeperMspApiService>();
    api.createOrganization.mockResolvedValue("new-org-id");
    api.hasQualifyingTwoStep.mockResolvedValue(true);
    router = mock<Router>();
    router.navigate.mockResolvedValue(true);
    detour = mock<KeykeeperTwoStepDetour>();
    detour.take.mockReturnValue(null);
    dialogs = mock<DialogService>();
    wayBack = mock<KeykeeperWayBackService>();
    wayBack.load.mockResolvedValue(null);
    page = new KeykeeperCreateOrganizationComponent(
      new FormBuilder(),
      api,
      router,
      mock<ToastService>(),
      dialogs,
      detour,
      wayBack,
    );
  });

  it("sends family for a family or a group, with no two-step login asked first", async () => {
    page.form.setValue({ name: " Okafor family ", preset: "family" });

    await page.submit();

    expect(api.createOrganization).toHaveBeenCalledWith("Okafor family", "family");
    expect(api.hasQualifyingTwoStep).not.toHaveBeenCalled();
    expect(router.navigate).toHaveBeenCalledWith(["/organizations", "new-org-id", "members"]);
  });

  it("sends business for a business, once two-step login is there", async () => {
    page.form.setValue({ name: "Cedar Builders", preset: "business" });

    await page.submit();

    expect(api.hasQualifyingTwoStep).toHaveBeenCalled();
    expect(api.createOrganization).toHaveBeenCalledWith("Cedar Builders", "business");
  });

  it("starts on a business", () => {
    expect(page.form.controls.preset.value).toBe("business");
  });

  it("brings back a family left to set up two-step login as a family", async () => {
    detour.take.mockReturnValue({
      path: "/create-organization",
      label: "New organization",
      name: "Okafor family",
      preset: "family",
    });

    await page.ngOnInit();

    expect(page.form.getRawValue()).toEqual({ name: "Okafor family", preset: "family" });
  });

  it.each([
    [{ none: true, remind: true }, "none", true],
    // "No thanks" on the vault page doesn't make this page's promise cover them.
    [{ none: true, remind: false }, "none", true],
    [{ none: false, remind: false }, "there", false],
    // The server didn't say, and the page still promises account recovery.
    [null, "unknown", true],
  ])("knows whether its maker has a way back (%j)", async (found, is, says) => {
    wayBack.load.mockResolvedValue(
      found && { byOrganization: false, waitingFor: null, onlyOwnerOf: [], ...found },
    );
    expect(page.saysNoWayBack()).toBe(false);
    await page.ngOnInit();
    expect(page.wayBackIs()).toBe(is);
    expect(page.saysNoWayBack()).toBe(says);
  });

  it("leaves to make a recovery code, keeping the form", async () => {
    page.form.setValue({ name: "Harbor Print Co", preset: "business" });
    await page.makeRecoveryCode();
    expect(detour.start).toHaveBeenCalledWith({
      path: "/create-organization",
      label: "New organization",
      name: "Harbor Print Co",
      preset: "business",
      recoveryCode: true,
    });
  });
});
