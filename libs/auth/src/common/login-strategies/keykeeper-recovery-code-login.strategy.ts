// Keykeeper: the recovery code's grant, a login strategy of ours beside
// upstream's password strategy, so upstream's two-step screen drives its
// second step (DESIGN.md, "The recovery code (D47.1)", "Using it"). Until the
// wait ends each answer is a step of the request (the second step, the code
// by email, the wait), carried on the AuthResult as `keykeeperRecovery`, and
// the two-step screen and our pages go on from there.
//
// After the wait (steps 6 to 8), coming back with the request's id and token
// and the proof again gets a 200 that isn't a sign-in: a recovery session and,
// the first time, the wrap (`keykeeperRecoveryRelease`). Upstream's
// postIdentityToken takes any 200 for a sign-in and fails on one without an
// access token, so that step is sent here, as postIdentityToken sends it.
// Finishing (`finishKeykeeperRecovery`) posts the new master password and
// recovery code with the recovery session, asks once for a fresh session when
// that one ran out, and finishes the sign-in it answers as a password sign-in
// finishes its own, with the new master password.
//
// What it sends, step by step, is in KeykeeperRecoveryCodeTokenRequest. The
// proof goes in this login's data, which upstream keeps in memory state for
// its two-step screen (5 minutes, or while the email code's page is open),
// never on disk. The new master password stays in this object only while it
// finishes.

import { BehaviorSubject, firstValueFrom, map, Observable } from "rxjs";
import { Jsonify } from "type-fest";

import {
  KeykeeperAnswer,
  keykeeperParseRecoveryRelease,
  KeykeeperRecoveryFinishValues,
  KeykeeperRecoveryHttp,
  keykeeperRecoverySaved,
  KeykeeperRecoverySession,
  keykeeperSendRecoveryFinish,
  keykeeperSendRecoveryGrant,
} from "@bitwarden/common/auth/keykeeper/recovery-release";
import { keykeeperParseRecoveryStage } from "@bitwarden/common/auth/keykeeper/recovery-request";
import { AuthResult } from "@bitwarden/common/auth/models/domain/auth-result";
import { DeviceRequest } from "@bitwarden/common/auth/models/request/identity-token/device.request";
import { KeykeeperRecoveryCodeTokenRequest } from "@bitwarden/common/auth/models/request/identity-token/keykeeper-recovery-code-token.request";
import { TokenTwoFactorRequest } from "@bitwarden/common/auth/models/request/identity-token/token-two-factor.request";
import { IdentityTokenResponse } from "@bitwarden/common/auth/models/response/identity-token.response";
import { IdentityTwoFactorResponse } from "@bitwarden/common/auth/models/response/identity-two-factor.response";
import { ErrorResponse } from "@bitwarden/common/models/response/error.response";
import { UserId } from "@bitwarden/common/types/guid";
import { UnlockService } from "@bitwarden/unlock";

import { KeykeeperRecoveryCodeLoginCredentials } from "../models/domain/keykeeper-recovery-code-login-credentials";
import { CacheData } from "../services/login-strategies/login-strategy.state";

import {
  keykeeperApplyRecoveryStep,
  keykeeperCopyRequest,
  KeykeeperRecoveryStep,
  keykeeperRecoveryStageResult,
} from "./keykeeper-recovery-step";
import { LoginStrategy, LoginStrategyData } from "./login.strategy";

/** What finishing a recovery with the recovery code takes (DESIGN.md, "Finishing"). */
export type KeykeeperRecoveryFinish = {
  /** The account's email, as typed. */
  email: string;
  /** The new master password: this device unlocks with it once it's saved. */
  masterPassword: string;
  /** The request (its id and this device's token), to ask for a fresh session. */
  recovery: { id: string; token: string };
  /** The proof from the words typed after the wait, to ask for a fresh session. */
  proof: string;
  /** The latest recovery session. */
  session: KeykeeperRecoverySession;
  /** The new values, as sent. */
  values: KeykeeperRecoveryFinishValues;
  /** The user key's signing key's "finish" signature over the values, for a session's challenge. */
  sign(challenge: string): Promise<string>;
  /** A fresh session replaced one that ran out: it's the one to use from now on. */
  renewed?(session: KeykeeperRecoverySession): void;
};

/** The server's answer to a release was a 200 this device can't read. */
const UNREADABLE_RELEASE = "The server's answer couldn't be read. Try again.";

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

  /**
   * While finishing, and only then: the new master password, which unlocks
   * this device once the server has it. Never in the cache.
   */
  private finishing: { masterPassword: string } | null = null;

  constructor(
    data: KeykeeperRecoveryCodeLoginStrategyData | undefined,
    private unlockService: UnlockService,
    ...sharedDeps: ConstructorParameters<typeof LoginStrategy>
  ) {
    super(...sharedDeps);
    this.cache = new BehaviorSubject(data);
    this.email$ = this.cache.pipe(map((state) => state?.userEnteredEmail));
  }

  /**
   * The first step: the email and the proof. Or, coming back after the wait,
   * the request's id and token with the proof again, which the server answers
   * with the wait again, a refusal, or the release.
   */
  override async logIn(credentials: KeykeeperRecoveryCodeLoginCredentials): Promise<AuthResult> {
    const tokenRequest = this.tokenRequestFor(
      credentials.email,
      credentials.proof,
      credentials.recovery,
      await this.buildDeviceRequest(),
    );
    this.cache.next(
      new KeykeeperRecoveryCodeLoginStrategyData({
        tokenRequest,
        userEnteredEmail: credentials.email,
      }),
    );
    if (credentials.recovery != null) {
      return await this.comeBack();
    }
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

  /**
   * Finishing (DESIGN.md, "Finishing"): `POST /api/keykeeper/recovery/finish`
   * with the recovery session as its bearer token, signed over that
   * session's challenge. A session that ran out (401) gets one fresh session
   * from the same grant and one more try with a signature over its
   * challenge; whatever that answers is the answer. A 200 is a password
   * sign-in for this device, finished as one with the new master password; a
   * 400 after the save (single sign-on, a two-step rule, or a second step the
   * next sign-in asks for) says it's saved
   * without signing in (`keykeeperRecoverySaved`). Every other refusal is
   * thrown with the server's sentence.
   */
  async finishKeykeeperRecovery(finish: KeykeeperRecoveryFinish): Promise<AuthResult> {
    const tokenRequest = this.tokenRequestFor(
      finish.email,
      finish.proof,
      finish.recovery,
      await this.buildDeviceRequest(),
    );
    this.cache.next(
      new KeykeeperRecoveryCodeLoginStrategyData({ tokenRequest, userEnteredEmail: finish.email }),
    );
    this.finishing = { masterPassword: finish.masterPassword };
    try {
      let answer = await this.postFinish(finish.session, finish);
      if (answer.status === 401) {
        const fresh = await this.freshSession(tokenRequest);
        finish.renewed?.(fresh);
        answer = await this.postFinish(fresh, finish);
      }
      if (answer.status === 200) {
        return await this.processTokenResponse(new IdentityTokenResponse(answer.body));
      }
      const saved = keykeeperRecoverySaved(answer);
      if (saved != null) {
        // The wait has passed on this device, so it's known from now on: the
        // sign-in that comes next, to set up two-step login, isn't a new one.
        const known = (answer.body as { TwoFactorToken?: unknown }).TwoFactorToken;
        if (typeof known === "string" && known !== "") {
          await this.tokenService.setTwoFactorToken(finish.email, known);
        }
        const result = new AuthResult();
        result.keykeeperRecoverySaved = saved;
        return result;
      }
      throw new ErrorResponse(answer.body, answer.status, true);
    } finally {
      this.finishing = null;
    }
  }

  exportCache(): CacheData {
    return { keykeeperRecoveryCode: this.cache.value };
  }

  /** A token request for the first step, or (with the request) for coming back. */
  private tokenRequestFor(
    email: string,
    proof: string,
    recovery: { id: string; token: string } | undefined,
    device: DeviceRequest,
  ): KeykeeperRecoveryCodeTokenRequest {
    const tokenRequest = new KeykeeperRecoveryCodeTokenRequest(email, proof, undefined, device);
    if (recovery != null) {
      tokenRequest.keykeeperRecoveryId = recovery.id;
      tokenRequest.keykeeperRecoveryToken = recovery.token;
    }
    return tokenRequest;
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
   * Coming back after the wait (step 6): the release, carried on the
   * AuthResult and never taken for a sign-in; the wait again, as a step;
   * anything else refused, thrown as upstream's ApiService throws it.
   */
  private async comeBack(): Promise<AuthResult> {
    const data = this.getLoginStrategyDataOrThrow();
    const answer = await this.sendGrant(data.tokenRequest);
    if (answer.status === 200) {
      const release = keykeeperParseRecoveryRelease(answer.body);
      if (release == null) {
        throw new Error(UNREADABLE_RELEASE);
      }
      const result = new AuthResult();
      result.keykeeperRecoveryRelease = release;
      return result;
    }
    const error = new ErrorResponse(answer.body, answer.status, true);
    const step = keykeeperRecoveryStageResult(error, data.tokenRequest);
    if (step == null) {
      throw error;
    }
    this.cache.next(
      new KeykeeperRecoveryCodeLoginStrategyData({ ...data, tokenRequest: step.next }),
    );
    return step.result;
  }

  /** A fresh recovery session for a released request: the same grant again. */
  private async freshSession(
    tokenRequest: KeykeeperRecoveryCodeTokenRequest,
  ): Promise<KeykeeperRecoverySession> {
    const answer = await this.sendGrant(tokenRequest);
    if (answer.status !== 200) {
      throw new ErrorResponse(answer.body, answer.status, true);
    }
    const release = keykeeperParseRecoveryRelease(answer.body);
    if (release == null) {
      throw new Error(UNREADABLE_RELEASE);
    }
    return release.session;
  }

  private async sendGrant(tokenRequest: KeykeeperRecoveryCodeTokenRequest) {
    return await keykeeperSendRecoveryGrant(
      await this.http(),
      tokenRequest.toIdentityToken(this.platformUtilsService.getClientType()),
    );
  }

  private async postFinish(
    session: KeykeeperRecoverySession,
    finish: KeykeeperRecoveryFinish,
  ): Promise<KeykeeperAnswer> {
    const { values } = finish;
    return await keykeeperSendRecoveryFinish(await this.http(), session.token, {
      masterPasswordHash: values.masterPasswordHash,
      key: values.key,
      kdf: values.kdf,
      recoveryCodeProofHash: values.recoveryCodeProofHash,
      recoveryCodeWrap: values.recoveryCodeWrap,
      signature: await finish.sign(session.challenge),
      clientId: this.platformUtilsService.getClientType(),
    });
  }

  private async http(): Promise<KeykeeperRecoveryHttp> {
    return {
      apiService: this.apiService,
      environment: await firstValueFrom(this.environmentService.environment$),
      clientType: this.platformUtilsService.getClientType(),
      deviceType: String(this.platformUtilsService.getDevice()),
    };
  }

  /**
   * Only finishing signs in: its 200 is a password sign-in for this device,
   * finished as one, with the new master password. Any other 200 (a server
   * that answers the grant itself with one) is refused before anything is
   * saved.
   */
  protected override async processTokenResponse(
    response: IdentityTokenResponse,
  ): Promise<AuthResult> {
    const finishing = this.finishing;
    if (finishing == null) {
      throw new Error("The recovery code's grant never signs in by itself.");
    }
    const result = await super.processTokenResponse(response);
    result.masterPassword = finishing.masterPassword;
    return result;
  }

  /** As a password sign-in unlocks: with the new master password. */
  protected override async unlock(_response: IdentityTokenResponse, userId: UserId): Promise<void> {
    const finishing = this.finishing;
    if (finishing == null) {
      throw new Error("The recovery code's grant never unlocks a vault by itself.");
    }
    await this.unlockService.unlockWithMasterPassword(userId, finishing.masterPassword);
  }
}
