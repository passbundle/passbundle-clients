import { TestBed } from "@angular/core/testing";
import { mock } from "jest-mock-extended";
import { of } from "rxjs";

import { OrganizationService } from "@bitwarden/common/admin-console/abstractions/organization/organization.service.abstraction";
import { Organization } from "@bitwarden/common/admin-console/models/domain/organization";
import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { ToastService } from "@bitwarden/components";

import { KeykeeperMspApiService } from "../msp/msp-api.service";

import { KeykeeperWorkSitesSettingComponent } from "./work-sites-setting.component";

const ORG = "11111111-2222-3333-4444-555555555555";

function setUp() {
  const api = mock<KeykeeperMspApiService>();
  const toastService = mock<ToastService>();
  const organizationService = mock<OrganizationService>();
  organizationService.organizations$.mockReturnValue(
    of([Object.assign(new Organization(), { id: ORG, name: "Harbor Dental" })]),
  );
  const accountService = mock<AccountService>();
  (accountService as any).activeAccount$ = of({ id: "user-1" });
  const card = TestBed.runInInjectionContext(
    () =>
      new KeykeeperWorkSitesSettingComponent(
        api,
        toastService,
        organizationService,
        accountService,
      ),
  );
  (card as unknown as { organizationId: () => string }).organizationId = () => ORG;
  return { card, api, toastService };
}

const view = (card: KeykeeperWorkSitesSettingComponent) =>
  card as unknown as {
    shown: () => boolean;
    form: { controls: { sites: { value: string; setValue(v: string): void } } };
    show(sites: string[]): void;
    save(): Promise<void>;
  };

// DESIGN.md, "Work and personal", "Work sites".
describe("KeykeeperWorkSitesSettingComponent", () => {
  it("shows the organization's work sites, one per line, and saves them as the server keeps them", async () => {
    const { card, api, toastService } = setUp();
    const c = view(card);
    c.show(["intuit.com"]);
    expect(c.shown()).toBe(true);
    expect(c.form.controls.sites.value).toBe("intuit.com");
    api.setOrgWorkSites.mockResolvedValue(["intuit.com", "dentalsupply.example"]);
    c.form.controls.sites.setValue("Intuit.com\ndentalsupply.example.\n");
    await c.save();
    expect(api.setOrgWorkSites).toHaveBeenCalledWith(ORG, ["intuit.com", "dentalsupply.example"]);
    expect(c.form.controls.sites.value).toBe("intuit.com\ndentalsupply.example");
    expect(toastService.showToast).toHaveBeenCalledWith(
      expect.objectContaining({ variant: "success", message: "Saved." }),
    );
  });

  it("says which line isn't a domain, and sends nothing", async () => {
    const { card, api, toastService } = setUp();
    const c = view(card);
    c.show([]);
    c.form.controls.sites.setValue("https://intuit.com/login");
    await c.save();
    expect(api.setOrgWorkSites).not.toHaveBeenCalled();
    expect(toastService.showToast).toHaveBeenCalledWith({
      variant: "error",
      message: "https://intuit.com/login isn't a website's domain, like example.com.",
    });
  });

  it("says what went wrong when the server refuses", async () => {
    const { card, api, toastService } = setUp();
    const c = view(card);
    c.show(["intuit.com"]);
    api.setOrgWorkSites.mockRejectedValue(new Error("At most 50 work sites."));
    await c.save();
    expect(toastService.showToast).toHaveBeenCalledWith(
      expect.objectContaining({ variant: "error" }),
    );
  });
});
