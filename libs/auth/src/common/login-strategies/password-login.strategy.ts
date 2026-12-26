import { BehaviorSubject, firstValueFrom, map, Observable } from "rxjs";
import { Jsonify } from "type-fest";

import { PolicyService } from "@bitwarden/common/admin-console/abstractions/policy/policy.service.abstraction";
import { MasterPasswordPolicyOptions } from "@bitwarden/common/admin-console/models/domain/master-password-policy-options";
import { keykeeperPasswordTyped } from "@bitwarden/common/auth/keykeeper/typed-password";
import { AuthResult } from "@bitwarden/common/auth/models/domain/auth-result";
import { ForceSetPasswordReason } from "@bitwarden/common/auth/models/domain/force-set-password-reason";
import { PasswordTokenRequest } from "@bitwarden/common/auth/models/request/identity-token/password-token.request";
import { TokenTwoFactorRequest } from "@bitwarden/common/auth/models/request/identity-token/token-two-factor.request";
import { IdentityDeviceVerificationResponse } from "@bitwarden/common/auth/models/response/identity-device-verification.response";
import { IdentityKeykeeperTwoStepSetupResponse } from "@bitwarden/common/auth/models/response/identity-keykeeper-two-step-setup.response";
import { IdentitySsoRequiredResponse } from "@bitwarden/common/auth/models/response/identity-sso-required.response";
import { IdentityTokenResponse } from "@bitwarden/common/auth/models/response/identity-token.response";
import { IdentityTwoFactorResponse } from "@bitwarden/common/auth/models/response/identity-two-factor.response";
import {
  PasswordPreloginData,
  PasswordPreloginService,
} from "@bitwarden/common/auth/password-prelogin";
import { ClientType } from "@bitwarden/common/enums";
import { FeatureFlag } from "@bitwarden/common/enums/feature-flag.enum";
import { PasswordStrengthServiceAbstraction } from "@bitwarden/common/tools/password-strength";
import { UserId } from "@bitwarden/common/types/guid";
import { MasterKey } from "@bitwarden/common/types/key";
// eslint-disable-next-line no-restricted-imports
import { LegacyCompatKeyService, SymmetricCryptoKey } from "@bitwarden/legacy-crypto";
import { UnlockService } from "@bitwarden/unlock";

import { PasswordLoginCredentials } from "../models/domain/login-credentials";
import { CacheData } from "../services/login-strategies/login-strategy.state";

import {
  keykeeperApplyRecoveryStep,
  KeykeeperRecoveryStep,
  keykeeperRecoveryStageResult,
} from "./keykeeper-recovery-step";
import { LoginStrategy, LoginStrategyData } from "./login.strategy";

export class PasswordLoginStrategyData implements LoginStrategyData {
  readonly tokenRequest: PasswordTokenRequest;

  /** User's entered email obtained pre-login. Always present in MP login. */
  readonly userEnteredEmail: string;
  /** The user's master key */
  readonly masterKey: MasterKey;
  /** The user's master password */
  readonly masterPassword: string;
  /**
   * Tracks if the user needs to update their password due to
   * a password that does not meet an organization's master password policy.
   */
  readonly forcePasswordResetReason: ForceSetPasswordReason;

  constructor(fields: PasswordLoginStrategyData) {
    this.tokenRequest = fields.tokenRequest;
    this.userEnteredEmail = fields.userEnteredEmail;
    this.masterKey = fields.masterKey;
    this.masterPassword = fields.masterPassword;
    this.forcePasswordResetReason = fields.forcePasswordResetReason;
  }

  static fromJSON(obj: Jsonify<PasswordLoginStrategyData>): PasswordLoginStrategyData {
    return new PasswordLoginStrategyData({
      ...obj,
      tokenRequest: PasswordTokenRequest.fromJSON(obj.tokenRequest),
      masterKey: SymmetricCryptoKey.fromJSON(obj.masterKey) as MasterKey,
    });
  }
}

export class PasswordLoginStrategy extends LoginStrategy<PasswordLoginStrategyData> {
  /** The email address of the user attempting to log in. */
  email$: Observable<string | undefined>;
  /** The master key hash used for authentication */
  serverMasterKeyHash$: Observable<string | undefined>;

  protected cache: BehaviorSubject<PasswordLoginStrategyData | undefined>;

  constructor(
    data: PasswordLoginStrategyData | undefined,
    private passwordStrengthService: PasswordStrengthServiceAbstraction,
    private policyService: PolicyService,
    private passwordPreloginService: PasswordPreloginService,
    private unlockService: UnlockService,
    private legacyCompatKeyService: LegacyCompatKeyService,
    ...sharedDeps: ConstructorParameters<typeof LoginStrategy>
  ) {
    super(...sharedDeps);

    this.cache = new BehaviorSubject(data);
    this.email$ = this.cache.pipe(map((state) => state?.tokenRequest.email));
    this.serverMasterKeyHash$ = this.cache.pipe(
      map((state) => state?.tokenRequest.masterPasswordHash),
    );
  }

  override async logIn(credentials: PasswordLoginCredentials): Promise<AuthResult> {
    const { email, masterPassword, twoFactor, preFetchedPreloginData } = credentials;

    const masterKey = await this.makePasswordPreloginMasterKey(
      masterPassword,
      email,
      preFetchedPreloginData,
    );
    this.passwordPreloginService.clearCache();

    // Hash the password early (before authentication) so we don't persist it in memory in plaintext
    const serverMasterKeyHash = await this.legacyCompatKeyService.hashMasterKey(
      masterPassword,
      masterKey,
    );

    const tokenRequest = new PasswordTokenRequest(
      email,
      serverMasterKeyHash,
      await this.buildTwoFactor(twoFactor, email),
      await this.buildDeviceRequest(),
    );
    // Keykeeper: signing in once a lost second step's wait has ended sends
    // the request's id and token, and no second step (DESIGN.md, "A lost
    // second step (D47.4)").
    if (credentials.keykeeperRecovery != null) {
      tokenRequest.keykeeperRecoveryId = credentials.keykeeperRecovery.id;
      tokenRequest.keykeeperRecoveryToken = credentials.keykeeperRecovery.token;
      tokenRequest.setTwoFactor(undefined);
    }

    this.cache.next(
      new PasswordLoginStrategyData({
        tokenRequest,
        userEnteredEmail: email,
        masterKey,
        masterPassword,
        forcePasswordResetReason: ForceSetPasswordReason.None,
      }),
    );

    // Keykeeper: before a lost second step's wait ends, the server answers
    // with the wait again: a step, not a sign-in.
    const started = await this.startLogIn().catch((e: unknown) => {
      const step = keykeeperRecoveryStageResult(e, tokenRequest);
      if (step == null) {
        throw e;
      }
      const data = this.getLoginStrategyDataOrThrow();
      this.cache.next(new PasswordLoginStrategyData({ ...data, tokenRequest: step.next }));
      return step.result;
    });
    if (started instanceof AuthResult) {
      return started;
    }
    const [authResult, identityResponse] = started;
    // Keykeeper: the server took the master password typed here, so setting up
    // two-step login in this page needn't ask for it again for a while
    // (typed-password.ts). Only the web vault sets it up.
    if (this.platformUtilsService.getClientType() === ClientType.Web) {
      keykeeperPasswordTyped(email, serverMasterKeyHash);
    }

    await this.evaluateMasterPasswordIfRequired(identityResponse, credentials, authResult);

    return authResult;
  }

  /**
   * Keykeeper: the next step of a lost second step's request (DESIGN.md, "A
   * lost second step (D47.4)"): "I lost my second step" on the two-step
   * screen sends this sign-in again without a second step, then the code from
   * the email starts the wait. An account without two-step login just signs
   * in.
   */
  async logInKeykeeperRecovery(step: KeykeeperRecoveryStep): Promise<AuthResult> {
    const data = this.getLoginStrategyDataOrThrow();
    const tokenRequest = keykeeperApplyRecoveryStep(data.tokenRequest, step);
    this.cache.next(new PasswordLoginStrategyData({ ...data, tokenRequest }));
    try {
      const [authResult] = await this.startLogIn();
      return authResult;
    } catch (e) {
      const recovery = keykeeperRecoveryStageResult(e, tokenRequest);
      if (recovery == null) {
        throw e;
      }
      this.cache.next(new PasswordLoginStrategyData({ ...data, tokenRequest: recovery.next }));
      return recovery.result;
    }
  }

  override async logInTwoFactor(twoFactor: TokenTwoFactorRequest): Promise<AuthResult> {
    const result = await super.logInTwoFactor(twoFactor);

    return result;
  }

  protected override async unlock(response: IdentityTokenResponse, userId: UserId): Promise<void> {
    await this.unlockService.unlockWithMasterPassword(
      userId,
      this.getLoginStrategyDataOrThrow().masterPassword,
    );
  }

  protected override encryptionKeyMigrationRequired(response: IdentityTokenResponse): boolean {
    return !response.key;
  }

  private async makePasswordPreloginMasterKey(
    masterPassword: string,
    email: string,
    preFetchedPreloginData?: PasswordPreloginData,
  ): Promise<MasterKey> {
    const useSdkForPrelogin = await this.configService.getFeatureFlag(
      FeatureFlag.PM27060_PasswordPreloginFromSdk,
    );

    // if we have prefetched prelogin data, use it
    if (preFetchedPreloginData) {
      // If we are using the sdk to fetch the prelogin data, only then do we want to
      // use the salt that is passed back from the prelogin response in building the master key.
      // This gives us the ability to turn off the feature of using the returned salt from salt
      // in the event of bad normalization occurring during the transition.
      if (useSdkForPrelogin) {
        return this.legacyCompatKeyService.makeMasterKey(
          masterPassword,
          preFetchedPreloginData.salt,
          preFetchedPreloginData.kdfConfig,
        );
      } else {
        return this.legacyCompatKeyService.makeMasterKey(
          masterPassword,
          email,
          preFetchedPreloginData.kdfConfig,
        );
      }
    }

    // No prefetched data — fetch now. PasswordPreloginData.fromResponse validates the KDF config.
    const preloginData = await firstValueFrom(this.passwordPreloginService.getPreloginData$(email));

    if (!preloginData) {
      throw new Error("KDF config is required");
    }

    // If we are using the sdk to fetch the prelogin data, only then do we want to
    // use the salt that is passed back from the prelogin response in building the master key.
    // This gives us the ability to turn off the feature of using the returned salt from salt
    // in the event of bad normalization occurring during the transition.
    if (useSdkForPrelogin) {
      return this.legacyCompatKeyService.makeMasterKey(
        masterPassword,
        preloginData.salt,
        preloginData.kdfConfig,
      );
    } else {
      return this.legacyCompatKeyService.makeMasterKey(
        masterPassword,
        email,
        preloginData.kdfConfig,
      );
    }
  }

  private async evaluateMasterPasswordIfRequired(
    identityResponse:
      | IdentityTokenResponse
      | IdentityTwoFactorResponse
      | IdentityDeviceVerificationResponse
      | IdentitySsoRequiredResponse
      | IdentityKeykeeperTwoStepSetupResponse,
    credentials: PasswordLoginCredentials,
    authResult: AuthResult,
  ): Promise<void> {
    // TODO: PM-21084 - investigate if we should be sending down masterPasswordPolicy on the
    // IdentityDeviceVerificationResponse like we do for the IdentityTwoFactorResponse
    // If the response is a device verification response, we don't need to evaluate the password
    // If SSO is required, we also do not evaluate the password here, since the user needs to first
    // authenticate with their SSO IdP Provider
    if (
      identityResponse instanceof IdentityDeviceVerificationResponse ||
      identityResponse instanceof IdentitySsoRequiredResponse ||
      // Keykeeper: nothing is signed in until two-step login is set up.
      identityResponse instanceof IdentityKeykeeperTwoStepSetupResponse
    ) {
      return;
    }

    // The identity result can contain master password policies for the user's organizations.
    // Get the master password policy options from both the org invite and the identity response.
    const policyOptions = [
      credentials.masterPasswordPoliciesFromOrgInvite,
      this.getMasterPasswordPolicyOptionsFromResponse(identityResponse),
    ].filter((options) => options != null);
    const masterPasswordPolicyOptions = this.policyService.combineMasterPasswordPolicyOptions(
      ...policyOptions,
    );

    // We deliberately do not check enforceOnLogin as existing users who are logging
    // in after getting an org invite should always be forced to set a password that
    // meets the org's policy. Org Invite -> Registration also works this way for
    // new BW users as well.
    if (
      !credentials.masterPasswordPoliciesFromOrgInvite &&
      !masterPasswordPolicyOptions?.enforceOnLogin
    ) {
      return;
    }

    // If there is a policy active, evaluate the supplied password before its no longer in memory
    const meetsRequirements = this.evaluateMasterPassword(credentials, masterPasswordPolicyOptions);
    if (meetsRequirements) {
      return;
    }

    if (identityResponse instanceof IdentityTwoFactorResponse) {
      // Save the flag to this strategy for use in 2fa as the master password is about to pass out of scope
      this.cache.next(
        new PasswordLoginStrategyData({
          ...this.getLoginStrategyDataOrThrow(),
          forcePasswordResetReason: ForceSetPasswordReason.WeakMasterPassword,
        }),
      );
      return;
    }

    // Authentication was successful, save the force update password options with the state service
    // if there isn't already a reason set (this would only be AdminForcePasswordReset as that can be set server side
    // and would have already been processed in the base login strategy processForceSetPasswordReason method)
    // Note: masterPasswordService.setForceSetPasswordReason will not allow overwriting
    // AdminForcePasswordReset with any other reason except for None. This is because
    // an AdminForcePasswordReset will always force a user to update their password to a password that meets the policy.
    await this.masterPasswordService.setForceSetPasswordReason(
      ForceSetPasswordReason.WeakMasterPassword,
      authResult.userId, // userId is only available on successful login
    );
  }

  private getMasterPasswordPolicyOptionsFromResponse(
    response: IdentityTokenResponse | IdentityTwoFactorResponse,
  ): MasterPasswordPolicyOptions | undefined {
    if (response.masterPasswordPolicy == null) {
      return undefined;
    }
    return MasterPasswordPolicyOptions.fromResponse(response.masterPasswordPolicy);
  }

  private evaluateMasterPassword(
    { masterPassword, email }: PasswordLoginCredentials,
    options?: MasterPasswordPolicyOptions,
  ): boolean {
    const passwordStrength = this.passwordStrengthService.getPasswordStrength(
      masterPassword,
      email,
    )?.score;

    return this.policyService.evaluateMasterPassword(passwordStrength, masterPassword, options);
  }

  exportCache(): CacheData {
    return {
      password: this.cache.value,
    };
  }

  async logInNewDeviceVerification(deviceVerificationOtp: string): Promise<AuthResult> {
    const data = this.getLoginStrategyDataOrThrow();
    // Keykeeper: with no code, the new-device check's own token, so the
    // server continues that check (DESIGN.md, "New-device check").
    data.tokenRequest.newDeviceOtp =
      deviceVerificationOtp || data.tokenRequest.keykeeperNewDeviceToken;
    this.cache.next(data);

    const [authResult] = await this.startLogIn();
    authResult.masterPassword = this.cache.value?.masterPassword ?? null;
    return authResult;
  }

  /**
   * Override to handle the WeakMasterPassword reason if no other reason is set.
   * @param authResult - The authentication result
   * @param userId - The user ID
   */
  override async processForceSetPasswordReason(
    adminForcePasswordReset: boolean,
    userId: UserId,
  ): Promise<boolean> {
    // handle any existing reasons
    const adminForcePasswordResetFlagSet = await super.processForceSetPasswordReason(
      adminForcePasswordReset,
      userId,
    );

    // If we are already processing an admin force password reset, don't process other reasons
    if (adminForcePasswordResetFlagSet) {
      return false;
    }

    // If we have a cached weak password reason from login/logInTwoFactor apply it
    const cachedReason = this.getLoginStrategyDataOrThrow().forcePasswordResetReason;
    if (cachedReason !== ForceSetPasswordReason.None) {
      await this.masterPasswordService.setForceSetPasswordReason(cachedReason, userId);
      return true;
    }

    // If none of the conditions are met, return false
    return false;
  }
}
