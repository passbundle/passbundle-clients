import { ComponentFixture, TestBed } from "@angular/core/testing";
import { mock } from "jest-mock-extended";
import { firstValueFrom, of } from "rxjs";

import { OrganizationService } from "@bitwarden/common/admin-console/abstractions/organization/organization.service.abstraction";
import { PolicyApiServiceAbstraction } from "@bitwarden/common/admin-console/abstractions/policy/policy-api.service.abstraction";
import { Organization } from "@bitwarden/common/admin-console/models/domain/organization";
import { PolicyStatusResponse } from "@bitwarden/common/admin-console/models/response/policy-status.response";
import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { ErrorResponse } from "@bitwarden/common/models/response/error.response";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { mockAccountServiceWith } from "@bitwarden/common/spec";
import { OrganizationId, UserId } from "@bitwarden/common/types/guid";
import { OrgKey } from "@bitwarden/common/types/key";
import { KeyService } from "@bitwarden/key-management";

import * as brandMessages from "../../../../../../../../brand/messages.en.json";
import { ossPolicyEditRegister } from "../policy-edit-register";

import {
  KEYKEEPER_STRICT_POLICY,
  KeykeeperStrictPolicy,
  KeykeeperStrictPolicyComponent,
  strictPolicyData,
} from "./keykeeper-strict-policy.component";

const MESSAGES = brandMessages as unknown as Record<string, { message: string }>;
const translate = (key: string) => MESSAGES[key]?.message ?? (key === "turnOn" ? "Turn on" : key);

const ORG_ID = "org-1" as OrganizationId;

const response = (enabled: boolean, data: object | null) =>
  new PolicyStatusResponse({
    OrganizationId: ORG_ID,
    Type: KEYKEEPER_STRICT_POLICY,
    Enabled: enabled,
    Data: data,
  });

function organization(usePolicies: boolean): Organization {
  const org = new Organization();
  org.id = ORG_ID;
  org.usePolicies = usePolicies;
  return org;
}

describe("KeykeeperStrictPolicy", () => {
  it("is our policy type 1005, Strict, in the admin console's register", () => {
    const policy = new KeykeeperStrictPolicy();
    expect(policy.type).toBe(1005);
    expect(MESSAGES[policy.name].message).toBe("Strict: no way back for members");
    expect(MESSAGES[policy.description].message).toBe(
      "Decide whether your members can turn Strict on. With Strict, nobody can get a member back into their account if they forget their master password, except your organization's own account recovery.",
    );
    expect(policy.component).toBe(KeykeeperStrictPolicyComponent);
    expect(ossPolicyEditRegister.some((p) => p instanceof KeykeeperStrictPolicy)).toBe(true);
  });

  it("shows only where the plan has policies, so never for a family", async () => {
    const policy = new KeykeeperStrictPolicy();
    await expect(firstValueFrom(policy.display$(organization(true)))).resolves.toBe(true);
    await expect(firstValueFrom(policy.display$(organization(false)))).resolves.toBe(false);
  });

  it("sends each choice as the server takes it, and none while members choose", () => {
    expect(strictPolicyData(true, "on")).toEqual({ strict: "on" });
    expect(strictPolicyData(true, "off")).toEqual({ strict: "off" });
    expect(strictPolicyData(false, "on")).toBeNull();
    expect(strictPolicyData(false, null)).toBeNull();
    // On without a choice: the server says to choose, in its words.
    expect(strictPolicyData(true, null)).toBeNull();
  });
});

describe("KeykeeperStrictPolicyComponent", () => {
  let fixture: ComponentFixture<KeykeeperStrictPolicyComponent>;
  let component: KeykeeperStrictPolicyComponent;
  let policyApiService: { putPolicy: jest.Mock };

  const el = () => fixture.nativeElement as HTMLElement;
  const choice = () => el().querySelector('[data-testid="strict-policy-choice"]');

  beforeEach(async () => {
    policyApiService = { putPolicy: jest.fn(async () => {}) };
    const organizationService = mock<OrganizationService>();
    organizationService.organizations$.mockReturnValue(of([]));
    const keyService = mock<KeyService>();
    keyService.orgKeys$.mockReturnValue(of({ [ORG_ID]: {} as OrgKey }));
    await TestBed.configureTestingModule({
      imports: [KeykeeperStrictPolicyComponent],
      providers: [
        { provide: I18nService, useValue: { t: translate } },
        { provide: OrganizationService, useValue: organizationService },
        { provide: AccountService, useValue: mockAccountServiceWith("user1" as UserId) },
        { provide: KeyService, useValue: keyService },
        { provide: PolicyApiServiceAbstraction, useValue: policyApiService },
      ],
    }).compileComponents();
  });

  afterEach(() => TestBed.resetTestingModule());

  function open(enabled: boolean, data: object | null) {
    fixture = TestBed.createComponent(KeykeeperStrictPolicyComponent);
    component = fixture.componentInstance;
    fixture.componentRef.setInput("policyResponse", response(enabled, data));
    fixture.componentRef.setInput("policy", new KeykeeperStrictPolicy());
    fixture.componentRef.setInput("organizationId", ORG_ID);
    fixture.detectChanges();
  }

  it("offers On and Off for every member only while it's on, with what Off does", () => {
    open(false, null);
    expect(el().textContent).toContain("While this is off, members choose.");
    expect(choice()).toBeNull();

    el().querySelector<HTMLInputElement>('[data-testid="strict-policy-enabled"]')!.click();
    fixture.detectChanges();
    expect(component.enabled.value).toBe(true);
    expect(choice()?.textContent).toContain("On for every member");
    expect(choice()?.textContent).toContain("Off for every member");
    expect(choice()?.textContent).toContain(
      "Members who have Strict on are told, and it turns off after 7 days.",
    );
  });

  it.each(["on", "off"] as const)(
    "reads %s back, and saves it through upstream's route as the server takes it",
    async (strict) => {
      open(true, { strict });
      expect(component.data.controls.strict.value).toBe(strict);

      await component["savePolicy"]();

      expect(policyApiService.putPolicy).toHaveBeenCalledWith(ORG_ID, 1005, {
        policy: { enabled: true, data: { strict } },
        metadata: null,
      });
    },
  );

  it("saves it off as members choose, with no data", async () => {
    open(true, { strict: "on" });
    component.enabled.setValue(false);

    await component["savePolicy"]();

    expect(policyApiService.putPolicy).toHaveBeenCalledWith(ORG_ID, 1005, {
      policy: { enabled: false, data: null },
      metadata: null,
    });
  });

  it("reads data it doesn't know as no choice yet, and passes on the server's refusal in its words", async () => {
    open(true, { strict: "sometimes" });
    expect(component.data.controls.strict.value).toBeNull();
    const said = "Choose whether Strict is on or off for your members";
    policyApiService.putPolicy.mockRejectedValue(new ErrorResponse({ message: said }, 400));

    // The policy drawer shows the error's message as it is.
    await expect(component["savePolicy"]()).rejects.toMatchObject({ message: said });
    expect(policyApiService.putPolicy).toHaveBeenCalledWith(ORG_ID, 1005, {
      policy: { enabled: true, data: null },
      metadata: null,
    });
  });
});
