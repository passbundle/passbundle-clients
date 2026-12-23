// Keykeeper: the words page (DESIGN.md, "The recovery code (D47.1)", "Using
// it", step 2): the device says why typed words aren't a recovery code, in the
// design's sentences, and sends nothing until they are one; then the proof and
// the grant's first step, and on to the next step's page.

import { ComponentFixture, TestBed } from "@angular/core/testing";
import { ActivatedRoute, Router } from "@angular/router";
import { mock, MockProxy } from "jest-mock-extended";
import { of } from "rxjs";

import {
  KeykeeperRecoveryCodeLoginCredentials,
  LoginStrategyServiceAbstraction,
} from "@bitwarden/auth/common";
import { AuthResult } from "@bitwarden/common/auth/models/domain/auth-result";
import { ErrorResponse } from "@bitwarden/common/models/response/error.response";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { EFFLongWordList } from "@bitwarden/common/platform/misc/wordlist";
import { recoveryProof } from "@bitwarden/key-management";

import { KeykeeperRecoveryCodeComponent } from "./keykeeper-recovery-code.component";
import { KEYKEEPER_RECOVERY_ROUTES, KeykeeperRecoveryService } from "./keykeeper-recovery.service";
import { brandI18n, RECOVERY_ID, RECOVERY_TOKEN } from "./keykeeper-recovery.spec-util";

const EMAIL = "ana@example.test";
const WORDS = EFFLongWordList.slice(100, 112);

describe("KeykeeperRecoveryCodeComponent", () => {
  let fixture: ComponentFixture<KeykeeperRecoveryCodeComponent>;
  let loginStrategyService: MockProxy<LoginStrategyServiceAbstraction>;
  let router: MockProxy<Router>;
  let recovery: KeykeeperRecoveryService;

  const el = () => fixture.nativeElement as HTMLElement;
  const byId = (id: string) => el().querySelector(`[data-testid="${id}"]`);

  function type(id: string, value: string) {
    const field = byId(id) as HTMLInputElement | HTMLTextAreaElement;
    field.value = value;
    field.dispatchEvent(new Event("input"));
  }

  async function continueWith(words: string, email = EMAIL) {
    type("keykeeper-recovery-code-email", email);
    type("keykeeper-recovery-code-words", words);
    await (fixture.componentInstance as any).submit();
    fixture.detectChanges();
  }

  async function render(queryEmail?: string) {
    loginStrategyService = mock<LoginStrategyServiceAbstraction>();
    router = mock<Router>();
    router.navigate.mockResolvedValue(true);
    await TestBed.configureTestingModule({
      imports: [KeykeeperRecoveryCodeComponent],
      providers: [
        { provide: I18nService, useValue: brandI18n() },
        { provide: LoginStrategyServiceAbstraction, useValue: loginStrategyService },
        { provide: Router, useValue: router },
        {
          provide: ActivatedRoute,
          useValue: { queryParams: of(queryEmail ? { email: queryEmail } : {}) },
        },
      ],
    }).compileComponents();
    recovery = TestBed.inject(KeykeeperRecoveryService);
    fixture = TestBed.createComponent(KeykeeperRecoveryCodeComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  it("sweeps what a recovery's release gave out of storage once past its end, when it opens", async () => {
    const sweep = jest.spyOn(KeykeeperRecoveryService.prototype, "sweep");

    await render();

    expect(sweep).toHaveBeenCalled();
    sweep.mockRestore();
  });

  it("fills in the email, which stays editable", async () => {
    await render(EMAIL);

    const email = byId("keykeeper-recovery-code-email") as HTMLInputElement;
    expect(email.value).toBe(EMAIL);
    expect(email.disabled).toBe(false);
  });

  it.each([
    [
      "a character outside ASCII",
      `${WORDS.join(" ")}\u00a0`,
      "That has a character a recovery code doesn't.",
    ],
    [
      "a two-step recovery code",
      "ABCD EFGH IJKL MNOP QRST UVWX YZ23 4567",
      "That's a two-step recovery code. This field takes your 12-word recovery code.",
    ],
    [
      "a word that isn't on the list",
      [...WORDS.slice(0, 4), "qqqq", ...WORDS.slice(5)].join(" "),
      "Word 5 isn't one of the recovery code's words. Check it.",
    ],
    ["11 words", WORDS.slice(0, 11).join(" "), "A recovery code has 12 words. That's 11."],
  ])("refuses %s with its sentence and sends nothing", async (_, words, sentence) => {
    await render();

    await continueWith(words);

    expect(byId("keykeeper-recovery-code-words-error")?.textContent?.trim()).toBe(sentence);
    expect(loginStrategyService.logIn).not.toHaveBeenCalled();
  });

  it("says nothing while the words are typed", async () => {
    await render();

    type("keykeeper-recovery-code-words", "not yet");
    fixture.detectChanges();

    expect(byId("keykeeper-recovery-code-words-error")).toBeNull();
  });

  it("sends the email and the proof, never the words, then goes on to the code by email", async () => {
    await render();
    const emailStage = new AuthResult();
    emailStage.keykeeperRecovery = {
      stage: "email",
      id: RECOVERY_ID,
      token: RECOVERY_TOKEN,
      kind: "code",
      emailTo: "an**@example.test",
      expiresAt: null,
    };
    loginStrategyService.logIn.mockResolvedValue(emailStage);

    // Capitals, numbers, and line breaks as typed from the sheet.
    await continueWith(WORDS.map((w, i) => `${i + 1}. ${w.toUpperCase()}`).join("\n"));

    const credentials = loginStrategyService.logIn.mock
      .calls[0][0] as KeykeeperRecoveryCodeLoginCredentials;
    expect(credentials).toBeInstanceOf(KeykeeperRecoveryCodeLoginCredentials);
    expect(credentials.email).toBe(EMAIL);
    expect(credentials.proof).toBe(await recoveryProof(WORDS.join(" ")));
    expect(JSON.stringify(credentials)).not.toContain(WORDS[0]);
    expect(router.navigate).toHaveBeenCalledWith([KEYKEEPER_RECOVERY_ROUTES.emailCode]);
    expect(recovery.inProgress()).toMatchObject({ email: EMAIL, id: RECOVERY_ID });
  });

  it("goes on to upstream's two-step screen for the second step", async () => {
    await render();
    const secondStep = new AuthResult();
    secondStep.twoFactorProviders = { 0: {}, 7: {} };
    secondStep.keykeeperRecovery = { stage: "second-step", lostSecondStep: true };
    loginStrategyService.logIn.mockResolvedValue(secondStep);

    await continueWith(WORDS.join(" "));

    expect(router.navigate).toHaveBeenCalledWith(["/2fa"]);
    expect(recovery.inProgress()?.lostSecondStep).toBe(true);
  });

  it("goes on to the wait on a server that sends no email", async () => {
    await render();
    const waiting = new AuthResult();
    waiting.keykeeperRecovery = {
      stage: "waiting",
      id: RECOVERY_ID,
      token: RECOVERY_TOKEN,
      kind: "code",
      startedAt: null,
      endsAt: "2026-12-25T10:42:00.000000Z",
      endsTwoStep: false,
    };
    loginStrategyService.logIn.mockResolvedValue(waiting);

    await continueWith(WORDS.join(" "));

    expect(router.navigate).toHaveBeenCalledWith([KEYKEEPER_RECOVERY_ROUTES.waiting]);
  });

  it("says the server's refusal", async () => {
    await render();
    loginStrategyService.logIn.mockRejectedValue(
      new ErrorResponse({ message: "That recovery code isn't right." }, 400, true),
    );

    await continueWith(WORDS.join(" "));

    expect(byId("keykeeper-recovery-code-error")?.textContent?.trim()).toBe(
      "That recovery code isn't right.",
    );
    expect(router.navigate).not.toHaveBeenCalled();
  });

  it("asks for a valid email before anything else", async () => {
    await render();

    await continueWith(WORDS.join(" "), "not an email");

    expect(loginStrategyService.logIn).not.toHaveBeenCalled();
  });
});
