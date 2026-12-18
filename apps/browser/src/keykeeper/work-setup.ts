// Keykeeper: setting up a work account on a computer the install command set
// up, for someone without an invitation (someone invited opens the invitation
// their company emailed them). The extension's first screen says both; this is
// the background's half of the second: it asks the command's server (the one
// the same browser policy names, never another) for the organization's name,
// emails a code to the address the person typed, and checks the code. Only
// then does the server say what it knows about the address, and give a token
// to make the account with. The account this browser makes is remembered for
// an hour, so its sign-in joins without the "Join?" question (enrollment.ts).
// Nothing is read from the computer to guess who's at it. See DESIGN.md,
// "Joining without typing or clicking (D60)", in the meta repo.

import { KeykeeperJoinSeals } from "@bitwarden/admin-console/common";
import { Utils } from "@bitwarden/common/platform/misc/utils";
// eslint-disable-next-line no-restricted-imports
import { CryptoFunctionService, LegacyCompatKeyService } from "@bitwarden/legacy-crypto";

import { EnrollmentPlatform } from "./enrollment";

/** The message the set-up page sends the background, with a step. */
export const WORK_SETUP = "keykeeper.workSetup";

export type WorkSetupStep =
  | { step: "start" }
  | { step: "code"; email: string }
  | { step: "verify"; email: string; challenge: string; code: string }
  | { step: "made"; email: string };

/** What the extension's first screen and set-up page may offer. */
export type WorkSetupStart = {
  organizationName: string;
  domains: string[];
  /** Whether codes can be sent: the server sends email and the command has domains. */
  codes: boolean;
};

/** What the server knows about a proved address, and the fingerprint phrase. */
export type WorkSetupAnswer = {
  organizationId: string;
  organizationName: string;
  publicKey: string | null;
  accountRecovery: boolean;
  memberHealth: boolean;
  workAccount: boolean;
  mspName: string | null;
  account: boolean;
  invited: boolean;
  emailedInvitation: boolean;
  name: string | null;
  newAccounts: string | null;
  /** On the organization's list: an invitation waits for the address (D61). */
  listed: boolean;
  signUp: string | null;
  /** The organization's fingerprint phrase, made here from its key, or null. */
  phrase: string[] | null;
};

/** The origin of an address, or null when it isn't one. */
function originOf(url: string | null | undefined): string | null {
  try {
    const parsed = new URL(url ?? "");
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.origin : null;
  } catch {
    return null;
  }
}

export class KeykeeperWorkSetup {
  constructor(
    /** The install command's managed settings, as the join reads them (tests swap them there). */
    private readonly enrollment: { platform: EnrollmentPlatform },
    private readonly cryptoFunctionService: CryptoFunctionService,
    private readonly legacyCompatKeyService: LegacyCompatKeyService,
    private readonly seals = new KeykeeperJoinSeals(),
    private readonly fetcher: (url: string, init: RequestInit) => Promise<Response> = (url, init) =>
      fetch(url, init),
  ) {}

  /** Answers the set-up page. */
  async handle(message: WorkSetupStep): Promise<unknown> {
    switch (message.step) {
      case "start":
        return this.start();
      case "code":
        return this.code(message.email);
      case "verify":
        return this.verify(message.email, message.challenge, message.code);
      case "made":
        return this.made(message.email);
      default:
        throw new Error("Not a step of setting up a work account");
    }
  }

  /** The command's token and its server, or null on a computer without one. */
  private async command(): Promise<{ token: string; server: string } | null> {
    const platform = this.enrollment.platform;
    const token = await platform.managedToken();
    const server = originOf(await platform.managedServer());
    return token == null || server == null ? null : { token, server };
  }

  private async post<T>(server: string, path: string, body: object): Promise<T> {
    const response = await this.fetcher(`${server}/api${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(body),
      credentials: "omit",
      cache: "no-store",
    });
    const text = await response.text();
    let json: unknown = null;
    try {
      json = text === "" ? null : JSON.parse(text);
    } catch {
      // Not JSON: said below.
    }
    if (!response.ok) {
      const said = (json as { message?: unknown } | null)?.message;
      throw new Error(
        typeof said === "string" && said !== ""
          ? said
          : "PassBundle's server didn't answer. Check your connection, then try again.",
      );
    }
    return json as T;
  }

  /** The organization the command joins, or null on a computer without a command. */
  async start(): Promise<WorkSetupStart | null> {
    const command = await this.command();
    if (command == null) {
      return null;
    }
    return this.post<WorkSetupStart>(command.server, "/keykeeper/enrollment/address", {
      token: command.token,
    });
  }

  /** Emails a code to the address the person typed, and answers its challenge. */
  async code(email: string): Promise<{ challenge: string }> {
    const command = await this.need();
    return this.post(command.server, "/keykeeper/enrollment/address/code", {
      token: command.token,
      email: email.trim().toLowerCase(),
    });
  }

  /**
   * Checks the code, and, before any account is made, that the organization's
   * key is the one the command names, so a swapped key stops here.
   */
  async verify(email: string, challenge: string, code: string): Promise<WorkSetupAnswer> {
    const command = await this.need();
    const answer = await this.post<Omit<WorkSetupAnswer, "phrase">>(
      command.server,
      "/keykeeper/enrollment/address/verify",
      { token: command.token, email: email.trim().toLowerCase(), challenge, code: code.trim() },
    );
    const { orgKey } = await this.enrollment.platform.managedJoinParts();
    if (orgKey != null) {
      const fingerprint =
        answer.publicKey == null
          ? null
          : await this.seals.fingerprint(Utils.fromB64ToArray(answer.publicKey));
      if (fingerprint !== orgKey) {
        throw new Error(
          `${answer.organizationName}'s key isn't the one your IT admin's install command names. Ask your IT admin before joining.`,
        );
      }
    } else if (answer.accountRecovery) {
      throw new Error(
        `Joining ${answer.organizationName} needs a newer install command. Ask your IT admin to run it again.`,
      );
    }
    const phrase = answer.publicKey
      ? await this.legacyCompatKeyService.getFingerprint(
          answer.organizationId,
          Utils.fromB64ToArray(answer.publicKey),
        )
      : null;
    return { ...answer, phrase };
  }

  /**
   * Remembers that this browser is making an account for this address under
   * this command, just before it does: that account's sign-in here, within
   * the hour, joins without the question.
   */
  async made(email: string): Promise<boolean> {
    const command = await this.need();
    const tokenHash = Utils.fromBufferToHex(
      (await this.cryptoFunctionService.hash(command.token, "sha256")).buffer,
    );
    await this.enrollment.platform.rememberMade?.(email, tokenHash);
    return true;
  }

  private async need(): Promise<{ token: string; server: string }> {
    const command = await this.command();
    if (command == null) {
      throw new Error("This browser has no install command from your IT team.");
    }
    return command;
  }
}
