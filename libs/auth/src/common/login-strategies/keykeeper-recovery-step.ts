// Keykeeper: the steps of an account recovery on the token endpoint that a
// sign-in in progress takes, shared by the recovery code's grant and a password
// sign-in's lost second step (DESIGN.md, "The recovery code (D47.1)", "Using
// it", and "A lost second step (D47.4)"). The server answers each step with a
// 400 carrying `KeykeeperRecovery`, which upstream's ApiService throws as an
// ErrorResponse: here it becomes an AuthResult that carries the step, never a
// sign-in, and the request's id and token go with every later step.

import {
  keykeeperParseRecoveryStage,
  KeykeeperRecoveryStage,
} from "@bitwarden/common/auth/keykeeper/recovery-request";
import { AuthResult } from "@bitwarden/common/auth/models/domain/auth-result";
import { KeykeeperRecoveryTokenFields } from "@bitwarden/common/auth/models/request/identity-token/keykeeper-recovery-code-token.request";
import { TokenTwoFactorRequest } from "@bitwarden/common/auth/models/request/identity-token/token-two-factor.request";
import { ErrorResponse } from "@bitwarden/common/models/response/error.response";

/**
 * The next step of a recovery from the sign-in in progress:
 * - `lostSecondStep`: "I lost my second step" (a password sign-in) or "I lost
 *   my second step too" (the recovery code): the first step again, without a
 *   second step, which starts the code by email;
 * - `emailCode`: the code from the email, or blank to have another sent.
 */
export type KeykeeperRecoveryStep = { lostSecondStep: true } | { emailCode: string };

/** A token request that can carry a recovery's fields. */
type RecoveryRequest = KeykeeperRecoveryTokenFields & {
  setTwoFactor(twoFactor: TokenTwoFactorRequest | undefined): void;
};

/**
 * A copy of a sign-in's token request, so a request already handed to the
 * server is never changed afterward: each step goes out as a request of its own.
 */
export function keykeeperCopyRequest<T extends object>(request: T): T {
  return Object.assign(Object.create(Object.getPrototypeOf(request)) as T, request);
}

/** The sign-in's token request with a step's fields put on it (a copy). */
export function keykeeperApplyRecoveryStep<T extends RecoveryRequest>(
  request: T,
  step: KeykeeperRecoveryStep,
): T {
  const next = keykeeperCopyRequest(request);
  if ("lostSecondStep" in step) {
    next.keykeeperLostSecondStep = "start";
    next.keykeeperRecoveryEmailCode = undefined;
    next.setTwoFactor(undefined);
    return next;
  }
  next.keykeeperRecoveryEmailCode = step.emailCode.trim() || undefined;
  return next;
}

/**
 * The step a refused token request answered, when it was one: an AuthResult
 * carrying it, and the token request for every later step (a copy), with the
 * request's id and token on it (the token only comes with the first answer
 * that has one) and the first step's own fields off it. Null for a real
 * refusal (a wrong code, a rate limit), which the caller throws as it was.
 */
export function keykeeperRecoveryStageResult<T extends RecoveryRequest>(
  e: unknown,
  request: T,
): { result: AuthResult; next: T } | null {
  if (!(e instanceof ErrorResponse)) {
    return null;
  }
  const stage: KeykeeperRecoveryStage | null = keykeeperParseRecoveryStage(e.keykeeperRecovery);
  // The second step comes as upstream's "two factor required", never as a refusal.
  if (stage == null || stage.stage === "second-step") {
    return null;
  }
  const next = keykeeperCopyRequest(request);
  next.keykeeperRecoveryId = stage.id;
  if (stage.token != null) {
    next.keykeeperRecoveryToken = stage.token;
  }
  next.keykeeperLostSecondStep = undefined;
  next.keykeeperRecoveryEmailCode = undefined;
  next.setTwoFactor(undefined);

  const result = new AuthResult();
  result.keykeeperRecovery = stage;
  return { result, next };
}
