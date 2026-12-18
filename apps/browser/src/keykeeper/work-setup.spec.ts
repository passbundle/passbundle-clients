// Keykeeper: the background's half of setting up a work account with the
// install command's emailed code (DESIGN.md, "Joining without typing or
// clicking (D60)", in the meta repo).
import { createHash, webcrypto } from "node:crypto";

import { mock } from "jest-mock-extended";

import { KeykeeperJoinSeals } from "@bitwarden/admin-console/common";
import { Utils } from "@bitwarden/common/platform/misc/utils";
// eslint-disable-next-line no-restricted-imports
import { CryptoFunctionService, LegacyCompatKeyService } from "@bitwarden/legacy-crypto";

import { EnrollmentPlatform } from "./enrollment";
import { KeykeeperWorkSetup, WorkSetupAnswer } from "./work-setup";

const token = "t".repeat(43);
const server = "https://vault.example.test";
const orgPublicKey = Utils.fromBufferToB64(new Uint8Array([1, 2, 3, 4]).buffer);
const fingerprintOf = (b64: string) =>
  createHash("sha256").update(Buffer.from(b64, "base64")).digest("base64url");

const verified: Omit<WorkSetupAnswer, "phrase"> = {
  organizationId: "org-1",
  organizationName: "Acme",
  publicKey: orgPublicKey,
  accountRecovery: true,
  memberHealth: false,
  workAccount: false,
  mspName: null,
  account: false,
  invited: false,
  emailedInvitation: false,
  name: null,
  newAccounts: null,
  listed: true,
  signUp: "a.b.c",
};

type Options = { token?: string | null; server?: string | null; orgKey?: string | null };

function setUp(options: Options = {}) {
  const made: [string, string][] = [];
  const platform = {
    managedToken: async () => ("token" in options ? options.token : token),
    managedServer: async () => ("server" in options ? options.server : server),
    managedJoinParts: async (): Promise<{ secret: string | null; orgKey: string | null }> => ({
      secret: null,
      orgKey: "orgKey" in options ? (options.orgKey ?? null) : fingerprintOf(orgPublicKey),
    }),
    rememberMade: async (email: string, tokenHash: string) => {
      made.push([email, tokenHash]);
    },
  } as unknown as EnrollmentPlatform;
  const cryptoFunctionService = mock<CryptoFunctionService>();
  cryptoFunctionService.hash.mockImplementation(
    async (value) => new Uint8Array(createHash("sha256").update(value).digest()),
  );
  const legacyCompatKeyService = mock<LegacyCompatKeyService>();
  legacyCompatKeyService.getFingerprint.mockResolvedValue(["alpha", "bravo"]);
  const requests: { url: string; body: unknown }[] = [];
  let answer: { status: number; body: unknown } = { status: 200, body: verified };
  const fetcher = async (url: string, init: RequestInit) => {
    requests.push({ url, body: JSON.parse(String(init.body)) });
    // What the code reads of a response, without the browser's Response.
    const { status, body } = answer;
    return { ok: status < 400, status, text: async () => JSON.stringify(body) } as Response;
  };
  const setup = new KeykeeperWorkSetup(
    { platform },
    cryptoFunctionService,
    legacyCompatKeyService,
    new KeykeeperJoinSeals(webcrypto.subtle as unknown as SubtleCrypto),
    fetcher,
  );
  return {
    setup,
    requests,
    made,
    answer: (status: number, body: unknown) => {
      answer = { status, body };
    },
  };
}

describe("setting up a work account with the install command, in the background", () => {
  it("does nothing on a computer without a command, and sends the token nowhere", async () => {
    const noCommand: Options[] = [{ token: null }, { server: null }, { server: "not a url" }];
    for (const options of noCommand) {
      const t = setUp(options);
      expect(await t.setup.handle({ step: "start" })).toBeNull();
      expect(t.requests).toEqual([]);
    }
  });

  it("asks only the server the same policy names, with the token", async () => {
    const t = setUp();
    t.answer(200, { organizationName: "Acme", domains: ["acme.example"], codes: true });
    expect(await t.setup.handle({ step: "start" })).toEqual({
      organizationName: "Acme",
      domains: ["acme.example"],
      codes: true,
    });
    expect(t.requests).toEqual([
      { url: `${server}/api/keykeeper/enrollment/address`, body: { token } },
    ]);
  });

  it("sends the address the person typed for a code, as every check takes it", async () => {
    const t = setUp();
    t.answer(200, { challenge: "c.h.l" });
    expect(await t.setup.handle({ step: "code", email: " Alice@Acme.example " })).toEqual({
      challenge: "c.h.l",
    });
    expect(t.requests[0].body).toEqual({ token, email: "alice@acme.example" });
  });

  it("says the server's own words when it refuses", async () => {
    const t = setUp();
    t.answer(400, { message: "Acme's install command is for acme.example addresses." });
    await expect(t.setup.handle({ step: "code", email: "alice@other.example" })).rejects.toThrow(
      "Acme's install command is for acme.example addresses.",
    );
  });

  it("checks the code, and gives the fingerprint phrase of the key the command names", async () => {
    const t = setUp();
    const answer = await t.setup.handle({
      step: "verify",
      email: "alice@acme.example",
      challenge: "c.h.l",
      code: " 123456 ",
    });
    expect(answer).toEqual({ ...verified, phrase: ["alpha", "bravo"] });
    expect(t.requests[0].body).toEqual({
      token,
      email: "alice@acme.example",
      challenge: "c.h.l",
      code: "123456",
    });
  });

  it("stops before any account is made when the organization's key isn't the one the command names", async () => {
    const t = setUp({ orgKey: fingerprintOf(Utils.fromBufferToB64(new Uint8Array([9]).buffer)) });
    await expect(
      t.setup.handle({ step: "verify", email: "alice@acme.example", challenge: "c", code: "1" }),
    ).rejects.toThrow(
      "Acme's key isn't the one your IT admin's install command names. Ask your IT admin before joining.",
    );
  });

  it("remembers the address it's making an account for, by a hash of the token, never the token", async () => {
    const t = setUp();
    expect(await t.setup.handle({ step: "made", email: "alice@acme.example" })).toBe(true);
    expect(t.made).toEqual([
      ["alice@acme.example", createHash("sha256").update(token).digest("hex")],
    ]);
  });
});
