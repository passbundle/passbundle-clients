import { FormBuilder } from "@angular/forms";
import { Router } from "@angular/router";
import { mock, MockProxy } from "jest-mock-extended";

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
    page = new KeykeeperCreateOrganizationComponent(
      new FormBuilder(),
      api,
      router,
      mock<ToastService>(),
      dialogs,
      detour,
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
});
