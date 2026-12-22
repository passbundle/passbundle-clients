// Keykeeper: the recovery code's grant, a login strategy of ours beside
// upstream's password strategy, so upstream's two-step screen drives its
// second step (DESIGN.md, "The recovery code (D47.1)", "Using it"). It never
// signs in: each answer is a step of the request (the second step, the code by
// email, the wait), carried on the AuthResult as `keykeeperRecovery`, and the
// two-step screen and our pages go on from there. Opening the vault after the
// wait comes in the next part.
//
// What it sends, step by step, is in KeykeeperRecoveryCodeTokenRequest. The
// proof goes in this login's data, which upstream keeps in memory state for
// its two-step screen (5 minutes, or while the email code's page is open),
// never on disk.

import { BehaviorSubject, map, Observable } from "rxjs";
import { Jsonify } from "type-fest";

import { keykeeperParseRecoveryStage } from "@bitwarden/common/auth/keykeeper/recovery-request";
import { AuthResult } from "@bitwarden/common/auth/models/domain/auth-result";
import { KeykeeperRecoveryCodeTokenRequest } from "@bitwarden/common/auth/models/request/identity-token/keykeeper-recovery-code-token.request";
import { TokenTwoFactorRequest } from "@bitwarden/common/auth/models/request/identity-token/token-two-factor.request";
import { IdentityTokenResponse } from "@bitwarden/common/auth/models/response/identity-token.response";
import { IdentityTwoFactorResponse } from "@bitwarden/common/auth/models/response/identity-two-factor.response";
import { UserId } from "@bitwarden/common/types/guid";

import { KeykeeperRecoveryCodeLoginCredentials } from "../models/domain/keykeeper-recovery-code-login-credentials";
import { CacheData } from "../services/login-strategies/login-strategy.state";

import {
  keykeeperApplyRecoveryStep,
  keykeeperCopyRequest,
  KeykeeperRecoveryStep,
  keykeeperRecoveryStageResult,
} from "./keykeeper-recovery-step";
import { LoginStrategy, LoginStrategyData } from "./login.strategy";

export class KeykeeperRecoveryCodeLoginStrategyData implements LoginStrategyData {
  readonly tokenRequest: KeykeeperRecoveryCodeTokenRequest;
  /** The email as typed. */
  readonly userEnteredEmail: string;

  constructor(fields: KeykeeperRecoveryCodeLoginStrategyData) {
    this.tokenRequest = fields.tokenRequest;
    this.userEnteredEmail = fields.userEnteredEmail;
  }

  static fromJSON(
    obj: Jsonify<KeykeeperRecoveryCodeLoginStrategyData>,
  ): KeykeeperRecoveryCodeLoginStrategyData {
    return new KeykeeperRecoveryCodeLoginStrategyData({
      userEnteredEmail: obj.userEnteredEmail,
      tokenRequest: KeykeeperRecoveryCodeTokenRequest.fromJSON(obj.tokenRequest),
    });
  }
}

export class KeykeeperRecoveryCodeLoginStrategy extends LoginStrategy<KeykeeperRecoveryCodeLoginStrategyData> {
  /** The email of the account being recovered. */
  email$: Observable<string | undefined>;

  protected cache: BehaviorSubject<KeykeeperRecoveryCodeLoginStrategyData | undefined>;

  constructor(
    data: KeykeeperRecoveryCodeLoginStrategyData | undefined,
    ...sharedDeps: ConstructorParameters<typeof LoginStrategy>
  ) {
    super(...sharedDeps);
    this.cache = new BehaviorSubject(data);
    this.email$ = this.cache.pipe(map((state) => state?.userEnteredEmail));
  }

  /** The first step: the email and the proof (or, coming back, the request's id and token). */
  override async logIn(credentials: KeykeeperRecoveryCodeLoginCredentials): Promise<AuthResult> {
    const tokenRequest = new KeykeeperRecoveryCodeTokenRequest(
      credentials.email,
      credentials.proof,
      undefined,
      await this.buildDeviceRequest(),
    );
    if (credentials.recovery != null) {
      tokenRequest.keykeeperRecoveryId = credentials.recovery.id;
      tokenRequest.keykeeperRecoveryToken = credentials.recovery.token;
    }
    this.cache.next(
      new KeykeeperRecoveryCodeLoginStrategyData({
        tokenRequest,
        userEnteredEmail: credentials.email,
      }),
    );
    return await this.send();
  }

  /** The second-step retry: the first step's fields again, with the second step. */
  override async logInTwoFactor(twoFactor: TokenTwoFactorRequest): Promise<AuthResult> {
    const data = this.getLoginStrategyDataOrThrow();
    const tokenRequest = keykeeperCopyRequest(data.tokenRequest);
    tokenRequest.setTwoFactor(twoFactor);
    this.cache.next(new KeykeeperRecoveryCodeLoginStrategyData({ ...data, tokenRequest }));
    return await this.send();
  }

  /** "I lost my second step too", or the code from the email. */
  async logInKeykeeperRecovery(step: KeykeeperRecoveryStep): Promise<AuthResult> {
    const data = this.getLoginStrategyDataOrThrow();
    const tokenRequest = keykeeperApplyRecoveryStep(data.tokenRequest, step);
    this.cache.next(new KeykeeperRecoveryCodeLoginStrategyData({ ...data, tokenRequest }));
    return await this.send();
  }

  exportCache(): CacheData {
    return { keykeeperRecoveryCode: this.cache.value };
  }

  /**
   * Sends this step and reads the answer: the second step comes as upstream's
   * "two factor required" with its stage (whether "I lost my second step too"
   * may be offered); the code by email and the wait come as refusals carrying
   * their stage. Anything else refused is thrown as it was.
   */
  private async send(): Promise<AuthResult> {
    const data = this.getLoginStrategyDataOrThrow();
    try {
      const [authResult, response] = await this.startLogIn();
      if (response instanceof IdentityTwoFactorResponse) {
        const stage = keykeeperParseRecoveryStage(response.keykeeperRecovery);
        authResult.keykeeperRecovery =
          stage?.stage === "second-step" ? stage : { stage: "second-step", lostSecondStep: false };
      }
      return authResult;
    } catch (e) {
      const step = keykeeperRecoveryStageResult(e, data.tokenRequest);
      if (step == null) {
        throw e;
      }
      this.cache.next(
        new KeykeeperRecoveryCodeLoginStrategyData({ ...data, tokenRequest: step.next }),
      );
      return step.result;
    }
  }

  /**
   * After the wait, the server opens the request with a 200 that isn't a
   * sign-in (a recovery session and the wrap, no access token). Opening it
   * comes in the next part; until then this grant never signs anyone in.
   */
  protected override async processTokenResponse(
    _response: IdentityTokenResponse,
  ): Promise<AuthResult> {
    throw new Error("This version can't open your vault with your recovery code yet.");
  }

  protected override async unlock(
    _response: IdentityTokenResponse,
    _userId: UserId,
  ): Promise<void> {
    throw new Error("The recovery code's grant never unlocks a vault here.");
  }
}
