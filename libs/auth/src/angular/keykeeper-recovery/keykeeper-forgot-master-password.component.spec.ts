// Keykeeper: "Forgot your master password?" (DESIGN.md, "The recovery code
// (D47.1)", "Using it", step 1): the email, one button, "Use my recovery
// code", what someone without a code can do, and a way back to sign in.
// Helpers come with the second part.

import { ComponentFixture, TestBed } from "@angular/core/testing";
import { ActivatedRoute, provideRouter, Router } from "@angular/router";
import { of } from "rxjs";

import {
  EnvironmentService,
  Region,
} from "@bitwarden/common/platform/abstractions/environment.service";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";

import { KeykeeperForgotMasterPasswordComponent } from "./keykeeper-forgot-master-password.component";
import { KEYKEEPER_RECOVERY_ROUTES, KeykeeperRecoveryService } from "./keykeeper-recovery.service";
import { brandI18n, translate } from "./keykeeper-recovery.spec-util";

const CONTACT_PAGE = "https://passbundle.example/contact/";

describe("KeykeeperForgotMasterPasswordComponent", () => {
  let fixture: ComponentFixture<KeykeeperForgotMasterPasswordComponent>;
  let navigate: jest.SpyInstance;

  const el = () => fixture.nativeElement as HTMLElement;

  const words = () => el().textContent?.replace(/\s+/g, " ").trim() ?? "";

  async function render(params: Record<string, string>, region: Region = Region.US) {
    const i18n = brandI18n();
    i18n.t.mockImplementation((key: string, ...args: unknown[]) =>
      key === "keykeeperContactPage" ? CONTACT_PAGE : translate(key, ...args),
    );
    TestBed.resetTestingModule();
    await TestBed.configureTestingModule({
      imports: [KeykeeperForgotMasterPasswordComponent],
      providers: [
        provideRouter([]),
        { provide: I18nService, useValue: i18n },
        {
          provide: EnvironmentService,
          useValue: { globalEnvironment$: of({ getRegion: () => region }) },
        },
        { provide: ActivatedRoute, useValue: { queryParams: of(params) } },
      ],
    }).compileComponents();
    navigate = jest.spyOn(TestBed.inject(Router), "navigate").mockResolvedValue(true);
    fixture = TestBed.createComponent(KeykeeperForgotMasterPasswordComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  it("sweeps what a recovery's release gave out of storage once past its end, when it opens", async () => {
    const sweep = jest.spyOn(KeykeeperRecoveryService.prototype, "sweep");

    await render({});

    expect(sweep).toHaveBeenCalled();
    sweep.mockRestore();
  });

  it("shows the email and one button, Use my recovery code", async () => {
    await render({ email: "ana@example.test" });

    expect(el().querySelector('[data-testid="keykeeper-forgot-email"]')?.textContent?.trim()).toBe(
      "ana@example.test",
    );
    const buttons = Array.from(el().querySelectorAll("button")).map((b) => b.textContent?.trim());
    expect(buttons).toEqual(["Use my recovery code"]);
    expect(el().textContent).not.toMatch(/helper/i);
  });

  it("goes on to the words with the email", async () => {
    await render({ email: "ana@example.test" });

    (el().querySelector('[data-testid="keykeeper-forgot-use-code"]') as HTMLElement).click();
    await fixture.whenStable();

    expect(navigate).toHaveBeenCalledWith([KEYKEEPER_RECOVERY_ROUTES.code]);
    expect(TestBed.inject(KeykeeperRecoveryService).inProgress()).toMatchObject({
      email: "ana@example.test",
      kind: "code",
    });
  });

  it("says what someone without a code can do, what being the only owner means, and who can help", async () => {
    await render({ email: "maria@example.test" });

    expect(words()).toContain("If you don't have a recovery code");
    expect(words()).toContain(
      "Ask an owner or admin of your company. If its account recovery covers you, they can set a new master password for you.",
    );
    expect(words()).toContain(
      "If none of these is possible, for example because you're your company's only owner, nobody can open your vault. The people who run PassBundle don't have your master password and can't reset it. What we can do is help you start again with an empty vault. Contact us",
    );
    const contact = el().querySelector('[data-testid="keykeeper-contact-us"]');
    expect(contact?.getAttribute("href")).toBe(CONTACT_PAGE);
  });

  it("points to the person who runs the server on anyone else's", async () => {
    await render({ email: "maria@example.test" }, Region.SelfHosted);

    expect(words()).toContain(
      "The person who runs this server can help you start again with an empty vault.",
    );
    expect(el().querySelector('[data-testid="keykeeper-contact-us"]')).toBeNull();
  });

  it("goes back to sign in", async () => {
    await render({ email: "maria@example.test" });

    const back = el().querySelector('[data-testid="keykeeper-forgot-back"]');
    expect(back?.textContent?.trim()).toBe("Back to sign in");
    expect(back?.getAttribute("href")).toBe("/login");
  });

  // It injects nothing that can ask the server, so it can't know: this holds
  // the words to that.
  it("says the same whatever the address, so nothing about an account there or its code", async () => {
    const said = [];
    for (const email of ["maria@example.test", "nobody@example.test"]) {
      await render({ email });
      said.push(words().replace(email, ""));
    }
    expect(said[0]).toBe(said[1]);
  });

  it("shows no email when the address isn't one", async () => {
    await render({ email: "not an email" });

    expect(el().querySelector('[data-testid="keykeeper-forgot-email"]')).toBeNull();
  });
});
