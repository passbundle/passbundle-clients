import { TestBed } from "@angular/core/testing";

import { MasterPasswordPolicyOptions } from "@bitwarden/common/admin-console/models/domain/master-password-policy-options";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";

import { PasswordCalloutComponent } from "./password-callout.component";

describe("PasswordCalloutComponent", () => {
  /** What the callout lists for a policy with this minimum length. */
  async function listed(minLength: number) {
    await TestBed.configureTestingModule({
      imports: [PasswordCalloutComponent],
      providers: [
        {
          provide: I18nService,
          useValue: { t: (key: string, ...values: string[]) => [key, ...values].join(" ").trim() },
        },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(PasswordCalloutComponent);
    fixture.componentRef.setInput(
      "policy",
      Object.assign(new MasterPasswordPolicyOptions(), { minLength }),
    );
    fixture.detectChanges();
    return [...fixture.nativeElement.querySelectorAll("li")].map((li) => li.textContent.trim());
  }

  // Keykeeper: the master password rules take nothing under 15 characters.
  it("lists the length that's really taken, not a policy's below the rules' own", async () => {
    expect(await listed(12)).toEqual(["policyInEffectMinLength 15"]);
  });

  it("lists a policy's longer length", async () => {
    expect(await listed(20)).toEqual(["policyInEffectMinLength 20"]);
  });

  it("lists no length for a policy that asks for none", async () => {
    expect(await listed(0)).toEqual([]);
  });
});
