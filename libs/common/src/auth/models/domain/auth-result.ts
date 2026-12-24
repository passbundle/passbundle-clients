// FIXME: TODO: PM-44095 Update this file to be type safe and remove this and next line
// @ts-strict-ignore
import { Utils } from "../../../platform/misc/utils";
import { UserId } from "../../../types/guid";
import { TwoFactorProviderType } from "../../enums/two-factor-provider-type";
import { KeykeeperNewDeviceCheck } from "../../keykeeper/new-device-check";
import { KeykeeperRecoveryRelease, KeykeeperRecoverySaved } from "../../keykeeper/recovery-release";
import { KeykeeperRecoveryStage } from "../../keykeeper/recovery-request";
import { KeykeeperRecovered } from "../../keykeeper/recovery-waiting";

export class AuthResult {
  userId: UserId;
  twoFactorProviders: Partial<Record<TwoFactorProviderType, Record<string, string>>> = null;
  ssoEmail2FaSessionToken?: string;
  email: string;
  requiresEncryptionKeyMigration: boolean;
  requiresDeviceVerification: boolean;
  ssoOrganizationIdentifier?: string | null;
  /** Keykeeper: a linking session, when the account must link to that single sign-on first. */
  keykeeperSsoLinkSession?: string | null;
  /**
   * Keykeeper: a setup session, when the account's role requires two-step
   * login and it isn't set up yet. The password sign-in's server hash comes
   * along (in memory only), since the setup endpoints still ask for it.
   */
  keykeeperTwoStepSetup?: {
    token: string;
    requiredBy: string[];
    message: string;
    email: string | null;
    masterPasswordHash: string | null;
  } | null;
  /**
   * Keykeeper: the new-device check this sign-in waits for, when it's held
   * because the device is new to an account without two-step login.
   */
  keykeeperNewDeviceCheck?: KeykeeperNewDeviceCheck | null;
  /**
   * Keykeeper: a step of an account recovery, never a sign-in (DESIGN.md,
   * "The recovery code (D47.1)" and "A lost second step (D47.4)"): the second
   * step (with `twoFactorProviders`), the code by email, or the wait.
   */
  keykeeperRecovery?: KeykeeperRecoveryStage | null;
  /**
   * Keykeeper: after the wait, the recovery code's release or a fresh
   * recovery session (DESIGN.md, "The recovery code (D47.1)", "The recovery
   * session"): not a sign-in, and nothing of it is saved.
   */
  keykeeperRecoveryRelease?: KeykeeperRecoveryRelease | null;
  /**
   * Keykeeper: a finished recovery the server saved without signing in
   * (single sign-on or a two-step rule): the new master password is set.
   */
  keykeeperRecoverySaved?: KeykeeperRecoverySaved | null;
  /**
   * Keykeeper: the account's latest finished recovery, carried on sign-in
   * answers for 90 days after it finished (DESIGN.md, "Notices and Cancel").
   */
  keykeeperRecovered?: KeykeeperRecovered | null;
  // The master-password used in the authentication process
  // TODO: PM-44095 - Change to `masterPassword?: string` (prefer optional if truly optional). The
  // `masterPassword` parameter of LoginSuccessHandlerService.run and of
  // EncryptedMigrator.runMigrations (and each migration's runMigrations) must change to
  // `masterPassword?: string` with it, and their callers that pass `null` must pass nothing instead.
  // EncryptedMigrator belongs to key management.
  masterPassword: string | null;

  get requiresTwoFactor() {
    return this.twoFactorProviders != null;
  }

  // This is not as extensible as an object-based approach. In the future we may need to adjust to an object based approach.
  get requiresSso() {
    return !Utils.isNullOrWhitespace(this.ssoOrganizationIdentifier);
  }
}
