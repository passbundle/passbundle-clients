import { ComponentFixture, TestBed } from "@angular/core/testing";

import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";

import * as brandMessages from "../../../../../../brand/messages.en.json";

import { KeykeeperForgotPasswordStepComponent } from "./keykeeper-forgot-password-step.component";

type BrandMessageMap = Record<string, { message: string }>;
const MESSAGES = brandMessages as unknown as BrandMessageMap;

function translate(key: string, ...args: string[]): string {
  let text = MESSAGES[key]?.message ?? key;
  args.forEach((arg, index) => {
    text = text.replace(new RegExp(`\\$[A-Z]+\\$|\\$${index + 1}`, "g"), (token) => {
      if (token === `$${index + 1}`) {
        return arg;
      }
      return token;
    });
  });
  return text;
}

describe("KeykeeperForgotPasswordStepComponent", () => {
  let fixture: ComponentFixture<KeykeeperForgotPasswordStepComponent>;

  const el = () => fixture.nativeElement as HTMLElement;
  const keepCard = () => el().querySelector<HTMLElement>('[data-testid="keykeeper-choice-keep"]')!;
  const strictCard = () =>
    el().querySelector<HTMLElement>('[data-testid="keykeeper-choice-strict"]')!;
  const continueBtn = () =>
    el().querySelector<HTMLButtonElement>('[data-testid="keykeeper-forgot-password-continue"]')!;
  const hint = () =>
    el().querySelector<HTMLElement>('[data-testid="keykeeper-forgot-password-hint"]')!;
  const strictAck = () =>
    el().querySelector<HTMLInputElement>('[data-testid="keykeeper-strict-ack"]');
  const isDisabled = (btn: HTMLButtonElement) =>
    btn.disabled || btn.getAttribute("aria-disabled") === "true";
  const textOf = (node: Element | null) => node?.textContent?.replace(/\s+/g, " ").trim() ?? "";

  async function render(sendsEmail = true) {
    await TestBed.configureTestingModule({
      imports: [KeykeeperForgotPasswordStepComponent],
      providers: [{ provide: I18nService, useValue: { t: translate } }],
    }).compileComponents();

    fixture = TestBed.createComponent(KeykeeperForgotPasswordStepComponent);
    fixture.componentRef.setInput("sendsEmail", sendsEmail);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  afterEach(() => TestBed.resetTestingModule());

  it("shows both cards unselected at first, with Continue disabled and the footnote below", async () => {
    await render();

    expect(textOf(el().querySelector("h1"))).toBe("If you forget your master password");
    expect(el().textContent).toContain(
      "Pick one. This decides whether you can ever get back into your vault.",
    );

    expect(keepCard().getAttribute("aria-checked")).toBe("false");
    expect(strictCard().getAttribute("aria-checked")).toBe("false");
    expect(keepCard().className).not.toContain("tw-opacity-55");
    expect(strictCard().className).not.toContain("tw-opacity-55");

    expect(isDisabled(continueBtn())).toBe(true);
    expect(textOf(continueBtn())).toBe("Continue");
    expect(textOf(hint())).toBe("Pick one to continue.");
    expect(textOf(el().querySelector('[data-testid="keykeeper-forgot-password-footnote"]'))).toBe(
      "You can change this later in Settings, under Getting back in.",
    );
  });

  it("renders each card's illustration, tag, path, and three lines on a server with email", async () => {
    await render(true);

    expect(keepCard().querySelector("svg")).not.toBeNull();
    expect(keepCard().textContent).toContain("Keep a way back");
    expect(keepCard().textContent).toContain("Most people pick this");
    expect(textOf(el().querySelector('[data-testid="keykeeper-keep-path"]'))).toBe(
      "Forgot your master password? Recovery code + Emailed code + 3-day wait → You're back in",
    );
    expect(keepCard().textContent).toContain(
      "Next you get 12 words to write down or print, and keep somewhere safe.",
    );
    expect(keepCard().textContent).toContain(
      "We still can't read your vault. The code opens it on your device, never on ours.",
    );
    expect(keepCard().textContent).toContain("The wait gives you time to cancel if it wasn't you.");

    expect(strictCard().querySelector("svg")).not.toBeNull();
    expect(strictCard().textContent).toContain("Strict: no way back");
    expect(strictCard().textContent).toContain("For people who never forget");
    expect(textOf(el().querySelector('[data-testid="keykeeper-strict-path"]'))).toBe(
      "Forgot your master password? Recovery code Emailed code → Your vault is gone",
    );
    expect(
      el().querySelector('[data-testid="keykeeper-strict-path-recovery-code"]')?.className,
    ).toContain("tw-line-through");
    expect(
      el().querySelector('[data-testid="keykeeper-strict-path-emailed-code"]')?.className,
    ).toContain("tw-line-through");
    expect(strictCard().textContent).toContain(
      "Only your master password and your second step open your account.",
    );
    expect(strictCard().textContent).toContain(
      "Nobody can get you back in: not us, not a code, not anyone.",
    );
    expect(strictCard().textContent).toContain(
      "You can turn it off later in Settings. That takes 7 days, and every device is told first.",
    );
  });

  it("leaves out Emailed code on both paths when the server sends no email", async () => {
    await render(false);

    expect(textOf(el().querySelector('[data-testid="keykeeper-keep-path"]'))).toBe(
      "Forgot your master password? Recovery code + 3-day wait → You're back in",
    );
    expect(textOf(el().querySelector('[data-testid="keykeeper-strict-path"]'))).toBe(
      "Forgot your master password? Recovery code → Your vault is gone",
    );
    expect(el().querySelector('[data-testid="keykeeper-strict-path-emailed-code"]')).toBeNull();
  });

  it("fades the other card and updates the button and hint when Keep is picked", async () => {
    await render();
    let choseKeep = false;
    fixture.componentInstance.chooseKeep.subscribe(() => (choseKeep = true));

    keepCard().click();
    fixture.detectChanges();

    expect(keepCard().getAttribute("aria-checked")).toBe("true");
    expect(strictCard().getAttribute("aria-checked")).toBe("false");
    expect(strictCard().className).toContain("tw-opacity-55");
    expect(keepCard().className).not.toContain("tw-opacity-55");
    expect(el().querySelector('[data-testid="keykeeper-strict-warning"]')).toBeNull();
    expect(isDisabled(continueBtn())).toBe(false);
    expect(textOf(continueBtn())).toBe("Continue to my recovery code");
    expect(textOf(hint())).toBe("Next: your 12-word recovery code.");

    continueBtn().click();
    expect(choseKeep).toBe(true);
  });

  it("disables Turn on Strict until ticked, and unticks the box each time Strict is picked", async () => {
    await render();
    let turnedOnStrict = false;
    fixture.componentInstance.turnOnStrict.subscribe(() => (turnedOnStrict = true));

    strictCard().click();
    fixture.detectChanges();

    expect(strictCard().getAttribute("aria-checked")).toBe("true");
    expect(keepCard().className).toContain("tw-opacity-55");
    const warning = el().querySelector('[data-testid="keykeeper-strict-warning"]');
    expect(warning?.textContent).toContain(
      "With Strict, forgetting your master password means losing everything in your vault.",
    );
    expect(warning?.textContent).toContain(
      "No recovery code is made. Keep your master password somewhere you'll always find it.",
    );
    expect(warning?.textContent).toContain("I understand nobody can get me back in");

    expect(strictAck()!.checked).toBe(false);
    expect(isDisabled(continueBtn())).toBe(true);
    expect(textOf(continueBtn())).toBe("Turn on Strict");
    expect(textOf(hint())).toBe("Tick the box to continue with Strict.");

    // Tick the box.
    strictAck()!.click();
    fixture.detectChanges();
    expect(strictAck()!.checked).toBe(true);
    expect(isDisabled(continueBtn())).toBe(false);
    expect(textOf(hint())).toBe("Next: your second step. No recovery code is made.");

    // Switch to Keep and back to Strict: the box must be unticked again.
    keepCard().click();
    fixture.detectChanges();
    strictCard().click();
    fixture.detectChanges();

    expect(strictAck()!.checked).toBe(false);
    expect(isDisabled(continueBtn())).toBe(true);
    expect(textOf(hint())).toBe("Tick the box to continue with Strict.");

    strictAck()!.click();
    fixture.detectChanges();
    continueBtn().click();
    expect(turnedOnStrict).toBe(true);
  });

  it("picks cards with Space and Enter keys", async () => {
    await render();

    keepCard().dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true }));
    fixture.detectChanges();
    expect(keepCard().getAttribute("aria-checked")).toBe("true");

    strictCard().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    fixture.detectChanges();
    expect(strictCard().getAttribute("aria-checked")).toBe("true");
    expect(keepCard().getAttribute("aria-checked")).toBe("false");
  });
});
