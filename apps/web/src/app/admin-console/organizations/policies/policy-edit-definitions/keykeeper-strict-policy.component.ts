// Keykeeper: "Strict: no way back for members", an organization policy of
// ours in the admin console's Policies (DESIGN.md, "Strict: no way back
// (D54)", "Businesses"). Off, members choose for themselves. On, the owners
// and admins pick one: "On for every member" (`{ "strict": "on" }`), which
// turns Strict on at once and keeps it on, or "Off for every member"
// (`{ "strict": "off" }`), which turns it off after the same 7 days, with the
// notices, and keeps it off. Owners, admins, and members who haven't accepted
// aren't covered; the server decides who is. It shows only where the plan has
// policies, as every other policy does (a family has none). The server refuses
// it on without one of the two, in its words, which the policy drawer shows.

import { ChangeDetectionStrategy, Component } from "@angular/core";
import { toSignal } from "@angular/core/rxjs-interop";
import { FormControl, FormGroup } from "@angular/forms";
import { Observable, of } from "rxjs";

import { PolicyType } from "@bitwarden/common/admin-console/enums";
import { Organization } from "@bitwarden/common/admin-console/models/domain/organization";

import { hasCompanyFeatures } from "../../../../keykeeper/plan/company-features";
import { SharedModule } from "../../../../shared";
import { BasePolicyEditComponent, BasePolicyEditDefinition } from "../base-policy-edit.component";
import { PolicyCategory } from "../pipes/policy-category";

/** The policy's type number on the server (`OrgPolicyType::Strict`). Not an upstream policy. */
export const KEYKEEPER_STRICT_POLICY = 1005;

/** What the policy, on, does to every member it covers. */
export type KeykeeperStrictPolicyChoice = "on" | "off";

/**
 * The policy's data as the server takes it: `{ strict: "on" }` or
 * `{ strict: "off" }` while it's on, and none while it's off (members choose).
 * On without a choice sends none too, and the server says to choose.
 */
export function strictPolicyData(
  enabled: boolean,
  choice: KeykeeperStrictPolicyChoice | null,
): { strict: KeykeeperStrictPolicyChoice } | null {
  if (!enabled) {
    return null;
  }
  return choice === "on" || choice === "off" ? { strict: choice } : null;
}

/** The choice a saved policy's data holds, or null. */
export function strictPolicyChoice(data: unknown): KeykeeperStrictPolicyChoice | null {
  const strict = (data as { strict?: unknown } | null | undefined)?.strict;
  return strict === "on" || strict === "off" ? strict : null;
}

export class KeykeeperStrictPolicy extends BasePolicyEditDefinition {
  name = "keykeeperStrictPolicyTitle";
  description = "keykeeperStrictPolicyDesc";
  type = KEYKEEPER_STRICT_POLICY as PolicyType;
  category = PolicyCategory.Authentication;
  // Right after account recovery administration, which it leaves as it is.
  priority = 25;
  component = KeykeeperStrictPolicyComponent;

  /** Only where the plan has policies: a family has none. */
  override display$(organization: Organization): Observable<boolean> {
    return of(hasCompanyFeatures(organization));
  }
}

@Component({
  selector: "app-keykeeper-strict-policy-edit",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [SharedModule],
  template: `
    <bit-form-control>
      <input
        type="checkbox"
        bitCheckbox
        [formControl]="enabled"
        id="keykeeperStrictPolicyEnabled"
        data-testid="strict-policy-enabled"
      />
      <bit-label>{{ "turnOn" | i18n }}</bit-label>
      <bit-hint>{{ "keykeeperStrictPolicyMembersChoose" | i18n }}</bit-hint>
    </bit-form-control>

    @if (on()) {
      <ng-container [formGroup]="data">
        <bit-radio-group
          formControlName="strict"
          [block]="true"
          class="tw-block"
          data-testid="strict-policy-choice"
        >
          <bit-label>{{ "keykeeperStrictPolicyChoiceLabel" | i18n }}</bit-label>
          <bit-radio-button value="on" id="keykeeperStrictPolicyOn">
            <bit-label>{{ "keykeeperStrictPolicyOn" | i18n }}</bit-label>
          </bit-radio-button>
          <bit-radio-button value="off" id="keykeeperStrictPolicyOff">
            <bit-label>{{ "keykeeperStrictPolicyOff" | i18n }}</bit-label>
            <bit-hint>{{ "keykeeperStrictPolicyOffHint" | i18n }}</bit-hint>
          </bit-radio-button>
        </bit-radio-group>
      </ng-container>
    }
  `,
})
export class KeykeeperStrictPolicyComponent extends BasePolicyEditComponent {
  override readonly data = new FormGroup({
    strict: new FormControl<KeykeeperStrictPolicyChoice | null>(null),
  });

  /** Whether it's ticked on, as it changes, for the choice under it. */
  protected readonly on = toSignal(this.enabled.valueChanges, {
    initialValue: this.enabled.value,
  });

  protected override loadData() {
    this.data.controls.strict.setValue(strictPolicyChoice(this.policyResponse()?.data));
  }

  protected override buildRequestData() {
    return strictPolicyData(this.enabled.value === true, this.data.controls.strict.value);
  }
}
