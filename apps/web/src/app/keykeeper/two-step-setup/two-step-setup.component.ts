import {
  ChangeDetectionStrategy,
  Component,
  NgZone,
  OnDestroy,
  OnInit,
  signal,
} from "@angular/core";
import { FormControl, FormGroup, Validators } from "@angular/forms";
import { Router } from "@angular/router";
import { firstValueFrom } from "rxjs";

import {
  KEYKEEPER_TWO_STEP_SETUP,
  KeykeeperTwoStepSetupSession,
  keykeeperNamesPhrase,
  keykeeperTakeTwoStepHandoff,
} from "@bitwarden/auth/angular";
import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { keykeeperRecentlyTypedPassword } from "@bitwarden/common/auth/keykeeper/typed-password";
import { WebAuthnChallengeResponse } from "@bitwarden/common/auth/models/response/web-authn-challenge.response";
import { PasswordPreloginService } from "@bitwarden/common/auth/password-prelogin";
import { ErrorResponse } from "@bitwarden/common/models/response/error.response";
import { EnvironmentService } from "@bitwarden/common/platform/abstractions/environment.service";
import { PlatformUtilsService } from "@bitwarden/common/platform/abstractions/platform-utils.service";
import { plainErrorMessage } from "@bitwarden/common/platform/keykeeper/plain-errors";
import { MessageSender } from "@bitwarden/common/platform/messaging";
import { ServerNotificationsService } from "@bitwarden/common/platform/server-notifications";
import { Fido2Utils } from "@bitwarden/common/platform/services/fido2/fido2-utils";
import { SyncService } from "@bitwarden/common/platform/sync";
import { ToastService } from "@bitwarden/components";
// eslint-disable-next-line no-restricted-imports
import { LegacyCompatKeyService } from "@bitwarden/legacy-crypto";

import { SharedModule } from "../../shared";

/** What the server says about the setup session. */
type SetupInfo = {
  email: string;
  requiredBy: string[];
  hasMasterPassword: boolean;
  /** Whether a method that counts is there already. */
  qualifying?: boolean;
  methods: { authenticator: boolean; webauthn: boolean; duo: boolean };
};

type Step = "loading" | "choose" | "authenticator" | "webauthn" | "duo" | "done" | "problem";

/** Upstream's QR code library, which the web vault serves (scripts/qrious.min.js). */
type QRiousConstructor = new (options: {
  element: HTMLElement | null;
  value: string;
  size: number;
}) => unknown;
const qrious = () => (window as unknown as { QRious?: QRiousConstructor }).QRious;

/**
 * Keykeeper: "Set up two-step login to continue". Someone whose organization
 * requires two-step login (of its admins, or of everyone) and who hasn't set
 * up a method that counts gets a setup session from their sign-in instead of a
 * login. This page uses it, and nothing else does: an authenticator app, a
 * security key or passkey, or Duo, set up with upstream's own endpoints, which
 * still check the master password. The session ends when a method is set up;
 * the page shows the recovery code, and the person signs in as usual. See
 * DESIGN.md, "Two-step login for admins". Someone a rule came to cover while
 * their web vault was open sets it up here with that session, and goes on into
 * their vault (DESIGN.md, "Straight to set-up").
 */
@Component({
  selector: "app-keykeeper-two-step-setup",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [SharedModule],
  template: `
    @switch (step()) {
      @case ("choose") {
        <div data-testid="two-step-setup-choose">
          <h2 bitTypography="h4">Set up two-step login to continue</h2>
          <p bitTypography="body1" data-testid="two-step-setup-why">
            @if (requiredBy()) {
              Two-step login is required at {{ requiredBy() }}, so set it up before you go on.
            } @else {
              Your organization requires two-step login, so set it up before you go on.
            }
            Choose how you'll confirm it's you each time you sign in. Email codes don't count here.
          </p>
          @if (!haveHash()) {
            <bit-form-field>
              <bit-label>Master password</bit-label>
              <input
                bitInput
                type="password"
                [formControl]="masterPassword"
                autocomplete="current-password"
                data-testid="two-step-setup-password"
              />
              <bit-hint
                >To confirm it's you, as when you change two-step login in Settings.</bit-hint
              >
            </bit-form-field>
          }
          <div class="tw-flex tw-flex-col tw-gap-2">
            @if (info()?.methods?.authenticator) {
              <button
                bitButton
                buttonType="primary"
                type="button"
                [block]="true"
                [loading]="busy()"
                (click)="startAuthenticator()"
                data-testid="two-step-setup-authenticator"
              >
                Use an authenticator app
              </button>
            }
            @if (info()?.methods?.webauthn) {
              <button
                bitButton
                buttonType="secondary"
                type="button"
                [block]="true"
                [disabled]="busy()"
                (click)="startWebAuthn()"
              >
                Use a security key or passkey
              </button>
            }
            @if (info()?.methods?.duo) {
              <button
                bitButton
                buttonType="secondary"
                type="button"
                [block]="true"
                [disabled]="busy()"
                (click)="startDuo()"
              >
                Use Duo
              </button>
            }
            @if (signedIn()) {
              <button
                bitButton
                buttonType="secondary"
                type="button"
                [block]="true"
                (click)="signOut()"
                data-testid="two-step-setup-sign-out"
              >
                Sign out
              </button>
            } @else {
              <button
                bitButton
                buttonType="secondary"
                type="button"
                [block]="true"
                (click)="leave()"
              >
                Back to sign in
              </button>
            }
          </div>
        </div>
      }
      @case ("authenticator") {
        <form
          [formGroup]="authenticatorForm"
          [bitSubmit]="turnOnAuthenticator"
          data-testid="two-step-setup-authenticator-step"
        >
          <p bitTypography="body1">
            Scan this code with your authenticator app, or enter the key by hand. Then enter the
            six-digit code it shows.
          </p>
          <div class="tw-mb-4 tw-flex tw-justify-center">
            <canvas id="keykeeper-two-step-qr"></canvas>
          </div>
          <p bitTypography="body2">
            Key:
            <code class="tw-break-all" data-testid="two-step-setup-key">{{ key() }}</code>
          </p>
          <bit-form-field>
            <bit-label>Verification code</bit-label>
            <input
              bitInput
              type="text"
              inputmode="numeric"
              autocomplete="one-time-code"
              formControlName="code"
              data-testid="two-step-setup-code"
            />
          </bit-form-field>
          <div class="tw-flex tw-gap-2">
            <button bitButton bitFormButton buttonType="primary" type="submit">Turn on</button>
            <button bitButton buttonType="secondary" type="button" (click)="back()">Back</button>
          </div>
        </form>
      }
      @case ("webauthn") {
        <form [formGroup]="webAuthnForm" [bitSubmit]="turnOnWebAuthn">
          <p bitTypography="body1">
            Name your security key or passkey, then use it when your browser asks.
          </p>
          <bit-form-field>
            <bit-label>Name</bit-label>
            <input bitInput type="text" formControlName="name" />
          </bit-form-field>
          <div class="tw-flex tw-gap-2">
            <button bitButton bitFormButton buttonType="primary" type="submit">
              Use my security key or passkey
            </button>
            <button bitButton buttonType="secondary" type="button" (click)="back()">Back</button>
          </div>
        </form>
      }
      @case ("duo") {
        <form [formGroup]="duoForm" [bitSubmit]="turnOnDuo">
          <p bitTypography="body1">
            Duo uses this server's Duo account. Each time you sign in, you approve it in Duo.
          </p>
          <div class="tw-flex tw-gap-2">
            <button bitButton bitFormButton buttonType="primary" type="submit">Turn on</button>
            <button bitButton buttonType="secondary" type="button" (click)="back()">Back</button>
          </div>
        </form>
      }
      @case ("done") {
        <div data-testid="two-step-setup-done">
          <h2 bitTypography="h4">Two-step login is on</h2>
          <p bitTypography="body1">
            Save your recovery code somewhere safe, away from this device. If you lose your
            authenticator, security key, or Duo, it's the only way back into your account without
            them.
          </p>
          @if (recoveryCode(); as rc) {
            <p class="tw-text-center tw-font-mono tw-text-lg" data-testid="two-step-setup-recovery">
              {{ rc }}
            </p>
            <button bitButton buttonType="secondary" type="button" (click)="copyRecoveryCode()">
              Copy recovery code
            </button>
          }
          @if (!signedIn()) {
            <p bitTypography="body1" class="tw-mt-4">
              Now sign in again, with your new second step.
            </p>
          }
          <button
            bitButton
            buttonType="primary"
            type="button"
            class="tw-mt-4"
            [block]="true"
            [loading]="busy()"
            (click)="leave()"
            data-testid="two-step-setup-continue"
          >
            {{ signedIn() ? "Continue to your vault" : "Continue to sign in" }}
          </button>
        </div>
      }
      @case ("problem") {
        <div data-testid="two-step-setup-problem">
          <p bitTypography="body1">{{ problem() }}</p>
          <div class="tw-flex tw-gap-2">
            @if (canRetry()) {
              <button bitButton buttonType="primary" type="button" (click)="retry()">
                Try again
              </button>
            }
            @if (signedIn()) {
              <button bitButton buttonType="secondary" type="button" (click)="signOut()">
                Sign out
              </button>
            } @else {
              <button bitButton buttonType="secondary" type="button" (click)="leave()">
                Back to sign in
              </button>
            }
          </div>
        </div>
      }
      @default {
        <p bitTypography="body2">Loading…</p>
      }
    }
  `,
})
export class KeykeeperTwoStepSetupComponent implements OnInit, OnDestroy {
  protected readonly step = signal<Step>("loading");
  protected readonly info = signal<SetupInfo | null>(null);
  protected readonly requiredBy = signal("");
  protected readonly problem = signal("");
  /** The page couldn't load, but the session may still be good: offline, say. */
  protected readonly canRetry = signal(false);
  protected readonly busy = signal(false);
  protected readonly key = signal("");
  protected readonly recoveryCode = signal<string | null>(null);

  protected readonly masterPassword = new FormControl("", { nonNullable: true });
  protected readonly authenticatorForm = new FormGroup({
    code: new FormControl("", { nonNullable: true, validators: [Validators.required] }),
  });
  protected readonly webAuthnForm = new FormGroup({
    name: new FormControl("Security key", { nonNullable: true }),
  });
  /** Duo with this server's own Duo account, the only Duo that counts: no fields. */
  protected readonly duoForm = new FormGroup({});

  /**
   * The setup session, the master password's server hash (in memory only),
   * the token the authenticator app's first answer gave (upstream's
   * userVerificationToken, which turning it on takes instead of the
   * password), and the QR script.
   */
  private readonly held: {
    session: KeykeeperTwoStepSetupSession | null;
    /**
     * Set up from the web vault's own session, which a rule that came to
     * cover them holds back to this (DESIGN.md, "Straight to set-up"), with
     * no setup session.
     */
    signedIn: boolean;
    masterPasswordHash: string | null;
    authenticatorToken: string | null;
    qrScript: HTMLScriptElement | null;
  } = {
    session: null,
    signedIn: false,
    masterPasswordHash: null,
    authenticatorToken: null,
    qrScript: null,
  };
  /** Whether this is the web vault's own session, held back to set-up. */
  protected readonly signedIn = signal(false);
  /** Whether the page already has the master password's server hash. */
  protected readonly haveHash = signal(false);

  constructor(
    private readonly router: Router,
    private readonly environmentService: EnvironmentService,
    private readonly passwordPreloginService: PasswordPreloginService,
    private readonly legacyCompatKeyService: LegacyCompatKeyService,
    private readonly platformUtilsService: PlatformUtilsService,
    private readonly toastService: ToastService,
    private readonly ngZone: NgZone,
    private readonly apiService: ApiService,
    private readonly syncService: SyncService,
    private readonly accountService: AccountService,
    private readonly messageSender: MessageSender,
    private readonly serverNotificationsService: ServerNotificationsService,
  ) {}

  async ngOnInit() {
    await this.load();
  }

  protected async retry() {
    this.step.set("loading");
    await this.load();
  }

  private async load() {
    const session = readSession();
    this.held.session = session;
    if (session == null) {
      await this.loadSignedIn();
      return;
    }
    // Taken once: trying again keeps the hash the first try took.
    this.held.masterPasswordHash ??=
      keykeeperTakeTwoStepHandoff(session.token)?.masterPasswordHash ?? null;
    this.haveHash.set(this.held.masterPasswordHash != null);
    try {
      const info = (await this.call("GET", "/keykeeper/two-step-setup")) as SetupInfo;
      this.info.set(info);
      this.requiredBy.set(keykeeperNamesPhrase(info.requiredBy ?? session.requiredBy));
      this.step.set("choose");
    } catch (e) {
      if (e instanceof SessionEnded) {
        this.fail(e.message);
      } else {
        this.fail(plainErrorMessage(e), true);
      }
    }
  }

  /**
   * The web vault's own session, held back to setting up two-step login. Its
   * master password isn't asked for within 10 minutes of being typed in this
   * page (typed-password.ts). Once nothing requires it any more, there's nothing
   * to do here: on into the vault. Once it's set up in another tab, only that
   * one goes on (DESIGN.md, "Straight to set-up"), and the server ends this
   * session. Should it still answer, there's nothing to set up here either:
   * they sign in again, with the method that's there.
   */
  private async loadSignedIn(): Promise<void> {
    if ((await firstValueFrom(this.accountService.activeAccount$)) == null) {
      this.fail("This setup session expired. Sign in again.");
      return;
    }
    this.held.signedIn = true;
    this.signedIn.set(true);
    let info: SetupInfo;
    try {
      info = (await this.call("GET", "/keykeeper/two-step-setup")) as SetupInfo;
    } catch (e) {
      this.fail(plainErrorMessage(e), true);
      return;
    }
    if (!info.requiredBy?.length) {
      await this.leave();
      return;
    }
    if (info.qualifying) {
      this.fail("Two-step login is set up. Sign out, then sign in again with it.");
      return;
    }
    this.held.masterPasswordHash ??= keykeeperRecentlyTypedPassword(info.email);
    this.haveHash.set(this.held.masterPasswordHash != null);
    this.info.set(info);
    this.requiredBy.set(keykeeperNamesPhrase(info.requiredBy));
    this.step.set("choose");
  }

  ngOnDestroy() {
    this.held.qrScript?.remove();
  }

  /**
   * The master password's server hash: from the sign-in, or typed here. A
   * typed one is kept (and the field cleared) only once the server took it
   * (`keepHash`), so a wrong one can be typed again.
   */
  private async passwordHash(): Promise<string> {
    if (this.held.masterPasswordHash) {
      return this.held.masterPasswordHash;
    }
    const password = this.masterPassword.value;
    const email = this.info()?.email;
    if (!password || !email) {
      throw new Error("Enter your master password.");
    }
    const prelogin = await firstValueFrom(this.passwordPreloginService.getPreloginData$(email));
    this.passwordPreloginService.clearCache();
    const masterKey = await this.legacyCompatKeyService.makeMasterKey(
      password,
      email,
      prelogin.kdfConfig,
    );
    return this.legacyCompatKeyService.hashMasterKey(password, masterKey);
  }

  /** The server took this hash: keep it for the next step, in memory only. */
  private keepHash(hash: string) {
    this.held.masterPasswordHash = hash;
    this.haveHash.set(true);
    this.masterPassword.setValue("");
  }

  protected async startAuthenticator() {
    await this.attempt(async () => {
      const masterPasswordHash = await this.passwordHash();
      const answer = (await this.call("POST", "/two-factor/get-authenticator", {
        masterPasswordHash,
      })) as { authenticator: { key: string }; userVerificationToken: string };
      this.keepHash(masterPasswordHash);
      this.held.authenticatorToken = answer.userVerificationToken;
      this.key.set(answer.authenticator.key);
      this.authenticatorForm.controls.code.setValue("");
      this.step.set("authenticator");
      await this.drawQrCode(answer.authenticator.key);
    });
  }

  protected readonly turnOnAuthenticator = async () => {
    await this.attempt(async () => {
      const answer = (await this.call("PUT", "/two-factor/authenticator", {
        key: this.key(),
        token: this.authenticatorForm.controls.code.value.replace(/\s/g, ""),
        userVerificationToken: this.held.authenticatorToken,
      })) as { keykeeperRecoveryCode?: string };
      this.finish(answer);
    });
  };

  protected startWebAuthn() {
    this.step.set("webauthn");
  }

  protected readonly turnOnWebAuthn = async () => {
    await this.attempt(async () => {
      const masterPasswordHash = await this.passwordHash();
      const existing = (await this.call("POST", "/two-factor/get-webauthn", {
        masterPasswordHash,
      })) as { webAuthn: { keys?: { id: number }[] }; userVerificationToken: string };
      this.keepHash(masterPasswordHash);
      // The token the first answer gave, which the next steps take instead of the password.
      const userVerificationToken = existing.userVerificationToken;
      const used = new Set((existing.webAuthn.keys ?? []).map((k) => k.id));
      const id = [1, 2, 3, 4, 5].find((n) => !used.has(n));
      if (id == null) {
        throw new Error("This account already has five security keys.");
      }
      const offered = (await this.call("POST", "/two-factor/get-webauthn-challenge", {
        userVerificationToken,
      })) as { options: unknown };
      const challenge = new WebAuthnChallengeResponse(offered.options);
      const credential = (await navigator.credentials
        .create({ publicKey: challenge })
        .catch((e: unknown) => {
          // The browser's own words name the spec; these say what to do.
          if (e instanceof DOMException && e.name === "InvalidStateError") {
            throw new Error(
              "That security key is already set up on your account. Use another one, or choose another way.",
            );
          }
          throw e;
        })) as PublicKeyCredential | null;
      if (credential == null) {
        throw new Error("Your browser didn't return a security key. Try again.");
      }
      const response = credential.response as AuthenticatorAttestationResponse;
      const answer = (await this.call("PUT", "/two-factor/webauthn", {
        id,
        name: this.webAuthnForm.controls.name.value || "Security key",
        userVerificationToken,
        deviceResponse: {
          id: credential.id,
          rawId: Fido2Utils.arrayToString(Fido2Utils.bufferSourceToUint8Array(credential.rawId)),
          type: credential.type,
          extensions: credential.getClientExtensionResults(),
          response: {
            AttestationObject: Fido2Utils.arrayToString(
              Fido2Utils.bufferSourceToUint8Array(response.attestationObject),
            ),
            clientDataJson: Fido2Utils.arrayToString(
              Fido2Utils.bufferSourceToUint8Array(response.clientDataJSON),
            ),
            transports: response.getTransports(),
          },
        },
      })) as { keykeeperRecoveryCode?: string };
      this.finish(answer);
    });
  };

  protected startDuo() {
    this.step.set("duo");
  }

  protected readonly turnOnDuo = async () => {
    await this.attempt(async () => {
      const masterPasswordHash = await this.passwordHash();
      const started = (await this.call("POST", "/two-factor/get-duo", {
        masterPasswordHash,
      })) as { userVerificationToken: string };
      this.keepHash(masterPasswordHash);
      // Empty keys: the server's own Duo account.
      const answer = (await this.call("PUT", "/two-factor/duo", {
        clientId: "",
        clientSecret: "",
        host: "",
        userVerificationToken: started.userVerificationToken,
      })) as { keykeeperRecoveryCode?: string };
      this.finish(answer);
    });
  };

  protected back() {
    this.step.set("choose");
  }

  protected copyRecoveryCode() {
    const code = this.recoveryCode();
    if (code) {
      this.platformUtilsService.copyToClipboard(code);
      this.toastService.showToast({ variant: "success", message: "Copied" });
    }
  }

  /** Set up: the session ended with it. */
  private finish(answer: { keykeeperRecoveryCode?: string }) {
    sessionStorage.removeItem(KEYKEEPER_TWO_STEP_SETUP);
    this.held.session = null;
    this.held.masterPasswordHash = null;
    this.held.authenticatorToken = null;
    this.recoveryCode.set(answer.keykeeperRecoveryCode ?? null);
    this.step.set("done");
  }

  protected async leave() {
    sessionStorage.removeItem(KEYKEEPER_TWO_STEP_SETUP);
    this.held.masterPasswordHash = null;
    if (this.held.signedIn) {
      // The server lets this session on into the vault, and takes its live
      // connection again: now, not at the next try, minutes from now.
      this.busy.set(true);
      await this.syncService.fullSync(true);
      this.serverNotificationsService.disconnectFromInactivity();
      this.serverNotificationsService.reconnectFromActivity();
      await this.router.navigate(["/vault"]);
      this.busy.set(false);
      return;
    }
    const email = this.info()?.email;
    await this.router.navigate(["/login"], email ? { queryParams: { email } } : {});
  }

  protected signOut() {
    this.messageSender.send("logout");
  }

  private fail(message: string, canRetry = false) {
    this.problem.set(message);
    this.canRetry.set(canRetry);
    this.step.set("problem");
  }

  private async attempt(action: () => Promise<void>) {
    this.busy.set(true);
    try {
      await action();
    } catch (e) {
      if (e instanceof SessionEnded) {
        this.fail(e.message);
      } else {
        this.toastService.showToast({ variant: "error", message: plainErrorMessage(e) });
      }
    } finally {
      this.busy.set(false);
    }
  }

  /** Draws the authenticator's QR code with upstream's QRious, if it loads. */
  private async drawQrCode(key: string) {
    if (qrious() == null) {
      await new Promise<void>((resolve) => {
        const script = document.createElement("script");
        script.src = "scripts/qrious.min.js";
        script.async = true;
        script.onload = () => resolve();
        script.onerror = () => resolve();
        this.held.qrScript = script;
        document.body.appendChild(script);
      });
    }
    const email = this.info()?.email ?? "";
    const env = await firstValueFrom(this.environmentService.environment$);
    // The issuer is the web vault's own host, which every authenticator shows.
    const issuer = new URL(env.getWebVaultUrl()).host;
    this.ngZone.runOutsideAngular(() => {
      setTimeout(() => {
        const QRious = qrious();
        if (QRious == null) {
          return;
        }
        new QRious({
          element: document.getElementById("keykeeper-two-step-qr"),
          value:
            `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(email)}` +
            `?secret=${encodeURIComponent(key)}&issuer=${encodeURIComponent(issuer)}`,
          size: 160,
        });
      });
    });
  }

  /**
   * A setup request, with the setup session's token: it isn't a login, so
   * only the two-step setup requests take it.
   */
  private async call(method: "GET" | "POST" | "PUT", path: string, body?: unknown) {
    if (this.held.signedIn) {
      return await this.apiService.send(method, path, body ?? null, true, true);
    }
    const session = this.held.session;
    if (session == null) {
      throw new SessionEnded("This setup session expired. Sign in again.");
    }
    const env = await firstValueFrom(this.environmentService.environment$);
    const response = await fetch(env.getApiUrl() + path, {
      method,
      credentials: "same-origin",
      cache: "no-store",
      headers: {
        Authorization: `Bearer ${session.token}`,
        "Content-Type": "application/json; charset=utf-8",
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json = await response.json().catch((): unknown => null);
    if (response.status === 401) {
      sessionStorage.removeItem(KEYKEEPER_TWO_STEP_SETUP);
      throw new SessionEnded("This setup session expired. Sign in again.");
    }
    if (!response.ok) {
      // Upstream's server says some of this unplainly ("Invalid TOTP code!
      // Server time: ... IP: ..."): plainErrorMessage puts it in plain words.
      throw new ErrorResponse(json, response.status);
    }
    return json;
  }
}

class SessionEnded extends Error {}

function readSession(): KeykeeperTwoStepSetupSession | null {
  try {
    const raw = sessionStorage.getItem(KEYKEEPER_TWO_STEP_SETUP);
    const parsed = raw ? (JSON.parse(raw) as KeykeeperTwoStepSetupSession) : null;
    return parsed?.token ? parsed : null;
  } catch {
    return null;
  }
}
