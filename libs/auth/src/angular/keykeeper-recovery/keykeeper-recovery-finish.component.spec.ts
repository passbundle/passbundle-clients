// Keykeeper: after the wait, in the web vault (DESIGN.md, "The recovery code
// (D47.1)", "Using it", steps 6 to 8, and "Finishing"): the words again, the
// vault opened or not, a new master password and recovery code, and the end:
// signed in, saved without a sign-in, or a request that ended. The master
// password form and the code's sheet stand in here as their selectors; each
// has its own spec.

import { ChangeDetectionStrategy, Component, input, output } from "@angular/core";
import { ComponentFixture, TestBed } from "@angular/core/testing";
import { Router } from "@angular/router";
import { mock, MockProxy } from "jest-mock-extended";
import { BehaviorSubject, firstValueFrom } from "rxjs";

import { LoginSuccessHandlerService } from "@bitwarden/auth/common";
import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { MasterPasswordPolicyOptions } from "@bitwarden/common/admin-console/models/domain/master-password-policy-options";
import { AuthResult } from "@bitwarden/common/auth/models/domain/auth-result";
import { ClientType } from "@bitwarden/common/enums";
import { KeykeeperMasterPasswordRecheck } from "@bitwarden/common/key-management/keykeeper/master-password-recheck";
import { MasterPasswordSalt } from "@bitwarden/common/key-management/master-password/types/master-password.types";
import { ErrorResponse } from "@bitwarden/common/models/response/error.response";
import {
  Environment,
  EnvironmentService,
} from "@bitwarden/common/platform/abstractions/environment.service";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { LogService } from "@bitwarden/common/platform/abstractions/log.service";
import { PlatformUtilsService } from "@bitwarden/common/platform/abstractions/platform-utils.service";
import { GlobalStateProvider } from "@bitwarden/common/platform/state";
import { FakeGlobalStateProvider } from "@bitwarden/common/spec";
import { UserId } from "@bitwarden/common/types/guid";
import { UserKey } from "@bitwarden/common/types/key";
// eslint-disable-next-line no-restricted-imports
import { AnonLayoutWrapperDataService, DialogService } from "@bitwarden/components";
// eslint-disable-next-line no-restricted-imports
import { PBKDF2KdfConfig, SymmetricCryptoKey } from "@bitwarden/legacy-crypto";

// The recovery code's vectors, read as data from their one copy in this repo.
// eslint-disable-next-line no-restricted-imports
import * as vectors from "../../../../key-management/src/keykeeper/recovery/recovery-code-v1.vectors.json";
import {
  InputPasswordComponent,
  InputPasswordFlow,
} from "../input-password/input-password.component";
import { PasswordInputResult } from "../input-password/password-input-result";
import { KeykeeperRecoveryCodeStepComponent } from "../registration/keykeeper-recovery-steps/keykeeper-recovery-code-step.component";
import { KeykeeperNewRecoveryCode } from "../registration/keykeeper-recovery-steps/keykeeper-recovery-steps.service";

import { KeykeeperRecoveryFinishComponent } from "./keykeeper-recovery-finish.component";
import {
  KeykeeperRecoveryFinishService,
  KeykeeperRecoveryNotOpenedError,
  KeykeeperRecoveryWrapGoneError,
} from "./keykeeper-recovery-finish.service";
import {
  KEYKEEPER_RECOVERY_REQUESTS,
  KEYKEEPER_RECOVERY_ROUTES,
  KeykeeperRecoveryService,
} from "./keykeeper-recovery.service";
import { brandI18n, RECOVERY_ID, RECOVERY_TOKEN } from "./keykeeper-recovery.spec-util";

@Component({
  selector: "auth-input-password",
  template: "",
  changeDetection: ChangeDetectionStrategy.OnPush,
})
class StandInPasswordComponent {
  readonly flow = input<InputPasswordFlow>();
  readonly email = input<string>();
  readonly keykeeperKdfConfig = input<unknown>();
  readonly masterPasswordPolicyOptions = input<unknown>();
  readonly primaryButtonText = input<unknown>();
  readonly onPasswordFormSubmit = output<PasswordInputResult>();
}

@Component({
  selector: "auth-keykeeper-recovery-code-step",
  template: "",
  changeDetection: ChangeDetectionStrategy.OnPush,
})
class StandInCodeStepComponent {
  readonly email = input<string>();
  readonly userKey = input<UserKey | null>(null);
  readonly sendsEmail = input<boolean>(true);
  readonly submitting = input<boolean>(false);
  readonly back = output<void>();
  readonly verifiedNewCode = output<KeykeeperNewRecoveryCode>();
}

const BEN = vectors.codes[0];
const EMAIL = "ben@example.test";
const NEW_PASSWORD = "seven owls hum softly at dawn";
const CANCELED = "This was canceled from one of your devices or your email.";

function status(stage: string, message: string | null = null) {
  return {
    id: RECOVERY_ID,
    kind: "code",
    stage,
    startedAt: "2026-12-22T10:42:00.000000Z",
    endsAt: "2026-12-25T10:42:00.000000Z",
    message,
    serverDate: "2026-12-25T10:45:00.000000Z",
  };
}

function refusal(message: string, statusCode = 400) {
  return new ErrorResponse(
    { message, validationErrors: { "": [message] }, errorModel: { message, object: "error" } },
    statusCode,
    true,
  );
}

describe("KeykeeperRecoveryFinishComponent", () => {
  let fixture: ComponentFixture<KeykeeperRecoveryFinishComponent>;
  let api: MockProxy<ApiService>;
  let router: MockProxy<Router>;
  let finishService: MockProxy<KeykeeperRecoveryFinishService>;
  let loginSuccessHandlerService: MockProxy<LoginSuccessHandlerService>;
  let layout: MockProxy<AnonLayoutWrapperDataService>;
  let recheck: MockProxy<KeykeeperMasterPasswordRecheck>;
  let state: FakeGlobalStateProvider;
  let recovery: KeykeeperRecoveryService;
  /** What the server says the request's stage is, when asked. */
  let stage: ReturnType<typeof status>;

  const userKey = new SymmetricCryptoKey(
    Uint8Array.from(BEN.userKey.match(/../g)!, (b) => parseInt(b, 16)),
  ) as UserKey;
  const kdf = new PBKDF2KdfConfig(600000);
  const password: PasswordInputResult = {
    newPassword: NEW_PASSWORD,
    newPasswordHint: "",
    salt: EMAIL as MasterPasswordSalt,
    kdfConfig: kdf,
    keykeeperBreachUnchecked: false,
  };
  const newCode: KeykeeperNewRecoveryCode = {
    userKey,
    proofHash: vectors.codes[1].proofHash,
    wrap: vectors.codes[1].wrap,
  };

  const el = () => fixture.nativeElement as HTMLElement;
  const byId = (id: string) => el().querySelector(`[data-testid="${id}"]`);
  const text = (id: string) => byId(id)?.textContent?.trim();
  const kept = () => firstValueFrom(state.get(KEYKEEPER_RECOVERY_REQUESTS).state$);

  async function settle() {
    for (let i = 0; i < 5; i++) {
      await fixture.whenStable();
      fixture.detectChanges();
    }
  }

  async function render(inProgress = true) {
    api = mock<ApiService>();
    stage = status("released");
    api.send.mockImplementation(async (_method, path) =>
      String(path).endsWith("/status") ? stage : { keykeeper: { sendsEmail: true } },
    );
    router = mock<Router>();
    router.navigate.mockResolvedValue(true);
    finishService = mock<KeykeeperRecoveryFinishService>();
    finishService.userKey.mockReturnValue(userKey);
    finishService.kdfConfig.mockReturnValue(kdf);
    loginSuccessHandlerService = mock<LoginSuccessHandlerService>();
    layout = mock<AnonLayoutWrapperDataService>();
    recheck = mock<KeykeeperMasterPasswordRecheck>();
    recheck.committed.mockResolvedValue(undefined);
    recheck.newAccountUnchecked.mockResolvedValue(undefined);
    const platformUtilsService = mock<PlatformUtilsService>();
    platformUtilsService.getClientType.mockReturnValue(ClientType.Web);
    state = new FakeGlobalStateProvider();
    // A plain object, never a bare mock, where an observable emits it.
    const env = {
      getApiUrl: () => "https://vault.example.test/api",
      getWebVaultUrl: () => "https://vault.example.test",
    } as unknown as Environment;

    await TestBed.configureTestingModule({
      imports: [KeykeeperRecoveryFinishComponent],
      providers: [
        { provide: I18nService, useValue: brandI18n() },
        { provide: ApiService, useValue: api },
        { provide: Router, useValue: router },
        { provide: KeykeeperRecoveryFinishService, useValue: finishService },
        { provide: LoginSuccessHandlerService, useValue: loginSuccessHandlerService },
        { provide: DialogService, useValue: mock<DialogService>() },
        { provide: PlatformUtilsService, useValue: platformUtilsService },
        { provide: EnvironmentService, useValue: { environment$: new BehaviorSubject(env) } },
        { provide: GlobalStateProvider, useValue: state },
        { provide: LogService, useValue: mock<LogService>() },
        { provide: AnonLayoutWrapperDataService, useValue: layout },
        { provide: KeykeeperMasterPasswordRecheck, useValue: recheck },
      ],
    })
      .overrideComponent(KeykeeperRecoveryFinishComponent, {
        remove: { imports: [InputPasswordComponent, KeykeeperRecoveryCodeStepComponent] },
        add: { imports: [StandInPasswordComponent, StandInCodeStepComponent] },
      })
      .compileComponents();

    recovery = TestBed.inject(KeykeeperRecoveryService);
    if (inProgress) {
      recovery.begin(EMAIL, "code");
      await recovery.record({
        stage: "email",
        id: RECOVERY_ID,
        token: RECOVERY_TOKEN,
        kind: "code",
        emailTo: "be**@example.test",
        expiresAt: null,
      });
      await recovery.record({
        stage: "waiting",
        id: RECOVERY_ID,
        token: null,
        kind: "code",
        startedAt: "2026-12-22T10:42:00.000000Z",
        endsAt: "2026-12-25T10:42:00.000000Z",
        endsTwoStep: false,
      });
    }
    fixture = TestBed.createComponent(KeykeeperRecoveryFinishComponent);
    fixture.detectChanges();
    await settle();
  }

  async function typeWords(words: string) {
    const field = byId("keykeeper-recovery-finish-words") as HTMLTextAreaElement;
    field.value = words;
    field.dispatchEvent(new Event("input"));
    await (fixture.componentInstance as any).open();
    await settle();
  }

  const passwordForm = () =>
    fixture.debugElement.query((d) => d.componentInstance instanceof StandInPasswordComponent)
      ?.componentInstance as StandInPasswordComponent | undefined;
  const codeStep = () =>
    fixture.debugElement.query((d) => d.componentInstance instanceof StandInCodeStepComponent)
      ?.componentInstance as StandInCodeStepComponent | undefined;
  const shown = (id: string) => {
    const found = byId(id) as HTMLElement | null;
    return found != null && !found.hidden;
  };

  /** The words, then the new master password, then the new code's check. */
  async function upToFinishing() {
    finishService.comeBack.mockResolvedValue({ opened: true });
    await typeWords(BEN.code);
    passwordForm()!.onPasswordFormSubmit.emit(password);
    await settle();
  }

  async function finish() {
    codeStep()!.verifiedNewCode.emit(newCode);
    await settle();
  }

  afterEach(() => {
    fixture?.destroy();
    TestBed.resetTestingModule();
  });

  it("goes back to sign-in without a request in progress (a reload)", async () => {
    await render(false);

    expect(router.navigate).toHaveBeenCalledWith(["/login"]);
  });

  it("sweeps what a recovery's release gave out of storage once past its end, when it opens", async () => {
    const sweep = jest.spyOn(KeykeeperRecoveryService.prototype, "sweep");

    await render();

    expect(sweep).toHaveBeenCalled();
    sweep.mockRestore();
  });

  it("asks for the 12 words again", async () => {
    await render();

    expect(byId("keykeeper-recovery-finish-words-form")?.textContent).toContain(
      "Enter your 12 words again to open your vault. This device didn't keep them.",
    );
    expect(byId("keykeeper-recovery-finish-words")).not.toBeNull();
    expect(passwordForm()).toBeUndefined();
  });

  it("refuses words that aren't a recovery code before anything is sent", async () => {
    await render();

    await typeWords("viable ounce bullion");

    expect(text("keykeeper-recovery-finish-words-error")).toBe(
      "A recovery code has 12 words. That's 3.",
    );
    expect(finishService.comeBack).not.toHaveBeenCalled();
  });

  it("sends the words as read with the request's id and token, then asks for a new master password", async () => {
    await render();
    finishService.comeBack.mockResolvedValue({ opened: true });

    await typeWords(` ${BEN.code.toUpperCase()} `);

    expect(finishService.comeBack).toHaveBeenCalledWith(
      { email: EMAIL, id: RECOVERY_ID, token: RECOVERY_TOKEN },
      BEN.canonical,
    );
    expect(byId("keykeeper-recovery-finish-words")).toBeNull();
    expect(shown("keykeeper-recovery-finish-password")).toBe(true);
    expect(passwordForm()?.flow()).toBe(InputPasswordFlow.KeykeeperRecovery);
    expect(passwordForm()?.email()).toBe(EMAIL);
    expect(passwordForm()?.keykeeperKdfConfig()).toBe(kdf);
    expect(layout.setAnonLayoutWrapperData).toHaveBeenLastCalledWith(
      expect.objectContaining({ pageTitle: { key: "keykeeperRecoveryNewMasterPasswordTitle" } }),
    );
    expect(brandI18n().t("keykeeperRecoveryNewMasterPasswordTitle")).toBe(
      "Set a new master password",
    );
  });

  it("holds the new master password to the organizations' policy the release carried, on top of the rules", async () => {
    await render();
    const policy = new MasterPasswordPolicyOptions();
    policy.minLength = 20;
    policy.requireNumbers = true;
    finishService.masterPasswordPolicy.mockReturnValue(policy);
    finishService.comeBack.mockResolvedValue({ opened: true });

    await typeWords(BEN.code);

    expect(passwordForm()?.masterPasswordPolicyOptions()).toBe(policy);
    expect(passwordForm()?.flow()).toBe(InputPasswordFlow.KeykeeperRecovery);
  });

  it("asks nothing more of the new master password when no organization's policy does", async () => {
    await render();
    finishService.masterPasswordPolicy.mockReturnValue(null);
    finishService.comeBack.mockResolvedValue({ opened: true });

    await typeWords(BEN.code);

    expect(passwordForm()?.masterPasswordPolicyOptions()).toBeUndefined();
  });

  it("goes back to the waiting page when the wait isn't over by the server's clock", async () => {
    await render();
    finishService.comeBack.mockResolvedValue({
      waiting: {
        stage: "waiting",
        id: RECOVERY_ID,
        token: null,
        kind: "code",
        startedAt: "2026-12-22T10:42:00.000000Z",
        endsAt: "2026-12-26T10:42:00.000000Z",
        endsTwoStep: false,
      },
    });

    await typeWords(BEN.code);

    expect(router.navigate).toHaveBeenCalledWith([KEYKEEPER_RECOVERY_ROUTES.waiting]);
    expect(recovery.inProgress()?.endsAt).toBe("2026-12-26T10:42:00.000000Z");
  });

  it("says the recovery code didn't open the vault, and keeps the request to try again", async () => {
    await render();
    finishService.comeBack.mockRejectedValue(new KeykeeperRecoveryNotOpenedError());

    await typeWords(BEN.code);

    expect(text("keykeeper-recovery-finish-error")).toBe(
      "Your recovery code didn't open your vault.",
    );
    expect(byId("keykeeper-recovery-finish-words")).not.toBeNull();
    expect(passwordForm()).toBeUndefined();
    expect(recovery.inProgress()?.id).toBe(RECOVERY_ID);
  });

  it("says a wrong code in the server's words, and keeps the request", async () => {
    await render();
    finishService.comeBack.mockRejectedValue(refusal("That recovery code isn't right."));

    await typeWords(BEN.code);

    expect(text("keykeeper-recovery-finish-error")).toBe("That recovery code isn't right.");
    expect(Object.keys((await kept()) ?? {})).toHaveLength(1);
  });

  it("says a cancel in the server's words, forgets the request, and offers Start again", async () => {
    await render();
    stage = status("canceled", CANCELED);
    finishService.comeBack.mockRejectedValue(refusal(CANCELED));

    await typeWords(BEN.code);

    expect(text("keykeeper-recovery-finish-ended")).toBe(CANCELED);
    expect(await kept()).toEqual({});
    expect(recovery.inProgress()).toBeNull();
    expect(finishService.clear).toHaveBeenCalled();

    (byId("keykeeper-recovery-finish-start-again") as HTMLButtonElement).click();
    await settle();
    expect(router.navigate).toHaveBeenCalledWith([KEYKEEPER_RECOVERY_ROUTES.forgot], {
      queryParams: { email: EMAIL },
    });
  });

  it("forgets a request this page can no longer open, with Start again", async () => {
    await render();
    finishService.comeBack.mockRejectedValue(new KeykeeperRecoveryWrapGoneError());

    await typeWords(BEN.code);

    expect(text("keykeeper-recovery-finish-ended")).toBe(
      "This page was closed or reloaded after your vault opened, so it can't open it again. Start again.",
    );
    expect(await kept()).toEqual({});
  });

  it("shows the new code's sheet for the user key that opened, and Back keeps the password form", async () => {
    await render();
    await upToFinishing();

    expect(shown("keykeeper-recovery-finish-code")).toBe(true);
    expect(shown("keykeeper-recovery-finish-password")).toBe(false);
    expect(codeStep()?.userKey()).toBe(userKey);
    expect(codeStep()?.email()).toBe(EMAIL);
    expect(layout.setAnonLayoutWrapperData).toHaveBeenLastCalledWith(
      expect.objectContaining({ pageTitle: null, hidePageIcon: true, maxWidth: "4xl" }),
    );

    const form = passwordForm();
    codeStep()!.back.emit();
    await settle();
    expect(shown("keykeeper-recovery-finish-password")).toBe(true);
    expect(passwordForm()).toBe(form);
  });

  // Review RW-R5: the service is root-scoped and holds the opened user key,
  // the proof, the request's token, and the recovery session; its own comment
  // says "only while the finishing pages are open".
  it("drops the opened vault when the page is left before finishing", async () => {
    await render();
    await upToFinishing();
    expect(finishService.clear).not.toHaveBeenCalled();

    fixture.destroy();

    expect(finishService.clear).toHaveBeenCalled();
  });

  it("finishes with the new master password and code, then signs in to the vault", async () => {
    await render();
    await upToFinishing();
    const signedIn = new AuthResult();
    signedIn.userId = BEN.userId as UserId;
    signedIn.masterPassword = NEW_PASSWORD;
    finishService.finish.mockResolvedValue(signedIn);

    await finish();

    expect(finishService.finish).toHaveBeenCalledWith(password, newCode);
    expect(recheck.committed).toHaveBeenCalledWith(BEN.userId, false);
    expect(loginSuccessHandlerService.run).toHaveBeenCalledWith(BEN.userId, NEW_PASSWORD);
    expect(router.navigate).toHaveBeenLastCalledWith(["/vault"]);
    expect(finishService.clear).toHaveBeenCalled();
    // The kept request is forgotten, and nothing of the recovery stays on this device.
    expect(await kept()).toEqual({});
    expect(recovery.inProgress()).toBeNull();
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
  });

  it("keeps only the request's id and token on this device while it's open", async () => {
    await render();
    await upToFinishing();

    const stored = JSON.stringify(await kept());
    expect(Object.values((await kept()) ?? {})).toEqual([
      {
        id: RECOVERY_ID,
        token: RECOVERY_TOKEN,
        kind: "code",
        endsAt: "2026-12-25T10:42:00.000000Z",
        endsTwoStep: false,
      },
    ]);
    for (const word of BEN.code.split(" ")) {
      expect(stored).not.toContain(word);
    }
    expect(stored).not.toContain(NEW_PASSWORD);
  });

  it("says a save that single sign-on follows: the server's sentence first, then sign in", async () => {
    await render();
    await upToFinishing();
    const saved = new AuthResult();
    saved.keykeeperRecoverySaved = {
      singleSignOn: "Your organization requires you to sign in with single sign-on.",
    };
    finishService.finish.mockResolvedValue(saved);

    await finish();

    expect(text("keykeeper-recovery-finish-sso")).toBe(
      "Your organization requires you to sign in with single sign-on.",
    );
    expect(text("keykeeper-recovery-finish-saved")).toBe(
      "Your new master password is set. Sign in with it.",
    );
    expect(loginSuccessHandlerService.run).not.toHaveBeenCalled();
    expect(await kept()).toEqual({});
    expect(finishService.clear).toHaveBeenCalled();
    expect(codeStep()).toBeUndefined();

    (byId("keykeeper-recovery-finish-sign-in") as HTMLButtonElement).click();
    await settle();
    expect(router.navigate).toHaveBeenLastCalledWith(["/login"], {
      queryParams: { email: EMAIL },
    });
  });

  it("says a save that a two-step rule follows, and asks the breach check again at the next sign-in", async () => {
    await render();
    await upToFinishing();
    const saved = new AuthResult();
    saved.keykeeperRecoverySaved = { singleSignOn: null };
    finishService.finish.mockResolvedValue(saved);
    passwordForm()!.onPasswordFormSubmit.emit({ ...password, keykeeperBreachUnchecked: true });
    await settle();

    await finish();

    expect(byId("keykeeper-recovery-finish-sso")).toBeNull();
    expect(text("keykeeper-recovery-finish-saved")).toBe(
      "Your new master password is set. Sign in with it.",
    );
    expect(recheck.newAccountUnchecked).toHaveBeenCalledWith(EMAIL);
  });

  it("says a refusal at finishing in the server's words, that the new sheet wasn't saved, and stays to try again", async () => {
    await render();
    await upToFinishing();
    finishService.finish.mockRejectedValue(
      refusal("Your 15 minutes to finish ran out. Type your recovery code again to go on.", 401),
    );

    await finish();

    expect(text("keykeeper-recovery-finish-error")).toBe(
      "Your 15 minutes to finish ran out. Type your recovery code again to go on. " +
        "The recovery code you just wrote down wasn't saved. Your old one still works: keep it.",
    );
    expect(shown("keykeeper-recovery-finish-code")).toBe(true);
    expect(finishService.clear).not.toHaveBeenCalled();
    expect(Object.keys((await kept()) ?? {})).toHaveLength(1);
  });

  // Review RW-R1: the new sheet was shown ("A new sheet replaces this one.")
  // and two of its words typed back; the finish was then refused, so the
  // server still keeps the OLD code, and Start again needs the old sheet.
  it("says the new sheet wasn't saved and the old one still works when finishing ends", async () => {
    await render();
    await upToFinishing();
    stage = status("canceled", CANCELED);
    finishService.finish.mockRejectedValue(refusal(CANCELED));

    await finish();

    expect(text("keykeeper-recovery-finish-ended")).toBe(
      `${CANCELED} The recovery code you just wrote down wasn't saved. Your old one still works: keep it.`,
    );
    expect(byId("keykeeper-recovery-finish-start-again")).not.toBeNull();
  });

  // Review RW2-2: after the finish is saved, what follows it (an
  // organization's two-step rule and its notice, the sign-in itself) can
  // still be refused. The request's status says it was done: the new master
  // password and recovery code are what the server keeps, so the page never
  // says the new sheet wasn't saved, and sign-in comes next.
  it("says the new master password and code were saved when what follows the save is refused", async () => {
    await render();
    await upToFinishing();
    stage = status("done", "This request finished.");
    finishService.finish.mockRejectedValue(
      refusal("SMTP client error: the mail service refused it"),
    );

    await finish();

    expect(text("keykeeper-recovery-finish-saved")).toBe(
      "Your new master password and recovery code were saved, though something after that didn't go through. Keep the new sheet: the old one doesn't work any more. Sign in with your new master password.",
    );
    expect((fixture.nativeElement as HTMLElement).textContent).not.toContain("wasn't saved");
    expect(byId("keykeeper-recovery-finish-start-again")).toBeNull();
    expect(byId("keykeeper-recovery-finish-error")).toBeNull();
    expect(await kept()).toEqual({});
    expect(finishService.clear).toHaveBeenCalled();
    (byId("keykeeper-recovery-finish-sign-in") as HTMLButtonElement).click();
    await settle();
    expect(router.navigate).toHaveBeenLastCalledWith(["/login"], {
      queryParams: { email: EMAIL },
    });
  });

  it("says to keep both sheets when finishing got no answer", async () => {
    await render();
    await upToFinishing();
    finishService.finish.mockRejectedValue(new TypeError("Failed to fetch"));

    await finish();

    expect(text("keykeeper-recovery-finish-error")).toContain(
      "The server didn't answer, so we can't tell whether the recovery code you just wrote down was saved. Keep it and your old one.",
    );
    expect(text("keykeeper-recovery-finish-error")).not.toContain("wasn't saved.");
  });

  it("says nothing of sheets when the words are refused before a sheet was shown", async () => {
    await render();
    stage = status("canceled", CANCELED);
    finishService.comeBack.mockRejectedValue(refusal(CANCELED));

    await typeWords(BEN.code);

    expect(text("keykeeper-recovery-finish-ended")).toBe(CANCELED);
  });

  it("forgets a request canceled while finishing, with Start again", async () => {
    await render();
    await upToFinishing();
    stage = status("canceled", CANCELED);
    finishService.finish.mockRejectedValue(refusal(CANCELED));

    await finish();

    expect(text("keykeeper-recovery-finish-ended")).toContain(CANCELED);
    expect(await kept()).toEqual({});
    expect(codeStep()).toBeUndefined();
    expect(passwordForm()).toBeUndefined();
  });
});
