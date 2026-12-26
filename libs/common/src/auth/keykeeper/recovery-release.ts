// Keykeeper: after the wait, what the recovery code's grant answers and what
// finishing sends (DESIGN.md, "The recovery code (D47.1)", "Using it", steps 6
// to 8, "The recovery session", and "Finishing"). Coming back after the wait,
// the grant answers 200 with a recovery session that isn't a sign-in (no
// access token, no `Key`): the first time with the wrap and what the device
// checks the user key against, later with a fresh session and its challenge
// only. Finishing posts the new master password and recovery code with that
// session as its bearer token, never a signed-in session's, so both go out
// here through ApiService.fetch, as upstream's ApiService builds its own
// requests, and their answers are read here as they are.

import { ApiService } from "../../abstractions/api.service";
import { MasterPasswordPolicyOptions } from "../../admin-console/models/domain/master-password-policy-options";
import { ClientType } from "../../enums";
import { Environment } from "../../platform/abstractions/environment.service";

/** An account's KDF settings, as the release gives them and finishing sends them (memory in MiB). */
export type KeykeeperRecoveryKdf = {
  kdfType: number;
  iterations: number;
  /** Argon2id only. */
  memory?: number;
  /** Argon2id only. */
  parallelism?: number;
};

/** A recovery session: good for 15 minutes, for `POST /api/keykeeper/recovery/finish` only. */
export type KeykeeperRecoverySession = {
  /** 32 random bytes, base64url without padding. Not a JWT. */
  token: string;
  /** Seconds it's good for, as the server said. */
  expiresIn: number;
  /** What finishing signs: 32 bytes, standard base64. Good as long as its session. */
  challenge: string;
};

/** The first release: the session, and what opening the vault takes. */
export type KeykeeperRecoveryOpened = {
  kind: "code";
  session: KeykeeperRecoverySession;
  /**
   * What the person's organizations ask of a new master password, on top of
   * the master password rules, as a password sign-in's answer carries it;
   * null when they ask nothing.
   */
  masterPasswordPolicy: MasterPasswordPolicyOptions | null;
  /** The account's id, which the user key's signing key is made from. */
  userId: string;
  /** The account's RSA private key under the user key (type 2). */
  privateKey: string;
  /** The account's hybrid private form under the user key (type 2), where it has one. */
  kemPrivateKey: string | null;
  kdf: KeykeeperRecoveryKdf;
  /** The user key under the code's wrap key. Never sent again: keep it while finishing. */
  wrap: string;
};

/** A released request asked again: a fresh session, and the organizations' policy. */
export type KeykeeperRecoveryFreshSession = {
  kind: "session";
  session: KeykeeperRecoverySession;
  /** As the first release's. */
  masterPasswordPolicy: MasterPasswordPolicyOptions | null;
};

export type KeykeeperRecoveryRelease = KeykeeperRecoveryOpened | KeykeeperRecoveryFreshSession;

/** A recovery the server saved, though it didn't sign this device in. */
export type KeykeeperRecoverySaved = {
  /** The server's sentence when the person's organization requires single sign-on. */
  singleSignOn: string | null;
};

/** What finishing sends besides the signature and the client id. */
export type KeykeeperRecoveryFinishValues = {
  masterPasswordHash: string;
  /** The user key under the new master key (type 2). */
  key: string;
  kdf: KeykeeperRecoveryKdf;
  recoveryCodeProofHash: string;
  recoveryCodeWrap: string;
};

/** The body of `POST /api/keykeeper/recovery/finish`, in the order the server lists it. */
export type KeykeeperRecoveryFinishBody = KeykeeperRecoveryFinishValues & {
  /** The "finish" signature over the latest session's challenge and these values. */
  signature: string;
  /** As a sign-in sends it: "web", "browser", "desktop", "mobile". */
  clientId: string;
};

/** An answer as it came: its status, and its JSON body when it had one. */
export type KeykeeperAnswer = { status: number; body: unknown };

/** Tokens the server hands out: 32 random bytes, base64url without padding. */
const SESSION_TOKEN = /^[A-Za-z0-9_-]{43}$/;
/** 32 bytes in standard base64: 44 characters, the last a single "=". */
const CHALLENGE = /^[A-Za-z0-9+/]{42}[AEIMQUYcgkosw048]=$/;

const text = (value: unknown): string | null =>
  typeof value === "string" && value.trim() !== "" ? value : null;

const whole = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0;

/** The KDF settings of a release, or null when they aren't an account's. */
function readKdf(r: Record<string, unknown>): KeykeeperRecoveryKdf | null {
  const iterations = r.KdfIterations;
  if (!whole(iterations)) {
    return null;
  }
  if (r.Kdf === 0) {
    return { kdfType: 0, iterations };
  }
  if (r.Kdf === 1 && whole(r.KdfMemory) && whole(r.KdfParallelism)) {
    return { kdfType: 1, iterations, memory: r.KdfMemory, parallelism: r.KdfParallelism };
  }
  return null;
}

const count = (value: unknown): number | null =>
  value == null
    ? 0
    : typeof value === "number" && Number.isSafeInteger(value) && value >= 0
      ? value
      : null;

const flag = (value: unknown): boolean | null =>
  value == null ? false : typeof value === "boolean" ? value : null;

/**
 * `MasterPasswordPolicy` as a password sign-in's answer carries it (PascalCase,
 * the organizations' policies merged, `{ Object }` alone when there's none):
 * the options, null when it asks nothing, or undefined when it isn't one.
 */
export function keykeeperReadMasterPasswordPolicy(
  raw: unknown,
): MasterPasswordPolicyOptions | null | undefined {
  if (raw == null || typeof raw !== "object" || Array.isArray(raw)) {
    return undefined;
  }
  const r = raw as Record<string, unknown>;
  const minComplexity = count(r.MinComplexity);
  const minLength = count(r.MinLength);
  const requireUpper = flag(r.RequireUpper);
  const requireLower = flag(r.RequireLower);
  const requireNumbers = flag(r.RequireNumbers);
  const requireSpecial = flag(r.RequireSpecial);
  const enforceOnLogin = flag(r.EnforceOnLogin);
  if (
    minComplexity == null ||
    minLength == null ||
    requireUpper == null ||
    requireLower == null ||
    requireNumbers == null ||
    requireSpecial == null ||
    enforceOnLogin == null
  ) {
    return undefined;
  }
  if (
    minComplexity === 0 &&
    minLength === 0 &&
    !requireUpper &&
    !requireLower &&
    !requireNumbers &&
    !requireSpecial
  ) {
    return null;
  }
  const options = new MasterPasswordPolicyOptions();
  options.minComplexity = minComplexity;
  options.minLength = minLength;
  options.requireUpper = requireUpper;
  options.requireLower = requireLower;
  options.requireNumbers = requireNumbers;
  options.requireSpecial = requireSpecial;
  options.enforceOnLogin = enforceOnLogin;
  return options;
}

/**
 * The 200 that comes back after the wait, read strictly: the first release
 * (`kind: "code"`, with the wrap, the account's id and keys, and its KDF
 * settings) or a fresh session (`kind: "session"`), each with the
 * organizations' master password policy, which the server always sends.
 * Null for anything else, which this device can't go on with.
 */
export function keykeeperParseRecoveryRelease(raw: unknown): KeykeeperRecoveryRelease | null {
  if (raw == null || typeof raw !== "object") {
    return null;
  }
  const r = raw as Record<string, unknown>;
  const recovery = r.KeykeeperRecovery as Record<string, unknown> | null | undefined;
  const token = r.KeykeeperRecoverySession;
  if (
    typeof token !== "string" ||
    !SESSION_TOKEN.test(token) ||
    recovery == null ||
    typeof recovery !== "object" ||
    typeof recovery.challenge !== "string" ||
    !CHALLENGE.test(recovery.challenge)
  ) {
    return null;
  }
  const session: KeykeeperRecoverySession = {
    token,
    expiresIn: whole(r.expires_in) ? r.expires_in : 0,
    challenge: recovery.challenge,
  };
  // Never left out: without it, an organization's rules would go unasked.
  const masterPasswordPolicy = keykeeperReadMasterPasswordPolicy(r.MasterPasswordPolicy);
  if (masterPasswordPolicy === undefined) {
    return null;
  }
  if (recovery.kind === "session") {
    return { kind: "session", session, masterPasswordPolicy };
  }
  if (recovery.kind !== "code") {
    return null;
  }
  const userId = text(r.UserId);
  const privateKey = text(r.PrivateKey);
  const wrap = text(recovery.wrap);
  const kdf = readKdf(r);
  const kemPrivateKey = r.KeykeeperKemPrivateKey;
  if (
    userId == null ||
    privateKey == null ||
    wrap == null ||
    kdf == null ||
    (kemPrivateKey != null && text(kemPrivateKey) == null)
  ) {
    return null;
  }
  return {
    kind: "code",
    session,
    masterPasswordPolicy,
    userId,
    privateKey,
    kemPrivateKey: (kemPrivateKey as string | null | undefined) ?? null,
    kdf,
    wrap,
  };
}

/**
 * A finish the server saved without signing this device in: the person's
 * organization requires single sign-on, a two-step rule requires a method
 * they haven't set up, or two-step login, turned on or set up again while the
 * request waited, is asked for by the sign-in that comes next. Their new
 * master password is set either way. Null for any other answer.
 */
export function keykeeperRecoverySaved(answer: KeykeeperAnswer): KeykeeperRecoverySaved | null {
  if (answer.status !== 400 || answer.body == null || typeof answer.body !== "object") {
    return null;
  }
  const r = answer.body as Record<string, unknown>;
  if (text(r.SsoOrganizationIdentifier) != null) {
    const model = r.ErrorModel as Record<string, unknown> | null | undefined;
    return { singleSignOn: text(r.error_description) ?? text(model?.Message) };
  }
  if (text(r.KeykeeperTwoStepSetup) != null || r.KeykeeperAskSecondStep === true) {
    return { singleSignOn: null };
  }
  return null;
}

/** What sending one of these takes: upstream's ApiService and this device. */
export type KeykeeperRecoveryHttp = {
  apiService: Pick<ApiService, "fetch">;
  environment: Environment;
  clientType: ClientType;
  /** This device's type, as the Device-Type header carries it. */
  deviceType: string;
};

/** Credentials as upstream's ApiService sends them: the web vault on its own address sends none. */
function credentials(http: KeykeeperRecoveryHttp): RequestCredentials | undefined {
  return http.clientType !== ClientType.Web || http.environment.hasBaseUrl()
    ? "include"
    : undefined;
}

/** The form as upstream's ApiService encodes a token request's. */
function formBody(form: Record<string, unknown>): string {
  return Object.keys(form)
    .map((key) => encodeURIComponent(key) + "=" + encodeURIComponent(String(form[key])))
    .join("&");
}

async function answerOf(response: Response): Promise<KeykeeperAnswer> {
  const type = response.headers.get("content-type") ?? "";
  let body: unknown = null;
  if (type.includes("application/json") || type.includes("application/problem+json")) {
    try {
      body = await response.json();
    } catch {
      body = null;
    }
  }
  return { status: response.status, body };
}

/**
 * The recovery code's grant, sent to the token endpoint as upstream's
 * postIdentityToken sends a token request (the same form, headers, and
 * credentials), with its answer as it came, a 200 included.
 */
export async function keykeeperSendRecoveryGrant(
  http: KeykeeperRecoveryHttp,
  form: Record<string, unknown>,
): Promise<KeykeeperAnswer> {
  const response = await http.apiService.fetch(
    new Request(http.environment.getIdentityUrl() + "/connect/token", {
      method: "POST",
      body: formBody(form),
      cache: "no-store",
      credentials: credentials(http),
      headers: {
        "Content-Type": "application/x-www-form-urlencoded; charset=utf-8",
        Accept: "application/json",
        "Device-Type": http.deviceType,
      },
    }),
  );
  return await answerOf(response);
}

/**
 * `POST /api/keykeeper/recovery/finish`, with the recovery session as its
 * bearer token and nothing of any signed-in session's.
 */
export async function keykeeperSendRecoveryFinish(
  http: KeykeeperRecoveryHttp,
  session: string,
  body: KeykeeperRecoveryFinishBody,
): Promise<KeykeeperAnswer> {
  const response = await http.apiService.fetch(
    new Request(http.environment.getApiUrl() + "/keykeeper/recovery/finish", {
      method: "POST",
      body: JSON.stringify(body),
      cache: "no-store",
      credentials: credentials(http),
      headers: {
        Authorization: `Bearer ${session}`,
        "Content-Type": "application/json; charset=utf-8",
        Accept: "application/json",
        "Device-Type": http.deviceType,
      },
    }),
  );
  return await answerOf(response);
}
