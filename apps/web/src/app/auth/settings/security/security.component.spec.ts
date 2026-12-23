import { Component } from "@angular/core";
import { ComponentFixture, TestBed } from "@angular/core/testing";
import { provideRouter } from "@angular/router";
import { mock } from "jest-mock-extended";
import { of } from "rxjs";

import { UserDecryptionOptionsServiceAbstraction } from "@bitwarden/auth/common";
import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { ConfigService } from "@bitwarden/common/platform/abstractions/config/config.service";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { mockAccountServiceWith } from "@bitwarden/common/spec";
import { UserId } from "@bitwarden/common/types/guid";

import * as brandMessages from "../../../../../../../brand/messages.en.json";
import { HeaderModule } from "../../../layouts/header/header.module";

import { SecurityComponent } from "./security.component";

const MESSAGES = brandMessages as unknown as Record<string, { message: string }>;
const translate = (key: string) => MESSAGES[key]?.message ?? key;

// eslint-disable-next-line @angular-eslint/prefer-on-push-component-change-detection
@Component({
  selector: "app-header",
  template: `<ng-content></ng-content>`,
})
class MockHeaderComponent {}

describe("SecurityComponent", () => {
  let fixture: ComponentFixture<SecurityComponent>;

  beforeEach(async () => {
    const userDecryptionOptionsService = mock<UserDecryptionOptionsServiceAbstraction>();
    userDecryptionOptionsService.hasMasterPasswordById$.mockReturnValue(of(true));
    const configService = mock<ConfigService>();
    configService.getFeatureFlag$.mockReturnValue(of(false));

    await TestBed.configureTestingModule({
      imports: [SecurityComponent],
      providers: [
        provideRouter([]),
        {
          provide: AccountService,
          useValue: mockAccountServiceWith("00000000-0000-0000-0000-000000000001" as UserId),
        },
        {
          provide: UserDecryptionOptionsServiceAbstraction,
          useValue: userDecryptionOptionsService,
        },
        { provide: ConfigService, useValue: configService },
        { provide: I18nService, useValue: { t: translate } },
      ],
    })
      .overrideComponent(SecurityComponent, {
        remove: { imports: [HeaderModule] },
        add: { imports: [MockHeaderComponent] },
      })
      .compileComponents();

    fixture = TestBed.createComponent(SecurityComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  });

  // Keykeeper: the "Getting back in" tab in Settings, Security.
  it("renders the 'Getting back in' tab link pointing to getting-back-in", () => {
    const el = fixture.nativeElement as HTMLElement;
    const links = Array.from(el.querySelectorAll("bit-tab-link"));
    const gettingBackInTab = links.find((link) => link.getAttribute("route") === "getting-back-in");
    expect(gettingBackInTab).toBeDefined();
    expect(gettingBackInTab?.textContent?.trim()).toBe("Getting back in");
  });

  // Keykeeper: the "Sign-in history" tab in Settings, Security, which the recovery
  // notices link to.
  it("renders the 'Sign-in history' tab link pointing to sign-in-history", () => {
    const el = fixture.nativeElement as HTMLElement;
    const links = Array.from(el.querySelectorAll("bit-tab-link"));
    const tab = links.find((link) => link.getAttribute("route") === "sign-in-history");
    expect(tab).toBeDefined();
    expect(tab?.textContent?.trim()).toBe("Sign-in history");
  });
});
