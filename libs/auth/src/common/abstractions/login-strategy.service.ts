import { Observable } from "rxjs";

import { AuthenticationType } from "@bitwarden/common/auth/enums/authentication-type";
import { AuthResult } from "@bitwarden/common/auth/models/domain/auth-result";
import { TokenTwoFactorRequest } from "@bitwarden/common/auth/models/request/identity-token/token-two-factor.request";

import { KeykeeperRecoveryFinish } from "../login-strategies/keykeeper-recovery-code-login.strategy";
import { KeykeeperRecoveryStep } from "../login-strategies/keykeeper-recovery-step";
import { KeykeeperRecoveryCodeLoginCredentials } from "../models/domain/keykeeper-recovery-code-login-credentials";
import {
  UserApiLoginCredentials,
  PasswordLoginCredentials,
  SsoLoginCredentials,
  AuthRequestLoginCredentials,
  WebAuthnLoginCredentials,
} from "../models/domain/login-credentials";

export abstract class LoginStrategyServiceAbstraction {
  /**
   * The current strategy being used to authenticate.
   * Emits null if the session has timed out.
   */
  abstract currentAuthType$: Observable<AuthenticationType | null>;
  /**
   * If the login strategy uses the email address of the user, this
   * will return it. Otherwise, it will return undefined.
   */
  abstract getEmail(): Promise<string | undefined>;
  /**
   * If the user is logging in with a master password, this will return
   * the master password hash. Otherwise, it will return undefined.
   */
  abstract getMasterPasswordHash(): Promise<string | undefined>;
  /**
   * If the user is logging in with SSO, this will return
   * the email auth token. Otherwise, it will return undefined.
   * @see {@link SsoLoginStrategyData.ssoEmail2FaSessionToken}
   */
  abstract getSsoEmail2FaSessionToken(): Promise<string | undefined>;
  /**
   * Returns the access code if the user is logging in with an
   * Auth Request. Otherwise, it will return undefined.
   */
  abstract getAccessCode(): Promise<string | undefined>;
  /**
   * Returns the auth request ID if the user is logging in with an
   * Auth Request. Otherwise, it will return undefined.
   */
  abstract getAuthRequestId(): Promise<string | undefined>;
  /**
   * Sends a token request to the server using the provided credentials.
   */
  abstract logIn(
    credentials:
      | UserApiLoginCredentials
      | PasswordLoginCredentials
      | SsoLoginCredentials
      | AuthRequestLoginCredentials
      | WebAuthnLoginCredentials
      // Keykeeper: the recovery code's grant.
      | KeykeeperRecoveryCodeLoginCredentials,
  ): Promise<AuthResult>;
  /**
   * Sends a token request to the server with the provided two factor token.
   * This uses data stored from {@link LoginStrategyServiceAbstraction.logIn}, so that must be called first.
   * Returns an error if no session data is found.
   */
  abstract logInTwoFactor(twoFactor: TokenTwoFactorRequest): Promise<AuthResult>;
  /**
   * Sends a token request to the server with the provided device verification OTP.
   */
  abstract logInNewDeviceVerification(deviceVerificationOtp: string): Promise<AuthResult>;
  /**
   * Keykeeper: the next step of an account recovery on the token endpoint,
   * from the sign-in in progress: the recovery code's, or a password
   * sign-in's lost second step (DESIGN.md, "The recovery code (D47.1)" and "A
   * lost second step (D47.4)"). The result carries the step the server
   * answered (`keykeeperRecovery`), or is a sign-in.
   */
  abstract logInKeykeeperRecovery(step: KeykeeperRecoveryStep): Promise<AuthResult>;
  /**
   * Keykeeper: finishes an account recovery with the recovery code, after
   * the wait (DESIGN.md, "The recovery code (D47.1)", "Finishing"): the new
   * master password and recovery code, with the recovery session. The result
   * is a sign-in, or `keykeeperRecoverySaved` when the server saved it
   * without signing in.
   */
  abstract logInKeykeeperRecoveryFinish(finish: KeykeeperRecoveryFinish): Promise<AuthResult>;
}
