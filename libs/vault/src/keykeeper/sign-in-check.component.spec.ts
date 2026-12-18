import { ComponentFixture, TestBed } from "@angular/core/testing";
import { BehaviorSubject } from "rxjs";

import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { CipherType } from "@bitwarden/common/vault/enums";
import { SignInCheckRecord } from "@bitwarden/common/vault/keykeeper/sign-in-check";
import { CipherView } from "@bitwarden/common/vault/models/view/cipher.view";
import { LoginUriView } from "@bitwarden/common/vault/models/view/login-uri.view";
import { LoginView } from "@bitwarden/common/vault/models/view/login.view";

import { KeykeeperSignInCheckComponent } from "./sign-in-check.component";
import { KeykeeperSignInCheckService } from "./sign-in-check.service";

function login(): CipherView {
  const item = new CipherView();
  item.id = "item-1";
  item.type = CipherType.Login;
  item.edit = true;
  item.viewPassword = true;
  item.login = new LoginView();
  item.login.password = "saved-password-1";
  item.login.passwordRevisionDate = new Date("2026-12-01T09:00:00.000Z");
  const website = new LoginUriView();
  website.uri = "https://accounts.example.test/login";
  item.login.uris = [website];
  return item;
}

describe("KeykeeperSignInCheckComponent", () => {
  let fixture: ComponentFixture<KeykeeperSignInCheckComponent>;
  let service: { available: jest.Mock; check: jest.Mock; lastCheck$: jest.Mock };
  let last$: BehaviorSubject<SignInCheckRecord | null>;

  function show(cipher: CipherView) {
    fixture = TestBed.createComponent(KeykeeperSignInCheckComponent);
    fixture.componentRef.setInput("cipher", cipher);
    fixture.detectChanges();
    // The last check arrives as the cipher input's value is read: draw again.
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }
  const byTest = (el: HTMLElement, id: string) => el.querySelector(`[data-testid="${id}"]`);

  beforeEach(() => {
    last$ = new BehaviorSubject<SignInCheckRecord | null>(null);
    service = {
      available: jest.fn(() => true),
      check: jest.fn(async () => true),
      lastCheck$: jest.fn(() => last$),
    };
    TestBed.configureTestingModule({
      imports: [KeykeeperSignInCheckComponent],
      providers: [
        { provide: KeykeeperSignInCheckService, useValue: service },
        {
          provide: I18nService,
          useValue: {
            translationLocale: "en-US",
            // The i18n pipe passes its unused arguments as undefined: they say nothing.
            t: (key: string, ...args: (string | undefined)[]) =>
              [key, ...args.filter((a) => a != null)].join(" "),
          },
        },
      ],
    });
  });

  it("shows Check sign-in where the person may check, and nothing elsewhere", () => {
    expect(byTest(show(login()), "keykeeper-check-sign-in")).not.toBeNull();
    service.available.mockReturnValue(false);
    expect(byTest(show(login()), "keykeeper-sign-in-check")).toBeNull();
  });

  it("shows the last check and its date, as the app keeps it", () => {
    last$.next({ at: "2026-12-18T10:00:00.000Z", result: "works" });
    expect(byTest(show(login()), "keykeeper-sign-in-check-last")?.textContent?.trim()).toBe(
      "keykeeperSignInCheckWorks December 18",
    );
    expect(service.lastCheck$).toHaveBeenCalledWith("item-1");
  });

  it("says why another check waits instead of offering one", () => {
    last$.next({ at: new Date(Date.now() - 3 * 60 * 60_000).toISOString(), result: "failed" });
    const el = show(login());
    expect(byTest(el, "keykeeper-check-sign-in")).toBeNull();
    expect(byTest(el, "keykeeper-sign-in-check-wait")?.textContent?.trim()).toBe(
      "keykeeperSignInCheckWaitFailed",
    );
  });

  it("checks with the app's service", async () => {
    show(login());
    await fixture.componentInstance["check"]();
    expect(service.check).toHaveBeenCalled();
  });
});
