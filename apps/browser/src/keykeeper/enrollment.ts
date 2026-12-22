// Keykeeper: joining a client organization through the MSP's install command.
// The command gives the extension an enrollment token, and the server it
// belongs to, through browser policy. After the person unlocks an account on
// that server, the extension asks the server which organization the token
// belongs to, asks the person once whether to join it, and joins. When that
// organization enrolls members in account recovery, the person's user key is
// encrypted to the organization's public key first, exactly as upstream's
// enrollment does (PasswordResetEnrollmentServiceImplementation.enroll), and
// the prompt says what that lets its admins do. The join never includes the
// org key; the member waits to be confirmed. See DESIGN.md, "Onboarding
// through the RMM".

import { distinctUntilChanged, filter, firstValueFrom, map, of, switchMap } from "rxjs";

import { JOIN_SECRET, KeykeeperJoinSeals } from "@bitwarden/admin-console/common";
import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { OrganizationService } from "@bitwarden/common/admin-console/abstractions/organization/organization.service.abstraction";
import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { AuthService } from "@bitwarden/common/auth/abstractions/auth.service";
import { AuthenticationStatus } from "@bitwarden/common/auth/enums/authentication-status";
import { getOptionalUserId } from "@bitwarden/common/auth/services/account.service";
import { EnvironmentService } from "@bitwarden/common/platform/abstractions/environment.service";
import { plainErrorMessage } from "@bitwarden/common/platform/keykeeper/plain-errors";
import { Utils } from "@bitwarden/common/platform/misc/utils";
import { SyncService } from "@bitwarden/common/platform/sync";
import { UserId } from "@bitwarden/common/types/guid";
import { KeyService } from "@bitwarden/key-management";
// eslint-disable-next-line no-restricted-imports
import {
  CryptoFunctionService,
  EncryptService,
  LegacyCompatKeyService,
} from "@bitwarden/legacy-crypto";

import { BrowserApi } from "../platform/browser/browser-api";
import BrowserPopupUtils from "../platform/browser/browser-popup-utils";

import {
  JOIN_ANSWER_KEY,
  JOIN_REQUEST_KEY,
  JoinAnswer,
  JoinRequest,
  StoredJoinRequest,
} from "./join-request";

const STORAGE_KEY = "keykeeper.enrollment";
/**
 * The address this browser made an account for, with the install command's
 * code, and a hash of the command's token: that account's first sign-in here
 * joins without the question (DESIGN.md, "Joining without typing or clicking
 * (D60)").
 */
const MADE_KEY = "keykeeper.enrollment.made";
/** How long that lasts. */
const MADE_FOR_MS = 60 * 60 * 1000;
const NOTIFICATION_ID = "keykeeper-enrollment";
const ACCEPTED = 1;
/** After "Not now", ask again at an unlock a week later. */
const ASK_AGAIN_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * The last outcome for each account, for the token it tried. Only a hash of
 * the token is kept: the token itself is a secret that lets anyone ask to join.
 */
export type EnrollmentState = Record<
  string,
  { tokenHash: string; result: "joined" | "declined" | { error: string }; at?: number }
>;

/** What the extension needs from the browser, so the logic can be tested without one. */
export interface EnrollmentPlatform {
  /** The enrollment token from browser policy, if any. */
  managedToken(): Promise<string | null>;
  /** The server browser policy points the extension to, which the token belongs to. */
  managedServer(): Promise<string | null>;
  /**
   * The install command's join secret and the fingerprint of the
   * organization's public key, from browser policy. Commands made before
   * these have neither. See DESIGN.md, "Joins a hacked server can't forge".
   */
  managedJoinParts(): Promise<{ secret: string | null; orgKey: string | null }>;
  load(): Promise<EnrollmentState>;
  save(state: EnrollmentState): Promise<void>;
  notify(title: string, message: string): Promise<void>;
  /**
   * Asks the person whether to join: true to join, false or null (closed) for
   * not now, undefined when the window couldn't open.
   */
  ask(request: JoinRequest, userId: UserId, tokenHash: string): Promise<boolean | null | undefined>;
  /**
   * Calls back when the person answers. The background can sleep while the
   * prompt is open, and then nothing is waiting for the answer anymore.
   */
  onAnswered(listener: () => void): void;
  /**
   * Keykeeper (D60): remembers that this browser made an account for this
   * address with the install command's code, under this token, for an hour.
   */
  rememberMade?(email: string, tokenHash: string): Promise<void>;
  /** The address this browser made an account for under this token, within the hour, or null. */
  madeFor?(tokenHash: string): Promise<string | null>;
  /** Forgets it, once that account has joined. */
  forgetMade?(): Promise<void>;
}

const managed = async (key: string): Promise<unknown> => {
  if (chrome.storage?.managed == null) {
    return null;
  }
  try {
    return (await chrome.storage.managed.get(key))[key] ?? null;
  } catch {
    // No policy store on this browser.
    return null;
  }
};

export const chromeEnrollmentPlatform: EnrollmentPlatform = {
  async managedToken() {
    const token = await managed("enrollmentToken");
    return typeof token === "string" && token.trim() !== "" ? token.trim() : null;
  },
  async managedServer() {
    const environment = (await managed("environment")) as { base?: unknown } | null;
    return typeof environment?.base === "string" && environment.base !== ""
      ? environment.base
      : null;
  },
  async managedJoinParts() {
    const part = async (key: string) => {
      const value = await managed(key);
      return typeof value === "string" && JOIN_SECRET.test(value.trim()) ? value.trim() : null;
    };
    return { secret: await part("joinSecret"), orgKey: await part("orgKeyFingerprint") };
  },
  async load() {
    return (await chrome.storage.local.get(STORAGE_KEY))[STORAGE_KEY] ?? {};
  },
  async save(state) {
    await chrome.storage.local.set({ [STORAGE_KEY]: state });
  },
  async notify(title, message) {
    await chrome.notifications.create(NOTIFICATION_ID, {
      type: "basic",
      iconUrl: chrome.runtime.getURL("images/icon128.png"),
      title,
      message,
      priority: 1,
    });
  },
  async rememberMade(email, tokenHash) {
    await chrome.storage.local.set({
      [MADE_KEY]: { email: email.trim().toLowerCase(), tokenHash, at: Date.now() },
    });
  },
  async madeFor(tokenHash) {
    const made = (await chrome.storage.local.get(MADE_KEY))[MADE_KEY] as
      | { email?: unknown; tokenHash?: unknown; at?: unknown }
      | undefined;
    const fresh =
      typeof made?.at === "number" &&
      Date.now() - made.at >= 0 &&
      Date.now() - made.at < MADE_FOR_MS;
    return fresh && made?.tokenHash === tokenHash && typeof made.email === "string"
      ? made.email
      : null;
  },
  async forgetMade() {
    await chrome.storage.local.remove(MADE_KEY);
  },
  onAnswered(listener) {
    BrowserApi.addListener(chrome.storage.onChanged, (changes, area) => {
      if (area === "session" && changes[JOIN_ANSWER_KEY]?.newValue != null) {
        listener();
      }
    });
  },
  async ask(request, userId, tokenHash) {
    const session = await chrome.storage.session.get([JOIN_REQUEST_KEY, JOIN_ANSWER_KEY]);
    const pending = session[JOIN_REQUEST_KEY] as StoredJoinRequest | undefined;
    const answered = session[JOIN_ANSWER_KEY] as JoinAnswer | undefined;
    // Answered while the background was asleep: use that answer.
    if (
      pending?.userId === userId &&
      pending.tokenHash === tokenHash &&
      answered?.id === pending.id
    ) {
      await chrome.storage.session.remove([JOIN_REQUEST_KEY, JOIN_ANSWER_KEY]);
      return answered.join === true;
    }
    const stored: StoredJoinRequest = { ...request, id: Utils.newGuid(), userId, tokenHash };
    await chrome.storage.session.remove(JOIN_ANSWER_KEY);
    await chrome.storage.session.set({ [JOIN_REQUEST_KEY]: stored });
    return new Promise<boolean | null | undefined>((resolve) => {
      let windowId: number | undefined;
      const finish = (answer: boolean | null | undefined) => {
        BrowserApi.removeListener(chrome.storage.onChanged, onChanged);
        BrowserApi.removeListener(chrome.windows.onRemoved, onRemoved);
        void chrome.storage.session.remove([JOIN_REQUEST_KEY, JOIN_ANSWER_KEY]);
        resolve(answer);
      };
      const onChanged = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
        const answer = changes[JOIN_ANSWER_KEY]?.newValue as JoinAnswer | undefined;
        if (area === "session" && answer?.id === stored.id) {
          finish(answer.join === true);
        }
      };
      const onRemoved = (closed: number) => {
        if (closed === windowId) {
          void chrome.storage.session.get(JOIN_ANSWER_KEY).then((s) => {
            const answer = s[JOIN_ANSWER_KEY] as JoinAnswer | undefined;
            finish(answer?.id === stored.id ? answer.join === true : null);
          });
        }
      };
      BrowserApi.addListener(chrome.storage.onChanged, onChanged);
      BrowserApi.addListener(chrome.windows.onRemoved, onRemoved);
      // A prompt left open from before shows an older question; replace it.
      // (A place partly off the screen falls back to the browser's: openPopout.)
      const url = "popup/index.html#/keykeeper-join";
      const options = { singleActionKey: "keykeeper-join", forceCloseExistingWindows: true };
      void (async () => {
        const opened: chrome.windows.Window | undefined = await BrowserPopupUtils.openPopout(
          url,
          options,
        );
        if (opened?.id == null) {
          finish(undefined);
        } else {
          windowId = opened.id;
        }
      })().catch(() => finish(undefined));
    });
  },
};

type EnrollmentInfo = {
  organizationId: string;
  organizationName: string;
  publicKey: string | null;
  accountRecovery: boolean;
  /** Its admins see how many of members' own passwords are weak, reused, or exposed. */
  memberHealth?: boolean;
};

export type EnrollmentOutcome =
  "no-token" | "other-server" | "msp-staff" | "already-done" | "declined" | "joined" | "failed";

/** The origin of an address, or null when it isn't one. */
function originOf(url: string | null | undefined): string | null {
  try {
    const parsed = new URL(url ?? "");
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.origin : null;
  } catch {
    return null;
  }
}

/**
 * Why an install command's token can't be used from this account: the
 * browser policy names another server, or none. Names only the servers'
 * addresses; the token goes nowhere.
 */
function otherServerProblem(
  server: string | null,
  signedInTo: string | null,
): { title: string; message: string } {
  if (server == null) {
    return {
      title: "Couldn't join your organization",
      message:
        "Your IT admin's install command doesn't say which server it's for, so this browser can't join you to your organization. Ask your IT admin to run it again with the server's address.",
    };
  }
  const host = new URL(server).host;
  const yours = signedInTo == null ? "another server" : new URL(signedInTo).host;
  return {
    title: `Sign in to ${host} to join your organization`,
    message: `Your IT admin set up this browser for ${host}, but you're signed in to ${yours}. To join your organization, sign in to ${host} instead.`,
  };
}

export class KeykeeperEnrollment {
  /** The run in progress for each account, so an unlock and a late answer can't both join. */
  private readonly running = new Map<UserId, Promise<EnrollmentOutcome>>();

  constructor(
    private readonly accountService: AccountService,
    private readonly authService: AuthService,
    private readonly apiService: ApiService,
    private readonly keyService: KeyService,
    private readonly legacyCompatKeyService: LegacyCompatKeyService,
    private readonly encryptService: EncryptService,
    private readonly syncService: SyncService,
    private readonly environmentService: EnvironmentService,
    private readonly organizationService: OrganizationService,
    private readonly cryptoFunctionService: CryptoFunctionService,
    // Read by the set-up page's background work (work-setup.ts), which uses
    // the same managed settings.
    readonly platform: EnrollmentPlatform = chromeEnrollmentPlatform,
    private readonly seals = new KeykeeperJoinSeals(),
  ) {}

  /** Tries to join whenever an account is unlocked, and when the person answers the prompt. */
  init() {
    this.platform.onAnswered(() => {
      void (async () => {
        const userId = await firstValueFrom(
          this.accountService.activeAccount$.pipe(getOptionalUserId),
        );
        if (
          userId != null &&
          (await firstValueFrom(this.authService.authStatusFor$(userId))) ===
            AuthenticationStatus.Unlocked
        ) {
          await this.run(userId);
        }
      })();
    });
    this.accountService.activeAccount$
      .pipe(
        getOptionalUserId,
        switchMap((userId) =>
          userId == null
            ? of(null)
            : this.authService
                .authStatusFor$(userId)
                .pipe(map((status) => (status === AuthenticationStatus.Unlocked ? userId : null))),
        ),
        distinctUntilChanged(),
        filter((userId): userId is UserId => userId != null),
      )
      .subscribe((userId) => void this.run(userId));
  }

  /**
   * The one organization key this browser may enroll someone's user key to
   * at unlock: the install command's fingerprint of it, from browser policy,
   * never from the server. Null without one. See recovery-at-unlock.ts.
   */
  async recoveryPin(): Promise<string | null> {
    return (await this.platform.managedJoinParts()).orgKey;
  }

  /**
   * Asks to join the organization the managed token belongs to, once per
   * account and token, and joins if the person says so.
   */
  run(userId: UserId): Promise<EnrollmentOutcome> {
    const running = this.running.get(userId);
    if (running != null) {
      return running;
    }
    const run = this.runOnce(userId).finally(() => this.running.delete(userId));
    this.running.set(userId, run);
    return run;
  }

  private async runOnce(userId: UserId): Promise<EnrollmentOutcome> {
    const token = await this.platform.managedToken();
    if (token == null) {
      return "no-token";
    }
    // The token's SHA-256, to remember it by without keeping it.
    const tokenHash = Utils.fromBufferToHex(
      (await this.cryptoFunctionService.hash(token, "sha256")).buffer,
    );
    const state = await this.platform.load();
    const previous = state[userId];
    // The token goes only to the server the same policy names: never to
    // another account's server. Signed in somewhere else, the person hears
    // why nothing happens, once, and the token goes nowhere.
    const environment = await firstValueFrom(this.environmentService.getEnvironment$(userId));
    const server = originOf(await this.platform.managedServer());
    const signedInTo = originOf(environment?.getWebVaultUrl());
    if (server == null || server !== signedInTo) {
      await this.tellOnce(
        state,
        userId,
        tokenHash,
        previous,
        otherServerProblem(server, signedInTo),
      );
      return "other-server";
    }
    if (previous?.tokenHash === tokenHash) {
      if (previous.result === "joined") {
        return "already-done";
      }
      if (previous.result === "declined" && Date.now() - (previous.at ?? 0) < ASK_AGAIN_MS) {
        return "declined";
      }
    }

    try {
      // MSP staff sign in on clients' computers; they never join a client this way.
      const parts = await this.platform.managedJoinParts();
      const msps: { data: unknown[] } = await this.apiService.send(
        "GET",
        "/keykeeper/msp",
        null,
        true,
        true,
      );
      if (msps.data.length > 0) {
        return "msp-staff";
      }
      const info: EnrollmentInfo = await this.apiService.send(
        "POST",
        "/keykeeper/enrollment/info",
        { token },
        true,
        true,
      );
      // The organization's key must be the one the install command names, so
      // a hacked server can't swap in its own and get people's user keys.
      if (parts.orgKey != null) {
        const fingerprint =
          info.publicKey == null
            ? null
            : await this.seals.fingerprint(Utils.fromB64ToArray(info.publicKey));
        if (fingerprint !== parts.orgKey) {
          throw new Error(
            `${info.organizationName}'s key isn't the one your IT admin's install command names. Ask your IT admin before joining.`,
          );
        }
      } else if (info.accountRecovery) {
        throw new Error(
          `Joining ${info.organizationName} needs a newer install command. Ask your IT admin to run it again.`,
        );
      }
      const organizations = await firstValueFrom(this.organizationService.organizations$(userId));
      if (organizations.some((o) => o.id === info.organizationId)) {
        state[userId] = { tokenHash, result: "joined" };
        await this.platform.save(state);
        return "already-done";
      }
      // Keykeeper (D60): an account this browser made moments ago, with the
      // install command's code at the company's domains, joins without the
      // question: the page that made it said all of this first. The device
      // that made it is the one that knows it's new; any other account,
      // existing ones included, is asked as before.
      const madeFor = (await this.platform.madeFor?.(tokenHash)) ?? null;
      let newHere = false;
      if (madeFor != null) {
        const accounts = await firstValueFrom(this.accountService.accounts$);
        newHere = accounts?.[userId]?.email?.trim().toLowerCase() === madeFor;
      }
      let answer: boolean | null | undefined = true;
      if (!newHere) {
        answer = await this.platform.ask(
          {
            organizationName: info.organizationName,
            accountRecovery: info.accountRecovery,
            memberHealth: info.memberHealth === true,
            fingerprint: info.publicKey
              ? await this.legacyCompatKeyService.getFingerprint(
                  info.organizationId,
                  Utils.fromB64ToArray(info.publicKey),
                )
              : null,
            adminElsewhere: organizations
              .filter((o) => o.isOwner || o.isAdmin)
              .map((o) => o.name),
          },
          userId,
          tokenHash,
        );
      }
      if (answer === undefined) {
        throw new Error(
          `Couldn't open the window asking whether to join ${info.organizationName}. Unlock again to see it.`,
        );
      }
      if (answer !== true) {
        state[userId] = { tokenHash, result: "declined", at: Date.now() };
        await this.platform.save(state);
        return "declined";
      }
      const resetPasswordKey = info.accountRecovery
        ? await this.recoveryKey(userId, info.publicKey)
        : undefined;
      const joined: { status: number } = await this.apiService.send(
        "POST",
        "/keykeeper/enrollment/join",
        { token, resetPasswordKey, proof: await this.proof(userId, info, parts.secret) },
        true,
        true,
      );
      state[userId] = { tokenHash, result: "joined" };
      await this.platform.save(state);
      if (newHere) {
        await this.platform.forgetMade?.();
      }
      if (joined.status === ACCEPTED) {
        await this.platform.notify(
          `You joined ${info.organizationName}`,
          "An admin will confirm you shortly.",
        );
      }
      await this.syncService.fullSync(true);
      return "joined";
    } catch (e) {
      const error = plainErrorMessage(e);
      await this.tellOnce(state, userId, tokenHash, previous, {
        title: "Couldn't join your organization",
        message: error,
      });
      return "failed";
    }
  }

  /**
   * Tells the person about a problem once per problem and token, not at
   * every unlock, judged by the outcome before this run (`previous`).
   */
  private async tellOnce(
    state: EnrollmentState,
    userId: UserId,
    tokenHash: string,
    previous: EnrollmentState[string] | undefined,
    problem: { title: string; message: string },
  ) {
    const sameAsBefore =
      previous?.tokenHash === tokenHash &&
      typeof previous.result === "object" &&
      previous.result.error === problem.message;
    if (!sameAsBefore) {
      await this.platform.notify(problem.title, problem.message);
    }
    state[userId] = { tokenHash, result: { error: problem.message } };
    await this.platform.save(state);
  }

  /**
   * That this join knew the install command's secret, bound to the person's
   * public key as this device derives it from their private key, never as the
   * server says. Apps that confirm on their own check it.
   */
  private async proof(
    userId: UserId,
    info: EnrollmentInfo,
    secret: string | null,
  ): Promise<string | undefined> {
    // Keykeeper: a version 2 proof, bound to the account's quantum-safe
    // public key as this device makes it from the account's own seed.
    const hybridKey = await firstValueFrom(this.keyService.hybridKeyPair$(userId));
    if (secret == null || hybridKey == null) {
      return undefined;
    }
    return this.seals.joinProof(secret, info.organizationId, userId, hybridKey.publicKey);
  }

  /** The user key encrypted to the organization's public key, as upstream's enrollment does. */
  private async recoveryKey(userId: UserId, publicKey: string | null): Promise<string> {
    if (!publicKey) {
      throw new Error("The organization has no public key for account recovery.");
    }
    const userKey = await firstValueFrom(this.keyService.userKey$(userId));
    if (userKey == null) {
      throw new Error("Unlock to join your organization.");
    }
    const encrypted = await this.encryptService.encapsulateKeyUnsigned(
      userKey,
      Utils.fromB64ToArray(publicKey),
    );
    return encrypted.encryptedString;
  }
}
