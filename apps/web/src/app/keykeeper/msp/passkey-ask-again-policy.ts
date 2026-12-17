import { ChangeDetectionStrategy, Component } from "@angular/core";
import { FormControl, FormGroup } from "@angular/forms";

import { KEYKEEPER_PASSKEY_ASK_AGAIN_POLICY } from "@bitwarden/admin-console/common";
import { PolicyType } from "@bitwarden/common/admin-console/enums";

import {
  BasePolicyEditComponent,
  BasePolicyEditDefinition,
  PolicyCategory,
} from "../../admin-console/organizations/policies";
import { SharedModule } from "../../shared";

/**
 * Keykeeper: "Ask again before a passkey sign-in", as one of an MSP's default policies (DESIGN.md,
 * "Asking again before a passkey sign-in (D38)"), with one option: the sites it covers. On, a
 * client's people confirm it's them before signing in with a passkey, on every site or on the
 * sites named; off, an unlocked vault is enough. It isn't an upstream policy, so it's never in the
 * admin console's register: a client's own setting is on its Settings page, and this form is only
 * for the MSP console's Default policies. The server checks the sites.
 */
export class KeykeeperPasskeyAskAgainPolicy extends BasePolicyEditDefinition {
  name = "keykeeperPasskeyAskAgainPolicy";
  description = "keykeeperPasskeyAskAgainPolicyDesc";
  type = KEYKEEPER_PASSKEY_ASK_AGAIN_POLICY as PolicyType;
  category = PolicyCategory.VaultManagement;
  priority = 202;
  component = KeykeeperPasskeyAskAgainPolicyComponent;
}

@Component({
  selector: "app-keykeeper-passkey-ask-again-policy-edit",
  template: `
    <bit-form-control>
      <input type="checkbox" bitCheckbox [formControl]="enabled" />
      <bit-label>{{ "turnOn" | i18n }}</bit-label>
    </bit-form-control>
    <div [formGroup]="data">
      <bit-form-field class="tw-ml-6">
        <bit-label>Only on these sites (optional)</bit-label>
        <textarea bitInput rows="3" formControlName="sites"></textarea>
        <bit-hint>
          One per line, such as example.com. A site covers the sites under it too. Empty means every
          site.
        </bit-hint>
      </bit-form-field>
    </div>
  `,
  imports: [SharedModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class KeykeeperPasskeyAskAgainPolicyComponent extends BasePolicyEditComponent {
  override data = new FormGroup({
    sites: new FormControl("", { nonNullable: true }),
  });

  /** Its sites, one per line, from the default's data. */
  protected override loadData() {
    this.data.controls.sites.setValue(sitesOf(this.policyResponse()?.data).join("\n"));
  }

  /** Its one option when it's on and names sites, and null without it. */
  protected override buildRequestData() {
    return sitesData(this.enabled.value === true, this.data.controls.sites.value);
  }
}

/** The default's data: `{ sites: [...] }` with the lines that aren't blank, or null for every site. */
export function sitesData(enabled: boolean, typed: string): { sites: string[] } | null {
  const sites = typed
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "");
  return enabled && sites.length > 0 ? { sites } : null;
}

/** The sites a default's or a client's data names: none means every site. */
export function sitesOf(data: unknown): string[] {
  const sites = (data as { sites?: unknown } | null)?.sites;
  return Array.isArray(sites) ? sites.filter((s): s is string => typeof s === "string") : [];
}

/** The MSP console's default policy forms, with this one last when the server offers it. */
export function withPasskeyAskAgain(
  definitions: BasePolicyEditDefinition[],
  offered: number[],
): BasePolicyEditDefinition[] {
  return offered.includes(KEYKEEPER_PASSKEY_ASK_AGAIN_POLICY)
    ? [...definitions, new KeykeeperPasskeyAskAgainPolicy()]
    : definitions;
}
