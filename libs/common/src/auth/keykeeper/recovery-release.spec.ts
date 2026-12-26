/**
 * Node's fetch globals (Request, Response), which jsdom lacks.
 * @jest-environment ../../libs/shared/test.environment.ts
 */

// Keykeeper: after the wait (DESIGN.md, "The recovery code (D47.1)", "Using
// it", steps 6 to 8, "The recovery session", and "Finishing"): the release
// read strictly, a save without a sign-in told apart, and both requests sent
// as upstream's ApiService sends its own, finishing with the recovery session
// as its only bearer token.

import { mock } from "jest-mock-extended";

import { ApiService } from "../../abstractions/api.service";
import { MasterPasswordPolicyOptions } from "../../admin-console/models/domain/master-password-policy-options";
import { ClientType } from "../../enums";
import { Environment } from "../../platform/abstractions/environment.service";

import {
  keykeeperParseRecoveryRelease,
  KeykeeperRecoveryFinishBody,
  KeykeeperRecoveryHttp,
  keykeeperRecoverySaved,
  keykeeperSendRecoveryFinish,
  keykeeperSendRecoveryGrant,
} from "./recovery-release";

const SESSION = "c2Vzc2lvbi10b2tlbi1mb3ItdGhlLXJlY292ZXJ5LTE";
const CHALLENGE = "Y2hhbGxlbmdlLWJ5dGVzLWZvci10aGUtcmVjb3Zlcnk=";
const WRAP =
  "2.wMHCw8TFxsfIycrLzM3Ozw==|VEnNVHytUdPNOF3rN4WRAC0q1jElp+lEA7QEbfknGSPPKgMyEBqxWv0Ix9wNSyGl1ZHaKcFRz5Qs8PFlnr8C2WJ8M2JeAhJhGBqIRj7z8YY=|vQ6r2yCmwGmQ0IQyW3IiS0rgo6Yv7Q8U0x0g5H7u3oA=";
const USER_ID = "b3e6a9d2-5c8f-4e1b-a4d7-0f2c6e9b3a58";

/** The first release, as the server answers it (section 3, "Coming back: release"). */
function released(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    KeykeeperRecoverySession: SESSION,
    expires_in: 900,
    UserId: USER_ID,
    PrivateKey: "2.aXY=|ZGF0YQ==|bWFj",
    KeykeeperKemPrivateKey: null,
    Kdf: 0,
    KdfIterations: 600000,
    KdfMemory: null,
    KdfParallelism: null,
    KeykeeperRecovery: { kind: "code", wrap: WRAP, challenge: CHALLENGE },
    MasterPasswordPolicy: NO_POLICY,
    ...overrides,
  };
}

/** What the server sends when no organization asks anything of the master password. */
const NO_POLICY = { Object: "masterPasswordPolicy" };

/** An organization's policy: at least 20 characters and a number. */
const POLICY = {
  MinComplexity: null as number | null,
  MinLength: 20,
  RequireLower: false,
  RequireUpper: false,
  RequireNumbers: true,
  RequireSpecial: false,
  EnforceOnLogin: false,
  Object: "masterPasswordPolicy",
};

describe("keykeeperParseRecoveryRelease", () => {
  it("reads the first release: the session, the account's keys and KDF settings, and the wrap", () => {
    expect(keykeeperParseRecoveryRelease(released())).toEqual({
      kind: "code",
      session: { token: SESSION, expiresIn: 900, challenge: CHALLENGE },
      masterPasswordPolicy: null,
      userId: USER_ID,
      privateKey: "2.aXY=|ZGF0YQ==|bWFj",
      kemPrivateKey: null,
      kdf: { kdfType: 0, iterations: 600000 },
      wrap: WRAP,
    });
  });

  it("reads Argon2id's settings and the hybrid private form", () => {
    const release = keykeeperParseRecoveryRelease(
      released({
        Kdf: 1,
        KdfIterations: 6,
        KdfMemory: 64,
        KdfParallelism: 4,
        KeykeeperKemPrivateKey: "2.a2Vt|a2Vt|a2Vt",
      }),
    );

    expect(release).toMatchObject({
      kind: "code",
      kdf: { kdfType: 1, iterations: 6, memory: 64, parallelism: 4 },
      kemPrivateKey: "2.a2Vt|a2Vt|a2Vt",
    });
  });

  it("reads a fresh session: the session and its challenge, and the policy", () => {
    expect(
      keykeeperParseRecoveryRelease({
        KeykeeperRecoverySession: SESSION,
        expires_in: 900,
        MasterPasswordPolicy: NO_POLICY,
        KeykeeperRecovery: { kind: "session", challenge: CHALLENGE },
      }),
    ).toEqual({
      kind: "session",
      session: { token: SESSION, expiresIn: 900, challenge: CHALLENGE },
      masterPasswordPolicy: null,
    });
  });

  it("reads the organizations' master password policy, on the first release and a fresh session", () => {
    const first = keykeeperParseRecoveryRelease(released({ MasterPasswordPolicy: POLICY }));
    const fresh = keykeeperParseRecoveryRelease({
      KeykeeperRecoverySession: SESSION,
      expires_in: 900,
      MasterPasswordPolicy: POLICY,
      KeykeeperRecovery: { kind: "session", challenge: CHALLENGE },
    });

    for (const release of [first, fresh]) {
      expect(release?.masterPasswordPolicy).toBeInstanceOf(MasterPasswordPolicyOptions);
      expect(release?.masterPasswordPolicy).toMatchObject({
        minComplexity: 0,
        minLength: 20,
        requireUpper: false,
        requireLower: false,
        requireNumbers: true,
        requireSpecial: false,
        enforceOnLogin: false,
      });
    }
  });

  it("takes a policy that asks nothing as none", () => {
    const release = keykeeperParseRecoveryRelease(
      released({
        MasterPasswordPolicy: {
          ...POLICY,
          MinLength: 0,
          RequireNumbers: false,
          EnforceOnLogin: true,
        },
      }),
    );

    expect(release?.masterPasswordPolicy).toBeNull();
  });

  it.each([
    ["no session", { KeykeeperRecoverySession: undefined }],
    ["a session that isn't 43 characters of base64url", { KeykeeperRecoverySession: "abc" }],
    ["a JWT for a session", { KeykeeperRecoverySession: "eyJhbGciOi.eyJzdWIiOi.c2ln" }],
    [
      "a challenge that isn't 32 bytes",
      { KeykeeperRecovery: { kind: "code", wrap: WRAP, challenge: "c2hvcnQ=" } },
    ],
    [
      "a challenge in base64url",
      {
        KeykeeperRecovery: {
          kind: "code",
          wrap: WRAP,
          challenge: "Y2hhbGxlbmdlLWJ5dGVzLWZvci10aGUtcmVjb3Zlcnk",
        },
      },
    ],
    ["another kind", { KeykeeperRecovery: { kind: "helper", challenge: CHALLENGE } }],
    ["no wrap", { KeykeeperRecovery: { kind: "code", challenge: CHALLENGE } }],
    ["no account id", { UserId: null }],
    ["no private key", { PrivateKey: "" }],
    ["no KDF", { Kdf: null }],
    ["PBKDF2 without iterations", { KdfIterations: 0 }],
    ["Argon2id without its memory", { Kdf: 1, KdfIterations: 6, KdfParallelism: 4 }],
    ["iterations as text", { KdfIterations: "600000" }],
    ["a hybrid private form that isn't text", { KeykeeperKemPrivateKey: 7 }],
    // The server always sends it: without it, an organization's rules would go unasked.
    ["no master password policy", { MasterPasswordPolicy: undefined }],
    ["a master password policy of null", { MasterPasswordPolicy: null }],
    ["a policy's length as text", { MasterPasswordPolicy: { ...POLICY, MinLength: "20" } }],
    ["a policy's rule as text", { MasterPasswordPolicy: { ...POLICY, RequireNumbers: "yes" } }],
  ])("refuses a release with %s", (_, overrides) => {
    expect(keykeeperParseRecoveryRelease(released(overrides))).toBeNull();
  });

  it("refuses what isn't an object", () => {
    expect(keykeeperParseRecoveryRelease(null)).toBeNull();
    expect(keykeeperParseRecoveryRelease("released")).toBeNull();
  });
});

describe("keykeeperRecoverySaved", () => {
  it("tells a save that single sign-on must follow, with the server's sentence", () => {
    expect(
      keykeeperRecoverySaved({
        status: 400,
        body: {
          error: "invalid_grant",
          error_description: "Your organization requires you to sign in with single sign-on.",
          SsoOrganizationIdentifier: "acme",
          ErrorModel: { Message: "Your organization requires you to sign in with single sign-on." },
        },
      }),
    ).toEqual({ singleSignOn: "Your organization requires you to sign in with single sign-on." });
  });

  it("tells a save that a two-step rule's setup must follow", () => {
    expect(
      keykeeperRecoverySaved({
        status: 400,
        body: {
          error: "invalid_grant",
          error_description: "Acme Dental requires two-step login.",
          KeykeeperTwoStepSetup: "setup-token",
          KeykeeperTwoStepRequiredBy: ["Acme Dental"],
          ErrorModel: { Message: "Acme Dental requires two-step login." },
        },
      }),
    ).toEqual({ singleSignOn: null });
  });

  it("tells a save that a sign-in with the second step must follow", () => {
    expect(
      keykeeperRecoverySaved({
        status: 400,
        body: {
          error: "invalid_grant",
          error_description:
            "Your new master password is saved. Sign in with it and your second step.",
          KeykeeperAskSecondStep: true,
        },
      }),
    ).toEqual({ singleSignOn: null });
  });

  it("isn't any other refusal", () => {
    expect(
      keykeeperRecoverySaved({
        status: 400,
        body: { message: "This request has ended. Start again." },
      }),
    ).toBeNull();
    expect(
      keykeeperRecoverySaved({ status: 401, body: { SsoOrganizationIdentifier: "acme" } }),
    ).toBeNull();
    expect(keykeeperRecoverySaved({ status: 400, body: null })).toBeNull();
  });
});

describe("sending after the wait", () => {
  let fetched: Request[];
  let http: KeykeeperRecoveryHttp;
  let answer: Response;

  beforeEach(() => {
    fetched = [];
    answer = new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { "content-type": "application/json; charset=utf-8" },
    });
    const apiService = mock<ApiService>();
    apiService.fetch.mockImplementation(async (request: Request) => {
      fetched.push(request);
      return answer;
    });
    const environment = mock<Environment>();
    environment.getIdentityUrl.mockReturnValue("https://vault.example.test/identity");
    environment.getApiUrl.mockReturnValue("https://vault.example.test/api");
    environment.hasBaseUrl.mockReturnValue(true);
    http = { apiService, environment, clientType: ClientType.Web, deviceType: "10" };
  });

  it("sends the grant to the token endpoint as a token request is sent, and reads a 200 as it is", async () => {
    const result = await keykeeperSendRecoveryGrant(http, {
      grant_type: "keykeeper_recovery_code",
      deviceType: 10,
      keykeeperRecoveryProof: "Xs/k7FWwm903nrPVMXBVc4pjWrZvrCBkKl6BgeDk7kQ=",
      keykeeperRecoveryId: "6f1c2a9e",
    });

    expect(result).toEqual({ status: 200, body: { ok: true } });
    const [request] = fetched;
    expect(request.url).toBe("https://vault.example.test/identity/connect/token");
    expect(request.method).toBe("POST");
    expect(request.credentials).toBe("include");
    expect(request.headers.get("Content-Type")).toBe(
      "application/x-www-form-urlencoded; charset=utf-8",
    );
    expect(request.headers.get("Device-Type")).toBe("10");
    expect(request.headers.get("Authorization")).toBeNull();
    expect(await request.text()).toBe(
      "grant_type=keykeeper_recovery_code&deviceType=10&keykeeperRecoveryProof=Xs%2Fk7FWwm903nrPVMXBVc4pjWrZvrCBkKl6BgeDk7kQ%3D&keykeeperRecoveryId=6f1c2a9e",
    );
  });

  it("finishes with the recovery session as the bearer token and the body as JSON", async () => {
    const body: KeykeeperRecoveryFinishBody = {
      masterPasswordHash: "hash",
      key: "2.aXY=|ZGF0YQ==|bWFj",
      kdf: { kdfType: 0, iterations: 600000 },
      recoveryCodeProofHash: "proof-hash",
      recoveryCodeWrap: WRAP,
      signature: "signature",
      clientId: "web",
    };

    await keykeeperSendRecoveryFinish(http, SESSION, body);

    const [request] = fetched;
    expect(request.url).toBe("https://vault.example.test/api/keykeeper/recovery/finish");
    expect(request.method).toBe("POST");
    expect(request.headers.get("Authorization")).toBe(`Bearer ${SESSION}`);
    expect(request.headers.get("Content-Type")).toBe("application/json; charset=utf-8");
    expect(await request.text()).toBe(JSON.stringify(body));
  });

  it("sends no credentials from the web vault on its own address, as upstream doesn't", async () => {
    (http.environment.hasBaseUrl as jest.Mock).mockReturnValue(false);

    await keykeeperSendRecoveryGrant(http, { grant_type: "keykeeper_recovery_code" });

    expect(fetched[0].credentials).toBe("same-origin");
  });

  it("reads an answer without JSON as having no body", async () => {
    answer = new Response("Unauthorized", { status: 401 });

    expect(
      await keykeeperSendRecoveryFinish(http, SESSION, {} as KeykeeperRecoveryFinishBody),
    ).toEqual({ status: 401, body: null });
  });
});
