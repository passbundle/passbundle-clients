import {
  KEYKEEPER_ADMIN_TWO_STEP_POLICY,
  KEYKEEPER_BROWSER_AUTOFILL_OFF_POLICY,
  KEYKEEPER_MEMBER_HEALTH_POLICY,
  KEYKEEPER_PASSKEY_ASK_AGAIN_POLICY,
  KEYKEEPER_PASSWORD_CHANGE_OFF_POLICY,
} from "@bitwarden/admin-console/common";

import { ossPolicyEditRegister } from "../../admin-console/organizations/policies";

/** Our own policies outside the Policies page's register: an organization's Settings page has them. */
const OURS: Record<number, string> = {
  [KEYKEEPER_ADMIN_TWO_STEP_POLICY]: "keykeeperAdminTwoStepPolicy",
  [KEYKEEPER_PASSWORD_CHANGE_OFF_POLICY]: "keykeeperPasswordChangeOffPolicy",
  [KEYKEEPER_MEMBER_HEALTH_POLICY]: "keykeeperMemberHealthPolicy",
  [KEYKEEPER_BROWSER_AUTOFILL_OFF_POLICY]: "keykeeperBrowserAutofillOffPolicy",
  [KEYKEEPER_PASSKEY_ASK_AGAIN_POLICY]: "keykeeperPasskeyAskAgainPolicy",
};

/**
 * Keykeeper: the message key of a policy's name, the one its form shows, or
 * null for a policy no page here has. The event log said "Modified policy
 * 22490376", and its export the policy's name in the code.
 */
export function policyNameKey(type: number): string | null {
  return ossPolicyEditRegister.find((policy) => policy.type === type)?.name ?? OURS[type] ?? null;
}
